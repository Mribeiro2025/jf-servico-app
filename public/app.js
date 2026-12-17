const state = {
  token: localStorage.getItem("jf_token") || null,
  categorias: ["Eletrica", "Pintura", "Drywall", "Geral"],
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
  clientes: [],
  fornecedores: [],
  materiais: [],
  obras: [],
  obraSelecionadaId: null,
  estoqueItens: [],
  estoqueMovimentacoes: [],
  financeiroResumo: null,
  financeiroLancamentos: [],
  financeiroObras: [],
};

function toNum(valor, fallback = 0) {
  const n = Number(valor);
  return Number.isFinite(n) ? n : fallback;
}

function escapeHTML(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatBRL(valor) {
  return toNum(valor, 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function formatarDataBR(isoStr) {
  if (!isoStr) return "—";
  const limpa = String(isoStr).slice(0, 10);
  const partes = limpa.split("-");
  if (partes.length !== 3) return isoStr;
  return `${partes[2]}/${partes[1]}/${partes[0]}`;
}

function showToast(msg, isError = false) {
  const toast = document.getElementById("toast");
  if (!toast) return;
  toast.textContent = msg;
  toast.className = isError ? "toast show error" : "toast show";
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => {
    toast.className = "toast";
  }, 3200);
}

async function apiFetch(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (state.token && !headers.Authorization) {
    headers.Authorization = `Bearer ${state.token}`;
  }
  return fetch(url, { ...options, headers });
}

// --- NAVEGAÇÃO ENTRE SEÇÕES ---
function switchTab(tabName) {
  const alvo = tabName || "dashboard";
  document.querySelectorAll(".section").forEach((sec) => {
    sec.classList.toggle("active", sec.id === `tab-${alvo}`);
  });

  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === alvo);
  });

  if (alvo === "dashboard") carregarDashboard();
  if (alvo === "obras") carregarObraDetalhe(state.obraSelecionadaId);
  if (alvo === "estoque") carregarEstoque();
  if (alvo === "financeiro") carregarFinanceiro();
  if (alvo === "cadastros") carregarCadastros();
}

document.querySelectorAll(".nav-btn").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

// --- CATEGORIAS ---
const categoriaSelectIds = [
  "ativCategoria",
  "compCategoria",
  "estEntCategoria",
  "finCategoria",
  "srvCategoria",
  "fornCategoria",
];

function opcoesCategoriasHTML(selected = "") {
  return (state.categorias || [])
    .map(
      (c) =>
        `<option value="${escapeHTML(c)}" ${c === selected ? "selected" : ""}>${escapeHTML(c)}</option>`
    )
    .join("");
}

function atualizarSelectsCategorias() {
  categoriaSelectIds.forEach((id) => {
    const sel = document.getElementById(id);
    if (!sel) return;
    const atual = sel.value && state.categorias.includes(sel.value) ? sel.value : state.categorias[0] || "Geral";
    sel.innerHTML = opcoesCategoriasHTML(atual);
  });

  document.querySelectorAll("#orcItensContainer .item-cat").forEach((sel) => {
    const atual = sel.value && state.categorias.includes(sel.value) ? sel.value : state.categorias[0] || "Eletrica";
    sel.innerHTML = opcoesCategoriasHTML(atual);
  });
}

// --- DASHBOARD ---
function renderDashboard() {
  const obras = state.obras || [];
  const materiais = state.materiais || [];
  const servicos = state.servicos || [];

  const totalObras = obras.length;
  const valorTotal = obras.reduce((acc, o) => acc + toNum(o.valor_total_fechado, 0), 0);

  if (document.getElementById("dashTotalObras")) {
    document.getElementById("dashTotalObras").textContent = String(totalObras);
  }
  if (document.getElementById("dashValorObras")) {
    document.getElementById("dashValorObras").textContent = formatBRL(valorTotal);
  }
  if (document.getElementById("dashTotalServicos")) {
    document.getElementById("dashTotalServicos").textContent = String(servicos.length);
  }

  const filtroStatus = document.getElementById("dashFiltroStatus")?.value || "";
  const filtroMes = document.getElementById("dashFiltroMes")?.value || "";

  const obrasFiltradas = obras.filter((o) => {
    const matchStatus = !filtroStatus || o.status === filtroStatus;
    const criadoEm = String(o.criado_em || o.data_inicio || "").slice(0, 7);
    const matchMes = !filtroMes || criadoEm === filtroMes;
    return matchStatus && matchMes;
  });

  const tbodyObras = document.getElementById("dashObrasBody");
  if (tbodyObras) {
    if (!obrasFiltradas.length) {
      tbodyObras.innerHTML = `<tr><td colspan="7" class="muted">Nenhuma obra encontrada.</td></tr>`;
    } else {
      tbodyObras.innerHTML = obrasFiltradas
        .map((o) => {
          const pct = Math.min(100, Math.max(0, toNum(o.progresso_pct, 0)));
          const badgeClass =
            o.status === "Concluida" ? "badge-ok" : o.status === "Em_Andamento" ? "badge-warn" : "badge-err";
          return `
            <tr>
              <td><strong>${escapeHTML(o.titulo)}</strong></td>
              <td>${escapeHTML(o.cliente_nome || "—")}</td>
              <td><span class="badge ${badgeClass}">${escapeHTML((o.status || "").replace("_", " "))}</span></td>
              <td style="min-width: 110px;">
                <div>${pct}%</div>
                <div class="progress-bar"><div class="progress-fill" style="width: ${pct}%;"></div></div>
              </td>
              <td>${formatarDataBR(o.prazo_entrega)}</td>
              <td><strong>${formatBRL(o.valor_total_fechado)}</strong></td>
              <td>
                <button type="button" class="btn-secondary btn-sm" onclick="irParaObra('${escapeHTML(o.id)}')">Abrir</button>
              </td>
            </tr>
          `;
        })
        .join("");
    }
  }

  const tbodyMat = document.getElementById("dashMateriaisBody");
  if (tbodyMat) {
    if (!materiais.length) {
      tbodyMat.innerHTML = `<tr><td colspan="5" class="muted">Nenhum material cadastrado.</td></tr>`;
    } else {
      tbodyMat.innerHTML = materiais
        .map((m) => {
          const custoMedio = m.custo_medio ?? m.custo_unitario_medio ?? 0;
          const ultimoPreco = m.ultimo_preco ?? m.ultimo_valor_pago ?? custoMedio;
          return `
            <tr>
              <td><strong>${escapeHTML(m.material_nome)}</strong></td>
              <td>${escapeHTML(m.categoria || "Geral")}</td>
              <td>${escapeHTML(m.unidade || "un")}</td>
              <td>${formatBRL(custoMedio)}</td>
              <td><strong>${formatBRL(ultimoPreco)}</strong></td>
            </tr>
          `;
        })
        .join("");
    }
  }

  atualizarSeletorObras();
}

