/* THE MISSING MOVE — interface do app.
   Sprint 1: casca visual, navegação, conexão e estados vazios.
   Sem framework e sem build: roda direto no navegador servido pelo FastAPI. */
(function () {
  "use strict";

  var NAV = [
    { id: "inicio", label: "Início", icon: "home" },
    { id: "melhorias", label: "Melhorias", icon: "target" },
    { id: "revisao", label: "Revisão", icon: "book" },
    { id: "treino", label: "Treino", icon: "dumbbell" },
    { id: "config", label: "Configurações", icon: "settings" }
  ];

  var DEMO_KEY = "tmm.demo.profile";
  var IS_DEMO = /^(file|oc-preview):$/.test(location.protocol) || new URLSearchParams(location.search).has("demo");
  var PIECES = { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };

  var state = {
    booted: false,
    demo: IS_DEMO,
    profile: null,
    counts: {},
    settings: {},
    engine: {},
    sync: {},
    analysis: {},
    version: "0.2.0",
    page: "inicio",
    error: "",
    pendingOffline: ""
  };

  var appEl = document.getElementById("app");
  var toastEl = document.getElementById("toast");
  var toastTimer = null;
  var syncing = false;

  /* ------------------------------------------------------------------------
     Utilidades
     ------------------------------------------------------------------------ */

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function icon(name, extraClass) {
    return '<svg class="ico ' + (extraClass || "") + '" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  }

  function firstName(name) {
    return String(name || "").trim().split(/\s+/)[0] || "jogador";
  }

  function initials(name) {
    var clean = String(name || "").trim();
    if (!clean) return "?";
    var parts = clean.split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function readLocal(key) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (error) {
      return null;
    }
  }

  function writeLocal(key, value) {
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      /* file:// pode bloquear localStorage; o app continua funcionando. */
    }
  }

  function demoProfile(username) {
    return {
      username: username,
      display_name: username,
      platform: "demo",
      rating_bullet: 548,
      rating_blitz: 612,
      rating_rapid: null,
      rating_daily: null,
      avatar: "",
      url: "https://www.chess.com/member/" + encodeURIComponent(username),
      connected_at: new Date().toISOString()
    };
  }

  function demoCounts() {
    return { games: 0, done: 0, pending: 0, analyzing: 0, error: 0, events: 0, moves: 0, drills: 0 };
  }

  function applyDemoChrome() {
    state.counts = demoCounts();
    state.settings = { auto_sync: true, time_classes: ["bullet"], max_games: 300, depth: 12, threads: 4, hash_mb: 256 };
    state.engine = { available: true, label: "Stockfish (demonstração)", depth: 12 };
    state.sync = { status: "idle", message: "Modo demonstração", last: "", last_try: "" };
    state.analysis = { message: "", last: "", generation: 0, engine_message: "" };
  }

  function applyState(data) {
    state.profile = data.profile || null;
    state.counts = data.counts || {};
    state.settings = data.settings || {};
    state.engine = data.engine || {};
    state.sync = data.sync || {};
    state.analysis = data.analysis || {};
    state.version = data.version || state.version;
  }

  function currentRoute() {
    var raw = location.hash.replace(/^#\/?/, "").split("?")[0];
    return raw || "inicio";
  }

  function setRoute(page) {
    if (currentRoute() === page) {
      render();
      return;
    }
    location.hash = "#/" + page;
  }

  function toast(message, kind) {
    if (!toastEl) return;
    window.clearTimeout(toastTimer);
    toastEl.textContent = message;
    toastEl.className = "toast is-visible" + (kind === "error" ? " is-error" : "");
    toastTimer = window.setTimeout(function () {
      toastEl.className = "toast";
    }, 3400);
  }

  function pageTitle(page) {
    for (var i = 0; i < NAV.length; i++) {
      if (NAV[i].id === page) return NAV[i].label;
    }
    return "Início";
  }

  function syncLabel() {
    if (state.demo) return "Modo demonstração";
    var status = (state.sync && state.sync.status) || "idle";
    if (status === "running") return "Sincronizando...";
    if (status === "error") return "Falha no sync";
    if (status === "ok") return "Sincronizado";
    return "Pronto";
  }

  function syncDotClass() {
    if (state.demo) return "dot-yellow";
    var status = (state.sync && state.sync.status) || "idle";
    if (status === "running") return "dot-blue";
    if (status === "error") return "dot-red";
    if (status === "ok") return "dot-green";
    return "dot-yellow";
  }

  function statCard(label, value, hint, iconName, green) {
    return '' +
      '<section class="card stat-card' + (green ? " is-green" : "") + '">' +
        '<div class="stat-label">' + icon(iconName, "ico-sm") + esc(label) + '</div>' +
        '<div class="stat-value">' + esc(value) + '</div>' +
        '<div class="stat-hint">' + esc(hint) + '</div>' +
      '</section>';
  }

  function pageHead(eyebrow, title, subtitle, action) {
    return '' +
      '<div class="page-head">' +
        '<div>' +
          '<span class="eyebrow">' + esc(eyebrow) + '</span>' +
          '<h2>' + esc(title) + '</h2>' +
          '<p>' + esc(subtitle) + '</p>' +
        '</div>' +
        (action || "") +
      '</div>';
  }

  function demoBanner() {
    if (!state.demo) return "";
    return '' +
      '<div class="demo-banner">' +
        '<span class="demo-icon">' + icon("spark") + '</span>' +
        '<div><strong>Modo demonstração</strong><p>As telas estão com dados simulados. O app real usa suas partidas do Chess.com.</p></div>' +
      '</div>';
  }

  function setupBanner() {
    return '' +
      '<div class="setup-banner">' +
        '<span class="setup-icon">♜</span>' +
        '<div><strong>Primeiro passo: trazer suas partidas</strong>' +
        '<p>Conecte o Chess.com ou importe um PGN. A análise começa automaticamente.</p></div>' +
        '<button type="button" class="btn btn-primary btn-sm" data-action="sync">' +
          icon("sync", "ico-sm") + 'Sincronizar agora' +
        '</button>' +
      '</div>';
  }

  /* ------------------------------------------------------------------------
     Renderização de base
     ------------------------------------------------------------------------ */

  function renderBoot() {
    return '' +
      '<div class="boot">' +
        '<span class="brand-mark">♞</span>' +
        '<p>Preparando seu treino...</p>' +
        '<span class="spinner"></span>' +
      '</div>';
  }

  function decorBoard() {
    var rows = [
      "r . b . k . . r",
      "p p p p . p p p",
      ". . n . . . . .",
      ". . . . . . . .",
      ". . . P p . . q",
      ". . . . . n . .",
      "P P P . . P P P",
      "R N B Q R . K ."
    ];
    var html = "";
    for (var r = 0; r < rows.length; r++) {
      var cells = rows[r].split(" ");
      for (var f = 0; f < cells.length; f++) {
        var token = cells[f];
        var light = (r + f) % 2 === 0;
        var isWhite = token !== "." && token === token.toUpperCase();
        var piece = token !== "." ? '<span class="' + (isWhite ? "pw" : "pb") + '">' + PIECES[token.toLowerCase()] + '</span>' : "";
        var mark = (r === 5 && f === 5) ? '<span class="mark"></span>' : "";
        html += '<div class="deco-sq ' + (light ? "light" : "dark") + '">' + mark + piece + '</div>';
      }
    }
    return html;
  }

  function renderConnect() {
    var bootError = state.error
      ? '<div class="alert alert-error">' + icon("alert") + '<span>' + esc(state.error) + '</span></div>' +
        '<button type="button" class="btn btn-secondary btn-block" data-action="retry-boot">Tentar de novo</button>'
      : "";

    return '' +
      '<div class="connect">' +
        '<section class="connect-side">' +
          '<a class="brand brand-lg" href="#/inicio">' +
            '<span class="brand-mark">♞</span>' +
            '<span class="brand-word"><span>THE MISSING</span><strong>MOVE</strong></span>' +
          '</a>' +
          '<div class="connect-copy">' +
            '<span class="eyebrow">Seu treinador de bullet</span>' +
            '<h1>Descubra o lance que está <em>faltando</em>.</h1>' +
            '<p>O Stockfish analisa suas partidas, mostra a posição real de cada erro e transforma o erro em treino. Sem planilha, sem teoria solta.</p>' +
            '<ul class="feature-list">' +
              '<li>' + icon("check") + 'Veja o que você jogou, o que era melhor e por quê.</li>' +
              '<li>' + icon("check") + 'Entenda o garfo de cavalo que mais aparece nas suas partidas.</li>' +
              '<li>' + icon("check") + 'Treine as posições erradas até elas deixarem de ser erro.</li>' +
            '</ul>' +
          '</div>' +
          '<div class="deco-board">' + decorBoard() + '</div>' +
          '<div class="board-badge">' +
            '<span class="badge-knight">♞</span>' +
            '<div><strong>Garfo de cavalo</strong><small>rei + torre</small></div>' +
          '</div>' +
          '<p class="connect-note">Feito para bullet 1+0 · roda no seu PC</p>' +
        '</section>' +
        '<section class="connect-main">' +
          '<div class="connect-card">' +
            '<div class="connect-logo">♞</div>' +
            '<span class="eyebrow">Bem-vindo</span>' +
            '<h2>Entrar com Chess.com</h2>' +
            '<p>Use seu usuário público. Sem senha, sem cadastro.</p>' +
            '<form data-connect-form novalidate>' +
              '<label class="field">' +
                '<span>Usuário do Chess.com</span>' +
                '<div class="input-wrap"><span class="at">@</span>' +
                  '<input id="username" name="username" type="text" autocomplete="username" spellcheck="false" placeholder="ex.: Rakerls" aria-label="Usuário do Chess.com">' +
                '</div>' +
              '</label>' +
              '<div class="connect-error" data-connect-error>' + bootError + '</div>' +
              '<button type="submit" class="btn btn-primary btn-block btn-lg" data-connect-btn>' +
                '<span class="pawn">♟</span> Entrar com Chess.com' +
              '</button>' +
            '</form>' +
            '<div class="connect-divider"><span>ou</span></div>' +
            '<button type="button" class="btn btn-secondary btn-block" data-action="connect-offline">Importar PGN manualmente</button>' +
            '<p class="fineprint">Sem senha. O app lê apenas seu perfil e suas partidas públicas do Chess.com.</p>' +
            (state.demo ? '<button type="button" class="link-btn" data-action="demo-connect">Testar com uma conta de exemplo</button>' : "") +
          '</div>' +
          '<p class="connect-foot">Nada é enviado para servidores nossos. A análise roda no seu PC.</p>' +
        '</section>' +
      '</div>';
  }

  function renderSidebar(page) {
    var profile = state.profile || {};
    var rating = profile.rating_bullet || profile.player_rating;
    var navHtml = NAV.map(function (item) {
      return '<button type="button" class="nav-item' + (item.id === page ? " is-active" : "") + '" data-action="nav" data-view="' + item.id + '">' +
        icon(item.icon) +
        '<span>' + esc(item.label) + '</span>' +
      '</button>';
    }).join("");

    return '' +
      '<aside class="sidebar">' +
        '<a class="brand" href="#/inicio" data-action="nav" data-view="inicio">' +
          '<span class="brand-mark">♞</span>' +
          '<span class="brand-word"><span>THE MISSING</span><strong>MOVE</strong></span>' +
        '</a>' +
        '<nav class="nav" aria-label="Menu principal">' + navHtml + '</nav>' +
        '<div class="sidebar-foot">' +
          '<div class="engine-line">' +
            '<span class="dot ' + (state.engine && state.engine.available ? "dot-green" : "dot-yellow") + '"></span>' +
            '<span>' + esc((state.engine && state.engine.label) || "Stockfish não iniciado") + '</span>' +
          '</div>' +
          '<button type="button" class="profile-mini" data-action="nav" data-view="config">' +
            '<span class="avatar">' + esc(initials(profile.username)) + '</span>' +
            '<span class="profile-meta"><strong>' + esc(profile.username || "?") + '</strong>' +
              '<small>' + (rating ? "Bullet " + esc(rating) : "Sem rating") + '</small></span>' +
            icon("chevron", "ico-sm") +
          '</button>' +
        '</div>' +
      '</aside>';
  }

  function renderTopbar(page) {
    return '' +
      '<header class="topbar">' +
        '<div class="topbar-title">' +
          '<span class="eyebrow">The Missing Move</span>' +
          '<h1>' + esc(pageTitle(page)) + '</h1>' +
        '</div>' +
        '<div class="topbar-actions">' +
          (state.demo ? '<span class="chip chip-demo">Demonstração</span>' : "") +
          '<span class="sync-chip" data-sync-chip><span class="dot ' + syncDotClass() + '"></span>' + esc(syncLabel()) + '</span>' +
          '<button type="button" class="btn btn-primary btn-sm" data-action="sync">' +
            icon("sync", "ico-sm") + 'Sincronizar' +
          '</button>' +
        '</div>' +
      '</header>';
  }

  function renderShell(page, content) {
    return '' +
      '<div class="shell">' +
        renderSidebar(page) +
        '<div class="main">' +
          renderTopbar(page) +
          '<main class="content">' + content + '</main>' +
        '</div>' +
      '</div>';
  }

  /* ------------------------------------------------------------------------
     Telas
     ------------------------------------------------------------------------ */

  function viewInicio() {
    var counts = state.counts || {};
    var done = Number(counts.done || 0);
    var games = Number(counts.games || 0);
    var events = Number(counts.events || 0);
    var drills = Number(counts.drills || 0);
    var name = firstName((state.profile || {}).username);

    return '' +
      pageHead("Visão geral", "Olá, " + name, "Seu plano de melhoria para bullet, baseado nas suas próprias partidas.",
        '<button type="button" class="btn btn-secondary" data-action="sync">' + icon("sync", "ico-sm") + 'Atualizar</button>') +
      demoBanner() +
      (done === 0 ? setupBanner() : "") +
      '<div class="stat-grid">' +
        statCard("TMM", "—", "índice de precisão", "target", true) +
        statCard("Partidas", String(games), done + " analisada(s)", "book") +
        statCard("Erros", String(events), "graves, erros e imprecisões", "alert") +
        statCard("Exercícios", String(drills), "na fila de treino", "dumbbell") +
      '</div>' +
      '<div class="two-col">' +
        '<section class="card focus-card">' +
          '<div class="focus-body">' +
            '<div class="focus-icon">♞</div>' +
            '<span class="eyebrow">Foco recomendado</span>' +
            '<h3>Garfo de cavalo: rei + torre</h3>' +
            '<p>O cavalo salta, dá xeque e ataca a torre ao mesmo tempo. Antes de mover, veja as casas de onde um cavalo pode dar xeque duplo e controle o salto.</p>' +
            '<button type="button" class="btn btn-ghost" data-action="nav" data-view="melhorias">Ver aulas ' + icon("arrow", "ico-sm") + '</button>' +
          '</div>' +
          '<figure class="focus-board">' +
            '<div data-fork-board></div>' +
            '<figcaption>Exemplo: o cavalo salta para f3 e ataca rei + torre.</figcaption>' +
          '</figure>' +
        '</section>' +
        '<section class="card section-card">' +
          '<div class="section-head"><div><h3>Plano de hoje</h3><p>Três passos curtos.</p></div>' + icon("clock") + '</div>' +
          '<div class="plan-list">' +
            '<div class="plan-item"><span class="plan-num">1</span><div><strong>Sincronizar partidas</strong><small>traga os jogos novos do Chess.com</small></div></div>' +
            '<div class="plan-item"><span class="plan-num">2</span><div><strong>Revisar 3 erros</strong><small>veja a posição e o lance melhor</small></div></div>' +
            '<div class="plan-item"><span class="plan-num">3</span><div><strong>Treinar 5 posições</strong><small>repita até acertar de memória</small></div></div>' +
          '</div>' +
        '</section>' +
      '</div>' +
      '<section class="card section-card">' +
        '<div class="section-head"><div><h3>Últimas partidas</h3><p>As análises mais recentes aparecem aqui.</p></div>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-action="nav" data-view="revisao">Ver todas ' + icon("arrow", "ico-sm") + '</button></div>' +
        '<div class="table-empty" aria-hidden="true">' +
          '<div class="table-empty-row"><span></span><span></span><span></span><span></span></div>' +
          '<div class="table-empty-row"><span></span><span></span><span></span><span></span></div>' +
          '<div class="table-empty-row"><span></span><span></span><span></span><span></span></div>' +
        '</div>' +
        (done === 0
          ? '<p class="fineprint" style="margin-top:12px">Nenhuma partida analisada ainda. Sincronize ou importe um PGN para começar.</p>'
          : "") +
      '</section>';
  }

  function viewMelhorias() {
    return '' +
      pageHead("Padrões", "Melhorias", "O que mais custa pontos nas suas partidas, em ordem de prioridade.", "") +
      demoBanner() +
      '<div class="two-col">' +
        '<section class="card section-card">' +
          '<div class="section-head"><div><h3>Seus padrões</h3><p>Agrupados por tipo de erro.</p></div>' + icon("target") + '</div>' +
          '<div class="empty-block">' +
            '<span class="empty-icon">' + icon("target") + '</span>' +
            '<h3>Nenhum padrão ainda</h3>' +
            '<p>Quando o Stockfish terminar de analisar, os erros aparecem aqui agrupados por tipo, com custo em win-probability, fases e aberturas.</p>' +
            '<button type="button" class="btn btn-primary btn-sm" data-action="sync">' + icon("sync", "ico-sm") + 'Sincronizar partidas</button>' +
          '</div>' +
        '</section>' +
        '<section class="card section-card">' +
          '<div class="section-head"><div><h3>O que será medido</h3><p>Sem achismo.</p></div>' + icon("spark") + '</div>' +
          '<ul class="check-list">' +
            '<li>Peças penduradas e peças sem defesa.</li>' +
            '<li>Garfos de cavalo, especialmente rei + torre.</li>' +
            '<li>Trocas ruins e material entregue.</li>' +
            '<li>Erros por relógio: 0-3s, 3-10s, 10-30s e 30s+.</li>' +
            '<li>Aberturas em que você erra mais.</li>' +
          '</ul>' +
        '</section>' +
      '</div>' +
      '<section class="card section-card">' +
        '<div class="section-head"><div><h3>Aberturas</h3><p>Onde a abertura vira problema.</p></div>' + icon("book") + '</div>' +
        '<div class="mini-empty">' +
          '<span class="mini-icon">' + icon("book") + '</span>' +
          '<div><strong>Ainda sem dados de abertura</strong><small>As linhas em que você mais erra vão aparecer aqui, com sugestões de estudo.</small></div>' +
        '</div>' +
      '</section>';
  }

  function viewRevisao() {
    return '' +
      pageHead("Partida a partida", "Revisão", "Abra uma partida, veja o tabuleiro e pule direto para os erros.", "") +
      demoBanner() +
      '<section class="card section-card">' +
        '<div class="section-head"><div><h3>Partidas analisadas</h3><p>Filtre por cor, resultado ou abertura.</p></div>' + icon("book") + '</div>' +
        '<div class="empty-block">' +
          '<span class="empty-icon">' + icon("book") + '</span>' +
          '<h3>Nenhuma partida analisada</h3>' +
          '<p>Depois da sincronização, cada partida abre com o tabuleiro, a lista de lances, o gráfico de avaliação e atalhos para os erros.</p>' +
          '<button type="button" class="btn btn-primary btn-sm" data-action="sync">' + icon("sync", "ico-sm") + 'Sincronizar partidas</button>' +
        '</div>' +
      '</section>';
  }

  function viewTreino() {
    var counts = state.counts || {};
    var drills = Number(counts.drills || 0);
    return '' +
      pageHead("Repetição espaçada", "Treino", "As posições em que você errou voltam até você acertar de memória.", "") +
      demoBanner() +
      '<div class="stat-grid">' +
        statCard("Na fila", String(drills), "posições para hoje", "clock", true) +
        statCard("Aprendidos", "0", "3 acertos seguidos", "check") +
        statCard("Precisão", "—", "nos exercícios", "target") +
        statCard("Sequência", "0", "dias treinando", "spark") +
      '</div>' +
      '<section class="card section-card">' +
        '<div class="section-head"><div><h3>Seu treino</h3><p>Cada erro vira um exercício com a posição original.</p></div>' + icon("dumbbell") + '</div>' +
        '<div class="empty-block">' +
          '<span class="empty-icon">' + icon("dumbbell") + '</span>' +
          '<h3>Nenhum exercício ainda</h3>' +
          '<p>Os exercícios nascem dos seus erros graves e erros. Você vê a posição, escolhe o lance e recebe a explicação do Stockfish.</p>' +
          '<button type="button" class="btn btn-secondary btn-sm" data-action="sync">' + icon("sync", "ico-sm") + 'Buscar partidas' + '</button>' +
        '</div>' +
      '</section>';
  }

  function viewConfig() {
    var profile = state.profile || {};
    var settings = state.settings || {};
    var engine = state.engine || {};
    var counts = state.counts || {};
    var rating = profile.rating_bullet || profile.player_rating;
    var platform = profile.platform === "demo" ? "Demonstração" : (profile.platform === "local" ? "Conta local" : "Chess.com");
    var classes = (settings.time_classes || ["bullet"]).join(", ");
    var reportButton = state.demo
      ? '<button type="button" class="btn btn-secondary btn-sm" data-action="soon">Baixar relatório</button>'
      : '<a class="btn btn-secondary btn-sm" href="/api/export/report" target="_blank" rel="noopener">Baixar relatório</a>';

    return '' +
      pageHead("Preferências", "Configurações", "Conta, sincronização, engine e dados locais.", "") +
      demoBanner() +
      '<div class="settings-grid">' +
        '<section class="card settings-card">' +
          '<div class="section-head"><div><h3>Conta</h3><p>Seu perfil público.</p></div>' + icon("plug") + '</div>' +
          '<div class="account-row">' +
            '<span class="avatar">' + esc(initials(profile.username)) + '</span>' +
            '<div><strong>' + esc(profile.username || "—") + '</strong>' +
              '<small>' + esc(platform) + (rating ? " · Bullet " + esc(rating) : "") + '</small></div>' +
          '</div>' +
          '<div class="kv">' +
            '<div class="kv-row"><span>Blitz</span><strong>' + esc(profile.rating_blitz || "—") + '</strong></div>' +
            '<div class="kv-row"><span>Rapid</span><strong>' + esc(profile.rating_rapid || "—") + '</strong></div>' +
          '</div>' +
          '<div class="card-actions">' +
            '<button type="button" class="btn btn-secondary btn-sm" data-action="disconnect">Desconectar</button>' +
          '</div>' +
        '</section>' +
        '<section class="card settings-card">' +
          '<div class="section-head"><div><h3>Sincronização</h3><p>Partidas novas do Chess.com.</p></div>' + icon("sync") + '</div>' +
          '<div class="switch-row"><span>Sincronizar automaticamente</span>' +
            '<button type="button" class="switch' + (settings.auto_sync ? " is-on" : "") + '" data-action="soon" aria-label="Sincronizar automaticamente"></button>' +
          '</div>' +
          '<div class="kv">' +
            '<div class="kv-row"><span>Status</span><strong>' + esc(syncLabel()) + '</strong></div>' +
            '<div class="kv-row"><span>Modalidades</span><strong>' + esc(classes) + '</strong></div>' +
            '<div class="kv-row"><span>Última sync</span><strong>' + esc((state.sync && state.sync.last) || "—") + '</strong></div>' +
          '</div>' +
          '<div class="card-actions">' +
            '<button type="button" class="btn btn-primary btn-sm" data-action="sync">' + icon("sync", "ico-sm") + 'Sincronizar agora</button>' +
            '<button type="button" class="btn btn-secondary btn-sm" data-action="soon">Importar PGN</button>' +
          '</div>' +
        '</section>' +
        '<section class="card settings-card">' +
          '<div class="section-head"><div><h3>Engine</h3><p>Stockfish no seu PC.</p></div>' + icon("spark") + '</div>' +
          '<div class="kv">' +
            '<div class="kv-row"><span>Status</span><strong>' + (engine.available ? "Disponível" : "Não encontrado") + '</strong></div>' +
            '<div class="kv-row"><span>Engine</span><strong>' + esc(engine.label || "—") + '</strong></div>' +
            '<div class="kv-row"><span>Profundidade</span><strong>' + esc(engine.depth || settings.depth || 12) + '</strong></div>' +
          '</div>' +
          '<div class="card-actions">' +
            '<button type="button" class="btn btn-secondary btn-sm" data-action="soon">Reanalisar tudo</button>' +
          '</div>' +
        '</section>' +
        '<section class="card settings-card">' +
          '<div class="section-head"><div><h3>Dados</h3><p>Fica tudo no seu computador.</p></div>' + icon("database") + '</div>' +
          '<div class="kv">' +
            '<div class="kv-row"><span>Partidas</span><strong>' + esc(counts.games || 0) + '</strong></div>' +
            '<div class="kv-row"><span>Lances analisados</span><strong>' + esc(counts.moves || 0) + '</strong></div>' +
            '<div class="kv-row"><span>Erros encontrados</span><strong>' + esc(counts.events || 0) + '</strong></div>' +
            '<div class="kv-row"><span>Exercícios</span><strong>' + esc(counts.drills || 0) + '</strong></div>' +
          '</div>' +
          '<div class="card-actions">' + reportButton +
            '<button type="button" class="btn btn-secondary btn-sm" data-action="soon">Limpar análise</button>' +
          '</div>' +
        '</section>' +
      '</div>' +
      '<div class="settings-foot">' +
        '<span>The Missing Move v' + esc(state.version) + ' · banco local</span>' +
        '<span>Sem senha · sem nuvem · sem custo mensal</span>' +
      '</div>';
  }

  var VIEWS = {
    inicio: viewInicio,
    melhorias: viewMelhorias,
    revisao: viewRevisao,
    treino: viewTreino,
    config: viewConfig
  };

  function mountWidgets() {
    if (!window.TMM_BOARD) return;
    var forkHost = appEl.querySelector("[data-fork-board]");
    if (!forkHost) return;
    var board = window.TMM_BOARD.create(forkHost, {
      fen: "6k1/5ppp/8/4n3/8/8/5PPP/4R1K1 b - - 0 1",
      orientation: "white",
      interactive: false,
      label: "Exemplo de garfo de cavalo: cavalo em e5 pode saltar para f3"
    });
    board.setArrows([{ from: "e5", to: "f3", color: "red" }]);
    board.el.classList.add("is-mini");
  }

  function render() {
    if (!state.booted) {
      appEl.innerHTML = renderBoot();
      return;
    }
    if (!state.profile) {
      appEl.innerHTML = renderConnect();
      return;
    }
    if (!location.hash) {
      history.replaceState(null, "", "#/inicio");
    }
    var page = currentRoute();
    if (!VIEWS[page]) page = "inicio";
    state.page = page;
    appEl.innerHTML = renderShell(page, VIEWS[page]());
    mountWidgets();
  }

  /* ------------------------------------------------------------------------
     Ações
     ------------------------------------------------------------------------ */

  async function refresh() {
    var data = await TMM_API.get("/api/state");
    applyState(data);
  }

  function setConnectBusy(busy) {
    var button = document.querySelector("[data-connect-btn]");
    if (!button) return;
    button.disabled = busy;
    button.innerHTML = busy
      ? '<span class="spinner"></span> Conectando...'
      : '<span class="pawn">♟</span> Entrar com Chess.com';
  }

  function setConnectError(message, canOffline) {
    var box = document.querySelector("[data-connect-error]");
    if (!box) return;
    if (!message) {
      box.innerHTML = "";
      return;
    }
    box.innerHTML = '<div class="alert alert-error">' + icon("alert") + '<span>' + esc(message) + '</span></div>' +
      (canOffline
        ? '<button type="button" class="btn btn-secondary btn-block" data-action="connect-offline">Continuar offline e importar PGN</button>'
        : "");
  }

  async function doConnect(offline) {
    var input = document.getElementById("username");
    var username = (input && input.value ? input.value : "").trim().replace(/^@+/, "");
    if (!username) {
      setConnectError("Digite seu usuário do Chess.com para continuar.", false);
      if (input) input.focus();
      return;
    }

    state.error = "";
    state.pendingOffline = "";
    setConnectError("", false);
    setConnectBusy(true);

    if (state.demo) {
      state.profile = demoProfile(username);
      if (offline) {
        state.profile.platform = "local";
        state.profile.url = "";
      }
      writeLocal(DEMO_KEY, state.profile);
      applyDemoChrome();
      state.booted = true;
      setConnectBusy(false);
      toast(offline ? "Conta local conectada no modo demonstração." : "Conta conectada no modo demonstração.");
      setRoute("inicio");
      return;
    }

    try {
      await TMM_API.post("/api/connect", { username: username, offline: !!offline });
      await refresh();
      setRoute("inicio");
      toast(offline
        ? "Conta local conectada. Importe um PGN em Configurações."
        : "Conta conectada. Buscando suas partidas...");
      if (!offline) pollSync(0);
    } catch (error) {
      state.pendingOffline = (error.detail && error.detail.can_offline) ? username : "";
      setConnectError(error.message || "Não consegui conectar. Tente de novo.", !!state.pendingOffline);
      setConnectBusy(false);
    }
  }

  async function doSync() {
    if (state.demo) {
      toast("Modo demonstração: a sincronização é simulada.");
      return;
    }
    if (syncing) return;
    syncing = true;
    state.sync = Object.assign({}, state.sync, { status: "running", message: "Sincronização solicitada..." });
    render();
    try {
      await TMM_API.post("/api/sync");
      toast("Sincronização iniciada.");
      pollSync(0);
    } catch (error) {
      toast(error.message || "Não consegui sincronizar.", "error");
      state.sync = Object.assign({}, state.sync, { status: "error" });
      render();
    } finally {
      syncing = false;
    }
  }

  function pollSync(attempt) {
    if (state.demo || !state.profile) return;
    window.setTimeout(async function () {
      try {
        await refresh();
        render();
        if (state.sync && state.sync.status === "running" && attempt < 30) {
          pollSync(attempt + 1);
        }
      } catch (error) {
        if (attempt < 5) pollSync(attempt + 1);
      }
    }, attempt === 0 ? 1600 : 2600);
  }

  async function doDisconnect() {
    if (!window.confirm("Desconectar " + ((state.profile && state.profile.username) || "esta conta") + "? As partidas analisadas continuam salvas no seu PC.")) {
      return;
    }
    if (state.demo) {
      writeLocal(DEMO_KEY, null);
      state.profile = null;
      state.booted = true;
      render();
      toast("Conta de demonstração desconectada.");
      return;
    }
    try {
      await TMM_API.post("/api/disconnect");
      await refresh();
      render();
      toast("Conta desconectada.");
    } catch (error) {
      toast(error.message || "Não consegui desconectar.", "error");
    }
  }

  async function boot() {
    appEl.innerHTML = renderBoot();
    if (IS_DEMO) {
      state.demo = true;
      var saved = readLocal(DEMO_KEY);
      if (saved && saved.username) state.profile = saved;
      applyDemoChrome();
      state.booted = true;
      render();
      return;
    }
    try {
      await refresh();
    } catch (error) {
      state.error = error.message || "Não consegui falar com o servidor local. Rode ABRIR.bat e abra o endereço mostrado.";
    }
    state.booted = true;
    render();
  }

  /* ------------------------------------------------------------------------
     Eventos
     ------------------------------------------------------------------------ */

  document.addEventListener("submit", function (event) {
    if (event.target && event.target.matches("[data-connect-form]")) {
      event.preventDefault();
      doConnect(false);
    }
  });

  document.addEventListener("click", function (event) {
    var el = event.target.closest("[data-action]");
    if (!el) return;
    var action = el.getAttribute("data-action");

    if (action === "nav") {
      event.preventDefault();
      setRoute(el.getAttribute("data-view") || "inicio");
      return;
    }
    if (action === "connect-offline") {
      event.preventDefault();
      doConnect(true);
      return;
    }
    if (action === "demo-connect") {
      event.preventDefault();
      var input = document.getElementById("username");
      if (input) input.value = "Rakerls";
      doConnect(false);
      return;
    }
    if (action === "sync") {
      event.preventDefault();
      doSync();
      return;
    }
    if (action === "disconnect") {
      event.preventDefault();
      doDisconnect();
      return;
    }
    if (action === "retry-boot") {
      event.preventDefault();
      state.error = "";
      boot();
      return;
    }
    if (action === "soon") {
      event.preventDefault();
      toast("Essa parte chega nas próximas etapas do app.");
      return;
    }
  });

  window.addEventListener("hashchange", function () {
    if (state.profile) render();
  });

  boot();
})();
