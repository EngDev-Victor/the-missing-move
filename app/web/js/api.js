/* Cliente da API local + adaptador modo web (IndexedDB). */
(function () {
  "use strict";

  var JSON_HEADERS = { "Content-Type": "application/json" };

  function webMode() {
    try {
      if (window.TMM_WEB && TMM_WEB.isForcedWeb && TMM_WEB.isForcedWeb()) return true;
      return localStorage.getItem("tmm.mode") === "web";
    } catch (e) { return false; }
  }

  async function request(method, path, body) {
    if (webMode() && window.TMM_WEB_DB) {
      return webRequest(method, path, body);
    }
    var options = { method: method, headers: {} };
    if (body !== undefined) {
      options.headers = JSON_HEADERS;
      options.body = JSON.stringify(body);
    }
    var response;
    try {
      response = await fetch(path, options);
    } catch (error) {
      throw new Error("Não consegui falar com o servidor local.");
    }
    var text = await response.text();
    var data = null;
    if (text) {
      try { data = JSON.parse(text); } catch (err) { data = { raw: text }; }
    }
    if (!response.ok) {
      var detail = (data && (data.detail || data.error || data.message)) || response.statusText;
      throw new Error(detail || "Erro na API local.");
    }
    return data;
  }

  function get(path) { return request("GET", path); }
  function post(path, body) { return request("POST", path, body); }
  function del(path) { return request("DELETE", path); }

  function emptyDashboard(profile) {
    return {
      profile: profile || null,
      sync: { last: null, running: false, message: "" },
      engine: { available: true, label: "Stockfish (navegador)", path: "wasm", depth: 12, time_classes: ["bullet"] },
      counts: { games: 0, done: 0, pending: 0, error: 0, moves: 0, events: 0, drills: 0 },
      patterns: [],
      recent_games: [],
      spotlight: null
    };
  }

  async function buildState() {
    var DB = TMM_WEB_DB;
    var profile = await DB.getProfile();
    var settings = await DB.getSettings();
    var sync = await DB.getSync();
    var counts = await DB.counts();
    return {
      version: "0.8.0-web",
      profile: profile || null,
      settings: settings,
      sync: sync,
      engine: { available: true, label: "Stockfish (navegador)", path: "wasm", depth: settings.depth || 12, time_classes: settings.time_classes || ["bullet"] },
      counts: counts,
      analysis: { running: false, processed: 0, total: counts.pending || 0 }
    };
  }

  async function buildDashboard() {
    var DB = TMM_WEB_DB;
    var profile = await DB.getProfile();
    var settings = await DB.getSettings();
    var sync = await DB.getSync();
    var counts = await DB.counts();
    var games = await DB.listGames();
    var recent = games.slice(0, 8).map(function (g) {
      return {
        id: g.id,
        played_at: g.played_at || null,
        player_color: g.player_color || "white",
        opponent: g.opponent || "?",
        result: g.result || "*",
        player_result: g.player_result || "",
        time_control: g.time_control || "",
        opening_name: g.opening_name || "Partida",
        status: g.status || "pending",
        blunders: g.blunders || 0,
        mistakes: g.mistakes || 0,
        inaccuracies: g.inaccuracies || 0
      };
    });
    return {
      profile: profile,
      sync: sync,
      engine: { available: true, label: "Stockfish (navegador)", path: "wasm", depth: settings.depth || 12, time_classes: settings.time_classes || ["bullet"] },
      counts: counts,
      patterns: [],
      recent_games: recent,
      spotlight: null
    };
  }

  function gameSummary(g) {
    return {
      id: g.id,
      played_at: g.played_at || null,
      player_color: g.player_color || "white",
      white: g.white, black: g.black,
      white_rating: g.white_rating, black_rating: g.black_rating,
      opponent: g.opponent || "?",
      result: g.result || "*",
      player_result: g.player_result || "",
      time_control: g.time_control || "",
      opening_name: g.opening_name || "Partida",
      opening_eco: g.opening_eco || null,
      status: g.status || "pending",
      blunders: g.blunders || 0,
      mistakes: g.mistakes || 0,
      inaccuracies: g.inaccuracies || 0,
      source_url: g.source_url || null
    };
  }

  async function webRequest(method, path, body) {
    var DB = TMM_WEB_DB;
    if (method === "GET" && path === "/api/state") return buildState();
    if (method === "GET" && path === "/api/dashboard") return buildDashboard();
    if (method === "GET" && path === "/api/settings") return { settings: await DB.getSettings() };
    if (method === "POST" && path === "/api/settings") {
      var settings = await DB.saveSettings(body || {});
      return { settings: settings };
    }
    if (method === "GET" && path === "/api/games") {
      var games = await DB.listGames();
      return { games: games.map(gameSummary) };
    }
    var mGame = path.match(/^\/api\/games\/(\d+)$/);
    if (method === "GET" && mGame) {
      var g = await DB.getGame(mGame[1]);
      if (!g) throw new Error("Partida não encontrada.");
      return { game: gameSummary(g), moves: g.moves || [], lessons: g.lessons || [] };
    }
    if (method === "GET" && path === "/api/drills") {
      var drills = await DB.getDrills();
      return { drills: drills };
    }
    var mDrill = path.match(/^\/api\/drills\/(\d+)\/answer$/);
    if (method === "POST" && mDrill) {
      throw new Error("Treino web ainda não está pronto (Sprint W2/W3).");
    }
    if (method === "GET" && path.indexOf("/api/patterns") === 0) return { patterns: [] };
    if (method === "GET" && path.indexOf("/api/openings") === 0) return { openings: [] };
    if ((method === "POST" && path === "/api/profile") || (method === "POST" && path === "/api/connect")) {
      var username = String((body && body.username) || (window.TMM_WEB && TMM_WEB.username()) || "").trim().replace(/^@+/, "");
      if (!username && !(body && body.offline)) throw new Error("Usuário inválido.");
      if (!username) username = "jogador-local";
      var profile = {
        username: username,
        display_name: username,
        platform: (body && body.offline) ? "local" : "chess.com",
        source: (body && body.offline) ? "local" : "chess.com",
        url: (body && body.offline) ? "" : "https://www.chess.com/member/" + encodeURIComponent(username),
        rating_bullet: null,
        rating_blitz: null,
        rating_rapid: null
      };
      await DB.setProfile(profile);
      return { profile: profile, ok: true };
    }
    if (method === "DELETE" && path === "/api/profile") {
      await DB.clearAll();
      if (window.TMM_WEB) TMM_WEB.clearSession();
      return { ok: true };
    }
    if (method === "POST" && path === "/api/reset") {
      var scope = (body && body.scope) || "analysis";
      if (scope === "all") await DB.clearAll(); else await DB.clearAnalysis();
      return { ok: true, scope: scope, counts: await DB.counts() };
    }
    if (method === "POST" && path === "/api/sync") {
      throw new Error("Sync web (Chess.com no navegador) será ligado no Sprint W4. Por enquanto, use Importar PGN em Configurações.");
    }
    if (method === "POST" && path === "/api/import/pgn") {
      throw new Error("Importação/análise no navegador será ligada no Sprint W2. (MVP web em construção.)");
    }
    if (method === "POST" && path === "/api/analyze/retry") {
      throw new Error("Análise no navegador (Stockfish WASM) ainda não ligada. Próximo passo: Sprint W2.");
    }
    if (method === "GET" && path === "/api/export/report") {
      throw new Error("Exportação web ainda não implementada.");
    }
    throw new Error("Endpoint web não implementado: " + method + " " + path);
  }

  window.TMM_API = { get: get, post: post, del: del, request: request, webMode: webMode };
})();