function irParaObra(obraId) {
  state.obraSelecionadaId = obraId;
  switchTab("obras");
}

// --- ORÇAMENTOS ---
function opcoesServicosHTML(selectedId = "") {
  const opts = (state.servicos || [])
    .map(
      (s) =>
        `<option value="${escapeHTML(s.id)}" ${String(s.id) === String(selectedId) ? "selected" : ""}>[${escapeHTML(s.categoria)}] ${escapeHTML(s.nome)} (${formatBRL(s.preco_mao_obra)}/${escapeHTML(s.unidade)})</option>`
    )
    .join("");
  return `<option value="">-- Selecionar serviço pré-validado --</option>${opts}`;
}

function atualizarSelectsServicos() {
  document.querySelectorAll("#orcItensContainer .item-srv").forEach((sel) => {
    const atual = sel.value;
    sel.innerHTML = opcoesServicosHTML(atual);
  });
}

function aplicarServicoNoItem(selectEl) {
  const card = selectEl.closest(".item-box");
  if (!card) return;
  const srv = (state.servicos || []).find((s) => String(s.id) === String(selectEl.value));
  if (!srv) return;
  if (!state.categorias.includes(srv.categoria)) {
    state.categorias.push(srv.categoria);
    atualizarSelectsCategorias();
  }
  card.querySelector(".item-cat").value = srv.categoria;
  card.querySelector(".item-desc").value = srv.descricao_padrao || srv.nome;
  card.querySelector(".item-un").value = srv.unidade || "un";
  card.querySelector(".item-mo").value = toNum(srv.preco_mao_obra, state.calibragem.valor_hora_base);
  card.querySelector(".item-adic").value = toNum(srv.adicional_padrao, 0);
  if (srv.observacao_padrao) {
    card.querySelector(".item-obs").value = srv.observacao_padrao;
  }
}

function addOrcamentoItem(defaults = {}) {
  const container = document.getElementById("orcItensContainer");
  if (!container) return;
  const idx = container.children.length + 1;
  const box = document.createElement("div");
  box.className = "item-box";
  box.innerHTML = `
    <div class="flex-between" style="margin-bottom: 8px;">
      <strong>Item #${idx}</strong>
      <button type="button" class="btn-secondary btn-sm" onclick="removerItemOrcamento(this)">Remover</button>
    </div>
    <div class="form-row">
      <div class="form-group">
        <label>Serviço Pré-Validado</label>
        <select class="item-srv" onchange="aplicarServicoNoItem(this)">
          ${opcoesServicosHTML(defaults.servico_id || "")}
        </select>
      </div>
      <div class="form-group">
        <label>Categoria</label>
        <select class="item-cat">${opcoesCategoriasHTML(defaults.categoria || "Eletrica")}</select>
      </div>
    </div>
    <div class="form-row">
      <div class="form-group">
        <label>Descrição *</label>
        <input type="text" class="item-desc" value="${escapeHTML(defaults.descricao || "")}" placeholder="Ex.: Pontos de tomada" required />
      </div>
      <div class="form-group">
        <label>Qtd *</label>
        <input type="number" step="0.01" min="0.01" class="item-qtd" value="${toNum(defaults.quantidade ?? 1, 1)}" required />
      </div>
      <div class="form-group">
        <label>Unidade</label>
        <input type="text" class="item-un" value="${escapeHTML(defaults.unidade || "un")}" />
      </div>
    </div>
    <div class="form-row">
      <div class="form-group">
        <label>Mão de Obra Unit. (R$)</label>
        <input type="number" step="0.01" min="0" class="item-mo" value="${toNum(defaults.valor_unitario_mo ?? state.calibragem.valor_hora_base, 95)}" />
      </div>
      <div class="form-group">
        <label>Adicional (R$)</label>
        <input type="number" step="0.01" min="0" class="item-adic" value="${toNum(defaults.adicional_valor ?? 0, 0)}" />
      </div>
      <div class="form-group">
        <label>Material Estimado (R$)</label>
        <input type="number" step="0.01" min="0" class="item-mat" value="${toNum(defaults.custo_material_estimado ?? 0, 0)}" />
      </div>
    </div>
    <div class="form-group" style="margin-bottom: 0;">
      <label>Observação do Item</label>
      <input type="text" class="item-obs" value="${escapeHTML(defaults.observacao || "")}" placeholder="Detalhes técnicos..." />
    </div>
  `;
  container.appendChild(box);
}

