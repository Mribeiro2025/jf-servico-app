const state = {
  calibragem: {
    valor_hora_base: 95,
    taxa_deslocamento: 60,
    margem_lucro_pct: 25,
    perda_eletrica_pct: 5,
    perda_drywall_pct: 10,
    perda_pintura_pct: 8,
    validade_orcamento_dias: 7,
  },
  servicos: [],
  materiais: [],
  obras: [],
  estoqueItens: [],
  estoqueMovimentacoes: [],
  ultimoLinkWhatsApp: "#",
};

function formatBRL(valor) {
  return Number(valor || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function showToast(msg) {
  const toast = document.getElementById("toast");
  toast.textContent = msg;
  toast.style.display = "block";
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => {
    toast.style.display = "none";
  }, 3000);
}

function switchTab(tabName) {
  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.style.display = "none";
  });
  const target = document.getElementById(`tab-${tabName}`);
  if (target) target.style.display = "block";

  document.querySelectorAll(".nav-btn, .bottom-nav button").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tabName);
  });

  const titles = {
    dashboard: ["Dashboard & Visão Estratégica", "Acompanhamento de obras, prazos, perdas técnicas e compras"],
    orcamento: ["Orçamento & WhatsApp Formal", "Monte serviços de Elétrica, Pintura e Drywall com cálculo automático"],
    compras: ["Compras & Fornecedores", "Histórico de último valor pago e melhor opção por material"],
    estoque: ["Estoque & Custos por Obra", "Controle de saldo, custo médio e baixa vinculada a cada obra"],
    calibragem: ["Calibragem & Preços", "Ajuste margens, deslocamento e percentuais de perda técnica"],
  };
  if (titles[tabName]) {
    document.getElementById("page-title").textContent = titles[tabName][0];
    document.getElementById("page-subtitle").textContent = titles[tabName][1];
  }

  if (tabName === "estoque") {
    carregarEstoque();
  }
}

document.querySelectorAll(".nav-btn, .bottom-nav button").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

function syncSliderLabels() {
  document.getElementById("lbl-margem").textContent = `${document.getElementById("cal-margem").value}%`;
  document.getElementById("lbl-perda-eletrica").textContent = `${document.getElementById("cal-perda-eletrica").value}%`;
  document.getElementById("lbl-perda-drywall").textContent = `${document.getElementById("cal-perda-drywall").value}%`;
  document.getElementById("lbl-perda-pintura").textContent = `${document.getElementById("cal-perda-pintura").value}%`;
  recalcularPreviewOrcamento();
}

function preencherCalibragemForm() {
  const c = state.calibragem;
  document.getElementById("cal-hora").value = c.valor_hora_base;
  document.getElementById("cal-deslocamento").value = c.taxa_deslocamento;
  document.getElementById("cal-validade").value = c.validade_orcamento_dias;
  document.getElementById("cal-margem").value = c.margem_lucro_pct;
  document.getElementById("cal-perda-eletrica").value = c.perda_eletrica_pct;
  document.getElementById("cal-perda-drywall").value = c.perda_drywall_pct;
  document.getElementById("cal-perda-pintura").value = c.perda_pintura_pct;
  syncSliderLabels();
}

