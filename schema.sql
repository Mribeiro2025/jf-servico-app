-- Extensão para UUID
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Clientes
CREATE TABLE IF NOT EXISTS clientes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nome VARCHAR(150) NOT NULL,
    telefone VARCHAR(25) NOT NULL,
    email VARCHAR(150),
    endereco TEXT,
    observacoes TEXT,
    criado_em TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Calibragem e Regras de Precificação da JF Serviço
CREATE TABLE IF NOT EXISTS calibragem (
    id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    valor_hora_base NUMERIC(10,2) NOT NULL DEFAULT 95.00,
    taxa_deslocamento NUMERIC(10,2) NOT NULL DEFAULT 60.00,
    margem_lucro_pct NUMERIC(5,2) NOT NULL DEFAULT 25.00,
    perda_eletrica_pct NUMERIC(5,2) NOT NULL DEFAULT 5.00,
    perda_drywall_pct NUMERIC(5,2) NOT NULL DEFAULT 10.00,
    perda_pintura_pct NUMERIC(5,2) NOT NULL DEFAULT 8.00,
    validade_orcamento_dias INT NOT NULL DEFAULT 7,
    atualizado_em TIMESTAMPTZ DEFAULT NOW()
);

INSERT INTO calibragem (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- 3. Catálogo Base de Serviços (Elétrica, Pintura, Drywall)
CREATE TABLE IF NOT EXISTS servicos_base (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    categoria VARCHAR(30) NOT NULL CHECK (categoria IN ('Eletrica', 'Pintura', 'Drywall')),
    nome VARCHAR(150) NOT NULL,
    unidade VARCHAR(20) NOT NULL,
    preco_mao_obra NUMERIC(10,2) NOT NULL,
    ativo BOOLEAN DEFAULT TRUE
);

-- 4. Fornecedores e Histórico de Compras de Materiais
CREATE TABLE IF NOT EXISTS fornecedores (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nome VARCHAR(150) NOT NULL,
    contato_whatsapp VARCHAR(25),
    cidade_bairro VARCHAR(100),
    especialidade VARCHAR(80)
);

CREATE TABLE IF NOT EXISTS compras_materiais (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    fornecedor_id UUID REFERENCES fornecedores(id) ON DELETE SET NULL,
    material_nome VARCHAR(150) NOT NULL,
    categoria VARCHAR(30) NOT NULL CHECK (categoria IN ('Eletrica', 'Pintura', 'Drywall', 'Geral')),
    unidade VARCHAR(20) NOT NULL,
    quantidade NUMERIC(10,2) NOT NULL,
    valor_unitario NUMERIC(10,2) NOT NULL,
    data_compra DATE NOT NULL DEFAULT CURRENT_DATE,
    nota_observacao TEXT
);

-- Vista estratégica: Último preço pago e melhor fornecedor por material
CREATE OR REPLACE VIEW vw_comparativo_materiais AS
SELECT DISTINCT ON (LOWER(TRIM(c.material_nome)))
    c.material_nome,
    c.categoria,
    c.unidade,
    c.valor_unitario AS ultimo_valor_pago,
    c.data_compra AS data_ultima_compra,
    f.nome AS ultimo_fornecedor,
    (
        SELECT f2.nome
        FROM compras_materiais c2
        JOIN fornecedores f2 ON f2.id = c2.fornecedor_id
        WHERE LOWER(TRIM(c2.material_nome)) = LOWER(TRIM(c.material_nome))
        ORDER BY c2.valor_unitario ASC, c2.data_compra DESC
        LIMIT 1
    ) AS melhor_fornecedor,
    (
        SELECT MIN(c3.valor_unitario)
        FROM compras_materiais c3
        WHERE LOWER(TRIM(c3.material_nome)) = LOWER(TRIM(c.material_nome))
    ) AS menor_valor_historico
FROM compras_materiais c
LEFT JOIN fornecedores f ON f.id = c.fornecedor_id
ORDER BY LOWER(TRIM(c.material_nome)), c.data_compra DESC, c.id DESC;

-- 5. Orçamentos e Obras (Visão Estratégica de Prazos e Perdas)
CREATE TABLE IF NOT EXISTS obras (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    cliente_id UUID REFERENCES clientes(id) ON DELETE CASCADE,
    titulo VARCHAR(160) NOT NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'Orcamento'
        CHECK (status IN ('Orcamento', 'Aprovada', 'Em_Andamento', 'Atencao_Prazo', 'Concluida', 'Cancelada')),
    data_inicio DATE,
    prazo_entrega DATE,
    progresso_pct INT NOT NULL DEFAULT 0 CHECK (progresso_pct BETWEEN 0 AND 100),
    valor_mao_obra NUMERIC(10,2) NOT NULL DEFAULT 0,
    valor_materiais_previsto NUMERIC(10,2) NOT NULL DEFAULT 0,
    valor_perda_tecnica NUMERIC(10,2) NOT NULL DEFAULT 0,
    valor_materiais_real NUMERIC(10,2) NOT NULL DEFAULT 0,
    valor_total_fechado NUMERIC(10,2) NOT NULL DEFAULT 0,
    itens_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    criado_em TIMESTAMPTZ DEFAULT NOW()
);

-- Dados iniciais de exemplo para teste imediato
INSERT INTO servicos_base (categoria, nome, unidade, preco_mao_obra) VALUES
('Eletrica', 'Instalação de Ponto Elétrico (Tomada/Interruptor)', 'ponto', 95.00),
('Eletrica', 'Montagem de Quadro de Distribuição (até 12 disjuntores)', 'unidade', 650.00),
('Eletrica', 'Instalação de Luminária / Spot LED em Gesso', 'unidade', 55.00),
('Drywall', 'Forro de Drywall Estruturado (Tabicado ou Liso)', 'm2', 75.00),
('Drywall', 'Parede Divisória em Drywall ST', 'm2', 95.00),
('Pintura', 'Pintura Acrílica Completa (Massa, Lixa e 2 Demãos)', 'm2', 42.00);