function removerItemOrcamento(btn) {
  const container = document.getElementById("orcItensContainer");
  if (!container) return;
  if (container.children.length <= 1) {
    showToast("Mantenha pelo menos 1 item no orçamento.", true);
    return;
  }
  btn.closest(".item-box")?.remove();
}

function coletarItensOrcamento() {
  return Array.from(document.querySelectorAll("#orcItensContainer .item-box")).map((box) => ({
    categoria: box.querySelector(".item-cat").value,
    descricao: box.querySelector(".item-desc").value.trim(),
    quantidade: Math.max(0.01, toNum(box.querySelector(".item-qtd").value, 1)),
    unidade: box.querySelector(".item-un").value.trim() || "un",
    valor_unitario_mo: Math.max(0, toNum(box.querySelector(".item-mo").value, 0)),
    adicional_valor: Math.max(0, toNum(box.querySelector(".item-adic").value, 0)),
    custo_material_estimado: Math.max(0, toNum(box.querySelector(".item-mat").value, 0)),
    observacao: box.querySelector(".item-obs").value.trim(),
  }));
}

document.getElementById("btnAddItemOrcamento")?.addEventListener("click", () => addOrcamentoItem());

document.getElementById("orcClienteSelect")?.addEventListener("change", function () {
  const cli = (state.clientes || []).find((c) => String(c.id) === String(this.value));
  if (!cli) return;
  document.getElementById("orcClienteNome").value = cli.nome || "";
  document.getElementById("orcClienteTelefone").value = cli.telefone || "";
  document.getElementById("orcClienteEndereco").value = cli.endereco || "";
});

document.getElementById("formOrcamento")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    cliente_nome: document.getElementById("orcClienteNome").value.trim(),
    cliente_telefone: document.getElementById("orcClienteTelefone").value.trim(),
    cliente_endereco: document.getElementById("orcClienteEndereco").value.trim(),
    titulo_obra: document.getElementById("orcTituloObra").value.trim(),
    data_inicio_previsto: document.getElementById("orcDataInicio").value || null,
    prazo_entrega: document.getElementById("orcPrazoEntrega").value || null,
    incluir_deslocamento: Boolean(document.getElementById("orcIncluirDeslocamento").checked),
    observacoes_gerais: document.getElementById("orcObservacoes").value.trim(),
    itens: coletarItensOrcamento(),
  };

  try {
    const res = await apiFetch("/api/orcamentos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "Falha ao salvar orçamento.");

    const resumo = data.resumo || data;
    document.getElementById("orcResultadoVazio").style.display = "none";
    document.getElementById("orcResultadoBox").style.display = "block";
    document.getElementById("resObraId").textContent = data.obra_id || resumo.obra_id || "—";
    document.getElementById("resMaoObra").textContent = formatBRL(resumo.valor_mao_obra);
    document.getElementById("resMateriais").textContent = formatBRL(resumo.valor_materiais_previsto);
    document.getElementById("resPerda").textContent = formatBRL(resumo.valor_perda_tecnica);
    document.getElementById("resDesloc").textContent = formatBRL(resumo.valor_deslocamento);
    document.getElementById("resTotal").textContent = formatBRL(resumo.valor_total_fechado);
    document.getElementById("resWhatsappTexto").textContent = data.whatsapp_texto || "";

    const linkEl = document.getElementById("resWhatsappLink");
    if (data.whatsapp_link) {
      linkEl.href = data.whatsapp_link;
      linkEl.style.pointerEvents = "auto";
      linkEl.style.opacity = "1";
    } else {
      linkEl.href = "#";
      linkEl.style.pointerEvents = "none";
      linkEl.style.opacity = "0.6";
    }

    if (data.obra_id) state.obraSelecionadaId = data.obra_id;
    showToast("Orçamento gerado com sucesso!");
    await carregarDashboard();
  } catch (err) {
    showToast(err.message || "Erro ao gerar orçamento.", true);
  }
});

document.getElementById("btnCopiarWhatsapp")?.addEventListener("click", () => {
  const txt = document.getElementById("resWhatsappTexto")?.textContent || "";
  navigator.clipboard?.writeText(txt).then(() => showToast("Mensagem copiada!"));
});