function renderDashboard() {
  const obras = state.obras || [];
  const materiais = state.materiais || [];

  const receitaTotal = obras.reduce((acc, o) => acc + Number(o.valor_total_fechado || 0), 0);
  const perdaTotal = obras.reduce((acc, o) => acc + Number(o.valor_perda_tecnica || 0), 0);

  document.getElementById("kpi-obras").textContent = obras.length;
  document.getElementById("kpi-receita").textContent = formatBRL(receitaTotal);
  document.getElementById("kpi-perda").textContent = formatBRL(perdaTotal);
  document.getElementById("kpi-materiais").textContent = materiais.length;
  document.getElementById("obras-count-pill").textContent = `${obras.length} registros`;

  const listaObras = document.getElementById("lista-obras");
  if (!obras.length) {
    listaObras.innerHTML = `<p style="color: var(--texto-secundario); font-size: 0.88rem;">Nenhuma obra ou proposta salva ainda. Crie a primeira na aba Orçamento.</p>`;
  } else {
    listaObras.innerHTML = obras
      .map((o) => {
        const pct = Number(o.progresso_pct || 0);
        const prazoTxt = o.prazo_entrega ? `Prazo: ${o.prazo_entrega}` : "Sem prazo definido";
        const matReal = Number(o.valor_materiais_real || 0);
        const pillClass =
          o.status === "Concluida" ? "pill-ok" : o.status === "Atencao_Prazo" ? "pill-warn" : "pill-info";
        return `
          <div class="obra-item">
            <div class="obra-top">
              <strong>${o.titulo}</strong>
              <span class="pill ${pillClass}">${o.status.replace("_", " ")}</span>
            </div>
            <div style="font-size: 0.8rem; color: var(--texto-secundario);">
              Cliente: ${o.cliente_nome || "—"} • ${prazoTxt} • Valor: <strong>${formatBRL(o.valor_total_fechado)}</strong>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width: ${pct}%;"></div>
            </div>
            <div style="font-size: 0.75rem; color: var(--texto-secundario);">
              Progresso: ${pct}% • Perda prevista: ${formatBRL(o.valor_perda_tecnica)} • Mat. consumido (estoque): ${formatBRL(matReal)}
            </div>
          </div>
        `;
      })
      .join("");
  }

  const resumoCompras = document.getElementById("tabela-resumo-compras");
  const completaCompras = document.getElementById("tabela-compras-completa");

  if (!materiais.length) {
    resumoCompras.innerHTML = `<tr><td colspan="3">Nenhuma compra registrada.</td></tr>`;
    completaCompras.innerHTML = `<tr><td colspan="4">Nenhum material cadastrado ainda.</td></tr>`;
  } else {
    resumoCompras.innerHTML = materiais
      .slice(0, 6)
      .map(
        (m) => `
        <tr>
          <td><strong>${m.material_nome}</strong><br><small style="color: var(--texto-secundario);">${m.categoria}</small></td>
          <td>${formatBRL(m.ultimo_valor_pago)}<br><small style="color: var(--texto-secundario);">${m.unidade}</small></td>
          <td>${m.melhor_fornecedor || "—"}</td>
        </tr>
      `
      )
      .join("");

    completaCompras.innerHTML = materiais
      .map(
        (m) => `
        <tr>
          <td><strong>${m.material_nome}</strong> <small style="color: var(--texto-secundario);">(${m.categoria})</small></td>
          <td><strong>${formatBRL(m.ultimo_valor_pago)}</strong> / ${m.unidade}</td>
          <td>${m.ultimo_fornecedor || "—"}</td>
          <td><span class="pill pill-ok">${m.melhor_fornecedor || "—"}</span></td>
        </tr>
      `
      )
      .join("");
  }
}

function addOrcamentoItem(defaults = {}) {
  const container = document.getElementById("itens-orcamento-container");
  const card = document.createElement("div");
  card.className = "item-card";
  card.innerHTML = `
    <div class="form-grid">
      <div class="form-group">
        <label>Categoria</label>
        <select class="item-cat" onchange="recalcularPreviewOrcamento()">
          <option value="Eletrica" ${defaults.categoria === "Eletrica" ? "selected" : ""}>Elétrica</option>
          <option value="Pintura" ${defaults.categoria === "Pintura" ? "selected" : ""}>Pintura</option>
          <option value="Drywall" ${defaults.categoria === "Drywall" ? "selected" : ""}>Drywall</option>
        </select>
      </div>
      <div class="form-group">
        <label>Descrição do Serviço</label>
        <input type="text" class="item-desc" placeholder="Ex.: Pontos de tomada / m² forro" value="${defaults.descricao || ""}" oninput="recalcularPreviewOrcamento()" />
      </div>
      <div class="form-group">
        <label>Qtd</label>
        <input type="number" step="0.1" class="item-qtd" value="${defaults.quantidade ?? 1}" oninput="recalcularPreviewOrcamento()" />
      </div>
      <div class="form-group">
        <label>Unidade</label>
        <input type="text" class="item-un" value="${defaults.unidade || "un"}" oninput="recalcularPreviewOrcamento()" />
      </div>
      <div class="form-group">
        <label>Mão de Obra Unit. (R$)</label>
        <input type="number" step="0.01" class="item-mo" value="${defaults.valor_unitario_mo ?? 95}" oninput="recalcularPreviewOrcamento()" />
      </div>
      <div class="form-group">
        <label>Material Estimado (R$)</label>
        <input type="number" step="0.01" class="item-mat" value="${defaults.custo_material_estimado ?? 0}" oninput="recalcularPreviewOrcamento()" />
      </div>
    </div>
  `;
  container.appendChild(card);
  recalcularPreviewOrcamento();
}

