const state = {
  usuario: JSON.parse(localStorage.getItem("jf_usuario") || "null"),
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
  comprovanteTemp: { nome: null, url: null },
  ultimoLinkWhatsApp: "#",
};

function escapeHTML(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatBRL(valor) {
  return Number(valor || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function formatarDataBR(isoStr) {
  if (!isoStr) return "A combinar";
  const partes = String(isoStr).split("-");
  if (partes.length !== 3) return isoStr;
  return `${partes[2]}/${partes[1]}/${partes[0]}`;
}

function showToast(msg) {
  const toast = document.getElementById("toast");
  if (!toast) return;
  toast.textContent = msg;
  toast.style.display = "block";
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => {
    toast.style.display = "none";
  }, 3000);
}

// --- AUTENTICAÇÃO (LOGIN & CADASTRO) ---
function atualizarEstadoAuthUI() {
  const authScreen = document.getElementById("auth-screen");
  if (!authScreen) return;
  if (state.usuario && state.token) {
    authScreen.style.display = "none";
    const nomeEl = document.getElementById("usuario-logado-nome");
    if (nomeEl) nomeEl.textContent = state.usuario.nome || "Fábio";
  } else {
    authScreen.style.display = "flex";
  }
}

function alternarModoAuth(modo) {
  const formLogin = document.getElementById("form-login");
  const formReg = document.getElementById("form-register");
  const btnL = document.getElementById("btn-auth-tab-login");
  const btnR = document.getElementById("btn-auth-tab-register");
  if (!formLogin || !formReg || !btnL || !btnR) return;

  if (modo === "register") {
    formLogin.style.display = "none";
    formReg.style.display = "grid";
    btnR.className = "btn btn-primary";
    btnL.className = "btn btn-outline";
  } else {
    formLogin.style.display = "grid";
    formReg.style.display = "none";
    btnL.className = "btn btn-primary";
    btnR.className = "btn btn-outline";
  }
}

function sairSistema() {
  localStorage.removeItem("jf_usuario");
  localStorage.removeItem("jf_token");
  state.usuario = null;
  state.token = null;
  atualizarEstadoAuthUI();
  showToast("Sessão encerrada.");
}

document.getElementById("form-login")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    email: document.getElementById("login-email").value.trim(),
    senha: document.getElementById("login-senha").value,
  };
  try {
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "Falha no login.");
    state.usuario = data.usuario;
    state.token = data.token;
    localStorage.setItem("jf_usuario", JSON.stringify(data.usuario));
    localStorage.setItem("jf_token", data.token);
    atualizarEstadoAuthUI();
    showToast(`Bem-vindo, ${data.usuario.nome}!`);
    await inicializarDadosSistema();
  } catch (err) {
    showToast(err.message || "Erro ao autenticar.");
  }
});

document.getElementById("form-register")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    nome: document.getElementById("reg-nome").value.trim(),
    email: document.getElementById("reg-email").value.trim(),
    senha: document.getElementById("reg-senha").value,
  };
  try {
    const res = await fetch("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "Erro ao cadastrar usuário.");
    state.usuario = data.usuario;
    state.token = data.token;
    localStorage.setItem("jf_usuario", JSON.stringify(data.usuario));
    localStorage.setItem("jf_token", data.token);
    atualizarEstadoAuthUI();
    showToast(`Conta criada para ${data.usuario.nome}!`);
    await inicializarDadosSistema();
  } catch (err) {
    showToast(err.message || "Erro ao criar conta.");
  }
});

// --- CATEGORIAS DINÂMICAS (+ NOVO CADASTRO NOS SELECTS) ---
function opcoesCategoriasHTML(selected = "") {
  const opts = (state.categorias || [])
    .map((c) => `<option value="${escapeHTML(c)}" ${c === selected ? "selected" : ""}>${escapeHTML(c)}</option>`)
    .join("");
  return `${opts}<option value="__NOVA_CAT__">+ Novo cadastro de categoria...</option>`;
}

function atualizarSelectsCategorias() {
  document.querySelectorAll("select.select-categoria-dinamica, select.item-cat").forEach((sel) => {
    const atual = sel.value && sel.value !== "__NOVA_CAT__" ? sel.value : state.categorias[0] || "Eletrica";
    sel.innerHTML = opcoesCategoriasHTML(atual);
  });
}

document.addEventListener("change", async (e) => {
  const sel = e.target;
  if (!sel || sel.tagName !== "SELECT" || sel.value !== "__NOVA_CAT__") return;

  const nova = window.prompt("Digite o nome da nova categoria (ex.: Hidráulica, Gesso 3D, Impermeabilização):");
  if (!nova || !nova.trim()) {
    sel.value = state.categorias[0] || "Eletrica";
    return;
  }

  try {
    const res = await fetch("/api/categorias", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nome: nova.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "Erro ao salvar categoria.");
    const nomeSalvo = data.categoria?.nome || nova.trim();
    if (!state.categorias.includes(nomeSalvo)) {
      state.categorias.push(nomeSalvo);
    }
    atualizarSelectsCategorias();
    sel.value = nomeSalvo;
    recalcularPreviewOrcamento();
    showToast(`Categoria "${nomeSalvo}" cadastrada!`);
  } catch (err) {
    sel.value = state.categorias[0] || "Eletrica";
    showToast(err.message || "Erro ao criar categoria.");
  }
});

// --- NAVEGAÇÃO ENTRE ABAS ---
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
    clientes: ["Base Cadastral de Clientes", "Gerencie contatos, endereços e histórico de obras por cliente"],
    fornecedores: ["Base Cadastral de Fornecedores", "Gerencie lojas, WhatsApp, condições e histórico de compras"],
    compras: ["Compras & Comparativo de Preços", "Histórico de último valor pago e melhor opção por material"],
    estoque: ["Estoque & Custos por Obra", "Controle de saldo, custo médio e baixa vinculada a cada obra"],
    financeiro: ["Financeiro & Comprovantes", "Recebido, a receber, gastos com foto de nota e lucro real"],
    calibragem: ["Calibragem & Preços", "Ajuste margens, deslocamento, perdas técnicas e catálogo de serviços"],
  };
  if (titles[tabName]) {
    document.getElementById("page-title").textContent = titles[tabName][0];
    document.getElementById("page-subtitle").textContent = titles[tabName][1];
  }

  if (tabName === "estoque") carregarEstoque();
  if (tabName === "financeiro") carregarFinanceiro();
  if (tabName === "clientes") carregarClientes();
  if (tabName === "fornecedores") carregarFornecedores();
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