// --- OBRAS & CHECKLIST ---
function atualizarSeletorObras() {
  const obras = state.obras || [];
  const seletores = ["obraSeletor", "estConsObra", "finObraId", "estFiltroObra"];

  seletores.forEach((id) => {
    const sel = document.getElementById(id);
    if (!sel) return;
    const prev = sel.value || state.obraSelecionadaId || "";
    const prefix =
      id === "estFiltroObra"
        ? `<option value="">Todas as obras</option>`
        : `<option value="">-- Selecione uma obra --</option>`;
    sel.innerHTML =
      prefix +
      obras
        .map(
          (o) =>
            `<option value="${escapeHTML(o.id)}" ${String(o.id) === String(prev) ? "selected" : ""}>${escapeHTML(o.titulo)}${o.cliente_nome ? ` (${escapeHTML(o.cliente_nome)})` : ""}</option>`
        )
        .join("");
    if (id === "obraSeletor" && state.obraSelecionadaId) {
      sel.value = state.obraSelecionadaId;
    }
  });
}

async function carregarObraDetalhe(obraId) {
  atualizarSeletorObras();
  const alvoId = obraId || document.getElementById("obraSeletor")?.value || "";
  const vazioEl = document.getElementById("obraDetalheVazio");
  const boxEl = document.getElementById("obraDetalheBox");

  if (!alvoId) {
    if (vazioEl) vazioEl.style.display = "block";
    if (boxEl) boxEl.style.display = "none";
    return;
  }

  state.obraSelecionadaId = alvoId;
  if (document.getElementById("obraSeletor")) {
    document.getElementById("obraSeletor").value = alvoId;
  }

  try {
    const res = await apiFetch(`/api/obras/${encodeURIComponent(alvoId)}`);
    if (!res.ok) throw new Error("Erro ao carregar obra.");
    const data = await res.json();
    const obra = data.obra;
    if (!obra) return;

    if (vazioEl) vazioEl.style.display = "none";
    if (boxEl) boxEl.style.display = "block";

    document.getElementById("obraTitulo").textContent = obra.titulo;
    document.getElementById("obraSubinfo").textContent =
      `Cliente: ${obra.cliente_nome || "—"} • Tel: ${obra.cliente_telefone || "—"} • Total: ${formatBRL(obra.valor_total_fechado)} • Prazo: ${formatarDataBR(obra.prazo_entrega)}`;

    const badge = document.getElementById("obraStatusBadge");
    badge.textContent = (obra.status || "").replace("_", " ");
    badge.className =
      obra.status === "Concluida" ? "badge badge-ok" : obra.status === "Em_Andamento" ? "badge badge-warn" : "badge badge-err";

    document.getElementById("btnIniciarObra").style.display = obra.status === "Orcamento" ? "inline-block" : "none";

    const pct = Math.min(100, Math.max(0, toNum(obra.progresso_pct, 0)));
    document.getElementById("obraProgressoPct").textContent = `${pct}%`;
    document.getElementById("obraProgressoBar").style.width = `${pct}%`;

    const atividades = data.atividades || [];
    const tbodyAtiv = document.getElementById("obraAtividadesBody");
    tbodyAtiv.innerHTML = atividades.length
      ? atividades
          .map((a) => {
            const adic = toNum(a.valor_adicional, 0);
            return `
              <tr>
                <td><input type="checkbox" ${a.concluida ? "checked" : ""} onchange="alternarAtividade('${escapeHTML(a.id)}', this.checked)" /></td>
                <td><strong>[${escapeHTML(a.categoria)}]</strong> ${escapeHTML(a.descricao)}</td>
                <td>${adic > 0 ? `${formatBRL(adic)}${a.somar_no_total ? " (+total)" : ""}` : "—"}</td>
                <td><span class="badge ${a.concluida ? "badge-ok" : "badge-warn"}">${a.concluida ? "Feita" : "Pendente"}</span></td>
              </tr>
            `;
          })
          .join("")
      : `<tr><td colspan="4" class="muted">Nenhuma atividade cadastrada.</td></tr>`;

    const consumos = data.consumos || [];
    const tbodyCons = document.getElementById("obraConsumosBody");
    tbodyCons.innerHTML = consumos.length
      ? consumos
          .map(
            (c) => `
            <tr>
              <td><strong>${escapeHTML(c.material_nome)}</strong></td>
              <td>${toNum(c.quantidade, 0)} ${escapeHTML(c.unidade || "un")}</td>
              <td><strong>${formatBRL(c.custo_total)}</strong></td>
              <td>${escapeHTML(c.observacao || "—")}</td>
            </tr>
          `
          )
          .join("")
      : `<tr><td colspan="4" class="muted">Nenhum consumo registrado na obra.</td></tr>`;
  } catch (err) {
    showToast(err.message || "Erro ao carregar detalhes da obra.", true);
  }
}

document.getElementById("obraSeletor")?.addEventListener("change", (e) => {
  carregarObraDetalhe(e.target.value);
});

document.getElementById("btnIniciarObra")?.addEventListener("click", async () => {
  if (!state.obraSelecionadaId) return;
  try {
    const res = await apiFetch(`/api/obras/${encodeURIComponent(state.obraSelecionadaId)}/iniciar`, {
      method: "POST",
    });
    if (!res.ok) throw new Error("Erro ao iniciar obra.");
    showToast("Obra iniciada!");
    await carregarObraDetalhe(state.obraSelecionadaId);
    await carregarDashboard();
  } catch (err) {
    showToast(err.message || "Erro ao iniciar obra.", true);
  }
});