function coletarItensOrcamento() {
  const cards = document.querySelectorAll("#itens-orcamento-container .item-card");
  return Array.from(cards).map((card) => ({
    categoria: card.querySelector(".item-cat").value,
    descricao: card.querySelector(".item-desc").value.trim() || "Serviço técnico",
    quantidade: Number(card.querySelector(".item-qtd").value || 0),
    unidade: card.querySelector(".item-un").value.trim() || "un",
    valor_unitario_mo: Number(card.querySelector(".item-mo").value || 0),
    custo_material_estimado: Number(card.querySelector(".item-mat").value || 0),
  }));
}

function montarTextoWhatsApp(clienteNome, tituloObra, itens, totalFinal, validadeDias) {
  const linhas = itens.map(
    (i) => `• [${i.categoria}] ${i.descricao} (${i.quantidade} ${i.unidade})`
  );
  return (
    `*JF SERVIÇO — Eletricidade, Pintura e Drywall*\n` +
    `_Qualidade, segurança e acabamento perfeito!_\n\n` +
    `Olá, *${clienteNome || "Cliente"}*! Segue a proposta técnica:\n` +
    `Projeto: *${tituloObra || "Serviço Residencial/Comercial"}*\n\n` +
    `*Escopo Previsto:*\n` +
    `${linhas.join("\n")}\n\n` +
    `*Total do Orçamento:* ${formatBRL(totalFinal)}\n` +
    `*Validade:* ${validadeDias} dias\n` +
    `*Responsável:* Fábio — (11) 97603-7641`
  );
}

function recalcularPreviewOrcamento() {
  const cal = {
    valor_hora_base: Number(document.getElementById("cal-hora").value || state.calibragem.valor_hora_base),
    taxa_deslocamento: Number(document.getElementById("cal-deslocamento").value || state.calibragem.taxa_deslocamento),
    margem_lucro_pct: Number(document.getElementById("cal-margem").value || state.calibragem.margem_lucro_pct),
    perda_eletrica_pct: Number(document.getElementById("cal-perda-eletrica").value || state.calibragem.perda_eletrica_pct),
    perda_drywall_pct: Number(document.getElementById("cal-perda-drywall").value || state.calibragem.perda_drywall_pct),
    perda_pintura_pct: Number(document.getElementById("cal-perda-pintura").value || state.calibragem.perda_pintura_pct),
    validade_orcamento_dias: Number(document.getElementById("cal-validade").value || state.calibragem.validade_orcamento_dias),
  };

  const perdasMap = {
    Eletrica: cal.perda_eletrica_pct / 100,
    Drywall: cal.perda_drywall_pct / 100,
    Pintura: cal.perda_pintura_pct / 100,
  };

  const itens = coletarItensOrcamento();
  let totalMo = 0;
  let totalMat = 0;
  let totalPerda = 0;

  itens.forEach((item) => {
    const subMo = item.quantidade * item.valor_unitario_mo;
    const subMat = item.custo_material_estimado;
    const perdaItem = subMat * (perdasMap[item.categoria] ?? 0.05);
    totalMo += subMo;
    totalMat += subMat;
    totalPerda += perdaItem;
  });

  const incluirDesl = document.getElementById("incluir-deslocamento").checked;
  const deslocamento = incluirDesl ? cal.taxa_deslocamento : 0;
  const subtotal = totalMo + totalMat + totalPerda + deslocamento;
  const margem = subtotal * (cal.margem_lucro_pct / 100);
  const totalFinal = subtotal + margem;

  document.getElementById("calc-mo").textContent = formatBRL(totalMo + margem);
  document.getElementById("calc-mat").textContent = formatBRL(totalMat);
  document.getElementById("calc-perda").textContent = formatBRL(totalPerda);
  document.getElementById("calc-desl").textContent = formatBRL(deslocamento);
  document.getElementById("calc-total").textContent = formatBRL(totalFinal);

  const clienteNome = document.getElementById("cli-nome").value.trim();
  const tituloObra = document.getElementById("obra-titulo").value.trim();
  const texto = montarTextoWhatsApp(clienteNome, tituloObra, itens, totalFinal, cal.validade_orcamento_dias);
  document.getElementById("whatsapp-preview").textContent = texto;

  let tel = document.getElementById("cli-telefone").value.replace(/\D/g, "");
  if (tel && !tel.startsWith("55")) tel = `55${tel}`;
  const linkBtn = document.getElementById("btn-abrir-whatsapp");
  if (tel.length >= 12) {
    const url = `https://wa.me/${tel}?text=${encodeURIComponent(texto)}`;
    state.ultimoLinkWhatsApp = url;
    linkBtn.href = url;
    linkBtn.style.pointerEvents = "auto";
    linkBtn.style.opacity = "1";
  } else {
    linkBtn.href = "#";
    linkBtn.style.pointerEvents = "none";
    linkBtn.style.opacity = "0.6";
  }
}

