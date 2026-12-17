import hashlib
import json
import os
import secrets
from datetime import date
from typing import List, Optional
from urllib.parse import quote

import psycopg2
from psycopg2.extras import RealDictCursor
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

app = FastAPI(title="JF Serviço API", version="2.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def get_conn():
    database_url = os.getenv("DATABASE_URL", "")
    if not database_url:
        raise HTTPException(status_code=500, detail="DATABASE_URL não configurada no servidor.")
    return psycopg2.connect(database_url, cursor_factory=RealDictCursor)


def _hash_senha(senha: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", senha.encode("utf-8"), salt.encode("utf-8"), 120000).hex()
    return f"{salt}${digest}"


def _verificar_senha(senha: str, armazenado: str) -> bool:
    try:
        salt, digest = armazenado.split("$", 1)
        check = hashlib.pbkdf2_hmac("sha256", senha.encode("utf-8"), salt.encode("utf-8"), 120000).hex()
        return secrets.compare_digest(check, digest)
    except Exception:
        return False


# --- MODELOS PYDANTIC ---
class UsuarioCadastroIn(BaseModel):
    nome: str
    email: str
    senha: str


class UsuarioLoginIn(BaseModel):
    email: str
    senha: str


class CategoriaIn(BaseModel):
    nome: str


class ClienteIn(BaseModel):
    nome: str
    telefone: str
    email: Optional[str] = ""
    documento: Optional[str] = ""
    endereco: Optional[str] = ""
    observacoes: Optional[str] = ""


class FornecedorIn(BaseModel):
    nome: str
    whatsapp: Optional[str] = ""
    email: Optional[str] = ""
    categoria_principal: Optional[str] = "Geral"
    endereco: Optional[str] = ""
    observacoes: Optional[str] = ""


class CalibragemIn(BaseModel):
    valor_hora_base: float
    taxa_deslocamento: float
    margem_lucro_pct: float
    perda_eletrica_pct: float
    perda_drywall_pct: float
    perda_pintura_pct: float
    validade_orcamento_dias: int


class CompraMaterialIn(BaseModel):
    fornecedor_nome: str
    fornecedor_whatsapp: Optional[str] = None
    material_nome: str
    categoria: str
    unidade: str
    quantidade: float
    valor_unitario: float
    data_compra: Optional[date] = None
    nota_observacao: Optional[str] = None
    adicionar_estoque: bool = True


class ItemOrcamento(BaseModel):
    categoria: str
    descricao: str
    quantidade: float
    unidade: str
    valor_unitario_mo: float
    adicional_valor: float = 0.0
    custo_material_estimado: float = 0.0
    observacao: Optional[str] = ""


class OrcamentoIn(BaseModel):
    cliente_nome: str
    cliente_telefone: str
    cliente_endereco: Optional[str] = ""
    titulo_obra: str
    data_inicio_previsto: Optional[date] = None
    prazo_entrega: Optional[date] = None
    observacoes_gerais: Optional[str] = ""
    incluir_deslocamento: bool = True
    itens: List[ItemOrcamento]


class EstoqueEntradaIn(BaseModel):
    material_nome: str
    categoria: str
    unidade: str = "un"
    quantidade: float
    custo_unitario: float
    observacao: Optional[str] = None


class EstoqueConsumoIn(BaseModel):
    estoque_item_id: str
    obra_id: str
    quantidade: float
    observacao: Optional[str] = None


class ServicoBaseIn(BaseModel):
    categoria: str
    nome: str
    unidade: str = "un"
    preco_mao_obra: float
    descricao_padrao: Optional[str] = None
    adicional_padrao: float = 0.0
    observacao_padrao: Optional[str] = None


class AtividadeIn(BaseModel):
    categoria: str = "Geral"
    descricao: str
    valor_adicional: float = 0.0
    somar_no_total: bool = False


class AtividadeUpdateIn(BaseModel):
    concluida: Optional[bool] = None
    descricao: Optional[str] = None
    categoria: Optional[str] = None


class LancamentoFinanceiroIn(BaseModel):
    obra_id: str
    tipo: str  # 'RECEBIMENTO' ou 'DESPESA'
    categoria: str = "Geral"
    descricao: str
    valor: float = Field(gt=0)
    data_lancamento: Optional[date] = None
    comprovante_nome: Optional[str] = None
    comprovante_url: Optional[str] = None


# --- HELPERS INTERNOS ---
def _recalcular_progresso_obra(cur, obra_id: str) -> int:
    cur.execute(
        """
        SELECT
            COUNT(*) AS total,
            COUNT(*) FILTER (WHERE concluida) AS feitas
        FROM obra_atividades
        WHERE obra_id = %s::uuid;
        """,
        (obra_id,),
    )
    row = cur.fetchone()
    total = int(row["total"] or 0)
    feitas = int(row["feitas"] or 0)
    pct = round((feitas / total) * 100) if total > 0 else 0

    cur.execute(
        """
        UPDATE obras
        SET progresso_pct = %s,
            status = CASE
                WHEN %s = 100 AND %s > 0 THEN 'Concluida'
                WHEN status = 'Concluida' AND %s < 100 THEN 'Em_Andamento'
                ELSE status
            END
        WHERE id = %s::uuid;
        """,
        (pct, pct, total, pct, obra_id),
    )
    return pct


def _recalcular_financeiro_obra(cur, obra_id: str):
    cur.execute(
        """
        SELECT
            COALESCE(SUM(valor) FILTER (WHERE tipo = 'RECEBIMENTO'), 0) AS total_recebido,
            COALESCE(SUM(valor) FILTER (WHERE tipo = 'DESPESA'), 0) AS total_despesas
        FROM obra_lancamentos_financeiros
        WHERE obra_id = %s::uuid;
        """,
        (obra_id,),
    )
    fin = cur.fetchone()
    total_recebido = round(float(fin["total_recebido"] or 0), 2)
    total_despesas = round(float(fin["total_despesas"] or 0), 2)

    cur.execute(
        """
        UPDATE obras
        SET valor_recebido = %s,
            outras_despesas_real = %s
        WHERE id = %s::uuid;
        """,
        (total_recebido, total_despesas, obra_id),
    )


def _registrar_entrada_estoque_cur(
    cur,
    material_nome: str,
    categoria: str,
    unidade: str,
    quantidade: float,
    custo_unitario: float,
    observacao: Optional[str] = None,
):
    nome_limpo = material_nome.strip()
    cur.execute(
        "SELECT * FROM estoque_itens WHERE LOWER(TRIM(material_nome)) = LOWER(TRIM(%s)) LIMIT 1;",
        (nome_limpo,),
    )
    existente = cur.fetchone()

    if existente:
        qtd_ant = float(existente["quantidade_atual"])
        custo_ant = float(existente["custo_unitario_medio"])
        qtd_nova = qtd_ant + quantidade
        custo_medio = (
            ((qtd_ant * custo_ant) + (quantidade * custo_unitario)) / qtd_nova
            if qtd_nova > 0
            else custo_unitario
        )

        cur.execute(
            """
            UPDATE estoque_itens
            SET quantidade_atual = %s,
                custo_unitario_medio = %s,
                unidade = %s,
                categoria = %s,
                atualizado_em = NOW()
            WHERE id = %s
            RETURNING *;
            """,
            (round(qtd_nova, 2), round(custo_medio, 2), unidade.strip(), categoria, existente["id"]),
        )
        item = cur.fetchone()
    else:
        cur.execute(
            """
            INSERT INTO estoque_itens (material_nome, categoria, unidade, quantidade_atual, custo_unitario_medio)
            VALUES (%s, %s, %s, %s, %s)
            RETURNING *;
            """,
            (nome_limpo, categoria, unidade.strip(), round(quantidade, 2), round(custo_unitario, 2)),
        )
        item = cur.fetchone()

    custo_total = round(quantidade * custo_unitario, 2)
    cur.execute(
        """
        INSERT INTO estoque_movimentacoes
        (estoque_item_id, tipo, quantidade, custo_unitario, custo_total, observacao)
        VALUES (%s, 'ENTRADA', %s, %s, %s, %s);
        """,
        (item["id"], quantidade, custo_unitario, custo_total, observacao),
    )
    return item


# --- ROTAS GERAIS & DASHBOARD ---
@app.get("/api/health")
def healthcheck():
    return {"status": "ok"}


@app.get("/api/dashboard")
def obter_dashboard():
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute("SELECT * FROM calibragem WHERE id = 1;")
            calibragem = cur.fetchone()

            cur.execute("SELECT * FROM servicos_base WHERE ativo = TRUE ORDER BY categoria, nome;")
            servicos = cur.fetchall()

            cur.execute("SELECT * FROM vw_comparativo_materiais ORDER BY material_nome;")
            materiais = cur.fetchall()

            cur.execute(
                """
                SELECT o.*, c.nome AS cliente_nome, c.telefone AS cliente_telefone
                FROM obras o
                LEFT JOIN clientes c ON c.id = o.cliente_id
                ORDER BY o.criado_em DESC LIMIT 50;
                """
            )
            obras = cur.fetchall()

        return {
            "calibragem": calibragem,
            "servicos": servicos,
            "materiais": materiais,
            "obras": obras,
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao carregar dashboard: {exc}")


# --- AUTENTICAÇÃO ---
@app.post("/api/auth/register")
def cadastrar_usuario(payload: UsuarioCadastroIn):
    if len(payload.senha.strip()) < 4:
        raise HTTPException(status_code=400, detail="A senha deve ter pelo menos 4 caracteres.")
    email = payload.email.strip().lower()
    if "@" not in email:
        raise HTTPException(status_code=400, detail="Informe um e-mail válido.")

    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute("SELECT id FROM usuarios_app WHERE email = %s;", (email,))
            if cur.fetchone():
                raise HTTPException(status_code=409, detail="Este e-mail já está cadastrado.")

            cur.execute(
                """
                INSERT INTO usuarios_app (nome, email, senha_hash)
                VALUES (%s, %s, %s)
                RETURNING id, nome, email, perfil;
                """,
                (payload.nome.strip(), email, _hash_senha(payload.senha.strip())),
            )
            user = cur.fetchone()
            conn.commit()
        return {"status": "ok", "usuario": user, "token": secrets.token_urlsafe(24)}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao cadastrar usuário: {exc}")


@app.post("/api/auth/login")
def login_usuario(payload: UsuarioLoginIn):
    email = payload.email.strip().lower()
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute("SELECT id, nome, email, perfil, senha_hash FROM usuarios_app WHERE email = %s;", (email,))
            user = cur.fetchone()
            if not user or not _verificar_senha(payload.senha.strip(), user["senha_hash"]):
                raise HTTPException(status_code=401, detail="E-mail ou senha inválidos.")
        return {
            "status": "ok",
            "usuario": {"id": user["id"], "nome": user["nome"], "email": user["email"], "perfil": user["perfil"]},
            "token": secrets.token_urlsafe(24),
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao autenticar: {exc}")


# --- CATEGORIAS, CLIENTES & FORNECEDORES ---
@app.get("/api/categorias")
def listar_categorias():
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute("SELECT id, nome FROM categorias_sistema ORDER BY id ASC;")
            return {"categorias": cur.fetchall()}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao listar categorias: {exc}")


@app.post("/api/categorias")
def criar_categoria(payload: CategoriaIn):
    nome = payload.nome.strip()
    if not nome:
        raise HTTPException(status_code=400, detail="Nome da categoria é obrigatório.")
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO categorias_sistema (nome)
                VALUES (%s)
                ON CONFLICT (nome) DO UPDATE SET nome = EXCLUDED.nome
                RETURNING id, nome;
                """,
                (nome,),
            )
            cat = cur.fetchone()
            conn.commit()
        return {"status": "ok", "categoria": cat}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao criar categoria: {exc}")


@app.get("/api/clientes")
def listar_clientes():
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    c.*,
                    COUNT(o.id) AS total_obras,
                    COALESCE(SUM(o.valor_total_fechado), 0) AS valor_total_obras
                FROM clientes c
                LEFT JOIN obras o ON o.cliente_id = c.id
                GROUP BY c.id
                ORDER BY c.nome ASC;
                """
            )
            return {"clientes": cur.fetchall()}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao listar clientes: {exc}")


@app.post("/api/clientes")
def salvar_cliente(payload: ClienteIn):
    if not payload.nome.strip() or not payload.telefone.strip():
        raise HTTPException(status_code=400, detail="Nome e telefone do cliente são obrigatórios.")
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute("SELECT id FROM clientes WHERE telefone = %s LIMIT 1;", (payload.telefone.strip(),))
            existente = cur.fetchone()
            if existente:
                cur.execute(
                    """
                    UPDATE clientes
                    SET nome = %s, email = %s, documento = %s, endereco = %s, observacoes = %s
                    WHERE id = %s
                    RETURNING *;
                    """,
                    (
                        payload.nome.strip(),
                        (payload.email or "").strip(),
                        (payload.documento or "").strip(),
                        (payload.endereco or "").strip(),
                        (payload.observacoes or "").strip(),
                        existente["id"],
                    ),
                )
            else:
                cur.execute(
                    """
                    INSERT INTO clientes (nome, telefone, email, documento, endereco, observacoes)
                    VALUES (%s, %s, %s, %s, %s, %s)
                    RETURNING *;
                    """,
                    (
                        payload.nome.strip(),
                        payload.telefone.strip(),
                        (payload.email or "").strip(),
                        (payload.documento or "").strip(),
                        (payload.endereco or "").strip(),
                        (payload.observacoes or "").strip(),
                    ),
                )
            cli = cur.fetchone()
            conn.commit()
        return {"status": "ok", "cliente": cli}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao salvar cliente: {exc}")


@app.get("/api/fornecedores")
def listar_fornecedores():
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    f.*,
                    COALESCE(f.whatsapp, f.contato_whatsapp, '') AS whatsapp,
                    COALESCE(f.categoria_principal, f.especialidade, 'Geral') AS categoria_principal,
                    COUNT(cm.id) AS total_compras,
                    COALESCE(SUM(cm.quantidade * cm.valor_unitario), 0) AS volume_comprado
                FROM fornecedores f
                LEFT JOIN compras_materiais cm ON cm.fornecedor_id = f.id
                GROUP BY f.id
                ORDER BY f.nome ASC;
                """
            )
            return {"fornecedores": cur.fetchall()}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao listar fornecedores: {exc}")


@app.post("/api/fornecedores")
def salvar_fornecedor(payload: FornecedorIn):
    if not payload.nome.strip():
        raise HTTPException(status_code=400, detail="Nome do fornecedor é obrigatório.")
    try:
        cat = (payload.categoria_principal or "Geral").strip()
        zap = (payload.whatsapp or "").strip()
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute("SELECT id FROM fornecedores WHERE LOWER(nome) = LOWER(%s) LIMIT 1;", (payload.nome.strip(),))
            existente = cur.fetchone()
            if existente:
                cur.execute(
                    """
                    UPDATE fornecedores
                    SET contato_whatsapp = %s,
                        whatsapp = %s,
                        especialidade = %s,
                        categoria_principal = %s,
                        email = %s,
                        endereco = %s,
                        observacoes = %s
                    WHERE id = %s
                    RETURNING *;
                    """,
                    (
                        zap,
                        zap,
                        cat,
                        cat,
                        (payload.email or "").strip(),
                        (payload.endereco or "").strip(),
                        (payload.observacoes or "").strip(),
                        existente["id"],
                    ),
                )
            else:
                cur.execute(
                    """
                    INSERT INTO fornecedores (
                        nome, contato_whatsapp, whatsapp, especialidade,
                        categoria_principal, email, endereco, observacoes
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                    RETURNING *;
                    """,
                    (
                        payload.nome.strip(),
                        zap,
                        zap,
                        cat,
                        cat,
                        (payload.email or "").strip(),
                        (payload.endereco or "").strip(),
                        (payload.observacoes or "").strip(),
                    ),
                )
            forn = cur.fetchone()
            conn.commit()
        return {"status": "ok", "fornecedor": forn}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao salvar fornecedor: {exc}")


# --- CALIBRAGEM & SERVIÇOS BASE ---
@app.put("/api/calibragem")
def atualizar_calibragem(dados: CalibragemIn):
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                """
                UPDATE calibragem SET
                    valor_hora_base = %s,
                    taxa_deslocamento = %s,
                    margem_lucro_pct = %s,
                    perda_eletrica_pct = %s,
                    perda_drywall_pct = %s,
                    perda_pintura_pct = %s,
                    validade_orcamento_dias = %s,
                    atualizado_em = NOW()
                WHERE id = 1
                RETURNING *;
                """,
                (
                    dados.valor_hora_base,
                    dados.taxa_deslocamento,
                    dados.margem_lucro_pct,
                    dados.perda_eletrica_pct,
                    dados.perda_drywall_pct,
                    dados.perda_pintura_pct,
                    dados.validade_orcamento_dias,
                ),
            )
            atualizado = cur.fetchone()
            conn.commit()
        return {"status": "ok", "calibragem": atualizado}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao atualizar calibragem: {exc}")


@app.post("/api/servicos-base")
def criar_servico_base(servico: ServicoBaseIn):
    if servico.preco_mao_obra < 0 or servico.adicional_padrao < 0:
        raise HTTPException(status_code=400, detail="Valores de serviço e adicional não podem ser negativos.")

    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO servicos_base
                (categoria, nome, unidade, preco_mao_obra, descricao_padrao, adicional_padrao, observacao_padrao, ativo)
                VALUES (%s, %s, %s, %s, %s, %s, %s, TRUE)
                RETURNING *;
                """,
                (
                    servico.categoria.strip(),
                    servico.nome.strip(),
                    servico.unidade.strip() or "un",
                    round(servico.preco_mao_obra, 2),
                    (servico.descricao_padrao or servico.nome).strip(),
                    round(servico.adicional_padrao, 2),
                    (servico.observacao_padrao or "").strip(),
                ),
            )
            criado = cur.fetchone()
            conn.commit()
        return {"status": "ok", "servico": criado}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao salvar serviço pré-validado: {exc}")


# --- OBRAS & CHECKLIST ---
@app.get("/api/obras/{obra_id}")
def detalhar_obra(obra_id: str):
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT o.*, c.nome AS cliente_nome, c.telefone AS cliente_telefone, c.endereco AS cliente_endereco
                FROM obras o
                LEFT JOIN clientes c ON c.id = o.cliente_id
                WHERE o.id = %s::uuid;
                """,
                (obra_id,),
            )
            obra = cur.fetchone()
            if not obra:
                raise HTTPException(status_code=404, detail="Obra não encontrada.")

            cur.execute(
                """
                SELECT * FROM obra_atividades
                WHERE obra_id = %s::uuid
                ORDER BY ordem ASC, id ASC;
                """,
                (obra_id,),
            )
            atividades = cur.fetchall()

            if not atividades and obra.get("itens_json"):
                itens = obra["itens_json"]
                if isinstance(itens, str):
                    itens = json.loads(itens)
                for idx, it in enumerate(itens or [], start=1):
                    desc = f"{it.get('descricao', 'Serviço')} ({it.get('quantidade', 1)} {it.get('unidade', 'un')})"
                    adic = float(it.get("adicional_valor") or 0)
                    cur.execute(
                        """
                        INSERT INTO obra_atividades (obra_id, categoria, descricao, valor_adicional, somar_no_total, concluida, ordem)
                        VALUES (%s::uuid, %s, %s, %s, FALSE, FALSE, %s);
                        """,
                        (obra_id, it.get("categoria", "Geral"), desc, adic, idx),
                    )
                conn.commit()
                cur.execute(
                    """
                    SELECT * FROM obra_atividades
                    WHERE obra_id = %s::uuid
                    ORDER BY ordem ASC, id ASC;
                    """,
                    (obra_id,),
                )
                atividades = cur.fetchall()

            cur.execute(
                """
                SELECT m.*, i.material_nome, i.unidade, i.categoria
                FROM estoque_movimentacoes m
                JOIN estoque_itens i ON i.id = m.estoque_item_id
                WHERE m.obra_id = %s::uuid AND m.tipo = 'CONSUMO_OBRA'
                ORDER BY m.criado_em DESC;
                """,
                (obra_id,),
            )
            consumos = cur.fetchall()

        return {
            "obra": obra,
            "atividades": atividades,
            "consumos": consumos,
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao carregar detalhes da obra: {exc}")


@app.post("/api/obras/{obra_id}/iniciar")
def iniciar_obra(obra_id: str):
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                """
                UPDATE obras
                SET status = 'Em_Andamento',
                    data_inicio_real = COALESCE(data_inicio_real, CURRENT_DATE)
                WHERE id = %s::uuid
                RETURNING *;
                """,
                (obra_id,),
            )
            obra = cur.fetchone()
            if not obra:
                raise HTTPException(status_code=404, detail="Obra não encontrada.")
            conn.commit()
        return {"status": "ok", "obra": obra}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao iniciar obra: {exc}")


@app.post("/api/obras/{obra_id}/atividades")
def adicionar_atividade_obra(obra_id: str, payload: AtividadeIn):
    if not payload.descricao.strip():
        raise HTTPException(status_code=400, detail="Descrição da atividade é obrigatória.")
    valor_adic = round(max(0.0, float(payload.valor_adicional or 0.0)), 2)

    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                "SELECT COALESCE(MAX(ordem), 0) + 1 AS prox FROM obra_atividades WHERE obra_id = %s::uuid;",
                (obra_id,),
            )
            prox = int(cur.fetchone()["prox"])
            cur.execute(
                """
                INSERT INTO obra_atividades (obra_id, categoria, descricao, valor_adicional, somar_no_total, concluida, ordem)
                VALUES (%s::uuid, %s, %s, %s, %s, FALSE, %s)
                RETURNING *;
                """,
                (
                    obra_id,
                    payload.categoria.strip() or "Geral",
                    payload.descricao.strip(),
                    valor_adic,
                    bool(payload.somar_no_total),
                    prox,
                ),
            )
            nova = cur.fetchone()

            if valor_adic > 0 and payload.somar_no_total:
                cur.execute(
                    """
                    UPDATE obras
                    SET valor_total_fechado = COALESCE(valor_total_fechado, 0) + %s,
                        valor_mao_obra = COALESCE(valor_mao_obra, 0) + %s
                    WHERE id = %s::uuid;
                    """,
                    (valor_adic, valor_adic, obra_id),
                )

            pct = _recalcular_progresso_obra(cur, obra_id)
            conn.commit()
        return {"status": "ok", "atividade": nova, "progresso_pct": pct}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao adicionar atividade: {exc}")


@app.patch("/api/obras/{obra_id}/atividades/{atividade_id}")
def atualizar_atividade_obra(obra_id: str, atividade_id: int, payload: AtividadeUpdateIn):
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                "SELECT * FROM obra_atividades WHERE id = %s AND obra_id = %s::uuid;",
                (atividade_id, obra_id),
            )
            atual = cur.fetchone()
            if not atual:
                raise HTTPException(status_code=404, detail="Atividade não encontrada.")

            nova_concluida = atual["concluida"] if payload.concluida is None else bool(payload.concluida)
            nova_desc = atual["descricao"] if payload.descricao is None else payload.descricao.strip()
            nova_cat = atual["categoria"] if payload.categoria is None else payload.categoria.strip()

            cur.execute(
                """
                UPDATE obra_atividades
                SET concluida = %s,
                    descricao = %s,
                    categoria = %s,
                    concluida_em = CASE WHEN %s THEN COALESCE(concluida_em, NOW()) ELSE NULL END
                WHERE id = %s AND obra_id = %s::uuid
                RETURNING *;
                """,
                (nova_concluida, nova_desc, nova_cat, nova_concluida, atividade_id, obra_id),
            )
            atualizada = cur.fetchone()
            pct = _recalcular_progresso_obra(cur, obra_id)
            conn.commit()
        return {"status": "ok", "atividade": atualizada, "progresso_pct": pct}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao atualizar atividade: {exc}")


# --- ORÇAMENTOS & WHATSAPP ---
@app.post("/api/orcamentos")
def gerar_orcamento_e_whatsapp(payload: OrcamentoIn):
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute("SELECT * FROM calibragem WHERE id = 1;")
            cal = cur.fetchone()

            perdas_map = {
                "Eletrica": float(cal["perda_eletrica_pct"]) / 100.0,
                "Drywall": float(cal["perda_drywall_pct"]) / 100.0,
                "Pintura": float(cal["perda_pintura_pct"]) / 100.0,
            }

            total_mo = 0.0
            total_adicional = 0.0
            total_mat = 0.0
            total_perda = 0.0
            blocos_itens = []

            for idx, item in enumerate(payload.itens, start=1):
                sub_mo = item.quantidade * item.valor_unitario_mo
                adicional = float(item.adicional_valor or 0.0)
                sub_mat = float(item.custo_material_estimado or 0.0)
                pct_perda = perdas_map.get(item.categoria, 0.05)
                perda_item = sub_mat * pct_perda
                subtotal_item = sub_mo + adicional + sub_mat + perda_item

                total_mo += sub_mo
                total_adicional += adicional
                total_mat += sub_mat
                total_perda += perda_item

                obs_txt = f"\n   _Obs.: {item.observacao.strip()}_" if (item.observacao or "").strip() else ""
                adic_txt = f" (+Adic. R$ {adicional:,.2f})" if adicional > 0 else ""
                blocos_itens.append(
                    f"*{idx}. [{item.categoria}] {item.descricao}*\n"
                    f"   Qtd: {item.quantidade:g} {item.unidade} | Subtotal: *R$ {subtotal_item:,.2f}*{adic_txt}{obs_txt}"
                )

            deslocamento = float(cal["taxa_deslocamento"]) if payload.incluir_deslocamento else 0.0
            subtotal = total_mo + total_adicional + total_mat + total_perda + deslocamento
            margem = subtotal * (float(cal["margem_lucro_pct"]) / 100.0)
            total_final = round(subtotal + margem, 2)

            cur.execute(
                "SELECT id FROM clientes WHERE telefone = %s LIMIT 1;",
                (payload.cliente_telefone,),
            )
            cli = cur.fetchone()
            if not cli:
                cur.execute(
                    """
                    INSERT INTO clientes (nome, telefone, endereco)
                    VALUES (%s, %s, %s) RETURNING id;
                    """,
                    (payload.cliente_nome, payload.cliente_telefone, payload.cliente_endereco),
                )
                cli = cur.fetchone()

            itens_serializados = json.dumps([item.model_dump() for item in payload.itens])

            cur.execute(
                """
                INSERT INTO obras
                (cliente_id, titulo, status, data_inicio, prazo_entrega, endereco_obra, validade_dias,
                 observacoes_gerais, valor_mao_obra, valor_materiais_previsto, valor_perda_tecnica,
                 valor_total_fechado, itens_json)
                VALUES (%s, %s, 'Orcamento', %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb)
                RETURNING id;
                """,
                (
                    cli["id"],
                    payload.titulo_obra,
                    payload.data_inicio_previsto,
                    payload.prazo_entrega,
                    payload.cliente_endereco,
                    int(cal["validade_orcamento_dias"]),
                    payload.observacoes_gerais,
                    round(total_mo + total_adicional + margem, 2),
                    round(total_mat, 2),
                    round(total_perda, 2),
                    total_final,
                    itens_serializados,
                ),
            )
            obra_id = str(cur.fetchone()["id"])
            conn.commit()

        telefone_limpo = "".join(ch for ch in payload.cliente_telefone if ch.isdigit())
        if not telefone_limpo.startswith("55"):
            telefone_limpo = f"55{telefone_limpo}"

        inicio_str = payload.data_inicio_previsto.strftime("%d/%m/%Y") if payload.data_inicio_previsto else "A combinar"
        prazo_str = payload.prazo_entrega.strftime("%d/%m/%Y") if payload.prazo_entrega else "A combinar"
        local_str = f"\n*Local:* {payload.cliente_endereco}" if (payload.cliente_endereco or "").strip() else ""
        obs_gerais_str = f"\n*Observações Gerais:* {payload.observacoes_gerais.strip()}" if (payload.observacoes_gerais or "").strip() else ""

        texto_whatsapp = (
            f"====================================\n"
            f"*JF SERVIÇO — Elétrica, Pintura e Drywall*\n"
            f"_Qualidade, segurança e acabamento perfeito!_\n"
            f"Responsável: Fábio | WhatsApp: (11) 97603-7641\n"
            f"====================================\n\n"
            f"*Cliente:* {payload.cliente_nome}\n"
            f"*Projeto / Obra:* {payload.titulo_obra}{local_str}\n"
            f"*Início previsto:* {inicio_str} | *Entrega:* {prazo_str}\n"
            f"*Validade da proposta:* {cal['validade_orcamento_dias']} dias\n\n"
            f"*ITENS E SERVIÇOS DETALHADOS:*\n"
            + "\n\n".join(blocos_itens)
            + f"\n\n------------------------------------\n"
            + f"*INVESTIMENTO TOTAL:* R$ {total_final:,.2f}\n"
            + f"------------------------------------{obs_gerais_str}\n\n"
            + "Fico à disposição para confirmarmos o início do serviço!"
        )

        link_whatsapp = f"https://wa.me/{telefone_limpo}?text={quote(texto_whatsapp)}"

        return {
            "status": "ok",
            "obra_id": obra_id,
            "resumo": {
                "mao_de_obra_com_margem": round(total_mo + total_adicional + margem, 2),
                "adicional_total": round(total_adicional, 2),
                "materiais_previstos": round(total_mat, 2),
                "perda_tecnica": round(total_perda, 2),
                "deslocamento": round(deslocamento, 2),
                "total_final": total_final,
            },
            "whatsapp_texto": texto_whatsapp,
            "whatsapp_link": link_whatsapp,
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao gerar orçamento: {exc}")


# --- COMPRAS ---
@app.post("/api/compras")
def registrar_compra(compra: CompraMaterialIn):
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute(
                "SELECT id FROM fornecedores WHERE LOWER(TRIM(nome)) = LOWER(TRIM(%s)) LIMIT 1;",
                (compra.fornecedor_nome,),
            )
            forn = cur.fetchone()
            if not forn:
                zap = (compra.fornecedor_whatsapp or "").strip()
                cur.execute(
                    """
                    INSERT INTO fornecedores (nome, contato_whatsapp, whatsapp, especialidade, categoria_principal)
                    VALUES (%s, %s, %s, %s, %s) RETURNING id;
                    """,
                    (compra.fornecedor_nome.strip(), zap, zap, compra.categoria, compra.categoria),
                )
                forn = cur.fetchone()

            cur.execute(
                """
                INSERT INTO compras_materiais
                (fornecedor_id, material_nome, categoria, unidade, quantidade, valor_unitario, data_compra, nota_observacao)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                RETURNING id;
                """,
                (
                    forn["id"],
                    compra.material_nome.strip(),
                    compra.categoria,
                    compra.unidade,
                    compra.quantidade,
                    compra.valor_unitario,
                    compra.data_compra or date.today(),
                    compra.nota_observacao,
                ),
            )

            if compra.adicionar_estoque:
                obs_est = f"Compra fornecedor: {compra.fornecedor_nome.strip()}"
                if compra.nota_observacao:
                    obs_est += f" ({compra.nota_observacao.strip()})"
                _registrar_entrada_estoque_cur(
                    cur=cur,
                    material_nome=compra.material_nome,
                    categoria=compra.categoria,
                    unidade=compra.unidade,
                    quantidade=compra.quantidade,
                    custo_unitario=compra.valor_unitario,
                    observacao=obs_est,
                )

            conn.commit()
        msg = (
            "Compra registrada e adicionada ao Estoque com sucesso!"
            if compra.adicionar_estoque
            else "Compra registrada com sucesso."
        )
        return {"status": "ok", "mensagem": msg}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao registrar compra: {exc}")


# --- ESTOQUE ---
@app.get("/api/estoque")
def listar_estoque(obra_id: Optional[str] = None):
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute("SELECT * FROM estoque_itens ORDER BY material_nome;")
            itens = cur.fetchall()

            filtro_sql = ""
            params = []
            if obra_id:
                filtro_sql = " WHERE m.obra_id = %s::uuid "
                params.append(obra_id)

            cur.execute(
                f"""
                SELECT
                    m.id,
                    m.tipo,
                    m.quantidade,
                    m.custo_unitario,
                    m.custo_total,
                    m.observacao,
                    m.criado_em,
                    e.material_nome,
                    e.unidade,
                    o.titulo AS obra_titulo,
                    c.nome AS cliente_nome
                FROM estoque_movimentacoes m
                JOIN estoque_itens e ON e.id = m.estoque_item_id
                LEFT JOIN obras o ON o.id = m.obra_id
                LEFT JOIN clientes c ON c.id = o.cliente_id
                {filtro_sql}
                ORDER BY m.criado_em DESC
                LIMIT 60;
                """,
                params,
            )
            movimentacoes = cur.fetchall()

            cur.execute(
                """
                SELECT o.id, o.titulo, o.status, o.valor_materiais_previsto, o.valor_materiais_real, c.nome AS cliente_nome
                FROM obras o
                LEFT JOIN clientes c ON c.id = o.cliente_id
                ORDER BY o.criado_em DESC;
                """
            )
            obras = cur.fetchall()

        return {"itens": itens, "movimentacoes": movimentacoes, "obras": obras}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao carregar estoque: {exc}")


@app.post("/api/estoque/entrada")
def entrada_estoque(dados: EstoqueEntradaIn):
    if dados.quantidade <= 0 or dados.custo_unitario < 0:
        raise HTTPException(status_code=400, detail="Quantidade deve ser maior que zero e custo não negativo.")

    try:
        with get_conn() as conn, conn.cursor() as cur:
            item = _registrar_entrada_estoque_cur(
                cur=cur,
                material_nome=dados.material_nome,
                categoria=dados.categoria,
                unidade=dados.unidade,
                quantidade=dados.quantidade,
                custo_unitario=dados.custo_unitario,
                observacao=dados.observacao,
            )
            conn.commit()
        return {"status": "ok", "item": item}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao dar entrada no estoque: {exc}")


@app.post("/api/estoque/consumir")
def consumir_estoque_na_obra(dados: EstoqueConsumoIn):
    if dados.quantidade <= 0:
        raise HTTPException(status_code=400, detail="Quantidade utilizada deve ser maior que zero.")

    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute("SELECT * FROM estoque_itens WHERE id = %s;", (dados.estoque_item_id,))
            item = cur.fetchone()
            if not item:
                raise HTTPException(status_code=404, detail="Material de estoque não encontrado.")

            saldo_atual = float(item["quantidade_atual"])
            if dados.quantidade > saldo_atual:
                raise HTTPException(
                    status_code=400,
                    detail=f"Saldo insuficiente em estoque ({saldo_atual:g} {item['unidade']} disponíveis).",
                )

            custo_unit = float(item["custo_unitario_medio"])
            custo_atrelado = round(dados.quantidade * custo_unit, 2)
            novo_saldo = round(saldo_atual - dados.quantidade, 2)

            cur.execute(
                """
                UPDATE estoque_itens
                SET quantidade_atual = %s, atualizado_em = NOW()
                WHERE id = %s;
                """,
                (novo_saldo, item["id"]),
            )

            cur.execute(
                """
                INSERT INTO estoque_movimentacoes
                (estoque_item_id, obra_id, tipo, quantidade, custo_unitario, custo_total, observacao)
                VALUES (%s, %s, 'CONSUMO_OBRA', %s, %s, %s, %s);
                """,
                (item["id"], dados.obra_id, dados.quantidade, custo_unit, custo_atrelado, dados.observacao),
            )

            cur.execute(
                """
                UPDATE obras
                SET valor_materiais_real = COALESCE(valor_materiais_real, 0) + %s
                WHERE id = %s;
                """,
                (custo_atrelado, dados.obra_id),
            )

            conn.commit()
        return {
            "status": "ok",
            "saldo_restante": novo_saldo,
            "custo_atrelado_obra": custo_atrelado,
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao vincular consumo à obra: {exc}")


# --- FINANCEIRO ---
@app.get("/api/financeiro")
def obter_financeiro(obra_id: Optional[str] = None):
    try:
        with get_conn() as conn, conn.cursor() as cur:
            filtro_sql = ""
            params = []
            if obra_id:
                filtro_sql = " WHERE l.obra_id = %s::uuid "
                params.append(obra_id)

            cur.execute(
                f"""
                SELECT
                    l.id, l.obra_id, l.tipo, l.categoria, l.descricao, l.valor,
                    l.data_lancamento, l.comprovante_nome, l.comprovante_url, l.criado_em,
                    o.titulo AS obra_titulo, c.nome AS cliente_nome
                FROM obra_lancamentos_financeiros l
                JOIN obras o ON o.id = l.obra_id
                LEFT JOIN clientes c ON c.id = o.cliente_id
                {filtro_sql}
                ORDER BY l.data_lancamento DESC, l.criado_em DESC;
                """,
                params,
            )
            lancamentos = cur.fetchall()

            cur.execute(
                """
                SELECT
                    o.id, o.titulo, o.status, o.criado_em, o.prazo_entrega, o.valor_total_fechado,
                    COALESCE(o.valor_recebido, 0) AS valor_recebido,
                    COALESCE(o.valor_materiais_real, 0) AS valor_materiais_real,
                    COALESCE(o.outras_despesas_real, 0) AS outras_despesas_real,
                    c.nome AS cliente_nome
                FROM obras o
                LEFT JOIN clientes c ON c.id = o.cliente_id
                ORDER BY o.criado_em DESC;
                """
            )
            obras_resumo = cur.fetchall()

        previsto_total = sum(float(o["valor_total_fechado"] or 0) for o in obras_resumo)
        recebido_total = sum(float(o["valor_recebido"] or 0) for o in obras_resumo)
        a_receber_total = sum(
            max(0.0, float(o["valor_total_fechado"] or 0) - float(o["valor_recebido"] or 0))
            for o in obras_resumo
        )
        custos_totais = sum(
            float(o["valor_materiais_real"] or 0) + float(o["outras_despesas_real"] or 0)
            for o in obras_resumo
        )
        lucro_real_total = recebido_total - custos_totais

        return {
            "resumo": {
                "receita_prevista": round(previsto_total, 2),
                "total_recebido": round(recebido_total, 2),
                "a_receber": round(a_receber_total, 2),
                "custos_reais_totais": round(custos_totais, 2),
                "lucro_real": round(lucro_real_total, 2),
            },
            "lancamentos": lancamentos,
            "obras": obras_resumo,
        }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao carregar financeiro: {exc}")


@app.post("/api/financeiro/lancamentos")
def criar_lancamento_financeiro(payload: LancamentoFinanceiroIn):
    tipo = payload.tipo.strip().upper()
    if tipo not in ("RECEBIMENTO", "DESPESA"):
        raise HTTPException(status_code=400, detail="Tipo deve ser RECEBIMENTO ou DESPESA.")
    if not payload.descricao.strip():
        raise HTTPException(status_code=400, detail="Descrição é obrigatória.")

    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute("SELECT id FROM obras WHERE id = %s::uuid;", (payload.obra_id,))
            if not cur.fetchone():
                raise HTTPException(status_code=404, detail="Obra não encontrada.")

            cur.execute(
                """
                INSERT INTO obra_lancamentos_financeiros
                (obra_id, tipo, categoria, descricao, valor, data_lancamento, comprovante_nome, comprovante_url)
                VALUES (%s::uuid, %s, %s, %s, %s, COALESCE(%s, CURRENT_DATE), %s, %s)
                RETURNING *;
                """,
                (
                    payload.obra_id,
                    tipo,
                    payload.categoria.strip() or "Geral",
                    payload.descricao.strip(),
                    round(float(payload.valor), 2),
                    payload.data_lancamento,
                    payload.comprovante_nome,
                    payload.comprovante_url,
                ),
            )
            criado = cur.fetchone()
            _recalcular_financeiro_obra(cur, payload.obra_id)
            conn.commit()
        return {"status": "ok", "lancamento": criado}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao salvar lançamento financeiro: {exc}")