async function alternarAtividade(atividadeId, concluida) {
  if (!state.obraSelecionadaId) return;
  try {
    const res = await apiFetch(
      `/api/obras/${encodeURIComponent(state.obraSelecionadaId)}/atividades/${encodeURIComponent(atividadeId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ concluida }),
      }
    );
    if (!res.ok) throw new Error("Erro ao atualizar atividade.");
    await carregarObraDetalhe(state.obraSelecionadaId);
    await carregarDashboard();
  } catch (err) {
    showToast(err.message || "Erro ao atualizar atividade.", true);
  }
}

document.getElementById("formAddAtividade")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!state.obraSelecionadaId) {
    showToast("Selecione uma obra primeiro.", true);
    return;
  }
  const payload = {
    categoria: document.getElementById("ativCategoria").value,
    descricao: document.getElementById("ativDescricao").value.trim(),
    valor_adicional: Math.max(0, toNum(document.getElementById("ativValorAdicional").value, 0)),
    somar_no_total: Boolean(document.getElementById("ativSomarNoTotal").checked),
  };

  try {
    const res = await apiFetch(`/api/obras/${encodeURIComponent(state.obraSelecionadaId)}/atividades`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "Erro ao adicionar atividade.");
    e.target.reset();
    showToast("Atividade adicionada!");
    await carregarObraDetalhe(state.obraSelecionadaId);
    await carregarDashboard();
  } catch (err) {
    showToast(err.message || "Erro ao adicionar atividade.", true);
  }
});

// --- COMPRAS ---
document.getElementById("formCompra")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    fornecedor_nome: document.getElementById("compFornecedorNome").value.trim(),
    fornecedor_whatsapp: document.getElementById("compFornecedorZap").value.trim() || null,
    material_nome: document.getElementById("compMaterialNome").value.trim(),
    categoria: document.getElementById("compCategoria").value,
    unidade: document.getElementById("compUnidade").value.trim() || "un",
    quantidade: Math.max(0.01, toNum(document.getElementById("compQuantidade").value, 1)),
    valor_unitario: Math.max(0, toNum(document.getElementById("compValorUnitario").value, 0)),
    data_compra: document.getElementById("compData").value || null,
    nota_observacao: document.getElementById("compObservacao").value.trim() || null,
    adicionar_estoque: Boolean(document.getElementById("compAdicionarEstoque").checked),
  };

  try {
    const res = await apiFetch("/api/compras", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "Erro ao salvar compra.");
    e.target.reset();
    document.getElementById("compUnidade").value = "un";
    document.getElementById("compAdicionarEstoque").checked = true;
    showToast(data.mensagem || "Compra registrada!");
    await carregarDashboard();
    await carregarEstoque();
  } catch (err) {
    showToast(err.message || "Erro ao registrar compra.", true);
  }
});

// --- ESTOQUE ---
function renderEstoque(itens = [], movimentacoes = []) {
  state.estoqueItens = itens;
  state.estoqueMovimentacoes = movimentacoes;

  const selItem = document.getElementById("estConsItem");
  if (selItem) {
    selItem.innerHTML = itens.length
      ? itens
          .map(
            (it) =>
              `<option value="${escapeHTML(it.id)}">${escapeHTML(it.material_nome)} — Saldo: ${toNum(it.quantidade_atual, 0)} ${escapeHTML(it.unidade || "un")}</option>`
          )
          .join("")
      : `<option value="">Nenhum item em estoque</option>`;
  }

  atualizarSeletorObras();

  const tbodyItens = document.getElementById("estoqueItensBody");
  if (tbodyItens) {
    tbodyItens.innerHTML = itens.length
      ? itens
          .map(
            (it) => `
            <tr>
              <td><strong>${escapeHTML(it.material_nome)}</strong></td>
              <td>${escapeHTML(it.categoria || "Geral")}</td>
              <td><strong>${toNum(it.quantidade_atual, 0)}</strong></td>
              <td>${escapeHTML(it.unidade || "un")}</td>
              <td>${formatBRL(it.custo_unitario_medio)}</td>
            </tr>
          `
          )
          .join("")
      : `<tr><td colspan="5" class="muted">Nenhum item em estoque.</td></tr>`;
  }

  const filtroObra = document.getElementById("estFiltroObra")?.value || "";
  const movsFiltradas = movimentacoes.filter((m) => !filtroObra || String(m.obra_id) === String(filtroObra));

  const tbodyMovs = document.getElementById("estoqueMovsBody");
  if (tbodyMovs) {
    tbodyMovs.innerHTML = movsFiltradas.length
      ? movsFiltradas
          .map((m) => {
            const isConsumo = m.tipo === "CONSUMO_OBRA";
            return `
              <tr>
                <td><span class="badge ${isConsumo ? "badge-warn" : "badge-ok"}">${isConsumo ? "Baixa Obra" : "Entrada"}</span></td>
                <td><strong>${escapeHTML(m.material_nome)}</strong></td>
                <td>${toNum(m.quantidade, 0)}</td>
                <td><strong>${formatBRL(m.custo_total)}</strong></td>
                <td>${escapeHTML(m.obra_titulo || "Estoque geral")}</td>
                <td>${escapeHTML(m.observacao || "—")}</td>
              </tr>
            `;
          })
          .join("")
      : `<tr><td colspan="6" class="muted">Nenhuma movimentação encontrada.</td></tr>`;
  }
}

async function carregarEstoque() {
  try {
    const res = await apiFetch("/api/estoque");
    if (!res.ok) return;
    const data = await res.json();
    renderEstoque(data.itens || [], data.movimentacoes || []);
  } catch (err) {
    showToast("Erro ao carregar estoque.", true);
  }
}

document.getElementById("estFiltroObra")?.addEventListener("change", () => {
  renderEstoque(state.estoqueItens, state.estoqueMovimentacoes);
});

document.getElementById("formEstoqueEntrada")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    material_nome: document.getElementById("estEntNome").value.trim(),
    categoria: document.getElementById("estEntCategoria").value,
    unidade: document.getElementById("estEntUnidade").value.trim() || "un",
    quantidade: Math.max(0.01, toNum(document.getElementById("estEntQtd").value, 1)),
    custo_unitario: Math.max(0, toNum(document.getElementById("estEntCusto").value, 0)),
    observacao: document.getElementById("estEntObs").value.trim() || null,
  };
  try {
    const res = await apiFetch("/api/estoque/entrada", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "Erro na entrada.");
    e.target.reset();
    document.getElementById("estEntUnidade").value = "un";
    showToast("Entrada registrada no estoque!");
    await carregarEstoque();
  } catch (err) {
    showToast(err.message || "Erro ao registrar entrada.", true);
  }
});

document.getElementById("formEstoqueConsumo")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    estoque_item_id: document.getElementById("estConsItem").value,
    obra_id: document.getElementById("estConsObra").value,
    quantidade: Math.max(0.01, toNum(document.getElementById("estConsQtd").value, 1)),
    observacao: document.getElementById("estConsObs").value.trim() || null,
  };
  try {
    const res = await apiFetch("/api/estoque/consumir", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "Erro ao consumir item.");
    e.target.reset();
    showToast("Consumo lançado na obra!");
    await carregarEstoque();
    await carregarDashboard();
  } catch (err) {
    showToast(err.message || "Erro ao consumir item.", true);
  }
});

// --- FINANCEIRO ---
function renderFinanceiro() {
  const res = state.financeiroResumo || {};
  if (document.getElementById("finReceitaPrevista")) {
    document.getElementById("finReceitaPrevista").textContent = formatBRL(res.receita_prevista);
  }
  if (document.getElementById("finTotalRecebido")) {
    document.getElementById("finTotalRecebido").textContent = formatBRL(res.total_recebido);
  }
  if (document.getElementById("finAReceber")) {
    document.getElementById("finAReceber").textContent = formatBRL(res.a_receber);
  }
  if (document.getElementById("finCustosTotais")) {
    document.getElementById("finCustosTotais").textContent = formatBRL(res.custos_reais_totais);
  }
  if (document.getElementById("finLucroReal")) {
    document.getElementById("finLucroReal").textContent = formatBRL(res.lucro_real);
  }

  atualizarSeletorObras();

  const filtroMes = document.getElementById("finFiltroMes")?.value || "";
  const filtroPrazo = document.getElementById("finFiltroPrazo")?.value || "";
  const filtroRent = document.getElementById("finFiltroRentabilidade")?.value || "";
  const hojeIso = new Date().toISOString().slice(0, 10);

  const obrasFin = (state.financeiroObras || []).filter((o) => {
    const mesObra = String(o.criado_em || o.data_inicio || "").slice(0, 7);
    if (filtroMes && mesObra !== filtroMes) return false;

    const vencida = Boolean(o.prazo_entrega) && String(o.prazo_entrega).slice(0, 10) < hojeIso && o.status !== "Concluida";
    if (filtroPrazo === "atrasada" && !vencida) return false;
    if (filtroPrazo === "no_prazo" && vencida) return false;

    const rec = toNum(o.valor_recebido, 0);
    const gastos = toNum(o.valor_materiais_real, 0) + toNum(o.outras_despesas_real, 0);
    const lucroObra = rec - gastos;
    if (filtroRent === "positiva" && lucroObra <= 0) return false;
    if (filtroRent === "negativa" && lucroObra > 0) return false;

    return true;
  });

  const tbodyObrasFin = document.getElementById("finObrasBody");
  if (tbodyObrasFin) {
    tbodyObrasFin.innerHTML = obrasFin.length
      ? obrasFin
          .map((o) => {
            const rec = toNum(o.valor_recebido, 0);
            const gastos = toNum(o.valor_materiais_real, 0) + toNum(o.outras_despesas_real, 0);
            const lucroObra = rec - gastos;
            return `
              <tr>
                <td><strong>${escapeHTML(o.titulo)}</strong></td>
                <td>${escapeHTML(o.cliente_nome || "—")}</td>
                <td>${formatBRL(o.valor_total_fechado)}</td>
                <td>${formatBRL(rec)}</td>
                <td>${formatBRL(gastos)}</td>
                <td><strong style="color: ${lucroObra >= 0 ? "var(--success)" : "var(--danger)"};">${formatBRL(lucroObra)}</strong></td>
              </tr>
            `;
          })
          .join("")
      : `<tr><td colspan="6" class="muted">Nenhuma obra encontrada para os filtros.</td></tr>`;
  }

  const lancs = state.financeiroLancamentos || [];
  const tbodyLancs = document.getElementById("finLancamentosBody");
  if (tbodyLancs) {
    tbodyLancs.innerHTML = lancs.length
      ? lancs
          .map((l) => {
            const isRec = l.tipo === "RECEBIMENTO";
            return `
              <tr>
                <td>${formatarDataBR(l.data_lancamento)}</td>
                <td><span class="badge ${isRec ? "badge-ok" : "badge-warn"}">${escapeHTML(l.tipo)}</span></td>
                <td>${escapeHTML(l.obra_titulo || "—")}</td>
                <td><strong>${escapeHTML(l.descricao)}</strong></td>
                <td>${escapeHTML(l.categoria || "Geral")}</td>
                <td><strong>${formatBRL(l.valor)}</strong></td>
              </tr>
            `;
          })
          .join("")
      : `<tr><td colspan="6" class="muted">Nenhum lançamento registrado.</td></tr>`;
  }
}

async function carregarFinanceiro() {
  try {
    const res = await apiFetch("/api/financeiro");
    if (!res.ok) return;
    const data = await res.json();
    state.financeiroResumo = data.resumo || null;
    state.financeiroLancamentos = data.lancamentos || [];
    state.financeiroObras = data.obras || [];
    renderFinanceiro();
  } catch (err) {
    showToast("Erro ao carregar financeiro.", true);
  }
}

["finFiltroMes", "finFiltroPrazo", "finFiltroRentabilidade"].forEach((id) => {
  document.getElementById(id)?.addEventListener("change", renderFinanceiro);
});

document.getElementById("btnLimparFiltrosFin")?.addEventListener("click", () => {
  document.getElementById("finFiltroMes").value = "";
  document.getElementById("finFiltroPrazo").value = "";
  document.getElementById("finFiltroRentabilidade").value = "";
  renderFinanceiro();
});

document.getElementById("formLancamentoFin")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    obra_id: document.getElementById("finObraId").value,
    tipo: document.getElementById("finTipo").value,
    categoria: document.getElementById("finCategoria").value,
    valor: Math.max(0.01, toNum(document.getElementById("finValor").value, 0)),
    descricao: document.getElementById("finDescricao").value.trim(),
    data_lancamento: document.getElementById("finData").value || null,
  };
  try {
    const res = await apiFetch("/api/financeiro/lancamentos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "Erro ao salvar lançamento.");
    e.target.reset();
    showToast("Lançamento financeiro salvo!");
    await carregarFinanceiro();
    await carregarDashboard();
  } catch (err) {
    showToast(err.message || "Erro ao salvar lançamento.", true);
  }
});

// --- CADASTROS & CALIBRAGEM ---
function preencherCalibragemForm() {
  const c = state.calibragem;
  if (!c) return;
  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el && v !== undefined && v !== null) el.value = v;
  };
  setVal("calHoraBase", c.valor_hora_base);
  setVal("calDeslocamento", c.taxa_deslocamento);
  setVal("calMargem", c.margem_lucro_pct);
  setVal("calPerdaEletrica", c.perda_eletrica_pct);
  setVal("calPerdaDrywall", c.perda_drywall_pct);
  setVal("calPerdaPintura", c.perda_pintura_pct);
  setVal("calValidade", c.validade_orcamento_dias);
}

function renderCadastros() {
  preencherCalibragemForm();
  atualizarSelectsCategorias();

  const selCli = document.getElementById("orcClienteSelect");
  if (selCli) {
    selCli.innerHTML =
      `<option value="">-- Digitar novo / selecionar --</option>` +
      (state.clientes || [])
        .map((c) => `<option value="${escapeHTML(c.id)}">${escapeHTML(c.nome)} (${escapeHTML(c.telefone || "")})</option>`)
        .join("");
  }

  const tbodyCli = document.getElementById("clientesBody");
  if (tbodyCli) {
    tbodyCli.innerHTML = (state.clientes || []).length
      ? state.clientes
          .map(
            (c) => `
            <tr>
              <td><strong>${escapeHTML(c.nome)}</strong></td>
              <td>${escapeHTML(c.telefone || "—")}</td>
              <td>${toNum(c.total_obras, 0)}</td>
              <td><strong>${formatBRL(c.valor_total_obras)}</strong></td>
            </tr>
          `
          )
          .join("")
      : `<tr><td colspan="4" class="muted">Nenhum cliente cadastrado.</td></tr>`;
  }

  const tbodyForn = document.getElementById("fornecedoresBody");
  if (tbodyForn) {
    tbodyForn.innerHTML = (state.fornecedores || []).length
      ? state.fornecedores
          .map(
            (f) => `
            <tr>
              <td><strong>${escapeHTML(f.nome)}</strong></td>
              <td>${escapeHTML(f.categoria_principal || "Geral")}</td>
              <td>${toNum(f.total_compras, 0)}</td>
              <td><strong>${formatBRL(f.volume_comprado)}</strong></td>
            </tr>
          `
          )
          .join("")
      : `<tr><td colspan="4" class="muted">Nenhum fornecedor cadastrado.</td></tr>`;
  }
}

async function carregarCadastros() {
  try {
    const [resCli, resForn] = await Promise.all([apiFetch("/api/clientes"), apiFetch("/api/fornecedores")]);
    if (resCli.ok) {
      const dCli = await resCli.json();
      state.clientes = dCli.clientes || [];
    }
    if (resForn.ok) {
      const dForn = await resForn.json();
      state.fornecedores = dForn.fornecedores || [];
    }
    renderCadastros();
  } catch (err) {
    showToast("Erro ao carregar cadastros.", true);
  }
}

document.getElementById("formCalibragem")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    valor_hora_base: Math.max(0, toNum(document.getElementById("calHoraBase").value, 95)),
    taxa_deslocamento: Math.max(0, toNum(document.getElementById("calDeslocamento").value, 60)),
    margem_lucro_pct: Math.max(0, toNum(document.getElementById("calMargem").value, 25)),
    perda_eletrica_pct: Math.max(0, toNum(document.getElementById("calPerdaEletrica").value, 5)),
    perda_drywall_pct: Math.max(0, toNum(document.getElementById("calPerdaDrywall").value, 10)),
    perda_pintura_pct: Math.max(0, toNum(document.getElementById("calPerdaPintura").value, 8)),
    validade_orcamento_dias: Math.max(1, toNum(document.getElementById("calValidade").value, 7)),
  };
  try {
    const res = await apiFetch("/api/calibragem", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Erro ao salvar calibragem.");
    state.calibragem = payload;
    showToast("Calibragem salva!");
  } catch (err) {
    showToast(err.message || "Erro ao salvar calibragem.", true);
  }
});

document.getElementById("formServicoBase")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    categoria: document.getElementById("srvCategoria").value,
    nome: document.getElementById("srvNome").value.trim(),
    unidade: document.getElementById("srvUnidade").value.trim() || "un",
    preco_mao_obra: Math.max(0, toNum(document.getElementById("srvPreco").value, 0)),
    adicional_padrao: Math.max(0, toNum(document.getElementById("srvAdicional").value, 0)),
    observacao_padrao: document.getElementById("srvObs").value.trim(),
  };
  try {
    const res = await apiFetch("/api/servicos-base", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "Erro ao salvar serviço.");
    e.target.reset();
    document.getElementById("srvUnidade").value = "un";
    document.getElementById("srvAdicional").value = "0.00";
    showToast("Serviço pré-validado salvo!");
    await carregarDashboard();
  } catch (err) {
    showToast(err.message || "Erro ao salvar serviço.", true);
  }
});

document.getElementById("formCliente")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    nome: document.getElementById("cliNome").value.trim(),
    telefone: document.getElementById("cliTelefone").value.trim(),
    email: document.getElementById("cliEmail").value.trim(),
    endereco: document.getElementById("cliEndereco").value.trim(),
  };
  try {
    const res = await apiFetch("/api/clientes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "Erro ao salvar cliente.");
    e.target.reset();
    showToast("Cliente salvo!");
    await carregarCadastros();
  } catch (err) {
    showToast(err.message || "Erro ao salvar cliente.", true);
  }
});

document.getElementById("formFornecedor")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    nome: document.getElementById("fornNome").value.trim(),
    whatsapp: document.getElementById("fornZap").value.trim(),
    categoria_principal: document.getElementById("fornCategoria").value,
  };
  try {
    const res = await apiFetch("/api/fornecedores", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "Erro ao salvar fornecedor.");
    e.target.reset();
    showToast("Fornecedor salvo!");
    await carregarCadastros();
  } catch (err) {
    showToast(err.message || "Erro ao salvar fornecedor.", true);
  }
});

document.getElementById("formCategoria")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const nome = document.getElementById("catNome").value.trim();
  if (!nome) return;
  try {
    const res = await apiFetch("/api/categorias", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nome }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "Erro ao criar categoria.");
    const nomeSalvo = data.categoria?.nome || nome;
    if (!state.categorias.includes(nomeSalvo)) state.categorias.push(nomeSalvo);
    e.target.reset();
    atualizarSelectsCategorias();
    showToast(`Categoria "${nomeSalvo}" adicionada!`);
  } catch (err) {
    showToast(err.message || "Erro ao criar categoria.", true);
  }
});

// --- CARREGAMENTO GERAL ---
async function carregarCategorias() {
  try {
    const res = await apiFetch("/api/categorias");
    if (!res.ok) return;
    const data = await res.json();
    if (Array.isArray(data.categorias) && data.categorias.length) {
      state.categorias = data.categorias.map((c) => c.nome);
      atualizarSelectsCategorias();
    }
  } catch (_) {}
}

async function carregarDashboard() {
  try {
    const res = await apiFetch("/api/dashboard");
    if (!res.ok) return;
    const data = await res.json();
    if (data.calibragem) state.calibragem = data.calibragem;
    state.servicos = data.servicos || [];
    state.materiais = data.materiais || [];
    state.obras = data.obras || [];
    preencherCalibragemForm();
    atualizarSelectsServicos();
    renderDashboard();
  } catch (_) {}
}

document.getElementById("dashFiltroStatus")?.addEventListener("change", renderDashboard);
document.getElementById("dashFiltroMes")?.addEventListener("change", renderDashboard);

// Inicialização
atualizarSelectsCategorias();
addOrcamentoItem({
  categoria: "Eletrica",
  descricao: "Pontos de tomada/iluminação",
  quantidade: 6,
  unidade: "ponto",
  valor_unitario_mo: 95,
  adicional_valor: 0,
  custo_material_estimado: 240,
  observacao: "",
});
preencherCalibragemForm();
renderDashboard();
carregarCategorias();
carregarDashboard();
carregarCadastros();