["cli-nome", "cli-telefone", "obra-titulo", "incluir-deslocamento"].forEach((id) => {
  document.getElementById(id).addEventListener("input", recalcularPreviewOrcamento);
  document.getElementById(id).addEventListener("change", recalcularPreviewOrcamento);
});

function atualizarPreviaConsumoEstoque() {
  const sel = document.getElementById("est-cons-item");
  const qtd = Number(document.getElementById("est-cons-qtd").value || 0);
  const custoUnit = Number(sel?.selectedOptions?.[0]?.dataset?.custo || 0);
  const custoObra = qtd * custoUnit;
  document.getElementById("est-previa-custo").textContent = formatBRL(custoObra);
}

function renderEstoque(itens = [], movimentacoes = [], obras = []) {
  state.estoqueItens = itens;
  state.estoqueMovimentacoes = movimentacoes;

  const selItem = document.getElementById("est-cons-item");
  if (selItem) {
    if (!itens.length) {
      selItem.innerHTML = `<option value="">Nenhum item em estoque</option>`;
    } else {
      selItem.innerHTML = itens
        .map(
          (it) =>
            `<option value="${it.id}" data-custo="${it.custo_unitario_medio}">${it.material_nome} — Saldo: ${Number(it.quantidade_atual)} ${it.unidade} (${formatBRL(it.custo_unitario_medio)}/un)</option>`
        )
        .join("");
    }
  }

  const selObra = document.getElementById("est-cons-obra");
  const listaObrasFonte = obras.length ? obras : state.obras;
  if (selObra) {
    if (!listaObrasFonte.length) {
      selObra.innerHTML = `<option value="">Nenhuma obra cadastrada</option>`;
    } else {
      selObra.innerHTML = listaObrasFonte
        .map(
          (o) =>
            `<option value="${o.id}">${o.titulo}${o.cliente_nome ? ` (${o.cliente_nome})` : ""}</option>`
        )
        .join("");
    }
  }

  const tbodySaldo = document.getElementById("tabela-estoque-saldo");
  if (!itens.length) {
    tbodySaldo.innerHTML = `<tr><td colspan="4">Nenhum item no estoque.</td></tr>`;
  } else {
    tbodySaldo.innerHTML = itens
      .map((it) => {
        const saldo = Number(it.quantidade_atual || 0);
        const custoMed = Number(it.custo_unitario_medio || 0);
        const totalEst = saldo * custoMed;
        return `
          <tr>
            <td><strong>${it.material_nome}</strong><br><small style="color: var(--texto-secundario);">${it.categoria}</small></td>
            <td><strong>${saldo}</strong> ${it.unidade}</td>
            <td>${formatBRL(custoMed)}</td>
            <td><strong>${formatBRL(totalEst)}</strong></td>
          </tr>
        `;
      })
      .join("");
  }

  const tbodyMov = document.getElementById("tabela-estoque-mov");
  if (!movimentacoes.length) {
    tbodyMov.innerHTML = `<tr><td colspan="4">Nenhuma movimentação registrada.</td></tr>`;
  } else {
    tbodyMov.innerHTML = movimentacoes
      .map((m) => {
        const ehConsumo = m.tipo === "CONSUMO_OBRA";
        const badge = ehConsumo
          ? `<span class="pill pill-warn">Baixa Obra</span>`
          : `<span class="pill pill-ok">Entrada</span>`;
        const obraInfo = m.obra_titulo
          ? `${m.obra_titulo}${m.cliente_nome ? ` — ${m.cliente_nome}` : ""}`
          : "Estoque geral";
        return `
          <tr>
            <td>${badge}<br><strong>${m.material_nome}</strong></td>
            <td>${obraInfo}${m.observacao ? `<br><small style="color: var(--texto-secundario);">${m.observacao}</small>` : ""}</td>
            <td>${Number(m.quantidade)} ${m.unidade || ""}</td>
            <td><strong>${formatBRL(m.custo_total)}</strong></td>
          </tr>
        `;
      })
      .join("");
  }

  atualizarPreviaConsumoEstoque();
}