// --- DASHBOARD & FILTROS ---
function renderDashboard() {
  const obras = state.obras || [];
  const materiais = state.materiais || [];

  const receitaTotal = obras.reduce((acc, o) => acc + Number(o.valor_total_fechado || 0), 0);
  const perdaTotal = obras.reduce((acc, o) => acc + Number(o.valor_perda_tecnica || 0), 0);

  document.getElementById("kpi-obras").textContent = obras.length;
  document.getElementById("kpi-receita").textContent = formatBRL(receitaTotal);
  document.getElementById("kpi-perda").textContent = formatBRL(perdaTotal);
  document.getElementById("kpi-materiais").textContent = materiais.length;

  const filtroTexto = (document.getElementById("filtro-obras-texto")?.value || "").trim().toLowerCase();
  const filtroStatus = document.getElementById("filtro-obras-status")?.value || "";

  const obrasFiltradas = obras.filter((o) => {
    const matchTexto =
      !filtroTexto ||
      (o.titulo || "").toLowerCase().includes(filtroTexto) ||
      (o.cliente_nome || "").toLowerCase().includes(filtroTexto);
    const matchStatus = !filtroStatus || o.status === filtroStatus;
    return matchTexto && matchStatus;
  });

  document.getElementById("obras-count-pill").textContent = `${obrasFiltradas.length} de ${obras.length}`;

  const listaObras = document.getElementById("lista-obras");
  if (!obrasFiltradas.length) {
    listaObras.innerHTML = `<p style="color: var(--texto-secundario); font-size: 0.88rem;">Nenhuma obra encontrada com os filtros atuais.</p>`;
  } else {
    listaObras.innerHTML = obrasFiltradas
      .map((o) => {
        const pct = Number(o.progresso_pct || 0);
        const prazoTxt = o.prazo_entrega ? `Prazo: ${formatarDataBR(o.prazo_entrega)}` : "Sem prazo definido";
        const matReal = Number(o.valor_materiais_real || 0);
        const pillClass =
          o.status === "Concluida" ? "pill-ok" : o.status === "Atencao_Prazo" ? "pill-warn" : "pill-info";
        const selecionadaStyle =
          String(state.obraSelecionadaId) === String(o.id)
            ? "border-color: var(--azul-royal); background: var(--azul-claro-bg);"
            : "";
        return `
          <div class="obra-item" onclick="abrirDetalheObra('${escapeHTML(o.id)}')" style="cursor: pointer; ${selecionadaStyle}">
            <div class="obra-top">
              <strong>${escapeHTML(o.titulo)}</strong>
              <span class="pill ${pillClass}">${escapeHTML((o.status || "").replace("_", " "))}</span>
            </div>
            <div style="font-size: 0.8rem; color: var(--texto-secundario);">
              Cliente: ${escapeHTML(o.cliente_nome || "—")} • ${escapeHTML(prazoTxt)} • Valor: <strong>${formatBRL(o.valor_total_fechado)}</strong>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width: ${pct}%;"></div>
            </div>
            <div style="font-size: 0.75rem; color: var(--texto-secundario);">
              Progresso: ${pct}% • Perda prevista: ${formatBRL(o.valor_perda_tecnica)} • Mat. consumido: ${formatBRL(matReal)}
            </div>
          </div>
        `;
      })
      .join("");
  }

  const filtroComp = (document.getElementById("filtro-compras")?.value || "").trim().toLowerCase();
  const materiaisFiltrados = materiais.filter(
    (m) =>
      !filtroComp ||
      (m.material_nome || "").toLowerCase().includes(filtroComp) ||
      (m.categoria || "").toLowerCase().includes(filtroComp) ||
      (m.melhor_fornecedor || "").toLowerCase().includes(filtroComp)
  );

  const resumoCompras = document.getElementById("tabela-resumo-compras");
  const completaCompras = document.getElementById("tabela-compras-completa");

  if (!materiais.length) {
    resumoCompras.innerHTML = `<tr><td colspan="3">Nenhuma compra registrada.</td></tr>`;
  } else {
    resumoCompras.innerHTML = materiais
      .slice(0, 6)
      .map(
        (m) => `
        <tr>
          <td><strong>${escapeHTML(m.material_nome)}</strong><br><small style="color: var(--texto-secundario);">${escapeHTML(m.categoria)}</small></td>
          <td>${formatBRL(m.ultimo_valor_pago)}<br><small style="color: var(--texto-secundario);">${escapeHTML(m.unidade)}</small></td>
          <td>${escapeHTML(m.melhor_fornecedor || "—")}</td>
        </tr>
      `
      )
      .join("");
  }

  if (!materiaisFiltrados.length) {
    completaCompras.innerHTML = `<tr><td colspan="4">Nenhum material encontrado.</td></tr>`;
  } else {
    completaCompras.innerHTML = materiaisFiltrados
      .map(
        (m) => `
        <tr>
          <td><strong>${escapeHTML(m.material_nome)}</strong> <small style="color: var(--texto-secundario);">(${escapeHTML(m.categoria)})</small></td>
          <td><strong>${formatBRL(m.ultimo_valor_pago)}</strong> / ${escapeHTML(m.unidade)}</td>
          <td>${escapeHTML(m.ultimo_fornecedor || "—")}</td>
          <td><span class="pill pill-ok">${escapeHTML(m.melhor_fornecedor || "—")}</span></td>
        </tr>
      `
      )
      .join("");
  }
}

