import json
import os
from datetime import date
from typing import List, Optional
from urllib.parse import quote

import psycopg2
from psycopg2.extras import RealDictCursor
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

app = FastAPI(title="JF Serviço API", version="1.0.0")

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


class ItemOrcamento(BaseModel):
    categoria: str
    descricao: str
    quantidade: float
    unidade: str
    valor_unitario_mo: float
    custo_material_estimado: float = 0.0


class OrcamentoIn(BaseModel):
    cliente_nome: str
    cliente_telefone: str
    cliente_endereco: Optional[str] = ""
    titulo_obra: str
    prazo_entrega: Optional[date] = None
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


@app.get("/api/estoque")
def listar_estoque():
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute("SELECT * FROM estoque_itens ORDER BY material_nome;")
            itens = cur.fetchall()

            cur.execute("""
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
                ORDER BY m.criado_em DESC
                LIMIT 40;
            """)
            movimentacoes = cur.fetchall()

            cur.execute("""
                SELECT o.id, o.titulo, o.status, o.valor_materiais_previsto, o.valor_materiais_real, c.nome AS cliente_nome
                FROM obras o
                LEFT JOIN clientes c ON c.id = o.cliente_id
                ORDER BY o.criado_em DESC;
            """)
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
            nome_limpo = dados.material_nome.strip()
            cur.execute(
                "SELECT * FROM estoque_itens WHERE LOWER(TRIM(material_nome)) = LOWER(TRIM(%s)) LIMIT 1;",
                (nome_limpo,),
            )
            existente = cur.fetchone()

            if existente:
                qtd_ant = float(existente["quantidade_atual"])
                custo_ant = float(existente["custo_unitario_medio"])
                qtd_nova = qtd_ant + dados.quantidade
                custo_medio = (
                    ((qtd_ant * custo_ant) + (dados.quantidade * dados.custo_unitario)) / qtd_nova
                    if qtd_nova > 0
                    else dados.custo_unitario
                )

                cur.execute("""
                    UPDATE estoque_itens
                    SET quantidade_atual = %s,
                        custo_unitario_medio = %s,
                        unidade = %s,
                        categoria = %s,
                        atualizado_em = NOW()
                    WHERE id = %s
                    RETURNING *;
                """, (round(qtd_nova, 2), round(custo_medio, 2), dados.unidade.strip(), dados.categoria, existente["id"]))
                item = cur.fetchone()
            else:
                cur.execute("""
                    INSERT INTO estoque_itens (material_nome, categoria, unidade, quantidade_atual, custo_unitario_medio)
                    VALUES (%s, %s, %s, %s, %s)
                    RETURNING *;
                """, (nome_limpo, dados.categoria, dados.unidade.strip(), round(dados.quantidade, 2), round(dados.custo_unitario, 2)))
                item = cur.fetchone()

            custo_total = round(dados.quantidade * dados.custo_unitario, 2)
            cur.execute("""
                INSERT INTO estoque_movimentacoes
                (estoque_item_id, tipo, quantidade, custo_unitario, custo_total, observacao)
                VALUES (%s, 'ENTRADA', %s, %s, %s, %s);
            """, (item["id"], dados.quantidade, dados.custo_unitario, custo_total, dados.observacao))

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

            cur.execute("""
                UPDATE estoque_itens
                SET quantidade_atual = %s, atualizado_em = NOW()
                WHERE id = %s;
            """, (novo_saldo, item["id"]))

            cur.execute("""
                INSERT INTO estoque_movimentacoes
                (estoque_item_id, obra_id, tipo, quantidade, custo_unitario, custo_total, observacao)
                VALUES (%s, %s, 'CONSUMO_OBRA', %s, %s, %s, %s);
            """, (item["id"], dados.obra_id, dados.quantidade, custo_unit, custo_atrelado, dados.observacao))

            cur.execute("""
                UPDATE obras
                SET valor_materiais_real = COALESCE(valor_materiais_real, 0) + %s
                WHERE id = %s;
            """, (custo_atrelado, dados.obra_id))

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

            cur.execute("""
                SELECT o.*, c.nome AS cliente_nome, c.telefone AS cliente_telefone
                FROM obras o
                LEFT JOIN clientes c ON c.id = o.cliente_id
                ORDER BY o.criado_em DESC LIMIT 20;
            """)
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


@app.put("/api/calibragem")
def atualizar_calibragem(dados: CalibragemIn):
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute("""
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
            """, (
                dados.valor_hora_base,
                dados.taxa_deslocamento,
                dados.margem_lucro_pct,
                dados.perda_eletrica_pct,
                dados.perda_drywall_pct,
                dados.perda_pintura_pct,
                dados.validade_orcamento_dias,
            ))
            atualizado = cur.fetchone()
            conn.commit()
        return {"status": "ok", "calibragem": atualizado}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao atualizar calibragem: {exc}")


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
                cur.execute(
                    """
                    INSERT INTO fornecedores (nome, contato_whatsapp, especialidade)
                    VALUES (%s, %s, %s) RETURNING id;
                    """,
                    (compra.fornecedor_nome.strip(), compra.fornecedor_whatsapp, compra.categoria),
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
            conn.commit()
        return {"status": "ok", "mensagem": "Compra registrada com sucesso."}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Erro ao registrar compra: {exc}")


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
            total_mat = 0.0
            total_perda = 0.0
            linhas_msg = []

            for item in payload.itens:
                sub_mo = item.quantidade * item.valor_unitario_mo
                sub_mat = item.custo_material_estimado
                pct_perda = perdas_map.get(item.categoria, 0.05)
                perda_item = sub_mat * pct_perda

                total_mo += sub_mo
                total_mat += sub_mat
                total_perda += perda_item

                linhas_msg.append(
                    f"• [{item.categoria}] {item.descricao} ({item.quantidade:g} {item.unidade}): "
                    f"R$ {sub_mo + sub_mat + perda_item:,.2f}"
                )

            deslocamento = float(cal["taxa_deslocamento"]) if payload.incluir_deslocamento else 0.0
            subtotal = total_mo + total_mat + total_perda + deslocamento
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
                (cliente_id, titulo, status, prazo_entrega, valor_mao_obra, valor_materiais_previsto,
                 valor_perda_tecnica, valor_total_fechado, itens_json)
                VALUES (%s, %s, 'Orcamento', %s, %s, %s, %s, %s, %s::jsonb)
                RETURNING id;
                """,
                (
                    cli["id"],
                    payload.titulo_obra,
                    payload.prazo_entrega,
                    round(total_mo + margem, 2),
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

        texto_whatsapp = (
            f"*JF SERVIÇO — Eletricidade, Pintura e Drywall*\n"
            f"_Qualidade, segurança e acabamento perfeito!_\n\n"
            f"Olá, *{payload.cliente_nome}*! Segue a proposta técnica para:\n"
            f"📋 *Projeto:* {payload.titulo_obra}\n\n"
            f"*Detalhamento dos Serviços e Materiais:*\n"
            + "\n".join(linhas_msg)
            + f"\n\n*Investimento Total:* R$ {total_final:,.2f}\n"
            + f"⏳ *Validade da proposta:* {cal['validade_orcamento_dias']} dias\n"
            + f"📞 *Responsável:* Fábio — (11) 97603-7641\n\n"
            + "Fico à disposição para alinharmos o início da execução!"
        )

        link_whatsapp = f"https://wa.me/{telefone_limpo}?text={quote(texto_whatsapp)}"

        return {
            "status": "ok",
            "obra_id": obra_id,
            "resumo": {
                "mao_de_obra_com_margem": round(total_mo + margem, 2),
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