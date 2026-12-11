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
    version: "0.3.0",
    page: "inicio",
    error: "",
    pendingOffline: "",
    dashboard: null,
    dashboardLoading: false,
    dashboardError: "",
    dashboardStale: false
  };

  var FALLBACK_FOCUS_FEN = "6k1/5ppp/8/4n3/8/8/5PPP/4R1K1 b - - 0 1";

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

  function demoLesson(overrides) {
    var lesson = {
      headline: "Garfo de cavalo: rei + torre",
      tag: "fork_allowed",
      tag_label: "Garfo/ataque duplo",
      motif: "knight_fork_king_rook",
      motif_label: "Garfo de cavalo (rei + torre)",
      severity: "blunder",
      severity_label: "erro grave",
      played: "Nd3",
      best: "Nf3+",
      why: "O cavalo saltou para f3 dando xeque e atacando a torre em e1. O rei precisa sair e a torre cai.",
      rule: "Antes de mover, veja as casas de onde um cavalo pode dar xeque duplo. Se o rei e a torre estão na mira do mesmo salto, mova uma das peças, defenda a casa de salto ou troque o cavalo.",
      checklist: [
        "Localize o rei e as peças valiosas na mesma área.",
        "Veja as casas de onde um cavalo dá xeque duplo.",
        "Mova o rei, a peça valiosa ou controle a casa de salto."
      ],
      cost_pct: 31,
      phase: "meio-jogo",
      phase_label: "meio-jogo",
      clock: 6,
      move_number: 24,
      pv: "Nf3+ Kg1 Nxe1",
      opening: "Italian Game",
      opponent: "PedroBullet",
      fen: FALLBACK_FOCUS_FEN,
      best_uci: "e5f3",
      played_uci: "e5d3",
      player_color: "black"
    };
    return Object.assign(lesson, overrides || {});
  }

  function demoDashboard() {
    var forkLesson = demoLesson();
    var hangingLesson = demoLesson({
      headline: "Peça pendurada: a torre em e1",
      tag: "hanging_piece",
      tag_label: "Peça pendurada",
      motif: "",
      motif_label: "",
      played: "Nd3",
      best: "Nf3+",
      why: "Depois do seu lance, a torre em e1 ficou sem defesa suficiente.",
      cost_pct: 22,
      fen: FALLBACK_FOCUS_FEN,
      best_uci: "e5f3",
      played_uci: "e5d3"
    });
    var tradeLesson = demoLesson({
      headline: "Troca ruim",
      tag: "bad_trade",
      tag_label: "Troca ruim",
      motif: "",
      motif_label: "",
      played: "Nxe1",
      best: "Nf3+",
      why: "A troca deixava cerca de uma peça menor a menos do que a melhor continuação.",
      cost_pct: 14,
      fen: FALLBACK_FOCUS_FEN,
      best_uci: "e5f3",
      played_uci: "e5e1"
    });

    return {
      empty: false,
      player: "Rakerls",
      profile: demoProfile("Rakerls"),
      counts: { games: 128, done: 118, pending: 6, analyzing: 4, error: 0, events: 254, moves: 4120, drills: 18 },
      games: 118,
      date_from: "2026-09-02",
      date_to: "2026-12-10",
      time_control: "1+0",
      rating_start: 512,
      rating_current: 548,
      tmm: 61.4,
      rating_gain: 47,
      rating_potential: 595,
      rating_range: [566, 623],
      acpl_wp: 0.048,
      cost_per_100: 4.8,
      player_moves: 4118,
      severity: { blunder: 41, mistake: 87, inaccuracy: 126 },
      losses: [
        { tag: "fork_allowed", label: "Garfo/ataque duplo", wp_loss: 3.42, share: 0.31, count: 31 },
        { tag: "hanging_piece", label: "Peça pendurada", wp_loss: 2.48, share: 0.22, count: 26 },
        { tag: "bad_trade", label: "Troca ruim", wp_loss: 1.62, share: 0.15, count: 14 }
      ],
      insights: [
        { priority: 1, kind: "alocacao", n: 31, statement: "31% do seu custo total vem de Garfo/ataque duplo (31 ocorrências em 24 partidas)." },
        { priority: 2, kind: "tempo", n: 96, statement: "Com 0-3s no relógio você erra 38% dos lances; com 10-30s, 14%. É 2,7x pior." }
      ],
      plan: [
        { label: "Garfo de cavalo (rei + torre)", share: 0.31, events: 19, action: "Treine 10 posições de garfo antes de jogar." },
        { label: "Peça pendurada", share: 0.22, events: 26, action: "Faça a varredura das capturas antes de cada lance." }
      ],
      patterns: [
        {
          key: "motif:knight_fork_king_rook",
          label: "Garfo de cavalo (rei + torre)",
          description: "O cavalo salta, dá xeque e ataca a torre ao mesmo tempo.",
          count: 19,
          cost_wp: 3.42,
          share: 0.31,
          cost_per_game: 0.029,
          delta_rating: 18.4,
          severity: { blunder: 14, mistake: 5, inaccuracy: 0 },
          games: 15,
          examples: [forkLesson],
          lesson: forkLesson,
          motifs: []
        },
        {
          key: "hanging_piece",
          label: "Peça pendurada",
          description: "Peças suas que o adversário podia capturar com lucro.",
          count: 26,
          cost_wp: 2.48,
          share: 0.22,
          games: 21,
          examples: [hangingLesson],
          lesson: hangingLesson,
          motifs: []
        },
        {
          key: "bad_trade",
          label: "Troca ruim",
          description: "Trocas em que você entrega mais material do que recebe.",
          count: 14,
          cost_wp: 1.62,
          share: 0.15,
          games: 12,
          examples: [tradeLesson],
          lesson: tradeLesson,
          motifs: []
        }
      ],
      spotlight: {
        key: "motif:knight_fork_king_rook",
        label: "Garfo de cavalo (rei + torre)",
        count: 19,
        cost_wp: 3.42,
        share: 0.31,
        games: 15,
        top_opening: "Italian Game",
        example: forkLesson
      },
      openings: [
        { opening: "Italian Game", games: 34, wins: 17, win_rate: 0.5, errors: 71, cost_wp: 3.1, suggestion: "Estudar ou testar outra linha nesta abertura." },
        { opening: "Caro-Kann Defense", games: 28, wins: 16, win_rate: 0.57, errors: 48, cost_wp: 2.2, suggestion: "Manter. Você pontua bem aqui." }
      ],
      defeats: {
        losses: 58,
        reasons: [
          { reason: "Tempo", count: 31 },
          { reason: "Xeque-mate", count: 18 },
          { reason: "Desistência", count: 9 }
        ],
        flagged_winning: 9,
        top_errors: [forkLesson]
      },
      progress: {
        points: [],
        summary: { games: 118, tmm_start: 52.1, tmm_now: 61.4, tmm_delta: 9.3 }
      },
      recent: [
        { id: 118, date: "2026-12-10", opponent: "PedroBullet", opponent_rating: 561, player_color: "white", result: "loss", opening: "Italian Game", acpl_wp: 0.061, tmm: 48.2, blunders: 4, mistakes: 2, url: "" },
        { id: 117, date: "2026-12-10", opponent: "NinaTatica", opponent_rating: 542, player_color: "black", result: "win", opening: "Caro-Kann Defense", acpl_wp: 0.032, tmm: 67.9, blunders: 1, mistakes: 2, url: "" },
        { id: 116, date: "2026-12-09", opponent: "KaioRapido", opponent_rating: 555, player_color: "white", result: "loss", opening: "London System", acpl_wp: 0.058, tmm: 51.0, blunders: 3, mistakes: 3, url: "" },
        { id: 115, date: "2026-12-09", opponent: "BiaXeque", opponent_rating: 538, player_color: "black", result: "win", opening: "Sicilian Defense", acpl_wp: 0.029, tmm: 71.3, blunders: 0, mistakes: 2, url: "" },
        { id: 114, date: "2026-12-08", opponent: "LucasMate", opponent_rating: 567, player_color: "white", result: "loss", opening: "Scandinavian Defense", acpl_wp: 0.055, tmm: 53.9, blunders: 2, mistakes: 4, url: "" },
        { id: 113, date: "2026-12-08", opponent: "AnaBullet", opponent_rating: 529, player_color: "black", result: "draw", opening: "King's Pawn Game", acpl_wp: 0.041, tmm: 60.1, blunders: 1, mistakes: 2, url: "" }
      ],
      lesson: forkLesson,
      top_errors: [forkLesson]
    };
  }

  function applyDemoChrome() {
    state.dashboard = demoDashboard();
    state.counts = state.dashboard.counts;
    state.dashboardLoading = false;
    state.dashboardError = "";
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

  var MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

  function fmtDate(value) {
    var raw = String(value || "").slice(0, 10);
    if (!raw) return "—";
    var parts = raw.split("-");
    if (parts.length !== 3) return raw;
    var month = MONTHS[parseInt(parts[1], 10) - 1];
    return month ? parseInt(parts[2], 10) + " " + month : raw;
  }

  function pctText(value) {
    var number = Number(value);
    if (!isFinite(number) || number <= 0) return "0%";
    return Math.round(number * 100) + "%";
  }

  function resultInfo(result) {
    if (result === "win") return { label: "Vitória", cls: "is-win" };
    if (result === "draw") return { label: "Empate", cls: "is-draw" };
    if (result === "loss") return { label: "Derrota", cls: "is-loss" };
    return { label: "—", cls: "" };
  }

  function arrowFromUci(uci, color) {
    var clean = String(uci || "").toLowerCase();
    if (!/^[a-h][1-8][a-h][1-8]/.test(clean)) return null;
    return { from: clean.slice(0, 2), to: clean.slice(2, 4), color: color };
  }

  function focusBoard(fen, orientation, played, best) {
    var ranks = String(fen || "").trim().split(/\s+/)[0].split("/").length;
    return '<div data-focus-board' +
      (ranks === 8 ? ' data-fen="' + esc(fen) + '"' : "") +
      ' data-orientation="' + (orientation === "black" ? "black" : "white") + '"' +
      ' data-played="' + esc(played || "") + '"' +
      ' data-best="' + esc(best || "") + '"></div>';
  }

  function focusSection(d) {
    var spotlight = d && d.spotlight;
    var pattern = spotlight || (d && d.patterns && d.patterns[0]) || null;

    if (!pattern) {
      return '' +
        '<section class="card focus-card is-empty">' +
          '<div class="focus-body">' +
            '<div class="focus-icon">♞</div>' +
            '<span class="eyebrow">Foco recomendado</span>' +
            '<h3>Seu foco aparece aqui</h3>' +
            '<p>Quando o Stockfish analisar suas partidas, o padrão que mais custa pontos vira o treino do dia.</p>' +
            '<button type="button" class="btn btn-ghost" data-action="sync">' + icon("sync", "ico-sm") + 'Sincronizar partidas</button>' +
          '</div>' +
        '</section>';
    }

    var lesson = (spotlight && spotlight.example) || pattern.lesson || null;
    var title = pattern.label || "Seu foco do dia";
    var description = pattern.description || (
      String(pattern.key || "").indexOf("motif:knight_fork") === 0
        ? "O cavalo salta, dá xeque e ataca uma peça valiosa ao mesmo tempo."
        : "O padrão que mais custa pontos nas suas partidas."
    );
    var stats = [];
    if (pattern.count != null) stats.push('<span class="focus-stat"><b>' + esc(pattern.count) + '</b> ocorrências</span>');
    if (pattern.games != null) stats.push('<span class="focus-stat"><b>' + esc(pattern.games) + '</b> partidas</span>');
    if (pattern.share != null) stats.push('<span class="focus-stat"><b>' + pctText(pattern.share) + '</b> do custo</span>');

    var example = "";
    if (lesson && lesson.played) {
      example = '<p class="focus-example">No exemplo: você jogou <strong>' + esc(lesson.played) + '</strong>' +
        (lesson.best ? '; o melhor era <strong>' + esc(lesson.best) + '</strong>.' : '.') + '</p>';
    }

    var board = lesson && lesson.fen
      ? focusBoard(lesson.fen, lesson.player_color, lesson.played_uci, lesson.best_uci)
      : focusBoard(FALLBACK_FOCUS_FEN, "black", "", "e5f3");
    var caption = lesson && lesson.played
      ? "Jogado: " + lesson.played + (lesson.best ? " · melhor: " + lesson.best : "")
      : "Exemplo: o cavalo salta para f3 e ataca rei + torre.";

    return '' +
      '<section class="card focus-card">' +
        '<div class="focus-body">' +
          '<div class="focus-icon">♞</div>' +
          '<span class="eyebrow">Foco recomendado</span>' +
          '<h3>' + esc(title) + '</h3>' +
          '<p>' + esc(description) + '</p>' +
          '<div class="focus-stats">' + stats.join("") + '</div>' +
          example +
          '<button type="button" class="btn btn-ghost" data-action="nav" data-view="melhorias">Ver aulas ' + icon("arrow", "ico-sm") + '</button>' +
        '</div>' +
        '<figure class="focus-board">' + board + '<figcaption>' + esc(caption) + '</figcaption></figure>' +
      '</section>';
  }

  function planSection(d) {
    var counts = (d && d.counts) || state.counts || {};
    var drills = Number(counts.drills || 0);
    var top = d && d.patterns && d.patterns[0];
    var items = [];
    if (top) {
      items.push({
        title: "Revisar " + String(top.label || "seus erros").toLowerCase(),
        sub: top.count + " ocorrência(s) · " + pctText(top.share) + " do custo"
      });
    } else {
      items.push({ title: "Revisar seus erros", sub: "veja a posição e o lance melhor" });
    }
    items.push({
      title: "Treinar " + (drills || 5) + " posições",
      sub: "repetição espaçada até acertar de memória"
    });
    items.push({ title: "Sincronizar partidas", sub: "traga os jogos novos do Chess.com" });

    return '' +
      '<section class="card section-card">' +
        '<div class="section-head"><div><h3>Plano de hoje</h3><p>Três passos curtos.</p></div>' + icon("clock") + '</div>' +
        '<div class="plan-list">' + items.map(function (item, index) {
          return '<div class="plan-item"><span class="plan-num">' + (index + 1) + '</span><div><strong>' + esc(item.title) + '</strong><small>' + esc(item.sub) + '</small></div></div>';
        }).join("") + '</div>' +
      '</section>';
  }

  function recentSection(d) {
    var recent = (d && d.recent) || [];
    var body;
    if (recent.length) {
      body = '<div class="games-table">' +
        '<div class="games-head"><span>Partida</span><span>Resultado</span><span>Erros</span><span>TMM</span></div>' +
        recent.map(function (item) {
          var info = resultInfo(item.result);
          var blunders = Number(item.blunders || 0);
          var mistakes = Number(item.mistakes || 0);
          var color = item.player_color === "black" ? "is-black" : "is-white";
          var colorLabel = item.player_color === "black" ? "Negras" : "Brancas";
          return '<button type="button" class="game-row" data-action="open-game" data-game-id="' + esc(item.id) + '">' +
            '<span class="game-main">' +
              '<span class="color-dot ' + color + '" title="' + colorLabel + '"></span>' +
              '<span class="game-info"><strong>vs ' + esc(item.opponent || "oponente") + '</strong>' +
                '<small>' + esc(item.opening || "Sem abertura") + ' · ' + esc(fmtDate(item.date)) + '</small></span>' +
            '</span>' +
            '<span class="result-pill ' + info.cls + '">' + info.label + '</span>' +
            '<span class="game-errors"><strong>' + blunders + '</strong> graves<small>' + mistakes + ' erro(s)</small></span>' +
            '<span class="game-tmm">' + (item.tmm != null ? Number(item.tmm).toFixed(0) : "—") + '<small>TMM</small></span>' +
          '</button>';
        }).join("") +
      '</div>';
    } else {
      body = '<div class="mini-empty">' +
        '<span class="mini-icon">' + icon("book") + '</span>' +
        '<div><strong>Nenhuma partida analisada ainda</strong><small>Sincronize ou importe um PGN para começar.</small></div>' +
      '</div>';
    }

    return '' +
      '<section class="card section-card">' +
        '<div class="section-head"><div><h3>Últimas partidas</h3><p>As análises mais recentes aparecem aqui.</p></div>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-action="nav" data-view="revisao">Ver todas ' + icon("arrow", "ico-sm") + '</button></div>' +
        body +
      '</section>';
  }

  function viewInicio() {
    var d = state.dashboard;
    var counts = (d && d.counts) || state.counts || {};
    var done = Number(counts.done || 0);
    var games = Number((d && d.games) || counts.games || 0);
    var events = Number(counts.events || 0);
    var drills = Number(counts.drills || 0);
    var name = firstName((state.profile || {}).username);

    var subtitle = "Seu plano de melhoria para bullet, baseado nas suas próprias partidas.";
    if (d && !d.empty && d.date_from && d.date_to) {
      subtitle = games + " partidas analisadas · " + fmtDate(d.date_from) + " a " + fmtDate(d.date_to) + " · bullet 1+0.";
    }

    var tmm = d && d.tmm != null ? Number(d.tmm).toFixed(1) : "—";
    var tmmHint = d && d.rating_current ? "rating " + d.rating_current + " em bullet" : "índice de precisão";
    if (d && d.progress && d.progress.summary) {
      var delta = Number(d.progress.summary.tmm_delta);
      if (isFinite(delta)) {
        if (Math.abs(delta) < 0.05) {
          tmmHint = "TMM estável na janela";
        } else {
          tmmHint = (delta > 0 ? "▲ +" : "▼ ") + delta.toFixed(1).replace(".", ",") + " TMM na janela";
        }
      }
    }
    var errorsHint = d && d.severity
      ? Number(d.severity.blunder || 0) + " graves · " + Number(d.severity.mistake || 0) + " erros"
      : "graves, erros e imprecisões";

    var status = "";
    if (!state.demo && state.dashboardError) {
      status = '<div class="alert alert-error dash-error">' + icon("alert") +
        '<span>' + esc(state.dashboardError) + '</span>' +
        '<button type="button" class="btn btn-secondary btn-sm" data-action="refresh-dashboard">Tentar de novo</button></div>';
    } else if (!state.demo && state.dashboardLoading) {
      status = '<div class="dash-loading"><span class="spinner"></span><span>Carregando suas partidas...</span></div>';
    }

    var showSetup = !state.dashboardLoading && (done === 0 || (d && d.empty));

    return '' +
      pageHead("Visão geral", "Olá, " + name, subtitle,
        '<button type="button" class="btn btn-secondary" data-action="refresh-dashboard">' + icon("sync", "ico-sm") + 'Atualizar</button>') +
      demoBanner() +
      status +
      (showSetup ? setupBanner() : "") +
      '<div class="stat-grid">' +
        statCard("TMM", tmm, tmmHint, "target", true) +
        statCard("Partidas", String(games), done + " analisada(s)", "book") +
        statCard("Erros", String(events), errorsHint, "alert") +
        statCard("Exercícios", String(drills), "na fila de treino", "dumbbell") +
      '</div>' +
      '<div class="two-col">' +
        focusSection(d) +
        planSection(d) +
      '</div>' +
      recentSection(d);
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
    var host = appEl.querySelector("[data-focus-board]");
    if (!host) return;

    var fen = host.getAttribute("data-fen") || FALLBACK_FOCUS_FEN;
    var orientation = host.getAttribute("data-orientation") === "black" ? "black" : "white";
    var board;
    try {
      board = window.TMM_BOARD.create(host, {
        fen: fen,
        orientation: orientation,
        interactive: false,
        label: "Exemplo de garfo de cavalo: o cavalo pode dar xeque duplo"
      });
    } catch (error) {
      board = window.TMM_BOARD.create(host, {
        fen: FALLBACK_FOCUS_FEN,
        orientation: "black",
        interactive: false,
        label: "Exemplo de garfo de cavalo: o cavalo pode dar xeque duplo"
      });
    }

    var arrows = [];
    var played = arrowFromUci(host.getAttribute("data-played"), "red");
    var best = arrowFromUci(host.getAttribute("data-best"), "green");
    if (played) arrows.push(played);
    if (best) arrows.push(best);
    if (!arrows.length) arrows.push({ from: "e5", to: "f3", color: "red" });
    board.setArrows(arrows);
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

  async function fetchDashboard() {
    if (state.demo) {
      state.dashboard = demoDashboard();
      state.counts = state.dashboard.counts;
      state.dashboardError = "";
      return;
    }
    if (!state.profile) {
      state.dashboard = null;
      return;
    }
    if (state.dashboardLoading) return;
    state.dashboardLoading = true;
    state.dashboardError = "";
    try {
      state.dashboard = await TMM_API.get("/api/dashboard");
    } catch (error) {
      state.dashboardError = error.message || "Não consegui carregar suas partidas.";
    } finally {
      state.dashboardLoading = false;
    }
  }

  async function reloadDashboard() {
    if (state.demo) {
      state.dashboard = demoDashboard();
      state.counts = state.dashboard.counts;
      render();
      return;
    }
    if (state.dashboardLoading) return;
    state.dashboardLoading = true;
    state.dashboardError = "";
    render();
    try {
      state.dashboard = await TMM_API.get("/api/dashboard");
    } catch (error) {
      state.dashboardError = error.message || "Não consegui carregar suas partidas.";
    } finally {
      state.dashboardLoading = false;
    }
    render();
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
      await fetchDashboard();
      state.dashboardStale = false;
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
      state.dashboardStale = true;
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
        var status = state.sync && state.sync.status;
        if (status === "running" && attempt < 30) {
          pollSync(attempt + 1);
        } else if (state.dashboardStale) {
          state.dashboardStale = false;
          await fetchDashboard();
          render();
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
      state.dashboard = null;
      state.booted = true;
      render();
      toast("Conta de demonstração desconectada.");
      return;
    }
    try {
      await TMM_API.post("/api/disconnect");
      await refresh();
      state.dashboard = null;
      state.dashboardError = "";
      state.dashboardStale = false;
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
      if (state.profile) await fetchDashboard();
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
    if (action === "refresh-dashboard") {
      event.preventDefault();
      reloadDashboard();
      return;
    }
    if (action === "open-game") {
      event.preventDefault();
      var gameId = el.getAttribute("data-game-id") || "";
      location.hash = "#/revisao?game=" + encodeURIComponent(gameId);
      toast("A revisão completa da partida chega no Sprint 5.");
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
