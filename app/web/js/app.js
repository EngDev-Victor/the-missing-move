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
  function IS_WEB() {
    try {
      if (IS_DEMO) return false;
      if (window.TMM_WEB && TMM_WEB.isForcedWeb && TMM_WEB.isForcedWeb()) return true;
      var q = new URLSearchParams(location.search);
      if (q.get("web") === "1" || q.get("mode") === "web") return true;
      return localStorage.getItem("tmm.mode") === "web";
    } catch (err) { return false; }
  }
  var PIECES = { k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "♟" };

  var PERIOD_OPTIONS = [
    { key: "last", label: "Última partida" },
    { key: "month", label: "Este mês" },
    { key: "30d", label: "Últimos 30 dias" },
    { key: "3m", label: "Últimos 3 meses" },
    { key: "6m", label: "Últimos 6 meses" },
    { key: "12m", label: "Últimos 12 meses" },
    { key: "all", label: "Todo o período" }
  ];
  var PERIOD_KEY = "tmm.period";
  function loadPeriod() {
    try {
      var v = localStorage.getItem(PERIOD_KEY) || "3m";
      for (var i = 0; i < PERIOD_OPTIONS.length; i++) if (PERIOD_OPTIONS[i].key === v) return v;
    } catch (err) {}
    return "3m";
  }

  function savePeriod(value) {
    try { localStorage.setItem(PERIOD_KEY, value); } catch (err) {}
  }

  function periodLabel(value) {
    var key = value || state.period || "3m";
    for (var i = 0; i < PERIOD_OPTIONS.length; i++) {
      if (PERIOD_OPTIONS[i].key === key) return PERIOD_OPTIONS[i].label;
    }
    return "Últimos 3 meses";
  }

  function withPeriod(path, extra) {
    var sep = path.indexOf("?") === -1 ? "?" : "&";
    var out = path + sep + "period=" + encodeURIComponent(state.period || "3m");
    if (extra && typeof extra === "object") {
      for (var k in extra) {
        if (!Object.prototype.hasOwnProperty.call(extra, k)) continue;
        var v = extra[k];
        if (v === undefined || v === null || v === "") continue;
        out += "&" + encodeURIComponent(k) + "=" + encodeURIComponent(v);
      }
    }
    return out;
  }

  function periodBasis(meta) {
    var d = meta || state.dashboard || {};
    var label = d.period_label || periodLabel(d.period || state.period);
    var games = Number(d.games_in_period != null ? d.games_in_period : (d.games || ((d.counts && d.counts.done) || 0)) || 0);
    var from = fmtDate(d.date_from || "");
    var to = fmtDate(d.date_to || "");
    if ((d.period || state.period) === "last") {
      return "Baseado na última partida importada/analisada" + (games ? " (bullet)." : ".");
    }
    var range = (from && to && from !== "—" && to !== "—") ? (" de " + from + " a " + to) : "";
    return "Baseado em " + games + " " + plural(games, "partida analisada", "partidas analisadas") + range + " · " + label.toLowerCase() + ".";
  }

  function invalidatePeriodData() {
    state.dashboard = null;
    state.dashboardError = "";
    state.dashboardLoading = false;
    invalidateMelhorias();
    invalidateReview();
    invalidateDrills();
  }

  var state = {
    booted: false,
    demo: IS_DEMO,
    profile: null,
    counts: {},
    settings: {},
    engine: {},
    sync: {},
    analysis: {},
    version: "0.8.0",
    page: "inicio",
    period: loadPeriod(),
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
    activeExample: 0,
    reviewGames: [],
    reviewGamesLoading: false,
    reviewGamesError: "",
    reviewSelectedId: null,
    reviewPayload: null,
    reviewLoading: false,
    reviewError: "",
    reviewPly: null,
    reviewFilter: "all",
    drills: [],
    drillsStats: null,
    drillsLoading: false,
    drillsError: "",
    drillIndex: 0,
    drillAnswer: null,
    drillSubmitting: false,
    drillSelectedUci: "",
    configBusy: "",
    configMsg: ""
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

  function demoReviewGames() {
    return (demoDashboard().recent || []).map(function (g) {
      return {
        id: g.id,
        date: g.date,
        end_time: g.date ? g.date + "T12:00:00Z" : "",
        opponent: g.opponent,
        opponent_rating: g.opponent_rating,
        player_color: g.player_color,
        player_rating: 548,
        result: g.result,
        result_reason: g.result === "loss" ? "xeque-mate" : (g.result === "win" ? "desistência" : "acordo"),
        time_control: "60+0",
        opening: g.opening,
        opening_eco: "",
        url: g.url || "",
        status: "done",
        error_count: (g.blunders || 0) + (g.mistakes || 0),
        blunders: g.blunders || 0,
        mistakes: g.mistakes || 0,
        acpl_wp: g.acpl_wp,
        tmm: g.tmm
      };
    });
  }

  function demoReviewPayload(gameId) {
    var games = demoReviewGames();
    var base = null;
    for (var i = 0; i < games.length; i++) {
      if (Number(games[i].id) === Number(gameId)) { base = games[i]; break; }
    }
    if (!base) base = games[0];
    var white = base.player_color === "white";
    var opp = base.opponent || "Adversário";

    // Sequência curta mas coerente: Italiana / posição do garfo tema do projeto.
    // Plys 1-based (1=e4,2=e5,...). O erro principal é h3?? permitindo Nf3+ garfo rei+torre.
    var moves = [
      { ply: 1, move_number: 1, mover: "white", is_player: white, uci: "e2e4", san: "e4", fen_before: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", fen_after: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", cp_best: 35, cp_played: 35, mate_best: null, wp_loss: 0.0, phase: "abertura", clock: 59.2, best_uci: "e2e4", best_san: "e4", pv_san: "e4 e5 Nf3" },
      { ply: 2, move_number: 1, mover: "black", is_player: !white, uci: "e7e5", san: "e5", fen_before: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", fen_after: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2", cp_best: 30, cp_played: 30, mate_best: null, wp_loss: 0.0, phase: "abertura", clock: 58.8, best_uci: "e7e5", best_san: "e5", pv_san: "e5 Nf3 Nc6" },
      { ply: 3, move_number: 2, mover: "white", is_player: white, uci: "g1f3", san: "Nf3", fen_before: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2", fen_after: "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2", cp_best: 32, cp_played: 32, mate_best: null, wp_loss: 0.0, phase: "abertura", clock: 57.1, best_uci: "g1f3", best_san: "Nf3", pv_san: "Nf3 Nc6 Bc4" },
      { ply: 4, move_number: 2, mover: "black", is_player: !white, uci: "b8c6", san: "Nc6", fen_before: "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2", fen_after: "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3", cp_best: 28, cp_played: 28, mate_best: null, wp_loss: 0.0, phase: "abertura", clock: 57.5, best_uci: "b8c6", best_san: "Nc6", pv_san: "Nc6 Bc4 Nf6" },
      { ply: 5, move_number: 3, mover: "white", is_player: white, uci: "f1c4", san: "Bc4", fen_before: "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3", fen_after: "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3", cp_best: 30, cp_played: 30, mate_best: null, wp_loss: 0.0, phase: "abertura", clock: 55.0, best_uci: "f1c4", best_san: "Bc4", pv_san: "Bc4 Bc5 O-O" },
      { ply: 6, move_number: 3, mover: "black", is_player: !white, uci: "f8c5", san: "Bc5", fen_before: "r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3", fen_after: "r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4", cp_best: 25, cp_played: 25, mate_best: null, wp_loss: 0.0, phase: "abertura", clock: 56.1, best_uci: "f8c5", best_san: "Bc5", pv_san: "Bc5 c3 Nf6" },
      { ply: 7, move_number: 4, mover: "white", is_player: white, uci: "e1g1", san: "O-O", fen_before: "r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4", fen_after: "r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 b kq - 5 4", cp_best: 40, cp_played: 40, mate_best: null, wp_loss: 0.0, phase: "abertura", clock: 53.4, best_uci: "e1g1", best_san: "O-O", pv_san: "O-O Nf6 d3" },
      { ply: 8, move_number: 4, mover: "black", is_player: !white, uci: "g8f6", san: "Nf6", fen_before: "r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 b kq - 5 4", fen_after: "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 w kq - 6 5", cp_best: 35, cp_played: 35, mate_best: null, wp_loss: 0.0, phase: "abertura", clock: 54.0, best_uci: "g8f6", best_san: "Nf6", pv_san: "Nf6 d3 d6" },

      // Meio-jogo simplificado até a posição tema.
      { ply: 9, move_number: 5, mover: "white", is_player: white, uci: "d2d3", san: "d3", fen_before: "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 w kq - 6 5", fen_after: "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQ1RK1 b kq - 0 5", cp_best: 20, cp_played: 18, mate_best: null, wp_loss: 0.002, phase: "abertura", clock: 50.2, best_uci: "d2d3", best_san: "d3", pv_san: "d3 d6 c3" },
      { ply: 10, move_number: 5, mover: "black", is_player: !white, uci: "d7d6", san: "d6", fen_before: "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQ1RK1 b kq - 0 5", fen_after: "r1bqk2r/ppp2ppp/2np1n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQ1RK1 w kq - 0 6", cp_best: 18, cp_played: 18, mate_best: null, wp_loss: 0.0, phase: "abertura", clock: 52.3, best_uci: "d7d6", best_san: "d6", pv_san: "d6 c3 a6" },
      { ply: 11, move_number: 6, mover: "white", is_player: white, uci: "c2c3", san: "c3", fen_before: "r1bqk2r/ppp2ppp/2np1n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQ1RK1 w kq - 0 6", fen_after: "r1bqk2r/ppp2ppp/2np1n2/2b1p3/2B1P3/2PP1N2/PP3PPP/RNBQ1RK1 b kq - 0 6", cp_best: 22, cp_played: 22, mate_best: null, wp_loss: 0.0, phase: "abertura", clock: 48.7, best_uci: "c2c3", best_san: "c3", pv_san: "c3 a6 Bb3" },
      { ply: 12, move_number: 6, mover: "black", is_player: !white, uci: "a7a6", san: "a6", fen_before: "r1bqk2r/ppp2ppp/2np1n2/2b1p3/2B1P3/2PP1N2/PP3PPP/RNBQ1RK1 b kq - 0 6", fen_after: "r1bqk2r/1pp2ppp/p1np1n2/2b1p3/2B1P3/2PP1N2/PP3PPP/RNBQ1RK1 w kq - 0 7", cp_best: 20, cp_played: 20, mate_best: null, wp_loss: 0.0, phase: "meio-jogo", clock: 49.9, best_uci: "a7a6", best_san: "a6", pv_san: "a6 Bb3 Ba7" }
    ];

    // Monta uma posição simplificada para o momento do erro (tema do projeto).
    // Vamos inserir lances que levam a uma posição tipo: brancas com Re1, pretas com cavalo ativo.
    var forkBefore = "6k1/5ppp/8/4n3/8/8/5PPP/4R1K1 w - - 0 24";
    var forkAfterBad = "6k1/5ppp/8/4n3/8/7P/5PP1/4R1K1 b - - 0 24"; // h3
    var forkAfterBest = "6k1/5ppp/8/4n3/8/8/5PPP/4RK2 b - - 1 24"; // Rf1
    // Depois do erro, cavalo dá garfo (simplificado)
    var forkReply = "6k1/5ppp/8/8/8/5n1P/5PP1/4R1K1 w - - 1 25"; // Nf3+

    moves.push({ ply: 45, move_number: 23, mover: "black", is_player: !white, uci: "c6e5", san: "Ne5", fen_before: "6k1/5ppp/2n5/8/8/8/5PPP/4R1K1 b - - 0 23", fen_after: forkBefore.replace(" w ", " b ").replace(" 0 24", " 0 23"), cp_best: -20, cp_played: -20, mate_best: null, wp_loss: 0.0, phase: "meio-jogo", clock: 8.4, best_uci: "c6e5", best_san: "Ne5", pv_san: "Ne5 Rf1" });
    // Corrige fen_before/after da transição
    moves[moves.length - 1].fen_after = forkBefore;

    // Lance do erro (jogador)
    var blunderPly = {
      ply: 46,
      move_number: 24,
      mover: white ? "white" : "black",
      is_player: true,
      uci: "h2h3",
      san: "h3",
      fen_before: forkBefore,
      fen_after: forkAfterBad,
      cp_best: 15,
      cp_played: -320,
      mate_best: null,
      wp_loss: 0.31,
      phase: "meio-jogo",
      clock: 6.1,
      best_uci: "e1f1",
      best_san: "Rf1",
      pv_san: "Rf1 Nc4 Kf2"
    };
    moves.push(blunderPly);

    // Resposta do adversário explorando
    moves.push({ ply: 47, move_number: 24, mover: white ? "black" : "white", is_player: false, uci: "e5f3", san: "Nf3+", fen_before: forkAfterBad, fen_after: forkReply, cp_best: -310, cp_played: -310, mate_best: null, wp_loss: 0.0, phase: "meio-jogo", clock: 7.2, best_uci: "e5f3", best_san: "Nf3+", pv_san: "Nf3+ Kh1 Nxe1" });

    // Mais alguns lances até o fim
    moves.push({ ply: 48, move_number: 25, mover: white ? "white" : "black", is_player: true, uci: "g1h1", san: "Kh1", fen_before: forkReply, fen_after: "6k1/5ppp/8/8/8/5n1P/5PP1/4R2K b - - 3 25", cp_best: -520, cp_played: -620, mate_best: null, wp_loss: 0.05, phase: "final", clock: 3.2, best_uci: "g1f2", best_san: "Kf2", pv_san: "Kf2 Nxe1 Kxe1" });
    moves.push({ ply: 49, move_number: 25, mover: white ? "black" : "white", is_player: false, uci: "f3e1", san: "Nxe1", fen_before: "6k1/5ppp/8/8/8/5n1P/5PP1/4R2K b - - 3 25", fen_after: "6k1/5ppp/8/8/8/7P/5PP1/4n2K w - - 0 26", cp_best: -700, cp_played: -700, mate_best: null, wp_loss: 0.0, phase: "final", clock: 5.0, best_uci: "f3e1", best_san: "Nxe1", pv_san: "Nxe1 Rxe1" });

    // Ajusta mover/is_player conforme cor do jogador (a demo assume jogador de brancas para simplicidade visual;
    // se a partida demo for de pretas, invertemos os flags de jogador para manter coerência básica)
    if (!white) {
      for (var m = 0; m < moves.length; m++) {
        moves[m].is_player = !moves[m].is_player;
      }
      // para o caso de pretas, o erro principal ainda faz sentido como "lance do jogador" no exemplo
      // mas simplificamos: mantemos a narrativa do garfo como destaque.
      blunderPly.is_player = true;
    }

    var blunderEvent = {
      id: 9001,
      game_id: base.id,
      ply: 46,
      move_number: 24,
      played_uci: "h2h3",
      san: "h3",
      best_uci: "e1f1",
      best_san: "Rf1",
      pv_san: "Rf1 Nc4 Kf2 Nd2",
      eval_before: 0.15,
      eval_after: -3.2,
      wp_loss: 0.31,
      cp_loss: 335,
      severity: "blunder",
      primary_tag: "fork_allowed",
      tags: ["fork_allowed", "loose_piece"],
      motif: "knight_fork_king_rook",
      phase: "meio-jogo",
      clock: 6.1,
      confidence: "high",
      fen_before: forkBefore,
      fen_after: forkAfterBad,
      opening: base.opening,
      player_color: base.player_color,
      opponent: opp,
      date: base.date,
      url: base.url || "",
      lesson: demoLesson({
        played: "h3",
        best: "Rf1",
        move_number: 24,
        clock: 6.1,
        opening: base.opening,
        opponent: opp,
        fen: forkBefore,
        best_uci: "e1f1",
        played_uci: "h2h3",
        player_color: base.player_color,
        why: "Depois de h3, o cavalo entra em f3 com xeque e ataca a torre em e1 ao mesmo tempo. O rei precisa responder ao xeque e a torre cai na sequência.",
        rule: "Antes de empurrar peão do roque, confira os saltos de cavalo. Se um cavalo pode dar xeque e atacar uma peça valiosa, tire a peça da mira ou controle a casa de salto.",
        cost_pct: 31
      })
    };

    var inaccuracyEvent = {
      id: 9002,
      game_id: base.id,
      ply: 48,
      move_number: 25,
      played_uci: "g1h1",
      san: "Kh1",
      best_uci: "g1f2",
      best_san: "Kf2",
      pv_san: "Kf2 Nxe1 Kxe1",
      eval_before: -5.2,
      eval_after: -6.2,
      wp_loss: 0.05,
      cp_loss: 100,
      severity: "inaccuracy",
      primary_tag: "hanging_piece",
      tags: ["hanging_piece"],
      motif: "",
      phase: "final",
      clock: 3.2,
      confidence: "medium",
      fen_before: forkReply,
      fen_after: "6k1/5ppp/8/8/8/5n1P/5PP1/4R2K b - - 3 25",
      opening: base.opening,
      player_color: base.player_color,
      opponent: opp,
      date: base.date,
      url: base.url || "",
      lesson: demoLesson({
        headline: "Peça pendurada: a torre em e1",
        tag: "hanging_piece",
        tag_label: "Peça pendurada",
        motif: "",
        motif_label: "",
        severity: "inaccuracy",
        severity_label: "imprecisão",
        played: "Kh1",
        best: "Kf2",
        why: "Kh1 permite Nxe1 e a torre some. Kf2 ainda perde material, mas era a defesa mais resistente porque tenta manter peças no tabuleiro.",
        rule: "Quando você já está pior, procure o lance que deixa mais defesa. Mas antes de tudo, confira qual peça pode ser capturada no próximo lance.",
        checklist: ["Veja todas as capturas do adversário.", "Compare as defesas antes de mover o rei.", "Não entregue peça sem necessidade."],
        cost_pct: 5,
        phase: "final",
        phase_label: "final",
        move_number: 25,
        clock: 3.2,
        opening: base.opening,
        opponent: opp,
        fen: forkReply,
        best_uci: "g1f2",
        played_uci: "g1h1",
        player_color: base.player_color
      })
    };

    var events = [blunderEvent, inaccuracyEvent];
    var eventsByPly = {};
    events.forEach(function (ev) { eventsByPly[String(ev.ply)] = ev; });

    return {
      game: {
        id: base.id,
        platform: "demo",
        date: base.date,
        end_time: base.date ? base.date + "T12:00:00Z" : "",
        time_control: "60+0",
        player_color: base.player_color,
        player_rating: 548,
        opponent: opp,
        opponent_rating: base.opponent_rating,
        result: base.result,
        result_reason: base.result_reason,
        opening_eco: "C50",
        opening: base.opening,
        url: base.url || "",
        status: "done",
        error: "",
        tmm: base.tmm,
        acpl_wp: base.acpl_wp,
        blunders: base.blunders,
        mistakes: base.mistakes,
        player_moves: 26,
        ply_count: moves.length
      },
      moves: moves,
      events: events,
      events_by_ply: eventsByPly,
      stats: {
        acpl_wp: base.acpl_wp || 0.048,
        tmm: base.tmm || 55.0,
        player_moves: 26,
        blunders: 1,
        mistakes: 0,
        inaccuracies: 1,
        cost_wp: 0.36
      },
      status: "done"
    };
  }

  function demoDrillsPayload() {
    return {
      drills: [
        {
          id: 501,
          fen: "6k1/5ppp/8/4n3/8/8/5PPP/4R1K1 w - - 0 24",
          orientation: "white",
          tag: "fork_allowed",
          tag_label: "Garfo/ataque duplo",
          motif: "knight_fork_king_rook",
          motif_label: "Garfo de cavalo (rei + torre)",
          severity: "blunder",
          prompt: "Evite o garfo de cavalo. Qual é o melhor lance?",
          game: { opponent: "PedroBullet", opening: "Italian Game", date: "2026-12-10", url: "", move_number: 24, clock: 6.1 },
          legal_moves: ["e1e2","e1e3","e1e4","e1e5","e1f1","e1d1","e1c1","e1b1","e1a1","g1f1","g1h1","g2g3","g2g4","h2h3","h2h4","f2f3","f2f4"],
          streak: 0, attempts: 0, correct: 0, due_at: "2026-12-11T12:00:00Z", played_san: "h3"
        },
        {
          id: 502,
          fen: "6k1/5ppp/3q4/8/8/8/5PPP/3R2K1 w - - 0 30",
          orientation: "white",
          tag: "hanging_piece",
          tag_label: "Peça pendurada",
          motif: "",
          motif_label: "",
          severity: "mistake",
          prompt: "Qual é o melhor lance nesta posição?",
          game: { opponent: "BiaXeque", opening: "Caro-Kann Defense", date: "2026-12-09", url: "", move_number: 30, clock: 2.0 },
          legal_moves: ["d1d2","d1d3","d1d4","d1d5","d1d6","d1e1","d1f1","d1c1","d1b1","d1a1","g1f1","g1h1","g2g3","g2g4","h2h3","h2h4","f2f3","f2f4"],
          streak: 1, attempts: 2, correct: 1, due_at: "2026-12-11T12:00:00Z", played_san: "Rd3"
        },
        {
          id: 503,
          fen: "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 0 5",
          orientation: "white",
          tag: "fork_allowed",
          tag_label: "Garfo/ataque duplo",
          motif: "knight_fork",
          motif_label: "Garfo de cavalo",
          severity: "mistake",
          prompt: "Evite o garfo de cavalo. Qual é o melhor lance?",
          game: { opponent: "KaioRapido", opening: "Italian Game", date: "2026-12-08", url: "", move_number: 5, clock: 12.4 },
          legal_moves: ["e1g1","e1f1","b1c3","b1d2","c1d2","c1e3","c1f4","c1g5","c1h6","d1d2","d1e2","a2a3","a2a4","b2b3","b2b4","c2c3","d3d4","g2g3","g2g4","h2h3","h2h4","f3d2","f3d4","f3e5","f3g5","f3h4","f3g1","c4b3","c4b5","c4a6","c4d5","c4e6","c4f7"],
          streak: 0, attempts: 0, correct: 0, due_at: "2026-12-11T12:00:00Z", played_san: "Ng5"
        }
      ],
      total_waiting: 3,
      next_due: "2026-12-11T12:00:00Z",
      stats: { total: 18, due: 3, learned: 4, attempts: 22, correct: 15, accuracy: 0.6818, motifs: { knight_fork_king_rook: 6, knight_fork: 2 } },
      filters: { tag: null, motif: null }
    };
  }

  function demoAnswerDrill(drillId, uci) {
    var map = {
      501: { solution_uci: "e1f1", solution_san: "Rf1", played_san: "h3", lesson: demoLesson({ played: "h3", best: "Rf1", fen: "6k1/5ppp/8/4n3/8/8/5PPP/4R1K1 w - - 0 24", best_uci: "e1f1", played_uci: "h2h3", player_color: "white" }) },
      502: { solution_uci: "d1d6", solution_san: "Rxd6", played_san: "Rd3", lesson: demoLesson({ headline: "Peça pendurada: a dama", tag: "hanging_piece", tag_label: "Peça pendurada", motif: "", motif_label: "", played: "Rd3", best: "Rxd6", why: "Rd3 deixa a dama viva. Rxd6 captura a dama imediatamente e ganha material.", rule: "Antes de defender, veja se existe captura grátis da peça atacante.", checklist: ["Procure capturas primeiro.", "Veja se a peça inimiga está sem defesa.", "Não ignore tática simples por pressa."], fen: "6k1/5ppp/3q4/8/8/8/5PPP/3R2K1 w - - 0 30", best_uci: "d1d6", played_uci: "d1d3", player_color: "white" }) },
      503: { solution_uci: "e1g1", solution_san: "O-O", played_san: "Ng5", lesson: demoLesson({ headline: "Evite o salto de garfo", tag: "fork_allowed", tag_label: "Garfo/ataque duplo", motif: "knight_fork", motif_label: "Garfo de cavalo", played: "Ng5", best: "O-O", why: "Ng5 permite um contra-ataque tático. O roque deixa o rei seguro e tira o rei das casas sensíveis.", rule: "Na abertura, priorize desenvolvimento e segurança do rei antes de ataques prematuros.", checklist: ["Rocque cedo quando possível.", "Confira saltos de cavalo antes de atacar.", "Não crie alvos no seu próprio campo."], fen: "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 0 5", best_uci: "e1g1", played_uci: "f3g5", player_color: "white" }) }
    };
    var d = map[drillId] || map[501];
    var correct = String(uci || "").toLowerCase() === d.solution_uci;
    return {
      correct: correct,
      solution_uci: d.solution_uci,
      solution_san: d.solution_san,
      played_san: d.played_san,
      streak: correct ? 1 : 0,
      attempts: 1,
      correct_count: correct ? 1 : 0,
      next_due: "2026-12-12T12:00:00Z",
      lesson: d.lesson,
      stats: { total: 18, due: correct ? 2 : 3, learned: 4, attempts: 23, correct: 15 + (correct ? 1 : 0), accuracy: (15 + (correct ? 1 : 0)) / 23, motifs: { knight_fork_king_rook: 6, knight_fork: 2 } }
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

  function hashQuery() {
    var hash = location.hash || "";
    var idx = hash.indexOf("?");
    var out = {};
    if (idx === -1) return out;
    var params = new URLSearchParams(hash.slice(idx + 1));
    params.forEach(function (value, key) { out[key] = value; });
    return out;
  }

  function routeGameId() {
    var q = hashQuery();
    var id = Number(q.game || 0);
    return id > 0 ? id : null;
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

  function fmtDate(iso) {
    if (!iso) return "—";
    var s = String(iso).slice(0, 10);
    var parts = s.split("-");
    if (parts.length !== 3) return s;
    return parts[2] + "/" + parts[1] + "/" + parts[0].slice(2);
  }

  function resultLabel(result) {
    return ({ win: "Vitória", loss: "Derrota", draw: "Empate" })[result] || "—";
  }

  function resultClass(result) {
    return ({ win: "is-win", loss: "is-loss", draw: "is-draw" })[result] || "";
  }

  function colorLabel(color) {
    return color === "white" ? "Brancas" : (color === "black" ? "Pretas" : "—");
  }

  function severityLabel(sev) {
    return ({ blunder: "Erro grave", mistake: "Erro", inaccuracy: "Imprecisão" })[sev] || "Lance";
  }

  function severityShort(sev) {
    return ({ blunder: "??", mistake: "?", inaccuracy: "?!" })[sev] || "";
  }

  function signed(n, digits) {
    if (n == null || isNaN(n)) return "—";
    var v = Number(n);
    var s = v > 0 ? "+" : "";
    return s + v.toFixed(digits == null ? 2 : digits);
  }

  function clamp(n, a, b) {
    return Math.max(a, Math.min(b, n));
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
    if (state.demo) {
      return '' +
        '<div class="demo-banner">' +
          '<span class="demo-icon">' + icon("spark") + '</span>' +
          '<div><strong>Modo demonstração</strong><p>As telas estão com dados simulados. O app real usa suas partidas do Chess.com.</p></div>' +
        '</div>';
    }
    if (IS_WEB()) {
      return '' +
        '<div class="demo-banner">' +
          '<span class="demo-icon">' + icon("spark") + '</span>' +
          '<div><strong>Modo web (beta)</strong><p>Seus dados ficam neste navegador. Sincronize ou importe um PGN para analisar no seu dispositivo.</p></div>' +
        '</div>';
    }
    return "";
  }

  function setupBanner() {
    if (IS_WEB()) {
      return '' +
        '<div class="setup-banner">' +
          '<span class="setup-icon">♜</span>' +
          '<div><strong>Primeiro passo: importar suas partidas</strong>' +
          '<p>Sincronize suas partidas do Chess.com ou importe um PGN. A análise roda no seu navegador.</p></div>' +
          '<button type="button" class="btn btn-primary btn-sm" data-action="nav" data-view="config">' +
            icon("settings", "ico-sm") + 'Ir para Configurações' +
          '</button>' +
        '</div>';
    }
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

  function renderWebLogin() {
    return '' +
      '<div class="connect">' +
        '<section class="connect-side">' +
          '<a class="brand brand-lg" href="#/inicio">' +
            '<span class="brand-mark">♞</span>' +
            '<span class="brand-word"><span>THE MISSING</span><strong>MOVE</strong></span>' +
          '</a>' +
          '<div class="connect-copy">' +
            '<span class="eyebrow">Acesso protegido</span>' +
            '<h1>Seu treinador de bullet, <em>no navegador</em>.</h1>' +
            '<p>Entre com a senha e seu usuário oficial do Chess.com. A análise roda no seu dispositivo, sem custo de servidor.</p>' +
            '<ul class="feature-list">' +
              '<li>' + icon("check") + 'Senha universal para o grupo.</li>' +
              '<li>' + icon("check") + 'Cada pessoa usa seu próprio usuário Chess.com.</li>' +
              '<li>' + icon("check") + 'Dados salvos neste navegador.</li>' +
            '</ul>' +
          '</div>' +
          '<div class="deco-board">' + decorBoard() + '</div>' +
          '<p class="connect-note">Feito para bullet 1+0 · roda no seu navegador</p>' +
        '</section>' +
        '<section class="connect-main">' +
          '<div class="connect-card">' +
            '<div class="connect-mobile-brand"><span class="brand-mark">♞</span><span class="connect-mobile-name">The Missing Move</span></div>' +
            '<div class="connect-logo">♞</div>' +
            '<span class="eyebrow">Bem-vindo</span>' +
            '<h2>Entrar</h2>' +
            '<p class="connect-sub">Digite a senha de acesso e seu usuário do Chess.com para continuar.</p>' +
            '<form data-web-login-form novalidate class="connect-form">' +
              '<label class="field">' +
                '<span>Senha</span>' +
                '<div class="input-wrap"><span class="at">🔒</span>' +
                  '<input id="web-password" name="password" type="password" autocomplete="current-password" placeholder="Senha de acesso" aria-label="Senha">' +
                '</div>' +
              '</label>' +
              '<label class="field">' +
                '<span>Usuário do Chess.com</span>' +
                '<div class="input-wrap"><span class="at">@</span>' +
                  '<input id="web-username" name="username" type="text" autocomplete="username" spellcheck="false" placeholder="ex.: Rakerls" aria-label="Usuário do Chess.com">' +
                '</div>' +
                '<small class="field-hint">Use o mesmo nome que aparece no seu perfil do Chess.com.</small>' +
              '</label>' +
              '<div class="connect-error" data-connect-error aria-live="polite"></div>' +
              '<button type="submit" class="btn btn-primary btn-block btn-lg" data-connect-btn>' +
                '<span class="pawn">♟</span> Entrar' +
              '</button>' +
            '</form>' +
            '<p class="fineprint">Acesso para grupo pequeno. Use HTTPS ao publicar.</p>' +
          '</div>' +
          '<p class="connect-foot">Os dados ficam salvos neste navegador.</p>' +
        '</section>' +
      '</div>';
  }

  function renderWebConnect() {
    var session = (window.TMM_WEB && TMM_WEB.getSession && TMM_WEB.getSession()) || {};
    var username = esc(session.username || "Rakerls");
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
            '<p>Conecte seu usuário do Chess.com. No modo web, seus dados ficam salvos neste navegador.</p>' +
            '<ul class="feature-list">' +
              '<li>' + icon("check") + 'Use seu usuário oficial do Chess.com.</li>' +
              '<li>' + icon("check") + 'Importe PGN ou sincronize e analise no navegador.</li>' +
              '<li>' + icon("check") + 'Seus dados ficam neste dispositivo.</li>' +
            '</ul>' +
          '</div>' +
          '<div class="deco-board">' + decorBoard() + '</div>' +
          '<p class="connect-note">Feito para bullet 1+0 · roda no seu navegador</p>' +
        '</section>' +
        '<section class="connect-main">' +
          '<div class="connect-card">' +
            '<div class="connect-mobile-brand"><span class="brand-mark">♞</span><span class="connect-mobile-name">The Missing Move</span></div>' +
            '<div class="connect-logo">♞</div>' +
            '<span class="eyebrow">Conta</span>' +
            '<h2>Conectar Chess.com</h2>' +
            '<p class="connect-sub">Use seu usuário público. Sem senha do Chess.com.</p>' +
            '<form data-connect-form novalidate class="connect-form">' +
              '<label class="field">' +
                '<span>Usuário do Chess.com</span>' +
                '<div class="input-wrap"><span class="at">@</span>' +
                  '<input id="username" name="username" type="text" autocomplete="username" spellcheck="false" placeholder="ex.: Rakerls" aria-label="Usuário do Chess.com" value="' + username + '">' +
                '</div>' +
                '<small class="field-hint">Se a sincronização falhar por CORS, você ainda pode importar PGN depois.</small>' +
              '</label>' +
              '<div class="connect-error" data-connect-error aria-live="polite"></div>' +
              '<button type="submit" class="btn btn-primary btn-block btn-lg" data-connect-btn>' +
                '<span class="pawn">♟</span> Continuar' +
              '</button>' +
            '</form>' +
            '<div class="connect-divider"><span>ou</span></div>' +
            '<button type="button" class="btn btn-secondary btn-block" data-action="connect-offline">Usar sem sincronizar</button>' +
            '<p class="fineprint">No modo web, a análise roda no seu dispositivo.</p>' +
            '<button type="button" class="link-btn" data-action="web-logout">Sair</button>' +
          '</div>' +
          '<p class="connect-foot">Nada é enviado para servidores nossos. Os dados ficam neste navegador.</p>' +
        '</section>' +
      '</div>';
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
              '<li>' + icon("check") + 'Entenda os padrões que mais custam pontos.</li>' +
              '<li>' + icon("check") + 'Treine as posições erradas até elas deixarem de ser erro.</li>' +
            '</ul>' +
          '</div>' +
          '<div class="deco-board">' + decorBoard() + '</div>' +
          '<div class="board-badge">' +
            '<span class="badge-knight">♞</span>' +
            '<div><strong>Treino pelo seu erro real</strong><small>posição da sua partida</small></div>' +
          '</div>' +
          '<p class="connect-note">Feito para bullet 1+0 · roda no seu PC</p>' +
        '</section>' +
        '<section class="connect-main">' +
          '<div class="connect-card">' +
            '<div class="connect-mobile-brand"><span class="brand-mark">♞</span><span class="connect-mobile-name">The Missing Move</span></div>' +
            '<div class="connect-logo">♞</div>' +
            '<span class="eyebrow">Bem-vindo</span>' +
            '<h2>Entrar com Chess.com</h2>' +
            '<p class="connect-sub">Use seu usuário público. Sem senha, sem cadastro.</p>' +
            '<form data-connect-form novalidate class="connect-form">' +
              '<label class="field">' +
                '<span>Usuário do Chess.com</span>' +
                '<div class="input-wrap"><span class="at">@</span>' +
                  '<input id="username" name="username" type="text" autocomplete="username" spellcheck="false" placeholder="ex.: Rakerls" aria-label="Usuário do Chess.com">' +
                '</div>' +
                '<small class="field-hint">Exemplo: o nome que aparece na URL do seu perfil.</small>' +
              '</label>' +
              '<div class="connect-error" data-connect-error aria-live="polite">' + bootError + '</div>' +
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

  function renderPeriodSelect() {
    var options = PERIOD_OPTIONS.map(function (opt) {
      return '<option value="' + esc(opt.key) + '"' + (state.period === opt.key ? " selected" : "") + ">" + esc(opt.label) + "</option>";
    }).join("");
    return '' +
      '<label class="period-picker" title="Período analisado">' +
        '<span class="period-label">Período</span>' +
        '<select class="period-select" data-action="set-period">' + options + "</select>" +
      "</label>";
  }

  function renderTopbar(page) {
    return '' +
      '<header class="topbar">' +
        '<div class="topbar-title">' +
          '<span class="eyebrow">The Missing Move</span>' +
          '<h1>' + esc(pageTitle(page)) + '</h1>' +
        '</div>' +
        '<div class="topbar-actions">' +
          renderPeriodSelect() +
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
    var severeFocus = pattern.severity_focus === "blunder" ? "capivaradas" : (pattern.severity_focus === "mistake" ? "erros" : "erros");
    var description = pattern.description || (
      "É o que mais custou pontos neste período. Priorize " + severeFocus + " antes dos erros menores."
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
          '<p class="muted" style="margin-top:-2px">Sinal &gt; volume: este é o padrão com maior impacto no período.</p>' +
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
    if (d && !d.empty) {
      subtitle = periodBasis(d);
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
        '<button type="button" class="btn btn-secondary btn-sm" data-action="open-spotlight">Ver aula deste padrão ' + icon("arrow", "ico-sm") + '</button>' +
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
      pageHead("Padrões", "Melhorias", periodBasis(state.dashboard || { period: state.period, games_in_period: state.patternsGames || 0 }) + " Prioridade por custo (não por volume).",
        '<button type="button" class="btn btn-secondary" data-action="refresh-melhorias">' + icon("sync", "ico-sm") + 'Atualizar</button>') +
      demoBanner() +
      body;
  }

  function reviewStatusBadge(game) {
    var st = (game && game.status) || "pending";
    if (st === "done") return '<span class="pill pill-green">Analisada</span>';
    if (st === "running") return '<span class="pill pill-blue">Analisando</span>';
    if (st === "error") return '<span class="pill pill-red">Erro</span>';
    return '<span class="pill pill-muted">Na fila</span>';
  }

  function renderReviewGameList() {
    var games = state.reviewGames || [];
    if (state.reviewGamesLoading) {
      return '<div class="review-games-list">' +
        '<div class="skeleton sk-line"></div><div class="skeleton sk-line"></div><div class="skeleton sk-line"></div><div class="skeleton sk-line"></div>' +
      '</div>';
    }
    if (state.reviewGamesError) {
      return '<div class="empty-block small"><span class="empty-icon">' + icon("alert") + '</span>' +
        '<h3>Não deu para carregar</h3><p>' + esc(state.reviewGamesError) + '</p>' +
        '<button type="button" class="btn btn-secondary btn-sm" data-action="review-reload">Tentar de novo</button></div>';
    }
    if (!games.length) {
      return '<div class="empty-block small"><span class="empty-icon">' + icon("book") + '</span>' +
        '<h3>Nenhuma partida</h3><p>Sincronize para trazer suas partidas do Chess.com.</p>' +
        '<button type="button" class="btn btn-primary btn-sm" data-action="sync">' + icon("sync", "ico-sm") + 'Sincronizar</button></div>';
    }

    var items = games.map(function (g) {
      var selected = Number(state.reviewSelectedId) === Number(g.id);
      var blunders = Number(g.blunders || 0);
      var mistakes = Number(g.mistakes || 0);
      var inaccuracies = Number(g.inaccuracies || 0);
      var errCount = Number(g.error_count != null ? g.error_count : (blunders + mistakes));
      var meta = fmtDate(g.date) + " · " + colorLabel(g.player_color);
      var sub = (g.opening || "Abertura desconhecida");
      var right = g.status === "done"
        ? ((blunders + mistakes) > 0
            ? (blunders + " cap. · " + mistakes + " erros" + (inaccuracies ? " · " + inaccuracies + " imprec." : ""))
            : (inaccuracies > 0 ? (inaccuracies + " imprecisões") : "sem erros marcados"))
        : "";
      return '' +
        '<button type="button" class="review-game-item' + (selected ? ' is-selected' : '') + '" data-action="review-select" data-game-id="' + esc(g.id) + '">' +
          '<div class="review-game-main">' +
            '<div class="review-game-top">' +
              '<strong class="review-game-opponent">' + esc(g.opponent || "Adversário") + '</strong>' +
              '<span class="result-pill ' + resultClass(g.result) + '">' + esc(resultLabel(g.result)) + '</span>' +
            '</div>' +
            '<div class="review-game-sub">' + esc(sub) + '</div>' +
            '<div class="review-game-meta">' + esc(meta) + (right ? ' · <span class="muted">' + esc(right) + '</span>' : '') + '</div>' +
          '</div>' +
          '<div class="review-game-side">' +
            (g.status !== "done"
              ? reviewStatusBadge(g)
              : ((blunders + mistakes) > 0
                  ? '<span class="err-count" title="Capivaradas + erros">' + (blunders + mistakes) + '</span>'
                  : (inaccuracies > 0 ? '<span class="pill pill-muted" title="Só imprecisões">' + inaccuracies + '</span>' : '<span class="ok-count">✓</span>'))) +
          '</div>' +
        '</button>';
    }).join("");

    return '<div class="review-games-list">' + items + '</div>';
  }

  function findEventForPly(payload, ply) {
    var events = (payload && payload.events) || [];
    for (var i = 0; i < events.length; i++) {
      if (Number(events[i].ply) === Number(ply)) return events[i];
    }
    return null;
  }

  function renderEvalGraph(payload) {
    var moves = (payload && payload.moves) || [];
    if (!moves.length) {
      return '<div class="eval-empty">O gráfico aparece quando a partida tiver lances analisados.</div>';
    }
    var W = 600;
    var H = 140;
    var padX = 8;
    var padY = 10;
    var mid = H / 2;
    var usableH = (H / 2) - padY;
    var n = moves.length;
    var step = n > 1 ? (W - padX * 2) / (n - 1) : 0;

    function evalToY(mv) {
      var cp = mv.cp_played;
      if (cp == null && mv.cp_best != null) cp = mv.cp_best;
      var v = 0;
      if (mv.mate_best != null && cp == null) {
        v = mv.mate_best > 0 ? 1000 : -1000;
      } else {
        v = Number(cp || 0);
      }
      v = clamp(v, -1000, 1000);
      var norm = Math.max(-1, Math.min(1, v / 1000));
      return mid - (norm * usableH);
    }

    var pts = [];
    for (var i = 0; i < n; i++) {
      var x = padX + (n > 1 ? i * step : (W / 2));
      pts.push({ x: x, y: evalToY(moves[i]), ply: moves[i].ply });
    }

    var linePoints = pts.map(function (p) { return p.x.toFixed(1) + "," + p.y.toFixed(1); }).join(" ");
    var areaPoints = pts.map(function (p) { return p.x.toFixed(1) + "," + p.y.toFixed(1); }).join(" ") +
      " " + (padX + (n > 1 ? (n - 1) * step : (W / 2))).toFixed(1) + "," + mid.toFixed(1) +
      " " + padX.toFixed(1) + "," + mid.toFixed(1);

    var markers = "";
    for (var j = 0; j < pts.length; j++) {
      var ev = findEventForPly(payload, pts[j].ply);
      if (!ev) continue;
      var color = ev.severity === "blunder" ? "#e06c6c" : (ev.severity === "mistake" ? "#f0c15c" : "#6aa8e8");
      markers += '<circle cx="' + pts[j].x.toFixed(1) + '" cy="' + pts[j].y.toFixed(1) + '" r="3.5" fill="' + color + '" stroke="#1e1d1a" stroke-width="1" />';
    }

    var sel = "";
    var curIdx = reviewPlyIndex();
    if (curIdx >= 0 && pts[curIdx]) {
      sel = '<line x1="' + pts[curIdx].x.toFixed(1) + '" y1="' + padY + '" x2="' + pts[curIdx].x.toFixed(1) + '" y2="' + (H - padY) + '" stroke="#81b64c" stroke-width="1.5" opacity="0.8" />' +
        '<circle cx="' + pts[curIdx].x.toFixed(1) + '" cy="' + pts[curIdx].y.toFixed(1) + '" r="4.5" fill="#81b64c" stroke="#1e1d1a" stroke-width="1.5" />';
    }

    var hitAreas = "";
    for (var k = 0; k < pts.length; k++) {
      var x0 = k === 0 ? 0 : (pts[k - 1].x + pts[k].x) / 2;
      var x1 = k === pts.length - 1 ? W : (pts[k].x + pts[k + 1].x) / 2;
      hitAreas += '<rect x="' + x0.toFixed(1) + '" y="0" width="' + Math.max(1, x1 - x0).toFixed(1) + '" height="' + H + '" fill="transparent" class="eval-hit" data-action="review-ply" data-ply="' + esc(pts[k].ply) + '"><title>Lance ' + esc(pts[k].ply) + '</title></rect>';
    }

    return '' +
      '<div class="eval-graph-wrap">' +
        '<svg class="eval-graph" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="Gráfico de avaliação da partida">' +
          '<rect x="0" y="0" width="' + W + '" height="' + mid + '" fill="rgba(242,240,234,0.06)" />' +
          '<rect x="0" y="' + mid + '" width="' + W + '" height="' + mid + '" fill="rgba(0,0,0,0.18)" />' +
          '<line x1="0" y1="' + mid + '" x2="' + W + '" y2="' + mid + '" stroke="#5a5853" stroke-width="1" stroke-dasharray="4 3" />' +
          '<polygon points="' + areaPoints + '" fill="rgba(129,182,76,0.18)" />' +
          '<polyline points="' + linePoints + '" fill="none" stroke="#d6d2c8" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" />' +
          markers + sel + hitAreas +
        '</svg>' +
        '<div class="eval-legend"><span><i class="lg-dot lg-white"></i>Brancas melhor</span><span><i class="lg-dot lg-red"></i>Grave</span><span><i class="lg-dot lg-yellow"></i>Erro</span><span><i class="lg-dot lg-blue"></i>Imprecisão</span></div>' +
      '</div>';
  }

  function renderMovePill(mv, ev, currentPly) {
    if (!mv) return '<span class="move-pill is-empty">…</span>';
    var ply = Number(mv.ply);
    var sev = ev ? ev.severity : "";
    var cls = "move-pill";
    if (ply === currentPly) cls += " is-current";
    if (ev) cls += " is-error sev-" + sev;
    if (mv.is_player) cls += " is-player";
    var mark = ev ? '<span class="move-mark">' + esc(severityShort(sev)) + '</span>' : "";
    var label = (mv.san || mv.uci || "?");
    return '<button type="button" class="' + cls + '" data-action="review-ply" data-ply="' + esc(ply) + '" title="' + esc(ev ? (severityLabel(sev)) : ("Lance " + ply)) + '">' +
      '<span class="move-san">' + esc(label) + '</span>' + mark +
    '</button>';
  }

  function renderMoveList(payload) {
    var moves = (payload && payload.moves) || [];
    if (!moves.length) return '<div class="empty-block small"><p>Nenhum lance salvo para esta partida.</p></div>';
    var filter = state.reviewFilter || "all";
    var eventsByPly = {};
    ((payload && payload.events) || []).forEach(function (ev) { eventsByPly[String(ev.ply)] = ev; });
    var currentPly = Number(state.reviewPly || 0);
    var byNumber = {};
    var order = [];
    for (var i = 0; i < moves.length; i++) {
      var mv = moves[i];
      var num = mv.move_number || Math.ceil((mv.ply || i + 1) / 2);
      if (!byNumber[num]) { byNumber[num] = { number: num, white: null, black: null }; order.push(num); }
      var side = mv.mover === "black" ? "black" : "white";
      byNumber[num][side] = mv;
    }
    var rows = [];
    for (var r = 0; r < order.length; r++) {
      var row = byNumber[order[r]];
      var w = row.white;
      var b = row.black;
      var wEv = w ? eventsByPly[String(w.ply)] : null;
      var bEv = b ? eventsByPly[String(b.ply)] : null;
      var hasSevere = !!((wEv && (wEv.severity === "blunder" || wEv.severity === "mistake")) || (bEv && (bEv.severity === "blunder" || bEv.severity === "mistake")));
      // "all" mostra todos os lances; "errors" foca em capivaradas/erros (maior impacto)
      if (filter === "errors" && !hasSevere) continue;
      rows.push('<div class="move-row"><span class="move-num">' + esc(row.number) + '.</span>' + renderMovePill(w, wEv, currentPly) + renderMovePill(b, bEv, currentPly) + '</div>');
    }
    if (!rows.length) return '<div class="empty-block small"><p>Nenhum erro neste filtro.</p><button type="button" class="btn btn-secondary btn-sm" data-action="review-filter" data-filter="all">Mostrar todos</button></div>';
    return '<div class="move-list" aria-label="Lista de lances">' + rows.join("") + '</div>';
  }

  function buildDemoLessonFromEvent(ev) {
    return { played: ev.san || ev.played_uci, best: ev.best_san || ev.best_uci, why: "Este lance custou vantagem. Compare com a sugestão do engine.", rule: "", checklist: [], pv: ev.pv_san || "" };
  }

  function currentReviewMove(payload) {
    var moves = (payload && payload.moves) || [];
    var idx = reviewPlyIndex();
    return idx >= 0 ? moves[idx] : null;
  }

  function renderReviewLesson(payload) {
    var mv = currentReviewMove(payload);
    if (!mv) return '<div class="empty-block small"><span class="empty-icon">' + icon("book") + '</span><h3>Selecione um lance</h3><p>Clique em um lance da lista ou no gráfico para ver a posição e a explicação.</p></div>';
    var ev = findEventForPly(payload, mv.ply);
    var lesson = ev ? (ev.lesson || buildDemoLessonFromEvent(ev)) : null;
    var meta = [];
    meta.push("Lance " + (mv.move_number || "?") + (mv.mover === "white" ? "." : "..."));
    if (mv.phase) meta.push(mv.phase);
    if (mv.clock != null && mv.clock !== "") meta.push(Number(mv.clock).toFixed(1) + "s");
    var evalText = "";
    if (mv.cp_played != null) evalText = signed(Number(mv.cp_played) / 100, 2);
    else if (mv.mate_best != null) evalText = "M" + String(mv.mate_best);

    var header = '' +
      '<div class="lesson-move-head">' +
        '<div><div class="eyebrow">Lance selecionado</div>' +
        '<h3 class="lesson-move-title">' + esc((mv.is_player ? "Você" : "Adversário") + " jogou " + (mv.san || mv.uci || "?")) + '</h3>' +
        '<p class="muted">' + esc(meta.join(" · ")) + (evalText ? " · eval " + esc(evalText) : "") + '</p></div>' +
        (ev ? '<span class="sev-badge sev-' + esc(ev.severity) + '">' + esc(severityLabel(ev.severity)) + '</span>' : '<span class="pill pill-green">Ok</span>') +
      '</div>';

    if (!ev) {
      var bestLine = mv.best_san ? ('<div class="lesson-line"><span class="lesson-line-label">Melhor do engine</span><strong>' + esc(mv.best_san) + '</strong></div>') : "";
      var pv = mv.pv_san ? ('<div class="lesson-block"><div class="lesson-block-title">Linha sugerida</div><p class="muted mono">' + esc(mv.pv_san) + '</p></div>') : "";
      return header + '<div class="lesson-block"><p class="muted">' + (mv.is_player ? "Este lance não foi marcado como erro importante." : "Lance do adversário. Use as setas ou clique para navegar pelos seus lances.") + '</p></div>' + bestLine + pv;
    }

    var lessonObj = lesson || {};
    var checklist = lessonObj.checklist || [];
    var checklistHtml = checklist.length ? ('<div class="lesson-block"><div class="lesson-block-title">Checklist</div><ul class="lesson-checklist">' + checklist.map(function (c) { return '<li>' + esc(c) + '</li>'; }).join("") + '</ul></div>') : "";
    var pvLine = (lessonObj.pv || mv.pv_san) ? ('<div class="lesson-block"><div class="lesson-block-title">Linha</div><p class="muted mono">' + esc(lessonObj.pv || mv.pv_san) + '</p></div>') : "";
    return header +
      '<div class="lesson-compare">' +
        '<div class="lesson-move is-bad"><span class="lesson-move-label">Você jogou</span><strong>' + esc(lessonObj.played || mv.san || mv.uci || "?") + '</strong></div>' +
        '<div class="lesson-move is-good"><span class="lesson-move-label">Melhor era</span><strong>' + esc(lessonObj.best || mv.best_san || "?") + '</strong></div>' +
      '</div>' +
      '<div class="lesson-block"><div class="lesson-block-title">Por que</div><p>' + esc(lessonObj.why || "Este lance custou vantagem.") + '</p></div>' +
      (lessonObj.rule ? '<div class="lesson-block"><div class="lesson-block-title">Regra</div><p>' + esc(lessonObj.rule) + '</p></div>' : "") +
      checklistHtml + pvLine;
  }

  function renderReviewBoard(payload) {
    var mv = currentReviewMove(payload);
    var game = (payload && payload.game) || {};
    var orientation = game.player_color === "black" ? "black" : "white";
    var uci = (mv && mv.uci) || "";
    var from = uci ? String(uci).slice(0, 2).toLowerCase() : "";
    var to = uci ? String(uci).slice(2, 4).toLowerCase() : "";
    var ev = mv ? findEventForPly(payload, mv.ply) : null;
    var playedUci = (ev && (ev.played_uci || ev.uci)) || (ev ? uci : "");
    var bestUci = (ev && ev.best_uci) || (mv && mv.best_uci && ev ? mv.best_uci : "");

    // Em lance com erro: mostra posição ANTES do lance para as setas (jogado/melhor) fazerem sentido.
    // Em lance normal: mostra posição DEPOIS do lance com destaque do último lance.
    var fen;
    if (ev) {
      fen = (mv && (mv.fen_before || mv.fen_after)) || "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
      // evita confundir: a seta vermelha já indica o lance jogado
    } else {
      fen = (mv && (mv.fen_after || mv.fen_before)) || "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
      playedUci = "";
      bestUci = "";
    }
    return '<div class="review-board-wrap"><div class="review-board" data-review-board="1" data-fen="' + esc(fen) + '" data-orientation="' + esc(orientation) + '" data-last-from="' + esc(from) + '" data-last-to="' + esc(to) + '" data-played-uci="' + esc(playedUci) + '" data-best-uci="' + esc(bestUci) + '"></div></div>';
  }

  function renderReviewMain(payload) {
    if (state.reviewLoading) {
      return '<div class="review-main-loading card"><div class="skeleton sk-block"></div><p class="muted">Carregando partida...</p></div>';
    }
    if (state.reviewError) {
      return '<div class="card review-main-loading"><span class="empty-icon">' + icon("alert") + '</span><h3>Não consegui abrir a partida</h3><p class="muted">' + esc(state.reviewError) + '</p><button type="button" class="btn btn-secondary btn-sm" data-action="review-reload">Tentar de novo</button></div>';
    }
    if (!payload) {
      return '<div class="card review-main-loading"><span class="empty-icon">' + icon("book") + '</span><h3>Escolha uma partida</h3><p class="muted">Selecione uma partida na lista para ver o tabuleiro, os lances e os erros.</p></div>';
    }

    var game = payload.game || {};
    var stats = payload.stats || {};
    var moves = payload.moves || [];
    var mv = currentReviewMove(payload);
    var status = payload.status || game.status || "done";

    if (status !== "done") {
      var msg = status === "running" ? "Esta partida ainda está sendo analisada. Volte em instantes." :
        status === "error" ? ("A análise falhou. " + (game.error || "Tente reanalisar nas Configurações.")) :
        "Esta partida está na fila de análise.";
      return '<div class="card review-main-loading"><span class="empty-icon">' + icon(status === "error" ? "alert" : "clock") + '</span><h3>' + esc(status === "error" ? "Erro na análise" : "Análise pendente") + '</h3><p class="muted">' + esc(msg) + '</p>' +
        '<div class="card-actions"><button type="button" class="btn btn-secondary btn-sm" data-action="review-reload">Atualizar</button>' +
        '<button type="button" class="btn btn-secondary btn-sm" data-action="sync">Sincronizar</button></div></div>';
    }

    var nav = '' +
      '<div class="review-nav">' +
        '<div class="review-nav-left">' +
          '<button type="button" class="btn btn-secondary btn-icon" data-action="review-first" title="Primeiro lance">|&lt;</button>' +
          '<button type="button" class="btn btn-secondary btn-icon" data-action="review-prev" title="Lance anterior">&lt;</button>' +
          '<button type="button" class="btn btn-secondary btn-icon" data-action="review-next" title="Próximo lance">&gt;</button>' +
          '<button type="button" class="btn btn-secondary btn-icon" data-action="review-last" title="Último lance">&gt;|</button>' +
        '</div>' +
        '<div class="review-nav-mid"><span class="muted">' + (mv ? ("Lance " + esc(mv.move_number || "?") + (mv.mover === "white" ? "." : "...") + " · " + esc(mv.san || mv.uci || "")) : "—") + '</span></div>' +
        '<div class="review-nav-right">' +
          '<button type="button" class="btn btn-secondary btn-sm" data-action="review-prev-error">Erro grave anterior</button>' +
          '<button type="button" class="btn btn-primary btn-sm" data-action="review-next-error">Próximo erro grave</button>' +
        '</div>' +
      '</div>';

    var meta = '' +
      '<div class="review-meta">' +
        '<span class="pill ' + resultClass(game.result) + '">' + esc(resultLabel(game.result)) + '</span>' +
        '<span class="muted">' + esc(colorLabel(game.player_color)) + '</span>' +
        '<span class="muted">' + esc(game.opening || "Abertura desconhecida") + '</span>' +
        '<span class="muted">' + esc(fmtDate(game.date)) + '</span>' +
        (game.url ? '<a class="link-muted" href="' + esc(game.url) + '" target="_blank" rel="noopener">Chess.com</a>' : '') +
      '</div>';

    var summary = '' +
      '<div class="review-summary">' +
        statCard("TMM", stats.tmm != null ? Number(stats.tmm).toFixed(0) : "—", "desta partida", "spark", true) +
        statCard("Graves", String(stats.blunders || 0), "erros decisivos", "alert") +
        statCard("Erros", String(stats.mistakes || 0), "lances fracos", "bolt") +
        statCard("Imprecisões", String(stats.inaccuracies || 0), "pequenas perdas", "target") +
      '</div>';

    var filterBar = '' +
      '<div class="moves-filter">' +
        '<div class="moves-filter-left"><h3>Lances</h3><span class="muted">' + esc(moves.length) + ' lances</span></div>' +
        '<div class="segmented">' +
          '<button type="button" class="seg-btn' + (state.reviewFilter !== "errors" ? " is-active" : "") + '" data-action="review-filter" data-filter="all">Todos</button>' +
          '<button type="button" class="seg-btn' + (state.reviewFilter === "errors" ? " is-active" : "") + '" data-action="review-filter" data-filter="errors">Só capivaradas/erros</button>' +
        '</div>' +
      '</div>';

    return '' +
      '<div class="review-main">' +
        '<div class="review-board-col card">' +
          '<div class="review-board-head">' +
            '<div><div class="eyebrow">Partida</div><h3 class="review-title">' + esc(game.opponent || "Adversário") + '</h3>' +
            '<p class="muted">' + esc(colorLabel(game.player_color)) + ' · ' + esc(resultLabel(game.result)) + (game.opponent_rating ? ' · oponente ' + esc(game.opponent_rating) : '') + '</p></div>' +
            reviewStatusBadge(game) +
          '</div>' +
          meta +
          renderReviewBoard(payload) +
          nav +
        '</div>' +
        '<div class="review-side">' +
          summary +
          '<section class="card eval-card"><div class="section-head"><div><h3>Avaliação</h3><p>Clique no gráfico para ir ao lance.</p></div>' + icon("spark") + '</div>' + renderEvalGraph(payload) + '</section>' +
          '<section class="card moves-card">' + filterBar + renderMoveList(payload) + '</section>' +
          '<section class="card lesson-card"><div class="section-head"><div><h3>Explicação</h3><p>O que aconteceu neste lance.</p></div>' + icon("target") + '</div>' + renderReviewLesson(payload) + '</section>' +
        '</div>' +
      '</div>';
  }

  function viewRevisao() {
    var games = state.reviewGames || [];
    var done = games.length || Number((state.dashboard && state.dashboard.games_in_period) || 0);
    var payload = state.reviewPayload;
    return '' +
      pageHead("Partida a partida", "Revisão", periodBasis(state.dashboard || { period: state.period, games_in_period: done }) + " Abra uma partida e pule direto para os erros.", "") +
      demoBanner() +
      '<div class="review-layout">' +
        '<aside class="card review-games-panel">' +
          '<div class="section-head"><div><h3>Partidas</h3><p>' + esc(done) + ' no período · ' + esc(periodLabel(state.period)) + '</p></div>' + icon("book") + '</div>' +
          renderReviewGameList() +
        '</aside>' +
        renderReviewMain(payload) +
      '</div>';
  }

  function viewTreino() {
    var stats = state.drillsStats || {};
    var counts = state.counts || {};
    var due = stats.due != null ? stats.due : (counts.drills || 0);
    var learned = stats.learned != null ? stats.learned : 0;
    var attempts = Number(stats.attempts || 0);
    var correct = Number(stats.correct || 0);
    var accuracy = attempts ? Math.round((correct / attempts) * 100) + "%" : "—";
    var total = stats.total != null ? stats.total : (counts.drills || 0);
    var streak = currentDrill() ? Number(currentDrill().streak || 0) : 0;

    var body;
    if (state.drillsLoading) {
      body = '<section class="card section-card"><div class="dash-loading"><span class="spinner"></span><span>Carregando exercícios...</span></div></section>';
    } else if (state.drillsError) {
      body = '<section class="card section-card"><div class="empty-block"><span class="empty-icon">' + icon("alert") + '</span><h3>Não consegui carregar</h3><p>' + esc(state.drillsError) + '</p><button type="button" class="btn btn-secondary btn-sm" data-action="drills-reload">Tentar de novo</button></div></section>';
    } else if (!state.drills || !state.drills.length) {
      var hasTotal = Number(total) > 0;
      body = '<section class="card section-card">' +
        '<div class="section-head"><div><h3>Seu treino</h3><p>Cada erro vira um exercício com a posição original.</p></div>' + icon("dumbbell") + '</div>' +
        '<div class="empty-block">' +
          '<span class="empty-icon">' + icon(hasTotal ? "check" : "dumbbell") + '</span>' +
          '<h3>' + (hasTotal ? "Nada para revisar agora" : "Nenhum exercício ainda") + '</h3>' +
          '<p>' + (hasTotal
            ? "Você limpou a fila de hoje. Volte mais tarde ou sincronize novas partidas para gerar mais exercícios."
            : "Os exercícios nascem dos seus erros graves e erros. Você vê a posição, escolhe o lance e recebe a explicação.") + '</p>' +
          '<div class="card-actions">' +
            '<button type="button" class="btn btn-primary btn-sm" data-action="drills-reload">' + icon("sync", "ico-sm") + 'Atualizar fila</button>' +
            '<button type="button" class="btn btn-secondary btn-sm" data-action="sync">Sincronizar partidas</button>' +
          '</div>' +
        '</div>' +
      '</section>';
    } else {
      body = renderDrillCard();
    }

    return '' +
      pageHead("Repetição espaçada", "Treino", periodBasis(state.dashboard || { period: state.period }) + " Treine primeiro os erros que mais custaram pontos.", '<button type="button" class="btn btn-secondary btn-sm" data-action="drills-reload">' + icon("sync", "ico-sm") + 'Atualizar</button>') +
      demoBanner() +
      '<div class="stat-grid">' +
        statCard("Na fila", String(due), "posições para agora", "clock", true) +
        statCard("Aprendidos", String(learned), "3 acertos seguidos", "check") +
        statCard("Precisão", accuracy, attempts ? (correct + "/" + attempts + " acertos") : "nos exercícios", "target") +
        statCard("Total", String(total), "exercícios criados", "dumbbell") +
      '</div>' +
      body;
  }

  function renderDrillCard() {
    var drill = currentDrill();
    if (!drill) return '';
    var answer = state.drillAnswer;
    var total = (state.drills || []).length;
    var idx = state.drillIndex + 1;
    var game = drill.game || {};
    var prompt = drill.prompt || "Qual é o melhor lance nesta posição?";

    var boardHtml = '<div class="drill-board" data-drill-board="1" data-fen="' + esc(drill.fen) + '" data-orientation="' + esc(drill.orientation || "white") + '"></div>';
    if (state.drillSubmitting) {
      boardHtml += '<div class="drill-submitting"><span class="spinner"></span><span>Conferindo...</span></div>';
    }

    var meta = [];
    if (game.opening) meta.push(game.opening);
    if (game.opponent) meta.push("vs " + game.opponent);
    if (game.move_number) meta.push("lance " + game.move_number);
    if (game.clock != null && game.clock !== "") meta.push(Number(game.clock).toFixed(1) + "s");

    var answerHtml = '';
    if (answer) {
      var ok = !!answer.correct;
      var lesson = answer.lesson || {};
      var solSan = answer.solution_san || answer.solution_uci || "?";
      var checklist = (lesson.checklist || []).map(function (c) { return '<li>' + esc(c) + '</li>'; }).join("");
      answerHtml = '' +
        '<div class="drill-answer ' + (ok ? 'is-correct' : 'is-wrong') + '">' +
          '<div class="drill-answer-head">' +
            '<strong>' + (ok ? 'Certo!' : 'Quase — veja o melhor lance') + '</strong>' +
            '<span class="muted">' + (ok ? 'Você encontrou a ideia.' : 'Compare com a solução.') + '</span>' +
          '</div>' +
          '<div class="lesson-compare">' +
            (!ok ? '<div class="lesson-move is-bad"><span class="lesson-move-label">Você tentou</span><strong>' + esc((state.drillSelectedUci || "").slice(0,4) ? state.drillSelectedUci : "—") + '</strong></div>' : '') +
            '<div class="lesson-move is-good"><span class="lesson-move-label">Melhor lance</span><strong>' + esc(solSan) + '</strong></div>' +
            (drill.played_san ? '<div class="lesson-move is-bad"><span class="lesson-move-label">Erro original</span><strong>' + esc(drill.played_san) + '</strong></div>' : '') +
          '</div>' +
          (lesson.why ? '<div class="lesson-block"><div class="lesson-block-title">Por que</div><p>' + esc(lesson.why) + '</p></div>' : '') +
          (lesson.rule ? '<div class="lesson-block"><div class="lesson-block-title">Regra</div><p>' + esc(lesson.rule) + '</p></div>' : '') +
          (checklist ? '<div class="lesson-block"><div class="lesson-block-title">Checklist</div><ul class="lesson-checklist">' + checklist + '</ul></div>' : '') +
          '<div class="drill-next-row">' +
            '<span class="muted">' + (ok ? 'Próxima revisão mais espaçada.' : 'Este volta em 10 minutos.') + '</span>' +
            '<button type="button" class="btn btn-primary btn-sm" data-action="drill-next">Próximo exercício</button>' +
          '</div>' +
        '</div>';
    } else {
      answerHtml = '<div class="drill-hint"><p class="muted">Faça o lance no tabuleiro. Você pode clicar ou arrastar a peça.</p></div>';
    }

    var tagLine = drill.motif_label || drill.tag_label || "";
    return '' +
      '<section class="card section-card drill-card">' +
        '<div class="drill-layout">' +
          '<div class="drill-board-col">' +
            '<div class="section-head"><div><h3>Exercício ' + esc(idx) + ' de ' + esc(total) + '</h3><p>' + esc(tagLine) + '</p></div>' +
              '<span class="pill pill-muted">' + esc(drill.severity === "blunder" ? "Erro grave" : (drill.severity === "mistake" ? "Erro" : "Imprecisão")) + '</span>' +
            '</div>' +
            '<div class="drill-board-wrap">' + boardHtml + '</div>' +
            '<div class="drill-meta muted">' + esc(meta.join(" · ") || "Posição da sua partida") + '</div>' +
          '</div>' +
          '<div class="drill-side">' +
            '<div class="drill-prompt">' +
              '<span class="eyebrow">Sua vez</span>' +
              '<h3>' + esc(prompt) + '</h3>' +
              '<p class="muted">Você errou esta posição na partida. Encontre o melhor lance.</p>' +
            '</div>' +
            answerHtml +
            (!answer ? '<div class="card-actions"><button type="button" class="btn btn-secondary btn-sm" data-action="drill-skip">Pular</button></div>' : '') +
          '</div>' +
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
      ? '<button type="button" class="btn btn-secondary btn-sm" data-action="config-export-demo">Baixar relatório</button>'
      : '<a class="btn btn-secondary btn-sm" href="/api/export/report" target="_blank" rel="noopener">Baixar relatório</a>';
    var busy = state.configBusy || "";
    var msg = state.configMsg || "";

    return '' +
      pageHead("Preferências", "Configurações", "Conta, sincronização, engine e dados locais.", "") +
      demoBanner() +
      (msg ? '<div class="config-msg">' + esc(msg) + '</div>' : '') +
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
            '<button type="button" class="switch' + (settings.auto_sync ? " is-on" : "") + '" data-action="config-toggle-sync" aria-label="Sincronizar automaticamente" aria-pressed="' + (settings.auto_sync ? "true" : "false") + '"></button>' +
          '</div>' +
          '<div class="kv">' +
            '<div class="kv-row"><span>Status</span><strong>' + esc(syncLabel()) + '</strong></div>' +
            '<div class="kv-row"><span>Modalidades</span><strong>' + esc(classes) + '</strong></div>' +
            '<div class="kv-row"><span>Última sync</span><strong>' + esc((state.sync && state.sync.last) || "—") + '</strong></div>' +
          '</div>' +
          '<div class="card-actions">' +
            '<button type="button" class="btn btn-primary btn-sm" data-action="sync">' + icon("sync", "ico-sm") + 'Sincronizar agora</button>' +
          '</div>' +
          '<div class="config-import">' +
            '<label class="config-label" for="pgn-file">Importar PGN</label>' +
            '<p class="muted config-help">Use se a sincronização não trouxer tudo. O arquivo fica no seu PC.</p>' +
            '<div class="config-import-row">' +
              '<input id="pgn-file" class="input-file" type="file" accept=".pgn,text/plain" />' +
              '<button type="button" class="btn btn-secondary btn-sm" data-action="config-import-pgn"' + (busy === "import" ? ' disabled' : '') + '>' + (busy === "import" ? 'Importando...' : 'Importar PGN') + '</button>' +
            '</div>' +
          '</div>' +
        '</section>' +

        '<section class="card settings-card">' +
          '<div class="section-head"><div><h3>Engine</h3><p>Stockfish no seu PC.</p></div>' + icon("spark") + '</div>' +
          '<div class="kv">' +
            '<div class="kv-row"><span>Status</span><strong>' + (engine.available ? "Disponível" : "Não encontrado") + '</strong></div>' +
            '<div class="kv-row"><span>Engine</span><strong>' + esc(engine.label || "—") + '</strong></div>' +
            '<div class="kv-row"><span>Profundidade</span><strong>' + esc(engine.depth || settings.depth || 12) + '</strong></div>' +
          '</div>' +
          '<div class="config-field">' +
            '<label class="config-label" for="depth-select">Profundidade da análise</label>' +
            '<div class="config-import-row">' +
              '<select id="depth-select" class="input-select">' +
                [8,10,12,14,16].map(function (d) { var cur = Number(settings.depth || 12); return '<option value="' + d + '"' + (cur === d ? ' selected' : '') + '>' + d + ' (mais ' + (d <= 10 ? 'rápido' : (d >= 14 ? 'preciso' : 'equilibrado')) + ')</option>'; }).join('') +
              '</select>' +
              '<button type="button" class="btn btn-secondary btn-sm" data-action="config-save-depth"' + (busy === "settings" ? ' disabled' : '') + '>Salvar</button>' +
            '</div>' +
          '</div>' +
          '<div class="card-actions">' +
            '<button type="button" class="btn btn-secondary btn-sm" data-action="config-reanalyze"' + (busy === "reanalyze" ? ' disabled' : '') + '>' + (busy === "reanalyze" ? 'Reanalisando...' : 'Reanalisar tudo') + '</button>' +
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
            '<button type="button" class="btn btn-secondary btn-sm" data-action="config-clear-analysis"' + (busy === "clear" ? ' disabled' : '') + '>Limpar análise</button>' +
          '</div>' +
          '<p class="muted config-help">"Limpar análise" remove avaliações e exercícios, mas mantém as partidas importadas.</p>' +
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
    var reviewHosts = appEl.querySelectorAll("[data-review-board]");
    for (var j = 0; j < reviewHosts.length; j++) {
      mountReviewBoard(reviewHosts[j]);
    }
    var drillHosts = appEl.querySelectorAll("[data-drill-board]");
    for (var k = 0; k < drillHosts.length; k++) {
      mountDrillBoard(drillHosts[k]);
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
      try {
        board = window.TMM_BOARD.create(host, {
          fen: FALLBACK_FOCUS_FEN,
          orientation: "black",
          interactive: false,
          label: label
        });
      } catch (err) {
        host.innerHTML = '<div class="muted" style="padding:16px">Não foi possível mostrar este tabuleiro.</div>';
        return;
      }
    }

    var arrows = [];
    var played = arrowFromUci(host.getAttribute("data-played"), "red");
    var best = arrowFromUci(host.getAttribute("data-best"), "green");
    if (played) arrows.push(played);
    if (best) arrows.push(best);
    try { board.setArrows(arrows); } catch (err) {}
    board.el.classList.add("is-mini");
  }

  function mountReviewBoard(host) {
    var rawFen = host.getAttribute("data-fen") || "";
    var orientation = host.getAttribute("data-orientation") === "black" ? "black" : "white";
    var fen = rawFen || FALLBACK_FOCUS_FEN;

    function createBoard(fenValue) {
      return window.TMM_BOARD.create(host, {
        fen: fenValue,
        orientation: orientation,
        interactive: false,
        label: "Posição da partida"
      });
    }

    var board;
    try {
      board = createBoard(fen);
    } catch (error) {
      try {
        board = createBoard(FALLBACK_FOCUS_FEN);
      } catch (err) {
        host.innerHTML = '<div class="muted" style="padding:16px">Não foi possível mostrar este tabuleiro.</div>';
        return;
      }
    }

    var from = (host.getAttribute("data-last-from") || "").toLowerCase();
    var to = (host.getAttribute("data-last-to") || "").toLowerCase();
    if (/^[a-h][1-8]$/.test(from) && /^[a-h][1-8]$/.test(to)) {
      try { board.setLastMove({ from: from, to: to }); } catch (err) {}
    }

    var playedUci = (host.getAttribute("data-played-uci") || "").toLowerCase();
    var bestUci = (host.getAttribute("data-best-uci") || "").toLowerCase();
    var arrows = [];
    var played = arrowFromUci(playedUci, "red");
    var best = arrowFromUci(bestUci, "green");
    if (played) arrows.push(played);
    if (best && bestUci !== playedUci) arrows.push(best);
    if (arrows.length) {
      try { board.setArrows(arrows); } catch (err) {}
    }
  }

  function mountDrillBoard(host) {
    var drill = currentDrill();
    if (!drill) return;
    var fen = host.getAttribute("data-fen") || drill.fen || FALLBACK_FOCUS_FEN;
    var orientation = host.getAttribute("data-orientation") === "black" ? "black" : "white";
    var answered = !!state.drillAnswer;
    var interactive = !answered && !state.drillSubmitting;
    var board;
    try {
      board = window.TMM_BOARD.create(host, {
        fen: fen,
        orientation: orientation,
        interactive: interactive,
        promotion: "q",
        label: "Exercício: escolha o melhor lance"
      });
    } catch (error) {
      try {
        board = window.TMM_BOARD.create(host, {
          fen: FALLBACK_FOCUS_FEN,
          orientation: orientation,
          interactive: false,
          label: "Exercício: escolha o melhor lance"
        });
      } catch (err) {
        host.innerHTML = '<div class="muted" style="padding:16px">Não foi possível mostrar este tabuleiro.</div>';
        return;
      }
    }

    if (interactive) {
      board.onMove(function (move) {
        if (!move || !move.from || !move.to) return;
        var base = (String(move.from) + String(move.to)).toLowerCase();
        var promo = String(move.promotion || "").toLowerCase();
        var uci = base + (promo ? promo : "");
        var legal = Array.isArray(drill.legal_moves) ? drill.legal_moves : null;

        if (legal && legal.length) {
          if (legal.indexOf(uci) === -1) {
            // O board pode enviar promoção "q" por padrão mesmo em lances normais.
            if (promo && legal.indexOf(base) !== -1) {
              uci = base;
            } else {
              // Tenta casar como promoção (ex.: a7a8q)
              var match = null;
              for (var i = 0; i < legal.length; i++) {
                if (legal[i] === base || legal[i].indexOf(base) === 0) { match = legal[i]; break; }
              }
              if (match) {
                uci = match;
              } else {
                toast("Lance inválido nesta posição.", "error");
                try {
                  board.setPosition(fen);
                  board.setArrows([]);
                  board.setLastMove(null);
                } catch (err) {}
                return;
              }
            }
          }
        } else {
          // Sem lista legal local: não anexe promoção "q" cegamente.
          var toRank = base.charAt(3);
          var fromRank = base.charAt(1);
          var looksPromo = (toRank === "8" || toRank === "1") && (fromRank === "7" || fromRank === "2");
          uci = looksPromo ? (base + (promo || "q")) : base;
        }

        answerCurrentDrill(uci);
      });
    }

    var answer = state.drillAnswer;
    if (answer) {
      var arrows = [];
      // mostra solução em verde; se errou, mostra também o que foi jogado em vermelho
      var sol = arrowFromUci(answer.solution_uci, "green");
      var tried = arrowFromUci(state.drillSelectedUci, "red");
      if (tried && String(state.drillSelectedUci).toLowerCase() !== String(answer.solution_uci || "").toLowerCase()) {
        arrows.push(tried);
      }
      if (sol) arrows.push(sol);
      if (arrows.length) {
        try { board.setArrows(arrows); } catch (err) {}
      }
      // destaca casas do lance solução
      if (answer.solution_uci) {
        var s = String(answer.solution_uci).toLowerCase();
        if (/^[a-h][1-8][a-h][1-8]/.test(s)) {
          try { board.setLastMove({ from: s.slice(0, 2), to: s.slice(2, 4) }); } catch (err) {}
        }
      }
    }
  }

  function render() {
    if (!state.booted) {
      appEl.innerHTML = renderBoot();
      return;
    }
    if (IS_WEB() && !(window.TMM_WEB && TMM_WEB.isAuthed())) {
      appEl.innerHTML = renderWebLogin();
      return;
    }
    if (!state.profile) {
      appEl.innerHTML = IS_WEB() ? renderWebConnect() : renderConnect();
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
    if (state.profile && !state.demo) {
      maybeLoadDashboard(page);
      maybeLoadMelhorias(page);
      maybeLoadReview(page);
      maybeLoadTreino(page);
    } else if (state.demo) {
      maybeLoadMelhorias(page);
      maybeLoadReview(page);
      maybeLoadTreino(page);
    }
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
      state.dashboard = await TMM_API.get(withPeriod("/api/dashboard"));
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
      state.dashboard = await TMM_API.get(withPeriod("/api/dashboard"));
    } catch (error) {
      state.dashboardError = error.message || "Não consegui carregar suas partidas.";
    } finally {
      state.dashboardLoading = false;
    }
    render();
  }

  function reviewGameById(id) {
    var needle = Number(id);
    for (var i = 0; i < (state.reviewGames || []).length; i++) {
      if (Number(state.reviewGames[i].id) === needle) return state.reviewGames[i];
    }
    return null;
  }

  async function loadReviewGames(force) {
    if (state.reviewGamesLoading) return;
    if (!force && state.reviewGames && state.reviewGames.length) return;
    state.reviewGamesLoading = true;
    state.reviewGamesError = "";
    if (state.demo) {
      state.reviewGames = demoReviewGames();
      state.reviewGamesLoading = false;
      return;
    }
    try {
      var data = await TMM_API.get(withPeriod("/api/games", { limit: 60 }));
      state.reviewGames = (data && data.games) || [];
      if (state.reviewSelectedId) {
        var found = false;
        for (var i = 0; i < state.reviewGames.length; i++) {
          if (Number(state.reviewGames[i].id) === Number(state.reviewSelectedId)) { found = true; break; }
        }
        if (!found) {
          state.reviewSelectedId = state.reviewGames.length ? state.reviewGames[0].id : null;
          state.reviewPayload = null;
          state.reviewPly = null;
          state.reviewError = "";
        }
      }
    } catch (error) {
      state.reviewGamesError = error.message || "Não consegui carregar as partidas.";
    } finally {
      state.reviewGamesLoading = false;
    }
  }

  function pickInitialReviewPly(payload) {
    if (!payload) return null;
    var events = payload.events || [];
    if (events.length) {
      // primeiro erro grave, senão primeiro erro
      for (var i = 0; i < events.length; i++) {
        if (events[i].severity === "blunder") return Number(events[i].ply);
      }
      return Number(events[0].ply);
    }
    var moves = payload.moves || [];
    if (!moves.length) return null;
    // último lance do jogador
    for (var j = moves.length - 1; j >= 0; j--) {
      if (moves[j].is_player) return Number(moves[j].ply);
    }
    return Number(moves[moves.length - 1].ply);
  }

  async function loadReview(gameId, force) {
    var id = Number(gameId || 0);
    if (!id) {
      state.reviewSelectedId = null;
      state.reviewPayload = null;
      state.reviewError = "";
      state.reviewPly = null;
      return;
    }
    if (!force && state.reviewSelectedId === id && state.reviewPayload && !state.reviewError) {
      return;
    }
    state.reviewSelectedId = id;
    state.reviewLoading = true;
    state.reviewError = "";
    state.reviewPayload = null;
    state.reviewPly = null;
    render();
    if (state.demo) {
      state.reviewPayload = demoReviewPayload(id);
      state.reviewPly = pickInitialReviewPly(state.reviewPayload);
      state.reviewLoading = false;
      render();
      return;
    }
    try {
      state.reviewPayload = await TMM_API.get("/api/games/" + encodeURIComponent(id));
      state.reviewPly = pickInitialReviewPly(state.reviewPayload);
    } catch (error) {
      state.reviewError = error.message || "Não consegui carregar esta partida.";
    } finally {
      state.reviewLoading = false;
    }
    render();
  }

  function ensureReviewRoute() {
    var page = currentRoute();
    if (page !== "revisao" || !state.profile) return;
    var wanted = routeGameId();
    if (wanted) {
      if (state.reviewSelectedId !== wanted || (!state.reviewPayload && !state.reviewLoading)) {
        loadReview(wanted);
      }
      return;
    }
    // sem game na URL: escolhe o primeiro da lista quando disponível
    if (state.reviewSelectedId && (state.reviewPayload || state.reviewLoading)) return;
    if (state.reviewGames && state.reviewGames.length) {
      var first = state.reviewGames[0].id;
      history.replaceState(null, "", "#/revisao?game=" + encodeURIComponent(first));
      loadReview(first);
    }
  }

  async function openReviewPage() {
    await loadReviewGames(false);
    var wanted = routeGameId();
    if (!wanted && state.reviewGames && state.reviewGames.length) {
      wanted = state.reviewGames[0].id;
      history.replaceState(null, "", "#/revisao?game=" + encodeURIComponent(wanted));
    }
    if (wanted) {
      await loadReview(wanted, false);
    } else {
      state.reviewSelectedId = null;
      state.reviewPayload = null;
      state.reviewPly = null;
      render();
    }
  }

  function reviewMoves() {
    var payload = state.reviewPayload;
    return (payload && payload.moves) || [];
  }

  function reviewPlyIndex() {
    var moves = reviewMoves();
    var ply = Number(state.reviewPly || 0);
    for (var i = 0; i < moves.length; i++) {
      if (Number(moves[i].ply) === ply) return i;
    }
    return moves.length ? moves.length - 1 : -1;
  }

  function setReviewPly(ply) {
    state.reviewPly = Number(ply);
    render();
    scrollReviewMoveIntoView(state.reviewPly);
  }

  function reviewStep(kind) {
    var moves = reviewMoves();
    if (!moves.length) return;
    var idx = reviewPlyIndex();
    if (kind === "first") idx = 0;
    else if (kind === "last") idx = moves.length - 1;
    else if (kind === "prev") idx = Math.max(0, idx - 1);
    else if (kind === "next") idx = Math.min(moves.length - 1, idx + 1);
    setReviewPly(moves[idx].ply);
  }

  function reviewJumpError(direction) {
    var payload = state.reviewPayload;
    if (!payload) return;
    var events = (payload.events || []).slice().sort(function (a, b) { return Number(a.ply) - Number(b.ply); });
    if (!events.length) {
      toast("Nenhum erro marcado nesta partida.");
      return;
    }
    // Sinal > volume: navega por capivaradas/erros primeiro; se não houver, usa os demais.
    var severe = events.filter(function (e) { return e.severity === "blunder" || e.severity === "mistake"; });
    var pool = severe.length ? severe : events;
    var cur = Number(state.reviewPly || 0);
    var target = null;
    if (direction > 0) {
      for (var i = 0; i < pool.length; i++) {
        if (Number(pool[i].ply) > cur) { target = pool[i]; break; }
      }
      if (!target) target = pool[0];
    } else {
      for (var j = pool.length - 1; j >= 0; j--) {
        if (Number(pool[j].ply) < cur) { target = pool[j]; break; }
      }
      if (!target) target = pool[pool.length - 1];
    }
    if (severe.length && pool === severe && !severe.some(function(e){ return Number(e.ply) === Number(target.ply); })) {
      // fallback defensivo
      target = events[0];
    }
    setReviewPly(target.ply);
    if (!severe.length) toast("Sem capivaradas/erros: navegando pelos outros lances marcados.");
  }

  function scrollReviewMoveIntoView(ply) {
    window.setTimeout(function () {
      var el = appEl.querySelector('[data-move-ply="' + String(ply) + '"]');
      if (el && el.scrollIntoView) {
        var parent = el.closest(".move-list");
        if (parent) {
          var top = el.offsetTop - parent.offsetTop - (parent.clientHeight / 2) + (el.clientHeight / 2);
          parent.scrollTop = Math.max(0, top);
        } else {
          el.scrollIntoView({ block: "nearest" });
        }
      }
    }, 30);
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
      var data = await TMM_API.get(withPeriod("/api/patterns"));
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
      var params = { };
      if (filter && filter !== "all") params.color = filter;
      var data = await TMM_API.get(withPeriod("/api/openings", params));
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

  function invalidateReview() {
    state.reviewGames = [];
    state.reviewGamesError = "";
    state.reviewPayload = null;
    state.reviewError = "";
    state.reviewPly = null;
  }

  function invalidateDrills() {
    state.drills = [];
    state.drillsStats = null;
    state.drillsLoading = false;
    state.drillsError = "";
    state.drillIndex = 0;
    state.drillAnswer = null;
    state.drillSubmitting = false;
    state.drillSelectedUci = "";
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

  function maybeLoadReview(page) {
    if (page !== "revisao" || !state.profile) return;
    if (!state.reviewGames.length && !state.reviewGamesLoading && !state.reviewGamesError) {
      window.setTimeout(openReviewPage, 0);
      return;
    }
    ensureReviewRoute();
  }

  function currentDrill() {
    return (state.drills || [])[state.drillIndex] || null;
  }

  async function loadDrills(force) {
    if (state.drillsLoading) return;
    if (!force && state.drills && state.drills.length && state.drillsStats) return;
    state.drillsLoading = true;
    state.drillsError = "";
    state.drillAnswer = null;
    state.drillSelectedUci = "";
    render();
    if (state.demo) {
      var demo = demoDrillsPayload();
      state.drills = demo.drills || [];
      state.drillsStats = demo.stats || null;
      state.drillIndex = 0;
      state.drillsLoading = false;
      render();
      return;
    }
    try {
      var data = await TMM_API.get(withPeriod("/api/drills", { limit: 20 }));
      state.drills = (data && data.drills) || [];
      state.drillsStats = (data && data.stats) || null;
      state.drillIndex = 0;
    } catch (error) {
      state.drillsError = error.message || "Não consegui carregar os exercícios.";
    } finally {
      state.drillsLoading = false;
    }
    render();
  }

  async function answerCurrentDrill(uci) {
    var drill = currentDrill();
    if (!drill || state.drillSubmitting || state.drillAnswer) return;
    state.drillSubmitting = true;
    state.drillSelectedUci = uci;
    render();
    try {
      var result;
      if (state.demo) {
        result = demoAnswerDrill(drill.id, uci);
      } else {
        result = await TMM_API.post("/api/drills/" + encodeURIComponent(drill.id) + "/answer", { uci: uci });
      }
      state.drillAnswer = result;
      if (result && result.stats) state.drillsStats = result.stats;
    } catch (error) {
      var msg = error && error.message ? error.message : "Não consegui enviar sua resposta.";
      // Se o exercício foi removido/recriado (ex.: reanálise/limpeza/mudança de período), recarrega a fila.
      if (/exerc[ií]cio n[ãa]o encontrado/i.test(msg) || (error && error.status === 404)) {
        toast("Esse exercício foi atualizado. Recarreguei sua fila.", "warn");
        invalidateDrills();
        render();
        loadDrills(true);
        return;
      }
      toast(msg, "error");
    } finally {
      state.drillSubmitting = false;
    }
    render();
  }

  function nextDrill() {
    if (!state.drills || !state.drills.length) return;
    // remove o drill atual da fila local se já respondido (para sessão fluir)
    if (state.drillAnswer) {
      state.drills.splice(state.drillIndex, 1);
      if (state.drillIndex >= state.drills.length) state.drillIndex = 0;
    } else {
      state.drillIndex = (state.drillIndex + 1) % state.drills.length;
    }
    state.drillAnswer = null;
    state.drillSelectedUci = "";
    render();
  }

  function maybeLoadTreino(page) {
    if (page !== "treino" || !state.profile) return;
    if (!state.drillsStats && !state.drillsLoading && !state.drillsError && (!state.drills || !state.drills.length)) {
      window.setTimeout(function () { loadDrills(false); }, 0);
    }
  }

  function maybeLoadDashboard(page) {
    if ((page !== "inicio" && page !== "melhorias" && page !== "revisao" && page !== "treino") || !state.profile) return;
    if (!state.dashboard && !state.dashboardLoading && !state.dashboardError) {
      window.setTimeout(function () { fetchDashboard().then(function(){ render(); }); }, 0);
    }
  }

  async function loadPageData(page, opts) {
    var force = !!(opts && opts.force);
    if (!state.profile || state.demo) {
      if (page === "inicio" && state.demo) await fetchDashboard();
      return;
    }
    if (page === "inicio") {
      await fetchDashboard();
      render();
      return;
    }
    if (page === "melhorias") {
      await fetchDashboard();
      if (state.dashboard && state.dashboard.empty) { render(); return; }
      if ((force || state.patterns === null) && !state.patternsLoading) loadPatterns();
      if ((force || state.openings === null) && !state.openingsLoading) loadOpenings();
      render();
      return;
    }
    if (page === "revisao") {
      await fetchDashboard();
      await loadReviewGames(!!force);
      render();
      await openReviewPage();
      return;
    }
    if (page === "treino") {
      await fetchDashboard();
      if (force || !state.drillsStats) await loadDrills(true);
      else render();
      return;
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

  async function doWebLogin() {
    var passEl = document.getElementById("web-password");
    var userEl = document.getElementById("web-username");
    var password = passEl ? passEl.value : "";
    var username = userEl ? userEl.value.trim() : "";
    var errEl = document.querySelector("[data-connect-error]");
    if (errEl) errEl.textContent = "";
    if (!password) { if (errEl) errEl.textContent = "Digite a senha."; if (passEl) passEl.focus(); return; }
    if (!username) { if (errEl) errEl.textContent = "Digite seu usuário do Chess.com."; if (userEl) userEl.focus(); return; }
    try {
      await TMM_WEB.login(password, username);
      toast("Acesso liberado.");
      try {
        await TMM_API.post("/api/profile", { username: username });
        await refresh();
        await fetchDashboard();
      } catch (e) { /* entra mesmo assim */ }
      state.booted = true;
      render();
    } catch (error) {
      if (errEl) errEl.textContent = error.message || "Não consegui entrar.";
      else toast(error.message || "Não consegui entrar.", "error");
    }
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
      if (IS_WEB()) {
        if (offline) {
          toast("Modo local pronto. Importe um PGN em Configurações.");
        } else {
          toast("Conta conectada. Buscando partidas do Chess.com...");
          doSync();
        }
      } else {
        toast(offline
          ? "Conta local conectada. Importe um PGN em Configurações."
          : "Conta conectada. Buscando suas partidas...");
        if (!offline) pollSync(0);
      }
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
    state.sync = Object.assign({}, state.sync, { status: "running", message: "Sincronizando..." });
    render();
    try {
      var res = await TMM_API.post("/api/sync");
      state.dashboardStale = true;
      if (IS_WEB()) {
        await refresh();
        await fetchDashboard();
        invalidateMelhorias();
        invalidateReview();
        invalidateDrills();
        render();
        toast((res && res.message) || ("Sincronização concluída. " + ((res && res.imported) || 0) + " nova(s)."));
        // se análise começou, poll leve
        var polls = 0;
        var t = setInterval(async function(){ polls++; try{ await refresh(); await fetchDashboard(); invalidateMelhorias(); invalidateReview(); invalidateDrills(); render(); }catch(e){} if(polls>=20) clearInterval(t); }, 4000);
      } else {
        toast("Sincronização iniciada.");
        pollSync(0);
      }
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
          invalidateReview();
          invalidateDrills();
          await fetchDashboard();
          render();
        }
      } catch (error) {
        if (attempt < 5) pollSync(attempt + 1);
      }
    }, attempt === 0 ? 1600 : 2600);
  }

  async function toggleAutoSync() {
    if (state.demo) {
      state.settings = Object.assign({}, state.settings, { auto_sync: !state.settings.auto_sync });
      toast(state.settings.auto_sync ? "Sincronização automática ligada (demo)." : "Sincronização automática desligada (demo).");
      render();
      return;
    }
    var next = !state.settings.auto_sync;
    state.configBusy = "settings";
    render();
    try {
      var res = await TMM_API.post("/api/settings", { auto_sync: next });
      state.settings = res.settings || Object.assign({}, state.settings, { auto_sync: next });
      toast(next ? "Sincronização automática ligada." : "Sincronização automática desligada.");
    } catch (error) {
      toast(error.message || "Não consegui salvar a configuração.", "error");
    } finally {
      state.configBusy = "";
      render();
    }
  }

  async function saveDepthSetting() {
    var sel = document.getElementById("depth-select");
    var depth = sel ? Number(sel.value) : Number((state.settings || {}).depth || 12);
    if (!depth || depth < 4) depth = 12;
    if (state.demo) {
      state.settings = Object.assign({}, state.settings, { depth: depth });
      state.engine = Object.assign({}, state.engine, { depth: depth });
      toast("Profundidade salva (demo): " + depth + ".");
      render();
      return;
    }
    state.configBusy = "settings";
    render();
    try {
      var res = await TMM_API.post("/api/settings", { depth: depth });
      state.settings = res.settings || Object.assign({}, state.settings, { depth: depth });
      state.engine = Object.assign({}, state.engine, { depth: depth });
      toast("Profundidade salva: " + depth + ".");
    } catch (error) {
      toast(error.message || "Não consegui salvar a profundidade.", "error");
    } finally {
      state.configBusy = "";
      render();
    }
  }

  async function importPgnFromInput() {
    var input = document.getElementById("pgn-file");
    var file = input && input.files && input.files[0];
    if (!file) {
      toast("Escolha um arquivo .pgn primeiro.", "error");
      return;
    }
    if (state.demo) {
      toast("Importação de PGN simulada no modo demo.");
      if (input) input.value = "";
      return;
    }
    state.configBusy = "import";
    state.configMsg = "";
    render();
    try {
      var text = await file.text();
      var username = (state.profile && state.profile.username) || null;
      var res = await TMM_API.post("/api/import/pgn", { pgn: text, username: username, max_games: 500 });
      var imported = (res && res.imported) || 0;
      var skipped = (res && res.skipped) || 0;
      state.configMsg = "PGN importado: " + imported + " nova(s), " + skipped + " já existente(s)." + (res && res.analysis_started ? " Análise rodando no navegador..." : "");
      toast(imported > 0 ? ("PGN importado: " + imported + " nova(s). Analisando...") : "Nenhuma partida nova para importar.");
      await refresh();
      await fetchDashboard();
      invalidateMelhorias();
      invalidateReview();
      if (IS_WEB() && imported > 0) {
        // polling simples enquanto analisa no navegador
        var polls = 0;
        var timer = setInterval(async function () {
          polls++;
          try { await refresh(); await fetchDashboard(); invalidateMelhorias(); invalidateReview(); render(); } catch(e) {}
          if (polls >= 30) clearInterval(timer);
        }, 4000);
      }
    } catch (error) {
      toast(error.message || "Não consegui importar o PGN.", "error");
    } finally {
      state.configBusy = "";
      var input2 = document.getElementById("pgn-file");
      if (input2) input2.value = "";
      render();
    }
  }

  async function reanalyzeAll() {
    if (state.demo) {
      toast("Reanálise simulada no modo demo.");
      return;
    }
    if (!window.confirm("Reanalisar todas as partidas? Isso vai refazer a análise com o Stockfish.")) return;
    state.configBusy = "reanalyze";
    render();
    try {
      await TMM_API.post("/api/analyze/retry", { all: true });
      toast("Reanálise iniciada.");
      state.dashboardStale = true;
      invalidateMelhorias();
      invalidateReview();
      invalidateDrills();
      await refresh();
    } catch (error) {
      toast(error.message || "Não consegui iniciar a reanálise.", "error");
    } finally {
      state.configBusy = "";
      render();
    }
  }

  async function clearAnalysis() {
    if (state.demo) {
      toast("Análise limpa (demo).");
      state.counts = Object.assign({}, state.counts, { events: 0, moves: 0, drills: 0, done: 0, pending: state.counts.games || 0 });
      invalidateDrills();
      render();
      return;
    }
    if (!window.confirm("Limpar a análise? As partidas importadas continuam, mas avaliações, erros e exercícios serão removidos.")) return;
    state.configBusy = "clear";
    render();
    try {
      await TMM_API.post("/api/reset", { scope: "analysis" });
      toast("Análise limpa. As partidas foram mantidas.");
      state.configMsg = "Análise limpa. Você pode sincronizar/reanalisar quando quiser.";
      state.dashboard = null;
      invalidateMelhorias();
      invalidateReview();
      invalidateDrills();
      await refresh();
      await fetchDashboard();
    } catch (error) {
      toast(error.message || "Não consegui limpar a análise.", "error");
    } finally {
      state.configBusy = "";
      render();
    }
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
      invalidateReview();
      invalidateDrills();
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
      invalidateReview();
      invalidateDrills();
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
    if (IS_WEB()) {
      state.web = true;
      try {
        if (window.TMM_WEB && TMM_WEB.isAuthed()) {
          await refresh();
          if (state.profile) await fetchDashboard();
        }
      } catch (error) {
        state.error = error.message || "Não consegui carregar os dados locais.";
      }
      state.booted = true;
      render();
      return;
    }
    try {
      await refresh();
      if (state.profile) await fetchDashboard();
    } catch (error) {
      // Sem backend local: ativa modo web automaticamente (MVP web).
      try { localStorage.setItem("tmm.mode", "web"); } catch (e) {}
      state.web = true;
      state.error = "";
      try {
        if (window.TMM_WEB && TMM_WEB.isAuthed()) {
          await refresh();
          if (state.profile) await fetchDashboard();
        }
      } catch (e2) {
        state.error = e2.message || "Não consegui carregar os dados locais.";
      }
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
    if (event.target && event.target.matches("[data-web-login-form]")) {
      event.preventDefault();
      doWebLogin();
    }
  });

  document.addEventListener("change", function (event) {
    var el = event.target.closest("[data-action]");
    if (!el) return;
    var action = el.getAttribute("data-action");
    if (action === "set-period") {
      var next = String(el.value || "3m");
      if (next === state.period) return;
      state.period = next;
      savePeriod(next);
      invalidatePeriodData();
      render();
      loadPageData(state.page, { force: true });
      return;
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
    if (action === "web-logout") {
      event.preventDefault();
      if (window.TMM_WEB) TMM_WEB.clearSession();
      state.profile = null;
      state.dashboard = null;
      toast("Você saiu.");
      render();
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
      loadPageData("melhorias", { force: true });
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
      state.drills = [];
      state.drillsStats = null;
      state.drillAnswer = null;
      loadDrills(true);
      return;
    }
    if (action === "open-game") {
      event.preventDefault();
      var gameId = el.getAttribute("data-game-id") || "";
      location.hash = "#/revisao?game=" + encodeURIComponent(gameId);
      return;
    }
    if (action === "review-select") {
      event.preventDefault();
      var rg = el.getAttribute("data-game-id") || "";
      if (!rg) return;
      location.hash = "#/revisao?game=" + encodeURIComponent(rg);
      return;
    }
    if (action === "review-ply") {
      event.preventDefault();
      var ply = Number(el.getAttribute("data-ply") || 0);
      if (ply > 0) {
        state.reviewPly = ply;
        render();
        scrollReviewMoveIntoView(ply);
      }
      return;
    }
    if (action === "review-first") {
      event.preventDefault();
      reviewStep("first");
      return;
    }
    if (action === "review-prev") {
      event.preventDefault();
      reviewStep("prev");
      return;
    }
    if (action === "review-next") {
      event.preventDefault();
      reviewStep("next");
      return;
    }
    if (action === "review-last") {
      event.preventDefault();
      reviewStep("last");
      return;
    }
    if (action === "review-prev-error") {
      event.preventDefault();
      reviewJumpError(-1);
      return;
    }
    if (action === "review-next-error") {
      event.preventDefault();
      reviewJumpError(1);
      return;
    }
    if (action === "review-filter") {
      event.preventDefault();
      state.reviewFilter = el.getAttribute("data-filter") || "all";
      render();
      return;
    }
    if (action === "review-reload") {
      event.preventDefault();
      if (state.reviewSelectedId) loadReview(state.reviewSelectedId, true);
      else openReviewPage();
      return;
    }
    if (action === "drills-reload") {
      event.preventDefault();
      invalidateDrills();
      loadDrills(true);
      return;
    }
    if (action === "drill-next") {
      event.preventDefault();
      nextDrill();
      return;
    }
    if (action === "drill-skip") {
      event.preventDefault();
      if (!state.drills || state.drills.length <= 1) {
        toast("Não há outro exercício na fila agora.");
        return;
      }
      state.drillIndex = (state.drillIndex + 1) % state.drills.length;
      state.drillAnswer = null;
      state.drillSelectedUci = "";
      render();
      return;
    }
    if (action === "config-toggle-sync") {
      event.preventDefault();
      toggleAutoSync();
      return;
    }
    if (action === "config-import-pgn") {
      event.preventDefault();
      importPgnFromInput();
      return;
    }
    if (action === "config-save-depth") {
      event.preventDefault();
      saveDepthSetting();
      return;
    }
    if (action === "config-reanalyze") {
      event.preventDefault();
      reanalyzeAll();
      return;
    }
    if (action === "config-clear-analysis") {
      event.preventDefault();
      clearAnalysis();
      return;
    }
    if (action === "config-export-demo") {
      event.preventDefault();
      toast("No app real, o relatório HTML é baixado por aqui.");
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