// --- DETALHE DA OBRA & CHECKLIST ---
async function abrirDetalheObra(obraId) {
  state.obraSelecionadaId = obraId;
  renderDashboard();

  const painel = document.getElementById("painel-detalhe-obra");
  if (painel) {
    painel.style.display = "block";
    painel.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  try {
    const res = await fetch(`/api/obras/${obraId}`);
    if (!res.ok) throw new Error("Não foi possível carregar os detalhes da obra.");
    const data = await res.json();
    renderDetalheObra(data.obra, data.atividades || [], data.consumos || []);
  } catch (err) {
    showToast(err.message || "Erro ao abrir detalhes da obra.");
  }
}

function fecharDetalheObra() {
  state.obraSelecionadaId = null;
  const painel = document.getElementById("painel-detalhe-obra");
  if (painel) painel.style.display = "none";
  renderDashboard();
}

function renderDetalheObra(obra, atividades = [], consumos = []) {
  if (!obra) return;
  document.getElementById("det-obra-titulo").textContent = obra.titulo;
  document.getElementById("det-obra-status").textContent = (obra.status || "Orcamento").replace("_", " ");

  const inicioReal = obra.data_inicio_real
    ? `Iniciada em: ${formatarDataBR(obra.data_inicio_real)}`
    : obra.data_inicio
      ? `Início previsto: ${formatarDataBR(obra.data_inicio)}`
      : "Ainda não iniciada";
  const prazo = obra.prazo_entrega ? `Entrega prevista: ${formatarDataBR(obra.prazo_entrega)}` : "Sem prazo definido";
  const local = obra.endereco_obra || obra.cliente_endereco || "Local não informado";
  document.getElementById("det-obra-meta").textContent =
    `Cliente: ${obra.cliente_nome || "—"} (${obra.cliente_telefone || "—"}) • ${local} • ${inicioReal} • ${prazo}`;

  const btnIniciar = document.getElementById("btn-iniciar-obra");
  if (btnIniciar) {
    btnIniciar.style.display = obra.status === "Orcamento" ? "inline-flex" : "none";
  }

  document.getElementById("det-val-total").textContent = formatBRL(obra.valor_total_fechado);
  document.getElementById("det-val-mo").textContent = `Mão de obra + margem: ${formatBRL(obra.valor_mao_obra)}`;
  document.getElementById("det-val-mat-real").textContent = formatBRL(obra.valor_materiais_real || 0);
  document.getElementById("det-val-mat-prev").textContent = `Previsto no orçamento: ${formatBRL(obra.valor_materiais_previsto)}`;
  document.getElementById("det-val-perda").textContent = formatBRL(obra.valor_perda_tecnica);

  const pct = Number(obra.progresso_pct || 0);
  document.getElementById("det-progresso-pct").textContent = `${pct}%`;
  document.getElementById("det-progresso-bar").style.width = `${pct}%`;

  const listaAtv = document.getElementById("lista-atividades-obra");
  if (!atividades.length) {
    listaAtv.innerHTML = `<p style="color: var(--texto-secundario); font-size: 0.85rem;">Nenhuma atividade cadastrada ainda.</p>`;
  } else {
    listaAtv.innerHTML = atividades
      .map(
        (a) => `
        <div class="item-card" style="display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 12px;">
          <label style="display: flex; align-items: center; gap: 10px; cursor: pointer; flex: 1; font-weight: 500;">
            <input type="checkbox" ${a.concluida ? "checked" : ""} onchange="alternarAtividadeObra(${Number(a.id)}, this.checked)" style="width: auto;" />
            <span style="${a.concluida ? "text-decoration: line-through; color: var(--texto-secundario);" : ""}">
              <span class="pill pill-info" style="margin-right: 6px;">${escapeHTML(a.categoria)}</span>
              ${escapeHTML(a.descricao)}
            </span>
          </label>
          <span class="pill ${a.concluida ? "pill-ok" : "pill-warn"}">${a.concluida ? "Feito" : "Falta fazer"}</span>
        </div>
      `
      )
      .join("");
  }

  const tbodyCons = document.getElementById("tabela-consumo-obra");
  if (!consumos.length) {
    tbodyCons.innerHTML = `<tr><td colspan="4">Nenhum consumo de estoque registrado nesta obra.</td></tr>`;
  } else {
    tbodyCons.innerHTML = consumos
      .map(
        (c) => `
        <tr>
          <td><strong>${escapeHTML(c.material_nome)}</strong><br><small style="color: var(--texto-secundario);">${escapeHTML(c.categoria)}</small></td>
          <td>${Number(c.quantidade)} ${escapeHTML(c.unidade)}</td>
          <td><strong>${formatBRL(c.custo_total)}</strong></td>
          <td>${escapeHTML(c.observacao || "—")}</td>
        </tr>
      `
      )
      .join("");
  }
}

async function iniciarObraSelecionada() {
  if (!state.obraSelecionadaId) return;
  try {
    const res = await fetch(`/api/obras/${state.obraSelecionadaId}/iniciar`, { method: "POST" });
    if (!res.ok) throw new Error("Erro ao iniciar obra.");
    showToast("Obra iniciada! Status atualizado para Em Andamento.");
    await abrirDetalheObra(state.obraSelecionadaId);
    await carregarDashboard();
  } catch (err) {
    showToast(err.message || "Erro ao iniciar obra.");
  }
}

async function alternarAtividadeObra(atividadeId, concluida) {
  if (!state.obraSelecionadaId) return;
  try {
    const res = await fetch(`/api/obras/${state.obraSelecionadaId}/atividades/${atividadeId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ concluida }),
    });
    if (!res.ok) throw new Error("Erro ao atualizar atividade.");
    await abrirDetalheObra(state.obraSelecionadaId);
    await carregarDashboard();
  } catch (err) {
    showToast(err.message || "Erro ao marcar atividade.");
  }
}

document.getElementById("form-nova-atividade")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!state.obraSelecionadaId) return;
  const payload = {
    categoria: document.getElementById("atv-categoria").value,
    descricao: document.getElementById("atv-descricao").value.trim(),
  };
  try {
    const res = await fetch(`/api/obras/${state.obraSelecionadaId}/atividades`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error("Erro ao adicionar atividade.");
    e.target.reset();
    showToast("Atividade adicionada ao checklist!");
    await abrirDetalheObra(state.obraSelecionadaId);
    await carregarDashboard();
  } catch (err) {
    showToast(err.message || "Erro ao salvar atividade.");
  }
});

// --- CLIENTES & FORNECEDORES (BASE CADASTRAL + SELECTS RÁPIDOS) ---
function atualizarSelectsClientesEFornecedores() {
  const selCli = document.getElementById("orc-cliente-select");
  if (selCli) {
    const opts = (state.clientes || [])
      .map((c) => `<option value="${escapeHTML(c.id)}">${escapeHTML(c.nome)} — ${escapeHTML(c.telefone)}</option>`)
      .join("");
    selCli.innerHTML = `<option value="">-- Novo cliente ou selecione da base --</option>${opts}<option value="__NOVO_CLIENTE__">+ Cadastrar novo cliente na base...</option>`;
  }

  const selForn = document.getElementById("comp-fornecedor-select");
  if (selForn) {
    const opts = (state.fornecedores || [])
      .map(
        (f) =>
          `<option value="${escapeHTML(f.id)}">${escapeHTML(f.nome)}${f.categoria_principal ? ` (${escapeHTML(f.categoria_principal)})` : ""}</option>`
      )
      .join("");
    selForn.innerHTML = `<option value="">-- Digitar novo ou selecionar da base --</option>${opts}<option value="__NOVO_FORNECEDOR__">+ Cadastrar novo fornecedor na base...</option>`;
  }
}

function preencherClienteNoOrcamento(selectEl) {
  const val = selectEl.value;
  if (val === "__NOVO_CLIENTE__") {
    selectEl.value = "";
    switchTab("clientes");
    document.getElementById("cad-cli-nome")?.focus();
    return;
  }
  const cli = (state.clientes || []).find((c) => String(c.id) === String(val));
  if (!cli) return;
  document.getElementById("cli-nome").value = cli.nome || "";
  document.getElementById("cli-telefone").value = cli.telefone || "";
  document.getElementById("cli-endereco").value = cli.endereco || "";
  recalcularPreviewOrcamento();
}

function preencherFornecedorNaCompra(selectEl) {
  const val = selectEl.value;
  if (val === "__NOVO_FORNECEDOR__") {
    selectEl.value = "";
    switchTab("fornecedores");
    document.getElementById("cad-forn-nome")?.focus();
    return;
  }
  const forn = (state.fornecedores || []).find((f) => String(f.id) === String(val));
  if (!forn) return;
  document.getElementById("comp-fornecedor").value = forn.nome || "";
  document.getElementById("comp-forn-zap").value = forn.whatsapp || forn.contato_whatsapp || "";
  if (forn.categoria_principal) {
    document.getElementById("comp-categoria").value = forn.categoria_principal;
  }
}

function renderClientes() {
  const tbody = document.getElementById("tabela-clientes");
  if (!tbody) return;
  const termo = (document.getElementById("filtro-clientes")?.value || "").trim().toLowerCase();
  const filtrados = (state.clientes || []).filter(
    (c) =>
      !termo ||
      (c.nome || "").toLowerCase().includes(termo) ||
      (c.telefone || "").toLowerCase().includes(termo) ||
      (c.endereco || "").toLowerCase().includes(termo)
  );
  if (!filtrados.length) {
    tbody.innerHTML = `<tr><td colspan="4">Nenhum cliente encontrado.</td></tr>`;
    return;
  }
  tbody.innerHTML = filtrados
    .map(
      (c) => `
      <tr>
        <td><strong>${escapeHTML(c.nome)}</strong>${c.documento ? `<br><small style="color: var(--texto-secundario);">${escapeHTML(c.documento)}</small>` : ""}</td>
        <td>${escapeHTML(c.telefone)}<br><small style="color: var(--texto-secundario);">${escapeHTML(c.endereco || c.email || "—")}</small></td>
        <td><strong>${Number(c.total_obras || 0)}</strong> obra(s)<br><small style="color: var(--texto-secundario);">${formatBRL(c.valor_total_obras || 0)}</small></td>
        <td><button type="button" class="btn btn-outline btn-mini" onclick="usarClienteNoOrcamento('${escapeHTML(c.id)}')">Orçar</button></td>
      </tr>
    `
    )
    .join("");
}

function usarClienteNoOrcamento(clienteId) {
  switchTab("orcamento");
  const sel = document.getElementById("orc-cliente-select");
  if (sel) {
    sel.value = clienteId;
    preencherClienteNoOrcamento(sel);
  }
}

async function carregarClientes() {
  try {
    const res = await fetch("/api/clientes");
    if (!res.ok) return;
    const data = await res.json();
    state.clientes = data.clientes || [];
    atualizarSelectsClientesEFornecedores();
    renderClientes();
  } catch (err) {
    console.warn("Erro ao carregar clientes:", err.message);
  }
}

document.getElementById("form-cliente")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    nome: document.getElementById("cad-cli-nome").value.trim(),
    telefone: document.getElementById("cad-cli-telefone").value.trim(),
    email: document.getElementById("cad-cli-email").value.trim(),
    documento: document.getElementById("cad-cli-doc").value.trim(),
    endereco: document.getElementById("cad-cli-endereco").value.trim(),
    observacoes: document.getElementById("cad-cli-obs").value.trim(),
  };
  try {
    const res = await fetch("/api/clientes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "Erro ao salvar cliente.");
    e.target.reset();
    showToast("Cliente salvo na base cadastral!");
    await carregarClientes();
  } catch (err) {
    showToast(err.message || "Erro ao salvar cliente.");
  }
});

function renderFornecedores() {
  const tbody = document.getElementById("tabela-fornecedores");
  if (!tbody) return;
  const termo = (document.getElementById("filtro-fornecedores")?.value || "").trim().toLowerCase();
  const filtrados = (state.fornecedores || []).filter(
    (f) =>
      !termo ||
      (f.nome || "").toLowerCase().includes(termo) ||
      (f.categoria_principal || "").toLowerCase().includes(termo)
  );
  if (!filtrados.length) {
    tbody.innerHTML = `<tr><td colspan="4">Nenhum fornecedor encontrado.</td></tr>`;
    return;
  }
  tbody.innerHTML = filtrados
    .map(
      (f) => `
      <tr>
        <td><strong>${escapeHTML(f.nome)}</strong><br><small style="color: var(--texto-secundario);">${escapeHTML(f.endereco || "")}</small></td>
        <td><span class="pill pill-info">${escapeHTML(f.categoria_principal || "Geral")}</span><br><small>${escapeHTML(f.whatsapp || f.contato_whatsapp || f.email || "—")}</small></td>
        <td><strong>${Number(f.total_compras || 0)}</strong> compra(s)<br><small style="color: var(--texto-secundario);">${formatBRL(f.volume_comprado || 0)}</small></td>
        <td><button type="button" class="btn btn-outline btn-mini" onclick="usarFornecedorNaCompra('${escapeHTML(f.id)}')">Comprar</button></td>
      </tr>
    `
    )
    .join("");
}

function usarFornecedorNaCompra(fornecedorId) {
  switchTab("compras");
  const sel = document.getElementById("comp-fornecedor-select");
  if (sel) {
    sel.value = fornecedorId;
    preencherFornecedorNaCompra(sel);
  }
}

async function carregarFornecedores() {
  try {
    const res = await fetch("/api/fornecedores");
    if (!res.ok) return;
    const data = await res.json();
    state.fornecedores = data.fornecedores || [];
    atualizarSelectsClientesEFornecedores();
    renderFornecedores();
  } catch (err) {
    console.warn("Erro ao carregar fornecedores:", err.message);
  }
}

document.getElementById("form-fornecedor")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    nome: document.getElementById("cad-forn-nome").value.trim(),
    whatsapp: document.getElementById("cad-forn-zap").value.trim(),
    email: document.getElementById("cad-forn-email").value.trim(),
    categoria_principal: document.getElementById("cad-forn-cat").value,
    endereco: document.getElementById("cad-forn-endereco").value.trim(),
    observacoes: document.getElementById("cad-forn-obs").value.trim(),
  };
  try {
    const res = await fetch("/api/fornecedores", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "Erro ao salvar fornecedor.");
    e.target.reset();
    showToast("Fornecedor salvo na base cadastral!");
    await carregarFornecedores();
  } catch (err) {
    showToast(err.message || "Erro ao salvar fornecedor.");
  }
});

// --- ORÇAMENTO & SERVIÇOS PRÉ-VALIDADOS ---
function opcoesServicosHTML(selectedId = "") {
  const opts = (state.servicos || [])
    .map(
      (s) =>
        `<option value="${escapeHTML(s.id)}" ${String(s.id) === String(selectedId) ? "selected" : ""}>[${escapeHTML(s.categoria)}] ${escapeHTML(s.nome)} — ${formatBRL(s.preco_mao_obra)}/${escapeHTML(s.unidade)}</option>`
    )
    .join("");
  return `<option value="">-- Selecionar serviço pré-validado ou personalizar --</option>${opts}<option value="__NOVO__">+ Cadastrar novo serviço pré-validado...</option>`;
}

function atualizarSelectsServicos() {
  document.querySelectorAll("#itens-orcamento-container .item-srv-select").forEach((sel) => {
    const atual = sel.value;
    sel.innerHTML = opcoesServicosHTML(atual);
  });
}

function aplicarServicoPreValidado(selectEl) {
  const val = selectEl.value;
  const card = selectEl.closest(".item-card");
  if (!card) return;

  if (val === "__NOVO__") {
    selectEl.value = "";
    switchTab("calibragem");
    document.getElementById("novo-srv-nome")?.focus();
    showToast("Cadastre o novo serviço pré-validado na aba Calibragem.");
    return;
  }

  const srv = (state.servicos || []).find((s) => String(s.id) === String(val));
  if (!srv) return;

  if (!state.categorias.includes(srv.categoria)) {
    state.categorias.push(srv.categoria);
    atualizarSelectsCategorias();
  }
  card.querySelector(".item-cat").value = srv.categoria;
  card.querySelector(".item-desc").value = srv.descricao_padrao || srv.nome;
  card.querySelector(".item-un").value = srv.unidade || "un";
  card.querySelector(".item-mo").value = Number(srv.preco_mao_obra ?? state.calibragem.valor_hora_base);
  card.querySelector(".item-adic").value = Number(srv.adicional_padrao ?? 0);
  if (srv.observacao_padrao) {
    card.querySelector(".item-obs").value = srv.observacao_padrao;
  }
  recalcularPreviewOrcamento();
}

function addOrcamentoItem(defaults = {}) {
  const container = document.getElementById("itens-orcamento-container");
  const card = document.createElement("div");
  card.className = "item-card";
  const moPadrao = defaults.valor_unitario_mo ?? state.calibragem.valor_hora_base ?? 95;

  card.innerHTML = `
    <div class="item-subhead">
      <span class="item-subhead-titulo">Item #${container.children.length + 1}</span>
      <div class="item-actions">
        <span class="pill pill-info item-subtotal-badge">Subtotal: R$ 0,00</span>
        <button type="button" class="btn btn-outline btn-mini" onclick="duplicarItemCard(this)">Duplicar</button>
        <button type="button" class="btn btn-outline btn-mini" onclick="removerItemCard(this)">Remover</button>
      </div>
    </div>
    <div class="form-grid">
      <div class="form-group full">
        <label>Serviço Pré-Validado (Calibragem)</label>
        <select class="item-srv-select" onchange="aplicarServicoPreValidado(this)">
          ${opcoesServicosHTML(defaults.servico_id || "")}
        </select>
      </div>
      <div class="form-group">
        <label>Categoria</label>
        <select class="item-cat" onchange="recalcularPreviewOrcamento()">
          ${opcoesCategoriasHTML(defaults.categoria || "Eletrica")}
        </select>
      </div>
      <div class="form-group">
        <label>Descrição Detalhada do Serviço</label>
        <input type="text" class="item-desc" placeholder="Ex.: Pontos de tomada / m² forro" value="${escapeHTML(defaults.descricao || "")}" oninput="recalcularPreviewOrcamento()" />
      </div>
      <div class="form-group">
        <label>Qtd</label>
        <input type="number" step="0.1" class="item-qtd" value="${Number(defaults.quantidade ?? 1)}" oninput="recalcularPreviewOrcamento()" />
      </div>
      <div class="form-group">
        <label>Unidade</label>
        <input type="text" class="item-un" value="${escapeHTML(defaults.unidade || "un")}" oninput="recalcularPreviewOrcamento()" />
      </div>
      <div class="form-group">
        <label>Mão de Obra Unit. (R$)</label>
        <input type="number" step="0.01" class="item-mo" value="${Number(moPadrao)}" oninput="recalcularPreviewOrcamento()" />
      </div>
      <div class="form-group">
        <label>Adicional do Serviço (R$)</label>
        <input type="number" step="0.01" class="item-adic" value="${Number(defaults.adicional_valor ?? 0)}" placeholder="0.00" oninput="recalcularPreviewOrcamento()" />
      </div>
      <div class="form-group full">
        <label>Material Estimado (R$)</label>
        <input type="number" step="0.01" class="item-mat" value="${Number(defaults.custo_material_estimado ?? 0)}" oninput="recalcularPreviewOrcamento()" />
      </div>
      <div class="form-group full">
        <label>Observação / Nota Técnica do Item (editável)</label>
        <input type="text" class="item-obs" placeholder="Ex.: Pé-direito duplo, uso de tinta acrílica fosca, recorte tabicado..." value="${escapeHTML(defaults.observacao || "")}" oninput="recalcularPreviewOrcamento()" />
      </div>
    </div>
  `;
  container.appendChild(card);
  recalcularPreviewOrcamento();
}

function duplicarItemCard(btn) {
  const card = btn.closest(".item-card");
  if (!card) return;
  addOrcamentoItem({
    servico_id: card.querySelector(".item-srv-select").value,
    categoria: card.querySelector(".item-cat").value,
    descricao: card.querySelector(".item-desc").value,
    quantidade: Number(card.querySelector(".item-qtd").value || 1),
    unidade: card.querySelector(".item-un").value,
    valor_unitario_mo: Number(card.querySelector(".item-mo").value || 0),
    adicional_valor: Number(card.querySelector(".item-adic").value || 0),
    custo_material_estimado: Number(card.querySelector(".item-mat").value || 0),
    observacao: card.querySelector(".item-obs").value,
  });
}

function removerItemCard(btn) {
  const container = document.getElementById("itens-orcamento-container");
  if (container.children.length <= 1) {
    showToast("Mantenha pelo menos 1 item no orçamento.");
    return;
  }
  btn.closest(".item-card")?.remove();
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
    adicional_valor: Number(card.querySelector(".item-adic").value || 0),
    custo_material_estimado: Number(card.querySelector(".item-mat").value || 0),
    observacao: card.querySelector(".item-obs").value.trim(),
  }));
}

function montarTextoWhatsApp(dadosProposta, itens, totalFinal, validadeDias) {
  const linhas = itens.map((i, idx) => {
    const obs = i.observacao ? `\n   _Obs.: ${i.observacao}_` : "";
    const adic = i.adicional_valor > 0 ? ` (+Adic. ${formatBRL(i.adicional_valor)})` : "";
    return `*${idx + 1}. [${i.categoria}] ${i.descricao}*\n   Qtd: ${i.quantidade} ${i.unidade}${adic}${obs}`;
  });

  const localLinha = dadosProposta.endereco ? `*Local:* ${dadosProposta.endereco}\n` : "";
  const obsGeraisLinha = dadosProposta.observacoesGerais
    ? `\n*Observações Gerais:* ${dadosProposta.observacoesGerais}`
    : "";

  return (
    `====================================\n` +
    `*JF SERVIÇO — Elétrica, Pintura e Drywall*\n` +
    `_Qualidade, segurança e acabamento perfeito!_\n` +
    `Responsável: Fábio | WhatsApp: (11) 97603-7641\n` +
    `====================================\n\n` +
    `*Cliente:* ${dadosProposta.clienteNome || "Cliente"}\n` +
    `*Projeto / Obra:* ${dadosProposta.tituloObra || "Serviço Residencial/Comercial"}\n` +
    `${localLinha}` +
    `*Início previsto:* ${formatarDataBR(dadosProposta.dataInicio)} | *Entrega:* ${formatarDataBR(dadosProposta.prazoEntrega)}\n` +
    `*Validade da proposta:* ${validadeDias} dias\n\n` +
    `*ITENS E SERVIÇOS DETALHADOS:*\n` +
    `${linhas.join("\n\n")}\n\n` +
    `------------------------------------\n` +
    `*INVESTIMENTO TOTAL:* ${formatBRL(totalFinal)}\n` +
    `------------------------------------${obsGeraisLinha}\n\n` +
    `Fico à disposição para confirmarmos o início do serviço!`
  );
}

function atualizarCabecalhoProposta(dadosProposta, itensCount, totalFinal, validadeDias) {
  const el = document.getElementById("proposta-cabecalho-preview");
  if (!el) return;
  el.innerHTML = `
    <div class="proposta-cabecalho-top">
      <div>
        <div style="font-weight: 800; font-size: 0.98rem;">JF SERVIÇO — Proposta Técnica</div>
        <div style="font-size: 0.76rem; opacity: 0.9;">Fábio • WhatsApp: (11) 97603-7641</div>
      </div>
      <span class="pill pill-ok">Validade: ${validadeDias} dias</span>
    </div>
    <div class="proposta-meta-grid">
      <div><strong>Cliente:</strong> ${escapeHTML(dadosProposta.clienteNome || "—")}</div>
      <div><strong>Fone:</strong> ${escapeHTML(dadosProposta.clienteTelefone || "—")}</div>
      <div><strong>Obra:</strong> ${escapeHTML(dadosProposta.tituloObra || "—")}</div>
      <div><strong>Itens:</strong> ${itensCount} serviço(s)</div>
      <div><strong>Início:</strong> ${formatarDataBR(dadosProposta.dataInicio)}</div>
      <div><strong>Entrega:</strong> ${formatarDataBR(dadosProposta.prazoEntrega)}</div>
    </div>
    <div style="margin-top: 8px; font-size: 0.86rem; border-top: 1px solid rgba(255,255,255,0.2); padding-top: 8px;">
      <strong>Total Estimado:</strong> ${formatBRL(totalFinal)}
    </div>
  `;
}

function recalcularPreviewOrcamento() {
  const cal = {
    valor_hora_base: Number(document.getElementById("cal-hora")?.value || state.calibragem.valor_hora_base),
    taxa_deslocamento: Number(document.getElementById("cal-deslocamento")?.value || state.calibragem.taxa_deslocamento),
    margem_lucro_pct: Number(document.getElementById("cal-margem")?.value || state.calibragem.margem_lucro_pct),
    perda_eletrica_pct: Number(document.getElementById("cal-perda-eletrica")?.value || state.calibragem.perda_eletrica_pct),
    perda_drywall_pct: Number(document.getElementById("cal-perda-drywall")?.value || state.calibragem.perda_drywall_pct),
    perda_pintura_pct: Number(document.getElementById("cal-perda-pintura")?.value || state.calibragem.perda_pintura_pct),
    validade_orcamento_dias: Number(document.getElementById("cal-validade")?.value || state.calibragem.validade_orcamento_dias),
  };

  const perdasMap = {
    Eletrica: cal.perda_eletrica_pct / 100,
    Drywall: cal.perda_drywall_pct / 100,
    Pintura: cal.perda_pintura_pct / 100,
  };

  const cards = document.querySelectorAll("#itens-orcamento-container .item-card");
  const itens = [];
  let totalMo = 0;
  let totalAdic = 0;
  let totalMat = 0;
  let totalPerda = 0;

  cards.forEach((card, idx) => {
    const item = {
      categoria: card.querySelector(".item-cat").value,
      descricao: card.querySelector(".item-desc").value.trim() || "Serviço técnico",
      quantidade: Number(card.querySelector(".item-qtd").value || 0),
      unidade: card.querySelector(".item-un").value.trim() || "un",
      valor_unitario_mo: Number(card.querySelector(".item-mo").value || 0),
      adicional_valor: Number(card.querySelector(".item-adic").value || 0),
      custo_material_estimado: Number(card.querySelector(".item-mat").value || 0),
      observacao: card.querySelector(".item-obs").value.trim(),
    };
    itens.push(item);

    const subMo = item.quantidade * item.valor_unitario_mo;
    const subMat = item.custo_material_estimado;
    const perdaItem = subMat * (perdasMap[item.categoria] ?? 0.05);
    const subtotalCard = subMo + item.adicional_valor + subMat + perdaItem;

    totalMo += subMo;
    totalAdic += item.adicional_valor;
    totalMat += subMat;
    totalPerda += perdaItem;

    const tituloSub = card.querySelector(".item-subhead-titulo");
    if (tituloSub) {
      tituloSub.textContent = `Item #${idx + 1} • ${item.categoria} — ${item.descricao}`;
    }
    const badgeSub = card.querySelector(".item-subtotal-badge");
    if (badgeSub) {
      badgeSub.textContent = `Subtotal: ${formatBRL(subtotalCard)}`;
    }
  });

  const incluirDesl = document.getElementById("incluir-deslocamento")?.checked ?? true;
  const deslocamento = incluirDesl ? cal.taxa_deslocamento : 0;
  const subtotal = totalMo + totalAdic + totalMat + totalPerda + deslocamento;
  const margem = subtotal * (cal.margem_lucro_pct / 100);
  const totalFinal = subtotal + margem;

  if (document.getElementById("calc-mo")) {
    document.getElementById("calc-mo").textContent = formatBRL(totalMo + totalAdic + margem);
    document.getElementById("calc-mat").textContent = formatBRL(totalMat);
    document.getElementById("calc-perda").textContent = formatBRL(totalPerda);
    document.getElementById("calc-desl").textContent = formatBRL(deslocamento);
    document.getElementById("calc-total").textContent = formatBRL(totalFinal);
  }

  const dadosProposta = {
    clienteNome: document.getElementById("cli-nome")?.value.trim() || "",
    clienteTelefone: document.getElementById("cli-telefone")?.value.trim() || "",
    endereco: document.getElementById("cli-endereco")?.value.trim() || "",
    tituloObra: document.getElementById("obra-titulo")?.value.trim() || "",
    dataInicio: document.getElementById("obra-inicio")?.value || "",
    prazoEntrega: document.getElementById("obra-prazo")?.value || "",
    observacoesGerais: document.getElementById("obra-obs")?.value.trim() || "",
  };

  atualizarCabecalhoProposta(dadosProposta, itens.length, totalFinal, cal.validade_orcamento_dias);

  const texto = montarTextoWhatsApp(dadosProposta, itens, totalFinal, cal.validade_orcamento_dias);
  const previewEl = document.getElementById("whatsapp-preview");
  if (previewEl) previewEl.textContent = texto;

  let tel = dadosProposta.clienteTelefone.replace(/\D/g, "");
  if (tel && !tel.startsWith("55")) tel = `55${tel}`;
  const linkBtn = document.getElementById("btn-abrir-whatsapp");
  if (linkBtn) {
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
}

["cli-nome", "cli-telefone", "cli-endereco", "obra-titulo", "obra-inicio", "obra-prazo", "obra-obs", "incluir-deslocamento"].forEach(
  (id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("input", recalcularPreviewOrcamento);
    el.addEventListener("change", recalcularPreviewOrcamento);
  }
);

function renderCatalogoServicos() {
  const tbody = document.getElementById("tabela-servicos-base");
  if (!tbody) return;
  const lista = state.servicos || [];
  if (!lista.length) {
    tbody.innerHTML = `<tr><td colspan="4">Nenhum serviço pré-validado cadastrado.</td></tr>`;
    return;
  }
  tbody.innerHTML = lista
    .map(
      (s) => `
      <tr>
        <td><strong>${escapeHTML(s.nome)}</strong><br><small style="color: var(--texto-secundario);">${escapeHTML(s.descricao_padrao || "")}</small></td>
        <td><span class="pill pill-info">${escapeHTML(s.categoria)}</span></td>
        <td>${escapeHTML(s.unidade)}</td>
        <td><strong>${formatBRL(s.preco_mao_obra)}</strong>${Number(s.adicional_padrao || 0) > 0 ? `<br><small>+Adic. ${formatBRL(s.adicional_padrao)}</small>` : ""}</td>
      </tr>
    `
    )
    .join("");
}

document.getElementById("form-servico-base")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    categoria: document.getElementById("novo-srv-cat").value,
    nome: document.getElementById("novo-srv-nome").value.trim(),
    unidade: document.getElementById("novo-srv-un").value.trim() || "un",
    preco_mao_obra: Number(document.getElementById("novo-srv-mo").value),
    adicional_padrao: Number(document.getElementById("novo-srv-adic").value || 0),
    descricao_padrao: document.getElementById("novo-srv-desc").value.trim() || document.getElementById("novo-srv-nome").value.trim(),
    observacao_padrao: document.getElementById("novo-srv-obs").value.trim(),
  };

  try {
    const res = await fetch("/api/servicos-base", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "Erro ao salvar serviço.");
    e.target.reset();
    document.getElementById("novo-srv-un").value = "ponto";
    document.getElementById("novo-srv-adic").value = 0;
    showToast("Serviço pré-validado salvo e disponível no orçamento!");
    await carregarDashboard();
  } catch (err) {
    showToast(err.message || "Erro ao salvar serviço pré-validado.");
  }
});

