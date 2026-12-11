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
    version: "0.4.0",
    page: "inicio",
    error: "",
    pendingOffline: "",
    dashboard: null,
    dashboardLoading: false,
    dashboardError: "",
    dashboardStale: false,
    patterns: null,
    patternSpotlight: null,
    patternsGames: 0,
    patternsTotalCost: 0,
    patternsLoading: false,
    patternsError: "",
    openings: null,
    openingsGames: 0,
    openingsTotals: {},
    openingsLoading: false,
    openingsError: "",
    openingsColor: "all",
    activePattern: "",
    activeExample: 0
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
      played: "h3",
      best: "Rf1",
      why: "Depois de h3, o cavalo salta para f3 com xeque e ataca a torre em e1 ao mesmo tempo. O rei precisa sair e a torre cai.",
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
      pv: "h3 Nf3+ Kg2 Nxe1+",
      opening: "Italian Game",
      opponent: "PedroBullet",
      fen: "6k1/5ppp/8/4n3/8/8/5PPP/4R1K1 w - - 0 1",
      best_uci: "e1f1",
      played_uci: "h2h3",
      player_color: "white"
    };
    return Object.assign(lesson, overrides || {});
  }

  function demoPatternsPayload() {
    var forkLesson = demoLesson();
    var forkLesson2 = demoLesson({
      headline: "Garfo repetido: mesma casa, outra partida",
      why: "Você jogou h3 de novo e o cavalo saltou para f3. A torre em e1 caiu do mesmo jeito.",
      cost_pct: 26,
      clock: 3,
      move_number: 19,
      opening: "London System",
      opponent: "KaioRapido"
    });

    var hangingLesson = demoLesson({
      headline: "Peça pendurada: a dama em d1",
      tag: "hanging_piece",
      tag_label: "Peça pendurada",
      motif: "",
      motif_label: "",
      played: "Kh1",
      best: "Qd2",
      why: "Kh1 não salvou a dama: o cavalo em e3 captura em d1 e você perde a peça mais valiosa.",
      cost_pct: 22,
      opening: "Italian Game",
      opponent: "NinaTatica",
      fen: "6k1/5ppp/8/8/8/4n3/5PPP/3Q2K1 w - - 0 1",
      best_uci: "d1d2",
      played_uci: "g1h1",
      player_color: "white"
    });

    var tradeLesson = demoLesson({
      headline: "Troca ruim: torre por peão",
      tag: "bad_trade",
      tag_label: "Troca ruim",
      motif: "",
      motif_label: "",
      played: "Rxe5",
      best: "Rd1",
      why: "Rxe5 parecia ganhar um peão, mas o cavalo em c6 recaptura em e5. Você entrega a torre por um peão.",
      cost_pct: 18,
      phase: "abertura",
      phase_label: "abertura",
      move_number: 14,
      clock: 8,
      opening: "Italian Game",
      opponent: "AnaBullet",
      fen: "6k1/5ppp/2n5/4p3/8/8/5PPP/4R1K1 w - - 0 1",
      best_uci: "e1d1",
      played_uci: "e1e5",
      player_color: "white"
    });

    var mateLesson = demoLesson({
      headline: "Mate em 1 perdido",
      tag: "missed_mate",
      tag_label: "Mate perdido",
      motif: "",
      motif_label: "",
      played: "Qd3",
      best: "Qxg7#",
      why: "Havia mate em um lance com Qxg7#. Qd3 deixou o rei escapar e a partida continuou.",
      cost_pct: 40,
      phase: "final",
      phase_label: "final",
      move_number: 38,
      clock: 2,
      opening: "Italian Game",
      opponent: "LucasMate",
      fen: "7k/6pp/5KQ1/8/8/8/8/8 w - - 0 1",
      best_uci: "g6g7",
      played_uci: "g6d3",
      player_color: "white"
    });

    var timeLesson = demoLesson({
      headline: "Erro no relógio: 0-3s",
      tag: "time_pressure",
      tag_label: "Pressão de tempo",
      motif: "",
      motif_label: "",
      played: "Rd3",
      best: "Rxd6",
      why: "Com 2 segundos no relógio, Rd3 deixou a dama em d6 escapar. Rxd6 ganhava a dama na hora.",
      cost_pct: 15,
      phase: "final",
      phase_label: "final",
      move_number: 41,
      clock: 2,
      opening: "Caro-Kann Defense",
      opponent: "BiaXeque",
      fen: "6k1/5ppp/3q4/8/8/8/5PPP/3R2K1 w - - 0 1",
      best_uci: "d1d6",
      played_uci: "d1d3",
      player_color: "white"
    });

    var patterns = [
      {
        key: "fork_allowed",
        label: "Garfo/ataque duplo",
        description: "Ataques duplos, principalmente saltos de cavalo.",
        count: 31,
        cost_wp: 3.42,
        share: 0.31,
        cost_per_game: 0.029,
        delta_rating: 18.4,
        severity: { blunder: 14, mistake: 12, inaccuracy: 5 },
        games: 24,
        phases: { "meio-jogo": 17, "final": 8, "abertura": 6 },
        clock: [
          { bucket: "0-3s", errors: 11, cost: 1.8 },
          { bucket: "3-10s", errors: 13, cost: 1.1 },
          { bucket: "10-30s", errors: 6, cost: 0.4 },
          { bucket: "30s+", errors: 1, cost: 0.12 }
        ],
        openings: [
          { opening: "Italian Game", count: 12, cost: 1.6 },
          { opening: "London System", count: 8, cost: 0.9 },
          { opening: "Caro-Kann Defense", count: 6, cost: 0.7 }
        ],
        examples: [forkLesson, forkLesson2],
        lesson: forkLesson,
        motifs: [
          { key: "motif:knight_fork_king_rook", label: "Garfo de cavalo (rei + torre)", count: 19, cost: 2.6 }
        ]
      },
      {
        key: "hanging_piece",
        label: "Peça pendurada",
        description: "Peças suas que o adversário podia capturar com lucro.",
        count: 26,
        cost_wp: 2.48,
        share: 0.22,
        cost_per_game: 0.021,
        delta_rating: 12.2,
        severity: { blunder: 9, mistake: 12, inaccuracy: 5 },
        games: 21,
        phases: { "meio-jogo": 15, "abertura": 7, "final": 4 },
        clock: [
          { bucket: "0-3s", errors: 9, cost: 1.2 },
          { bucket: "3-10s", errors: 11, cost: 0.9 },
          { bucket: "10-30s", errors: 5, cost: 0.3 },
          { bucket: "30s+", errors: 1, cost: 0.08 }
        ],
        openings: [
          { opening: "Caro-Kann Defense", count: 9, cost: 1.0 },
          { opening: "Italian Game", count: 7, cost: 0.8 },
          { opening: "Sicilian Defense", count: 4, cost: 0.4 }
        ],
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
        cost_per_game: 0.014,
        delta_rating: 10.8,
        severity: { blunder: 5, mistake: 7, inaccuracy: 2 },
        games: 12,
        phases: { "abertura": 8, "meio-jogo": 6 },
        clock: [
          { bucket: "3-10s", errors: 8, cost: 0.8 },
          { bucket: "10-30s", errors: 5, cost: 0.5 },
          { bucket: "0-3s", errors: 1, cost: 0.3 }
        ],
        openings: [
          { opening: "Italian Game", count: 6, cost: 0.8 },
          { opening: "Scandinavian Defense", count: 4, cost: 0.4 }
        ],
        examples: [tradeLesson],
        lesson: tradeLesson,
        motifs: []
      },
      {
        key: "missed_mate",
        label: "Mate perdido",
        description: "Xeques e mates que estavam na posição e passaram.",
        count: 6,
        cost_wp: 1.05,
        share: 0.095,
        cost_per_game: 0.009,
        delta_rating: 9.2,
        severity: { blunder: 6, mistake: 0, inaccuracy: 0 },
        games: 5,
        phases: { "final": 6 },
        clock: [
          { bucket: "0-3s", errors: 4, cost: 0.7 },
          { bucket: "3-10s", errors: 2, cost: 0.35 }
        ],
        openings: [
          { opening: "Italian Game", count: 3, cost: 0.6 },
          { opening: "King's Pawn Game", count: 2, cost: 0.3 }
        ],
        examples: [mateLesson],
        lesson: mateLesson,
        motifs: []
      },
      {
        key: "time_pressure",
        label: "Pressão de tempo",
        description: "Parte do custo que pertence ao relógio, não à visão.",
        count: 22,
        cost_wp: 0.66,
        share: 0.06,
        cost_per_game: 0.006,
        delta_rating: null,
        severity: { blunder: 4, mistake: 11, inaccuracy: 7 },
        games: 18,
        phases: { "meio-jogo": 9, "final": 13 },
        clock: [
          { bucket: "0-3s", errors: 14, cost: 0.5 },
          { bucket: "3-10s", errors: 8, cost: 0.16 }
        ],
        openings: [
          { opening: "Caro-Kann Defense", count: 8, cost: 0.3 },
          { opening: "London System", count: 5, cost: 0.2 }
        ],
        examples: [timeLesson],
        lesson: timeLesson,
        motifs: []
      }
    ];

    return {
      patterns: patterns,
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
      games: 118,
      total_cost: 11.03
    };
  }

  function demoOpening(data) {
    var games = data.games;
    var draws = data.draws || 0;
    return {
      opening: data.opening,
      games: games,
      wins: data.wins,
      draws: draws,
      losses: games - data.wins - draws,
      win_rate: games ? data.wins / games : 0,
      acpl_wp: data.acpl,
      errors: data.errors,
      errors_per_game: games ? Math.round((data.errors / games) * 100) / 100 : 0,
      blunders: data.blunders,
      cost_wp: data.cost,
      top_tag: data.tag,
      top_tag_label: data.tagLabel,
      knight_forks: data.forks || 0,
      colors: data.colors,
      suggestion: data.suggestion
    };
  }

  function demoOpenings() {
    var openings = [
      demoOpening({
        opening: "Italian Game", games: 30, wins: 15, draws: 5, acpl: 0.052, errors: 71,
        blunders: 18, cost: 3.1, tag: "fork_allowed", tagLabel: "Garfo/ataque duplo",
        forks: 8, colors: { white: 30, black: 0 },
        suggestion: "Estudar ou testar outra linha nesta abertura. Treine a defesa contra o garfo de cavalo."
      }),
      demoOpening({
        opening: "Caro-Kann Defense", games: 24, wins: 14, draws: 4, acpl: 0.044, errors: 48,
        blunders: 11, cost: 2.2, tag: "hanging_piece", tagLabel: "Peça pendurada",
        forks: 2, colors: { black: 24, white: 0 },
        suggestion: "Manter. Você pontua bem aqui."
      }),
      demoOpening({
        opening: "London System", games: 20, wins: 8, draws: 3, acpl: 0.058, errors: 55,
        blunders: 15, cost: 2.6, tag: "fork_allowed", tagLabel: "Garfo/ataque duplo",
        forks: 6, colors: { white: 20, black: 0 },
        suggestion: "Estudar ou testar outra linha nesta abertura. Treine a defesa contra o garfo de cavalo."
      }),
      demoOpening({
        opening: "Sicilian Defense", games: 16, wins: 9, draws: 2, acpl: 0.041, errors: 30,
        blunders: 7, cost: 1.4, tag: "bad_trade", tagLabel: "Troca ruim",
        forks: 1, colors: { black: 16, white: 0 },
        suggestion: "Manter. Você pontua bem aqui."
      }),
      demoOpening({
        opening: "Scandinavian Defense", games: 11, wins: 4, draws: 2, acpl: 0.061, errors: 29,
        blunders: 10, cost: 1.5, tag: "bad_trade", tagLabel: "Troca ruim",
        forks: 2, colors: { black: 11, white: 0 },
        suggestion: "Estudar ou testar outra linha nesta abertura."
      }),
      demoOpening({
        opening: "King's Pawn Game", games: 9, wins: 4, draws: 2, acpl: 0.055, errors: 20,
        blunders: 6, cost: 0.9, tag: "hanging_piece", tagLabel: "Peça pendurada",
        forks: 0, colors: { white: 9, black: 0 },
        suggestion: "Observar mais partidas antes de mudar."
      }),
      demoOpening({
        opening: "Four Knights Game", games: 8, wins: 3, draws: 1, acpl: 0.063, errors: 19,
        blunders: 7, cost: 0.8, tag: "fork_allowed", tagLabel: "Garfo/ataque duplo",
        forks: 3, colors: { white: 8, black: 0 },
        suggestion: "Observar mais partidas antes de mudar. Treine a defesa contra o garfo de cavalo."
      })
    ];
    return {
      openings: openings,
      games: 118,
      totals: { wins: 57, win_rate: 0.483 }
    };
  }

  function demoDashboard() {
    var demoPatterns = demoPatternsPayload();
    var demoOpeningData = demoOpenings();
    var forkLesson = demoPatterns.spotlight.example;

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
      patterns: demoPatterns.patterns,
      spotlight: demoPatterns.spotlight,
      openings: demoOpeningData.openings,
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

  function fmtNum(value, digits) {
    var number = Number(value);
    if (!isFinite(number)) return "—";
    return number.toFixed(digits == null ? 1 : digits).replace(".", ",");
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

  function focusBoard(fen, orientation, played, best, label) {
    var ranks = String(fen || "").trim().split(/\s+/)[0].split("/").length;
    return '<div data-focus-board' +
      (ranks === 8 ? ' data-fen="' + esc(fen) + '"' : "") +
      ' data-orientation="' + (orientation === "black" ? "black" : "white") + '"' +
      ' data-played="' + esc(played || "") + '"' +
      ' data-best="' + esc(best || "") + '"' +
      ' data-label="' + esc(label || "") + '"></div>';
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

  function ensureActivePattern() {
    var list = state.patterns || [];
    var found = false;
    for (var i = 0; i < list.length; i++) {
      if (list[i].key === state.activePattern) { found = true; break; }
    }
    if (!found) {
      state.activePattern = list.length ? list[0].key : "";
      state.activeExample = 0;
    }
  }

  function activePatternItem() {
    var list = state.patterns || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].key === state.activePattern) return list[i];
    }
    return list[0] || null;
  }

  function patternExample(pattern) {
    var examples = (pattern && pattern.examples) || [];
    var index = Math.min(Math.max(0, Number(state.activeExample) || 0), Math.max(0, examples.length - 1));
    var example = examples[index] || null;
    var lesson = (example && example.lesson) || (example && example.fen ? example : null) || (pattern && pattern.lesson) || null;
    return { lesson: lesson, example: example, index: index, count: examples.length };
  }

  function plural(count, one, many) {
    return Number(count) === 1 ? one : many;
  }

  function severityChips(severity) {
    if (!severity) return "";
    var chips = [];
    if (Number(severity.blunder)) chips.push('<span class="sev sev-blunder">' + Number(severity.blunder) + ' ' + plural(severity.blunder, "grave", "graves") + '</span>');
    if (Number(severity.mistake)) chips.push('<span class="sev sev-mistake">' + Number(severity.mistake) + ' ' + plural(severity.mistake, "erro", "erros") + '</span>');
    if (Number(severity.inaccuracy)) chips.push('<span class="sev sev-inaccuracy">' + Number(severity.inaccuracy) + ' ' + plural(severity.inaccuracy, "imprecisão", "imprecisões") + '</span>');
    return chips.join("");
  }

  function topPhase(phases) {
    var label = "";
    var best = -1;
    if (!phases) return label;
    for (var key in phases) {
      if (!Object.prototype.hasOwnProperty.call(phases, key)) continue;
      if (Number(phases[key]) > best) { best = Number(phases[key]); label = key; }
    }
    return label;
  }

  function worstClock(clock) {
    var bucket = null;
    var best = -1;
    (clock || []).forEach(function (item) {
      if (Number(item.errors) > best) { best = Number(item.errors); bucket = item; }
    });
    return bucket ? "relógio " + bucket.bucket : "";
  }

  function melhoriasLoadingView() {
    return '' +
      '<section class="card section-card">' +
        '<div class="dash-loading"><span class="spinner"></span><span>Analisando seus padrões...</span></div>' +
        '<div class="skeleton-stack">' +
          '<span class="skeleton-line"></span><span class="skeleton-line is-short"></span>' +
          '<span class="skeleton-line"></span><span class="skeleton-line is-short"></span>' +
        '</div>' +
      '</section>';
  }

  function melhoriasErrorView() {
    return '' +
      '<div class="alert alert-error dash-error">' + icon("alert") +
        '<span>' + esc(state.patternsError || "Não consegui carregar seus padrões.") + '</span>' +
        '<button type="button" class="btn btn-secondary btn-sm" data-action="refresh-melhorias">Tentar de novo</button>' +
      '</div>';
  }

  function melhoriasEmptyView() {
    return '' +
      '<section class="card section-card">' +
        '<div class="empty-block">' +
          '<span class="empty-icon">' + icon("target") + '</span>' +
          '<h3>Nenhum padrão ainda</h3>' +
          '<p>Quando o Stockfish terminar de analisar, os erros aparecem aqui agrupados por tipo, com custo em win-probability, fases e aberturas.</p>' +
          '<button type="button" class="btn btn-primary btn-sm" data-action="sync">' + icon("sync", "ico-sm") + 'Sincronizar partidas</button>' +
        '</div>' +
      '</section>';
  }

  function melhoriasSummary(patterns) {
    var games = Number(state.patternsGames || (state.dashboard && state.dashboard.games) || 0);
    var total = Number(state.patternsTotalCost || 0);
    var cells = [
      { label: "Padrões", value: String(patterns.length), hint: "tipos de erro" },
      { label: "Custo total", value: total ? fmtNum(total, 1) + " wp" : "—", hint: "win-probability perdida" },
      { label: "Partidas", value: String(games || "—"), hint: "analisadas" }
    ];
    if (state.patternSpotlight) {
      cells.push({ label: "Garfo rei + torre", value: String(state.patternSpotlight.count), hint: "ocorrências" });
    }
    return '<div class="melhorias-summary">' + cells.map(function (cell) {
      return '<div class="summary-cell"><span>' + esc(cell.label) + '</span><strong>' + esc(cell.value) + '</strong><small>' + esc(cell.hint) + '</small></div>';
    }).join("") + '</div>';
  }

  function spotlightCard() {
    var spot = state.patternSpotlight;
    if (!spot) return "";
    var sample = spot.example || null;
    var exampleLine = sample && sample.played
      ? '<span class="spotlight-move">Jogou <b>' + esc(sample.played) + '</b>' + (sample.best ? ' · melhor <b>' + esc(sample.best) + '</b>' : '') + '</span>'
      : "";
    return '' +
      '<section class="card spotlight-card">' +
        '<span class="spotlight-icon">♞</span>' +
        '<div class="spotlight-body">' +
          '<span class="eyebrow">Seu foco</span>' +
          '<h3>' + esc(spot.label) + '</h3>' +
          '<p>' + esc(spot.count) + ' ocorrências em ' + esc(spot.games) + ' partidas' +
            (spot.top_opening ? ' · mais comum em ' + esc(spot.top_opening) : '') + '.</p>' +
          exampleLine +
        '</div>' +
        '<button type="button" class="btn btn-secondary btn-sm" data-action="open-spotlight">Ver aula do garfo ' + icon("arrow", "ico-sm") + '</button>' +
      '</section>';
  }

  function patternListSection() {
    var patterns = state.patterns || [];
    var active = activePatternItem();
    var activeKey = active ? active.key : "";
    var rows = patterns.map(function (pattern, index) {
      var share = Math.max(3, Math.round(Number(pattern.share || 0) * 100));
      var rating = pattern.delta_rating != null ? '+' + fmtNum(pattern.delta_rating, 1) : '';
      return '' +
        '<button type="button" class="pattern-row' + (pattern.key === activeKey ? ' is-active' : '') + '" data-action="select-pattern" data-key="' + esc(pattern.key) + '">' +
          '<span class="pattern-rank">' + (index + 1) + '</span>' +
          '<span class="pattern-main">' +
            '<span class="pattern-title"><strong>' + esc(pattern.label) + '</strong>' +
              (rating ? '<span class="pattern-rating">' + esc(rating) + '</span>' : '') + '</span>' +
            '<small>' + esc(pattern.description || '') + '</small>' +
            '<span class="pattern-bar"><span style="width:' + share + '%"></span></span>' +
          '</span>' +
          '<span class="pattern-cost"><strong>' + pctText(pattern.share) + '</strong><small>' + esc(pattern.count) + 'x</small></span>' +
        '</button>';
    }).join("");
    return '' +
      '<section class="card section-card pattern-list-card">' +
        '<div class="section-head"><div><h3>Seus padrões</h3><p>Ordenados por custo em win-probability.</p></div>' + icon("target") + '</div>' +
        '<div class="pattern-list">' + rows + '</div>' +
      '</section>';
  }

  function patternDetailSection() {
    var pattern = activePatternItem();
    if (!pattern) return "";
    var picked = patternExample(pattern);
    var lesson = picked.lesson;
    var share = pctText(pattern.share);
    var rating = pattern.delta_rating != null ? '+' + fmtNum(pattern.delta_rating, 1) : '—';
    var phase = topPhase(pattern.phases);
    var clock = worstClock(pattern.clock);
    var chips = severityChips(pattern.severity);
    if (phase) chips += '<span class="chip">' + esc(phase) + '</span>';
    if (clock) chips += '<span class="chip">' + esc(clock) + '</span>';
    if (pattern.motifs && pattern.motifs.length) {
      chips += '<span class="chip chip-focus">' + esc(pattern.motifs[0].count) + 'x ' + esc(pattern.motifs[0].label) + '</span>';
    }

    var metrics = '' +
      '<div class="pattern-metrics">' +
        '<div><strong>' + esc(pattern.count) + '</strong><small>ocorrências</small></div>' +
        '<div><strong>' + esc(pattern.games) + '</strong><small>partidas</small></div>' +
        '<div><strong>' + fmtNum(pattern.cost_wp, 2) + '</strong><small>wp perdidos</small></div>' +
        '<div><strong>' + esc(rating) + '</strong><small>rating possível</small></div>' +
      '</div>';

    var lessonHtml = '';
    if (lesson) {
      var board = lesson.fen
        ? focusBoard(lesson.fen, lesson.player_color, lesson.played_uci, lesson.best_uci, "Exemplo de " + pattern.label)
        : '<div class="board-placeholder">' + icon("target") + '<span>Sem posição de exemplo.</span></div>';
      var caption = lesson.played
        ? "Jogado: " + lesson.played + (lesson.best ? " · melhor: " + lesson.best : "")
        : "Exemplo do padrão";
      var checklist = (lesson.checklist || []).map(function (item) {
        return '<li>' + esc(item) + '</li>';
      }).join("");
      lessonHtml = '' +
        '<div class="lesson-split">' +
          '<div class="lesson-copy">' +
            '<span class="eyebrow">O que aconteceu</span>' +
            '<h4>' + esc(lesson.headline || pattern.label) + '</h4>' +
            '<div class="move-pair">' +
              '<span class="move-bad"><small>Jogou</small><b>' + esc(lesson.played || '—') + '</b></span>' +
              '<span class="move-arrow">→</span>' +
              '<span class="move-good"><small>Melhor</small><b>' + esc(lesson.best || '—') + '</b></span>' +
            '</div>' +
            '<p class="lesson-why">' + esc(lesson.why || '') + '</p>' +
            (lesson.rule ? '<div class="rule-box"><span class="eyebrow">Regra</span><p>' + esc(lesson.rule) + '</p></div>' : '') +
            (checklist ? '<ul class="lesson-checklist">' + checklist + '</ul>' : '') +
          '</div>' +
          '<figure class="lesson-board">' + board + '<figcaption>' + esc(caption) + '</figcaption></figure>' +
        '</div>';
    } else {
      lessonHtml = '<div class="mini-empty"><span class="mini-icon">' + icon("target") + '</span>' +
        '<div><strong>Sem exemplo visual para este padrão</strong><small>Os exemplos aparecem quando houver lances analisados neste tipo de erro.</small></div></div>';
    }

    var examples = (pattern.examples || []);
    var exampleStrip = '';
    if (examples.length > 1) {
      exampleStrip = '<div class="example-strip"><span class="eyebrow">Exemplos</span><div class="example-buttons">' +
        examples.map(function (example, index) {
          var exLesson = example.lesson || example;
          var label = (exLesson.played || 'Lance') + ' → ' + (exLesson.best || 'melhor');
          if (example.opponent) label += ' · vs ' + example.opponent;
          return '<button type="button" class="example-btn' + (index === picked.index ? ' is-active' : '') + '" data-action="select-example" data-index="' + index + '">' + esc(label) + '</button>';
        }).join('') + '</div></div>';
    }

    var openings = (pattern.openings || []).slice(0, 4).map(function (item) {
      return '<span class="chip">' + esc(item.opening) + ' · ' + esc(item.count) + '</span>';
    }).join("");

    return '' +
      '<section class="card section-card pattern-detail" data-pattern-detail>' +
        '<div class="pattern-detail-head">' +
          '<div><span class="eyebrow">Aula do padrão</span><h3>' + esc(pattern.label) + '</h3>' +
            '<p>' + esc(pattern.description || '') + '</p></div>' +
          '<span class="pattern-share">' + share + '<small>do custo</small></span>' +
        '</div>' +
        metrics +
        '<div class="pattern-badges">' + chips + '</div>' +
        lessonHtml +
        exampleStrip +
        (openings ? '<div class="pattern-openings"><span class="eyebrow">Onde aparece</span><div>' + openings + '</div></div>' : '') +
        '<div class="pattern-actions">' +
          '<button type="button" class="btn btn-primary btn-sm" data-action="train-pattern" data-key="' + esc(pattern.key) + '">' + icon("dumbbell", "ico-sm") + 'Treinar este padrão</button>' +
          '<button type="button" class="btn btn-secondary btn-sm" data-action="nav" data-view="revisao">Ver partidas</button>' +
        '</div>' +
      '</section>';
  }

  function openingsSection() {
    var openings = state.openings || [];
    var games = Number(state.openingsGames || 0);
    var totals = state.openingsTotals || {};
    var colors = [
      { id: "all", label: "Todas" },
      { id: "white", label: "Brancas" },
      { id: "black", label: "Negras" }
    ];
    var filter = '<div class="segmented" role="group" aria-label="Filtrar aberturas por cor">' +
      colors.map(function (color) {
        return '<button type="button" class="seg-btn' + (state.openingsColor === color.id ? ' is-on' : '') + '" data-action="filter-openings" data-color="' + color.id + '">' + color.label + '</button>';
      }).join('') + '</div>';

    var subtitle = "Onde a abertura vira problema.";
    if (games) {
      subtitle += " " + games + " partida(s)";
      if (totals.win_rate != null) subtitle += " · " + pctText(totals.win_rate) + " de vitórias";
      subtitle += ".";
    }

    var body;
    if (state.openingsLoading) {
      body = '<div class="dash-loading"><span class="spinner"></span><span>Carregando aberturas...</span></div>';
    } else if (state.openingsError) {
      body = '<div class="alert alert-error dash-error">' + icon("alert") +
        '<span>' + esc(state.openingsError) + '</span>' +
        '<button type="button" class="btn btn-secondary btn-sm" data-action="refresh-melhorias">Tentar de novo</button></div>';
    } else if (!openings.length) {
      body = '<div class="mini-empty"><span class="mini-icon">' + icon("book") + '</span>' +
        '<div><strong>Ainda sem dados de abertura</strong><small>As linhas em que você mais erra vão aparecer aqui, com sugestões de estudo.</small></div></div>';
    } else {
      var rows = openings.map(function (item) {
        var rate = Number(item.win_rate || 0);
        var rateClass = rate >= 0.55 ? 'is-good' : (rate < 0.45 ? 'is-bad' : '');
        var record = Number(item.wins || 0) + 'V · ' + Number(item.draws || 0) + 'E · ' + Number(item.losses || 0) + 'D';
        var detail = item.top_tag_label || '—';
        if (Number(item.knight_forks || 0) > 0) detail += ' · ' + item.knight_forks + ' garfo(s)';
        return '' +
          '<div class="opening-row">' +
            '<span class="opening-name"><strong>' + esc(item.opening || 'Sem abertura') + '</strong>' +
              '<small>' + esc(detail) + '</small>' +
              (item.suggestion ? '<em>' + esc(item.suggestion) + '</em>' : '') +
            '</span>' +
            '<span class="opening-cell"><strong>' + esc(item.games) + '</strong><small>partidas</small></span>' +
            '<span class="opening-cell"><strong class="' + rateClass + '">' + pctText(rate) + '</strong><small>' + esc(record) + '</small></span>' +
            '<span class="opening-cell"><strong>' + fmtNum(item.errors_per_game, 1) + '</strong><small>erros/jogo</small></span>' +
            '<span class="opening-cell"><strong>' + fmtNum(item.cost_wp, 1) + '</strong><small>wp</small></span>' +
          '</div>';
      }).join('');
      body = '<div class="openings-table">' +
        '<div class="openings-head"><span>Abertura</span><span>Partidas</span><span>Vitória</span><span>Erros/jogo</span><span>Custo</span></div>' +
        rows + '</div>';
    }

    return '' +
      '<section class="card section-card openings-card">' +
        '<div class="section-head openings-head-row"><div><h3>Aberturas</h3><p>' + esc(subtitle) + '</p></div>' + filter + '</div>' +
        body +
      '</section>';
  }

  function viewMelhorias() {
    var patterns = state.patterns || [];
    var loading = (state.patternsLoading || state.patterns === null) && !patterns.length && !state.patternsError;
    var error = state.patternsError && !patterns.length;
    var body;
    if (loading) {
      body = melhoriasLoadingView();
    } else if (error) {
      body = melhoriasErrorView();
    } else if (!patterns.length) {
      body = melhoriasEmptyView();
    } else {
      body = melhoriasSummary(patterns) + spotlightCard() +
        '<div class="two-col melhorias-col">' +
          patternListSection() +
          patternDetailSection() +
        '</div>' +
        openingsSection();
    }
    return '' +
      pageHead("Padrões", "Melhorias", "O que mais custa pontos nas suas partidas, em ordem de prioridade.",
        '<button type="button" class="btn btn-secondary" data-action="refresh-melhorias">' + icon("sync", "ico-sm") + 'Atualizar</button>') +
      demoBanner() +
      body;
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
    var hosts = appEl.querySelectorAll("[data-focus-board]");
    for (var i = 0; i < hosts.length; i++) {
      mountBoard(hosts[i]);
    }
  }

  function mountBoard(host) {
    var fen = host.getAttribute("data-fen") || FALLBACK_FOCUS_FEN;
    var orientation = host.getAttribute("data-orientation") === "black" ? "black" : "white";
    var label = host.getAttribute("data-label") || "Exemplo de garfo de cavalo: o cavalo pode dar xeque duplo";
    var board;
    try {
      board = window.TMM_BOARD.create(host, {
        fen: fen,
        orientation: orientation,
        interactive: false,
        label: label
      });
    } catch (error) {
      board = window.TMM_BOARD.create(host, {
        fen: FALLBACK_FOCUS_FEN,
        orientation: "black",
        interactive: false,
        label: label
      });
    }

    var arrows = [];
    var played = arrowFromUci(host.getAttribute("data-played"), "red");
    var best = arrowFromUci(host.getAttribute("data-best"), "green");
    if (played) arrows.push(played);
    if (best) arrows.push(best);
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
    maybeLoadMelhorias(page);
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

  async function loadPatterns() {
    if (state.patternsLoading) return;
    state.patternsLoading = true;
    state.patternsError = "";
    render();
    if (state.demo) {
      var demo = demoPatternsPayload();
      state.patterns = demo.patterns;
      state.patternSpotlight = demo.spotlight;
      state.patternsGames = demo.games;
      state.patternsTotalCost = demo.total_cost;
      ensureActivePattern();
      state.patternsLoading = false;
      render();
      return;
    }
    try {
      var data = await TMM_API.get("/api/patterns");
      state.patterns = data.patterns || [];
      state.patternSpotlight = data.spotlight || null;
      state.patternsGames = Number(data.games || 0);
      state.patternsTotalCost = Number(data.total_cost || 0);
      ensureActivePattern();
    } catch (error) {
      state.patternsError = error.message || "Não consegui carregar seus padrões.";
    } finally {
      state.patternsLoading = false;
    }
    render();
  }

  async function loadOpenings(color) {
    if (state.openingsLoading) return;
    var filter = color || state.openingsColor || "all";
    state.openingsColor = filter;
    state.openingsLoading = true;
    state.openingsError = "";
    render();
    if (state.demo) {
      var demo = demoOpenings();
      var filtered = filter === "all"
        ? demo.openings
        : demo.openings.filter(function (item) {
            return item.colors && Number(item.colors[filter] || 0) > 0;
          });
      var games = 0;
      var wins = 0;
      filtered.forEach(function (item) {
        games += Number(item.games || 0);
        wins += Number(item.wins || 0);
      });
      state.openings = filtered;
      state.openingsGames = games;
      state.openingsTotals = { wins: wins, win_rate: games ? wins / games : 0 };
      state.openingsLoading = false;
      render();
      return;
    }
    try {
      var url = "/api/openings" + (filter === "all" ? "" : "?color=" + encodeURIComponent(filter));
      var data = await TMM_API.get(url);
      state.openings = data.openings || [];
      state.openingsGames = Number(data.games || 0);
      state.openingsTotals = data.totals || {};
    } catch (error) {
      state.openingsError = error.message || "Não consegui carregar suas aberturas.";
    } finally {
      state.openingsLoading = false;
    }
    render();
  }

  function invalidateMelhorias() {
    state.patterns = null;
    state.patternSpotlight = null;
    state.patternsGames = 0;
    state.patternsTotalCost = 0;
    state.patternsError = "";
    state.openings = null;
    state.openingsGames = 0;
    state.openingsTotals = {};
    state.openingsError = "";
    state.activePattern = "";
    state.activeExample = 0;
  }

  function maybeLoadMelhorias(page) {
    if (page !== "melhorias" || !state.profile) return;
    if (state.patterns === null && !state.patternsLoading && !state.patternsError) {
      window.setTimeout(loadPatterns, 0);
    }
    if (state.openings === null && !state.openingsLoading && !state.openingsError) {
      window.setTimeout(loadOpenings, 0);
    }
  }

  function spotlightPatternKey() {
    var spot = state.patternSpotlight;
    var list = state.patterns || [];
    if (spot) {
      for (var i = 0; i < list.length; i++) {
        if (list[i].key === spot.key) return list[i].key;
        var motifs = list[i].motifs || [];
        for (var m = 0; m < motifs.length; m++) {
          if (motifs[m].key === spot.key) return list[i].key;
        }
      }
    }
    for (var j = 0; j < list.length; j++) {
      if (list[j].key === "fork_allowed") return list[j].key;
    }
    return list.length ? list[0].key : "";
  }

  function focusPatternDetail() {
    window.setTimeout(function () {
      var el = appEl.querySelector("[data-pattern-detail]");
      if (el && el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 30);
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
      invalidateMelhorias();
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
          invalidateMelhorias();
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
      invalidateMelhorias();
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
      invalidateMelhorias();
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
    if (action === "refresh-melhorias") {
      event.preventDefault();
      invalidateMelhorias();
      toast("Atualizando padrões e aberturas...");
      loadPatterns();
      loadOpenings();
      return;
    }
    if (action === "select-pattern") {
      event.preventDefault();
      state.activePattern = el.getAttribute("data-key") || "";
      state.activeExample = 0;
      render();
      focusPatternDetail();
      return;
    }
    if (action === "select-example") {
      event.preventDefault();
      state.activeExample = Number(el.getAttribute("data-index") || 0);
      render();
      return;
    }
    if (action === "filter-openings") {
      event.preventDefault();
      loadOpenings(el.getAttribute("data-color") || "all");
      return;
    }
    if (action === "open-spotlight") {
      event.preventDefault();
      var spotlightKey = spotlightPatternKey();
      if (spotlightKey) {
        state.activePattern = spotlightKey;
        state.activeExample = 0;
        render();
        focusPatternDetail();
      } else {
        toast("Os exemplos do garfo aparecem quando houver partidas analisadas.");
      }
      return;
    }
    if (action === "train-pattern") {
      event.preventDefault();
      state.activePattern = el.getAttribute("data-key") || state.activePattern;
      setRoute("treino");
      toast("O treino guiado deste padrão chega no Sprint 6.");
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