async function carregarEstoque() {
  try {
    const res = await fetch("/api/estoque");
    if (!res.ok) return;
    const data = await res.json();
    renderEstoque(data.itens || [], data.movimentacoes || [], data.obras || []);
  } catch (err) {
    console.warn("Erro ao carregar estoque:", err.message);
  }
}

document.getElementById("est-cons-item").addEventListener("change", atualizarPreviaConsumoEstoque);
document.getElementById("est-cons-qtd").addEventListener("input", atualizarPreviaConsumoEstoque);

document.getElementById("form-estoque-entrada").addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    material_nome: document.getElementById("est-ent-material").value.trim(),
    categoria: document.getElementById("est-ent-categoria").value,
    unidade: document.getElementById("est-ent-unidade").value.trim() || "un",
    quantidade: Number(document.getElementById("est-ent-qtd").value),
    custo_unitario: Number(document.getElementById("est-ent-custo").value),
    observacao: document.getElementById("est-ent-obs").value.trim() || null,
  };

  try {
    const res = await fetch("/api/estoque/entrada", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "Erro ao dar entrada no estoque.");
    e.target.reset();
    document.getElementById("est-ent-unidade").value = "un";
    document.getElementById("est-ent-qtd").value = 1;
    showToast("Entrada registrada no estoque!");
    await carregarEstoque();
  } catch (err) {
    showToast(err.message || "Erro ao registrar entrada.");
  }
});

document.getElementById("form-estoque-consumo").addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    estoque_item_id: document.getElementById("est-cons-item").value,
    obra_id: document.getElementById("est-cons-obra").value,
    quantidade: Number(document.getElementById("est-cons-qtd").value),
    observacao: document.getElementById("est-cons-obs").value.trim() || null,
  };

  try {
    const res = await fetch("/api/estoque/consumir", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "Erro ao vincular consumo à obra.");
    showToast(`Baixa feita! Custo atrelado à obra: ${formatBRL(data.custo_atrelado_obra)}`);
    await carregarEstoque();
    await carregarDashboard();
  } catch (err) {
    showToast(err.message || "Erro ao consumir estoque.");
  }
});

function copiarMensagemWhatsApp() {
  const texto = document.getElementById("whatsapp-preview").textContent;
  navigator.clipboard.writeText(texto).then(() => showToast("Mensagem copiada para a área de transferência."));
}