// --- ESTOQUE ---
function atualizarPreviaConsumoEstoque() {
  const sel = document.getElementById("est-cons-item");
  const qtd = Number(document.getElementById("est-cons-qtd")?.value || 0);
  const custoUnit = Number(sel?.selectedOptions?.[0]?.dataset?.custo || 0);
  const custoObra = qtd * custoUnit;
  const el = document.getElementById("est-previa-custo");
  if (el) el.textContent = formatBRL(custoObra);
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
            `<option value="${escapeHTML(it.id)}" data-custo="${Number(it.custo_unitario_medio || 0)}">${escapeHTML(it.material_nome)} — Saldo: ${Number(it.quantidade_atual)} ${escapeHTML(it.unidade)} (${formatBRL(it.custo_unitario_medio)}/un)</option>`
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
            `<option value="${escapeHTML(o.id)}">${escapeHTML(o.titulo)}${o.cliente_nome ? ` (${escapeHTML(o.cliente_nome)})` : ""}</option>`
        )
        .join("");
    }
  }

  const termoEst = (document.getElementById("filtro-estoque")?.value || "").trim().toLowerCase();
  const itensFiltrados = itens.filter(
    (it) =>
      !termoEst ||
      (it.material_nome || "").toLowerCase().includes(termoEst) ||
      (it.categoria || "").toLowerCase().includes(termoEst)
  );

  const tbodySaldo = document.getElementById("tabela-estoque-saldo");
  if (!itensFiltrados.length) {
    tbodySaldo.innerHTML = `<tr><td colspan="4">Nenhum item encontrado no estoque.</td></tr>`;
  } else {
    tbodySaldo.innerHTML = itensFiltrados
      .map((it) => {
        const saldo = Number(it.quantidade_atual || 0);
        const custoMed = Number(it.custo_unitario_medio || 0);
        const totalEst = saldo * custoMed;
        return `
          <tr>
            <td><strong>${escapeHTML(it.material_nome)}</strong><br><small style="color: var(--texto-secundario);">${escapeHTML(it.categoria)}</small></td>
            <td><strong>${saldo}</strong> ${escapeHTML(it.unidade)}</td>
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
          ? `${escapeHTML(m.obra_titulo)}${m.cliente_nome ? ` — ${escapeHTML(m.cliente_nome)}` : ""}`
          : "Estoque geral";
        return `
          <tr>
            <td>${badge}<br><strong>${escapeHTML(m.material_nome)}</strong></td>
            <td>${obraInfo}${m.observacao ? `<br><small style="color: var(--texto-secundario);">${escapeHTML(m.observacao)}</small>` : ""}</td>
            <td>${Number(m.quantidade)} ${escapeHTML(m.unidade || "")}</td>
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

document.getElementById("est-cons-item")?.addEventListener("change", atualizarPreviaConsumoEstoque);
document.getElementById("est-cons-qtd")?.addEventListener("input", atualizarPreviaConsumoEstoque);

document.getElementById("form-estoque-entrada")?.addEventListener("submit", async (e) => {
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

document.getElementById("form-estoque-consumo")?.addEventListener("submit", async (e) => {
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
    if (state.obraSelecionadaId) {
      await abrirDetalheObra(state.obraSelecionadaId);
    }
  } catch (err) {
    showToast(err.message || "Erro ao consumir estoque.");
  }
});

// --- FINANCEIRO ---
document.getElementById("fin-comprovante")?.addEventListener("change", (e) => {
  const file = e.target.files?.[0];
  const preview = document.getElementById("fin-comprovante-preview");
  if (!file) {
    state.comprovanteTemp = { nome: null, url: null };
    if (preview) preview.innerHTML = "";
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    state.comprovanteTemp = { nome: file.name, url: reader.result };
    if (preview) {
      preview.innerHTML = `<img src="${reader.result}" alt="Comprovante" style="max-height: 110px; border-radius: 8px; border: 1px solid var(--borda-suave);" />`;
    }
  };
  reader.readAsDataURL(file);
});

function renderFinanceiro() {
  const res = state.financeiroResumo || {};
  document.getElementById("fin-kpi-recebido").textContent = formatBRL(res.total_recebido || 0);
  document.getElementById("fin-kpi-areceber").textContent = formatBRL(res.a_receber || 0);
  document.getElementById("fin-kpi-custos").textContent = formatBRL(res.custos_reais_totais || 0);

  const lucroEl = document.getElementById("fin-kpi-lucro");
  const lucro = Number(res.lucro_real || 0);
  lucroEl.textContent = formatBRL(lucro);
  lucroEl.style.color = lucro >= 0 ? "var(--verde-ok)" : "#DC2626";

  const selObra = document.getElementById("fin-obra");
  const obrasLista = state.financeiroObras?.length ? state.financeiroObras : state.obras;
  if (selObra) {
    selObra.innerHTML = obrasLista.length
      ? obrasLista.map((o) => `<option value="${escapeHTML(o.id)}">${escapeHTML(o.titulo)}${o.cliente_nome ? ` (${escapeHTML(o.cliente_nome)})` : ""}</option>`).join("")
      : `<option value="">Nenhuma obra cadastrada</option>`;
  }

  const tbodyObras = document.getElementById("tabela-financeiro-obras");
  if (!obrasLista.length) {
    tbodyObras.innerHTML = `<tr><td colspan="4">Nenhuma obra cadastrada.</td></tr>`;
  } else {
    tbodyObras.innerHTML = obrasLista
      .map((o) => {
        const fechado = Number(o.valor_total_fechado || 0);
        const rec = Number(o.valor_recebido || 0);
        const aRec = Math.max(0, fechado - rec);
        const gastos = Number(o.valor_materiais_real || 0) + Number(o.outras_despesas_real || 0);
        const lucroObra = rec - gastos;
        return `
          <tr>
            <td><strong>${escapeHTML(o.titulo)}</strong><br><small style="color: var(--texto-secundario);">${escapeHTML(o.cliente_nome || "—")}</small></td>
            <td><strong>Rec.:</strong> ${formatBRL(rec)}<br><small style="color: var(--texto-secundario);">A rec.: ${formatBRL(aRec)}</small></td>
            <td><strong>${formatBRL(gastos)}</strong></td>
            <td><strong style="color: ${lucroObra >= 0 ? "var(--verde-ok)" : "#DC2626"};">${formatBRL(lucroObra)}</strong></td>
          </tr>
        `;
      })
      .join("");
  }

  const termoFin = (document.getElementById("filtro-fin-texto")?.value || "").trim().toLowerCase();
  const tipoFin = document.getElementById("filtro-fin-tipo")?.value || "";
  const lancs = (state.financeiroLancamentos || []).filter((l) => {
    const matchTexto =
      !termoFin ||
      (l.descricao || "").toLowerCase().includes(termoFin) ||
      (l.obra_titulo || "").toLowerCase().includes(termoFin) ||
      (l.categoria || "").toLowerCase().includes(termoFin);
    const matchTipo = !tipoFin || l.tipo === tipoFin;
    return matchTexto && matchTipo;
  });

  const tbodyExt = document.getElementById("tabela-financeiro-extrato");
  if (!lancs.length) {
    tbodyExt.innerHTML = `<tr><td colspan="4">Nenhum lançamento financeiro encontrado.</td></tr>`;
  } else {
    tbodyExt.innerHTML = lancs
      .map((l) => {
        const isRec = l.tipo === "RECEBIMENTO";
        const pill = isRec ? `<span class="pill pill-ok">Recebimento</span>` : `<span class="pill pill-warn">Gasto</span>`;
        const compHtml = l.comprovante_url
          ? `<a href="${escapeHTML(l.comprovante_url)}" target="_blank" rel="noopener noreferrer" style="color: var(--azul-royal); font-weight: 600;">Ver nota</a>`
          : `<span style="color: var(--texto-secundario);">—</span>`;
        return `
          <tr>
            <td>${formatarDataBR(l.data_lancamento)}<br>${pill}</td>
            <td><strong>${escapeHTML(l.descricao)}</strong><br><small style="color: var(--texto-secundario);">${escapeHTML(l.obra_titulo)} • ${escapeHTML(l.categoria)}</small></td>
            <td><strong style="color: ${isRec ? "var(--verde-ok)" : "#DC2626"};">${isRec ? "+" : "-"} ${formatBRL(l.valor)}</strong></td>
            <td>${compHtml}</td>
          </tr>
        `;
      })
      .join("");
  }
}

async function carregarFinanceiro() {
  try {
    const res = await fetch("/api/financeiro");
    if (!res.ok) return;
    const data = await res.json();
    state.financeiroResumo = data.resumo || null;
    state.financeiroLancamentos = data.lancamentos || [];
    state.financeiroObras = data.obras || [];
    renderFinanceiro();
  } catch (err) {
    console.warn("Erro ao carregar financeiro:", err.message);
  }
}

document.getElementById("form-financeiro")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    obra_id: document.getElementById("fin-obra").value,
    tipo: document.getElementById("fin-tipo").value,
    categoria: document.getElementById("fin-categoria").value,
    descricao: document.getElementById("fin-descricao").value.trim(),
    valor: Number(document.getElementById("fin-valor").value),
    data_lancamento: document.getElementById("fin-data").value || null,
    comprovante_nome: state.comprovanteTemp.nome,
    comprovante_url: state.comprovanteTemp.url,
  };

  try {
    const res = await fetch("/api/financeiro/lancamentos", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "Erro ao salvar lançamento.");
    e.target.reset();
    state.comprovanteTemp = { nome: null, url: null };
    document.getElementById("fin-comprovante-preview").innerHTML = "";
    showToast("Lançamento financeiro salvo!");
    await carregarFinanceiro();
    await carregarDashboard();
  } catch (err) {
    showToast(err.message || "Erro ao salvar lançamento.");
  }
});

// --- FORMS DE ORÇAMENTO, COMPRA E CALIBRAGEM ---
function copiarMensagemWhatsApp() {
  const texto = document.getElementById("whatsapp-preview").textContent;
  navigator.clipboard.writeText(texto).then(() => showToast("Mensagem copiada para a área de transferência."));
}

document.getElementById("form-orcamento")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const payload = {
    cliente_nome: document.getElementById("cli-nome").value.trim(),
    cliente_telefone: document.getElementById("cli-telefone").value.trim(),
    cliente_endereco: document.getElementById("cli-endereco").value.trim(),
    titulo_obra: document.getElementById("obra-titulo").value.trim(),
    data_inicio_previsto: document.getElementById("obra-inicio")?.value || null,
    prazo_entrega: document.getElementById("obra-prazo").value || null,
    observacoes_gerais: document.getElementById("obra-obs")?.value.trim() || "",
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
    await carregarClientes();
  } catch (err) {
    showToast("Erro ao salvar no servidor. Verifique a conexão com o banco.");
  }
});