document.getElementById("form-orcamento").addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    cliente_nome: document.getElementById("cli-nome").value.trim(),
    cliente_telefone: document.getElementById("cli-telefone").value.trim(),
    cliente_endereco: document.getElementById("cli-endereco").value.trim(),
    titulo_obra: document.getElementById("obra-titulo").value.trim(),
    prazo_entrega: document.getElementById("obra-prazo").value || null,
    incluir_deslocamento: document.getElementById("incluir-deslocamento").checked,
    itens: coletarItensOrcamento(),
  };

  try {
    const res = await fetch("/api/orcamentos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Falha ao salvar orçamento.");
    const data = await res.json();
    if (data.whatsapp_link) {
      state.ultimoLinkWhatsApp = data.whatsapp_link;
      const linkBtn = document.getElementById("btn-abrir-whatsapp");
      linkBtn.href = data.whatsapp_link;
      linkBtn.style.pointerEvents = "auto";
      linkBtn.style.opacity = "1";
    }
    if (data.whatsapp_texto) {
      document.getElementById("whatsapp-preview").textContent = data.whatsapp_texto;
    }
    showToast("Orçamento salvo e mensagem de WhatsApp pronta!");
    await carregarDashboard();
  } catch (err) {
    showToast("Erro ao salvar no servidor. Verifique a conexão com o banco.");
  }
});

document.getElementById("form-compra").addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    fornecedor_nome: document.getElementById("comp-fornecedor").value.trim(),
    fornecedor_whatsapp: document.getElementById("comp-forn-zap").value.trim() || null,
    material_nome: document.getElementById("comp-material").value.trim(),
    categoria: document.getElementById("comp-categoria").value,
    unidade: document.getElementById("comp-unidade").value.trim(),
    quantidade: Number(document.getElementById("comp-qtd").value),
    valor_unitario: Number(document.getElementById("comp-valor").value),
    data_compra: document.getElementById("comp-data").value || null,
  };

  try {
    const res = await fetch("/api/compras", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Erro ao salvar compra.");
    e.target.reset();
    document.getElementById("comp-qtd").value = 1;
    showToast("Compra registrada e comparativo atualizado!");
    await carregarDashboard();
  } catch (err) {
    showToast("Erro ao registrar compra.");
  }
});

document.getElementById("form-calibragem").addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    valor_hora_base: Number(document.getElementById("cal-hora").value),
    taxa_deslocamento: Number(document.getElementById("cal-deslocamento").value),
    margem_lucro_pct: Number(document.getElementById("cal-margem").value),
    perda_eletrica_pct: Number(document.getElementById("cal-perda-eletrica").value),
    perda_drywall_pct: Number(document.getElementById("cal-perda-drywall").value),
    perda_pintura_pct: Number(document.getElementById("cal-perda-pintura").value),
    validade_orcamento_dias: Number(document.getElementById("cal-validade").value),
  };

  try {
    const res = await fetch("/api/calibragem", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Erro ao atualizar calibragem.");
    state.calibragem = payload;
    showToast("Calibragem salva no Neon!");
    recalcularPreviewOrcamento();
  } catch (err) {
    showToast("Erro ao salvar calibragem.");
  }
});

async function carregarDashboard() {
  try {
    const res = await fetch("/api/dashboard");
    if (!res.ok) return;
    const data = await res.json();
    if (data.calibragem) state.calibragem = data.calibragem;
    state.servicos = data.servicos || [];
    state.materiais = data.materiais || [];
    state.obras = data.obras || [];
    preencherCalibragemForm();
    renderDashboard();
    renderEstoque(state.estoqueItens, state.estoqueMovimentacoes, state.obras);
  } catch (err) {
    console.warn("Modo inicial/offline:", err.message);
  }
}

// Suporte a instalação PWA
let deferredPrompt;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPrompt = e;
  const btnInstall = document.getElementById("btn-install-pwa");
  btnInstall.style.display = "inline-flex";
  btnInstall.addEventListener("click", async () => {
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    btnInstall.style.display = "none";
  });
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/service-worker.js").catch(() => {});
  });
}

// Inicialização
addOrcamentoItem({
  categoria: "Eletrica",
  descricao: "Pontos de tomada/iluminação",
  quantidade: 6,
  unidade: "ponto",
  valor_unitario_mo: 95,
  custo_material_estimado: 240,
});
preencherCalibragemForm();
renderDashboard();
renderEstoque([], [], []);
carregarDashboard();
carregarEstoque();