document.getElementById("form-compra")?.addEventListener("submit", async (e) => {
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
    await carregarFornecedores();
  } catch (err) {
    showToast("Erro ao registrar compra.");
  }
});

document.getElementById("form-calibragem")?.addEventListener("submit", async (e) => {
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

async function carregarCategorias() {
  try {
    const res = await fetch("/api/categorias");
    if (!res.ok) return;
    const data = await res.json();
    if (Array.isArray(data.categorias) && data.categorias.length) {
      state.categorias = data.categorias.map((c) => c.nome);
      atualizarSelectsCategorias();
    }
  } catch (err) {
    console.warn("Categorias padrão mantidas:", err.message);
  }
}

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
    renderCatalogoServicos();
    atualizarSelectsServicos();
    renderDashboard();
    renderEstoque(state.estoqueItens, state.estoqueMovimentacoes, state.obras);
    if (state.obraSelecionadaId) {
      await abrirDetalheObra(state.obraSelecionadaId);
    }
  } catch (err) {
    console.warn("Modo inicial/offline:", err.message);
  }
}

async function inicializarDadosSistema() {
  await Promise.all([
    carregarCategorias(),
    carregarDashboard(),
    carregarEstoque(),
    carregarFinanceiro(),
    carregarClientes(),
    carregarFornecedores(),
  ]);
}

// Suporte a instalação PWA
let deferredPrompt;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPrompt = e;
  const btnInstall = document.getElementById("btn-install-pwa");
  if (btnInstall) {
    btnInstall.style.display = "inline-flex";
    btnInstall.addEventListener("click", async () => {
      deferredPrompt.prompt();
      await deferredPrompt.userChoice;
      btnInstall.style.display = "none";
    });
  }
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/service-worker.js").catch(() => {});
  });
}

// Inicialização
atualizarEstadoAuthUI();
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
renderCatalogoServicos();
renderDashboard();
renderEstoque([], [], []);
inicializarDadosSistema();