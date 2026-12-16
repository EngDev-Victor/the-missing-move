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
      if (detail && typeof detail === "object") {
        detail = detail.message || detail.error || JSON.stringify(detail);
      }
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

  function sevWeight(sev){ return sev==='blunder'?3:(sev==='mistake'?2:1); }
  function computePatterns(events, gamesById) {
    var by = {};
    (events||[]).forEach(function(ev){
      var motif = (ev.motifs && ev.motifs[0]) || 'erro tático';
      if(!by[motif]) by[motif] = { key: motif, motif: motif, title: (ev.lesson && ev.lesson.title) || motif, count:0, cost:0, severity:ev.severity, sample:ev };
      by[motif].count++;
      by[motif].cost += (ev.wp_loss||0) * sevWeight(ev.severity);
      if (sevWeight(ev.severity) > sevWeight(by[motif].severity)) { by[motif].severity = ev.severity; by[motif].sample = ev; }
    });
    return Object.keys(by).map(function(k){ return by[k]; }).sort(function(a,b){ return b.cost-a.cost; });
  }

  async function buildDashboard() {
    var DB = TMM_WEB_DB;
    var profile = await DB.getProfile();
    var settings = await DB.getSettings();
    var sync = await DB.getSync();
    var counts = await DB.counts();
    var games = await DB.listGames();
    var events = await (DB.getAllEvents ? DB.getAllEvents() : Promise.resolve([]));
    var gamesById = {};
    games.forEach(function(g){ gamesById[g.id]=g; });
    var patterns = computePatterns(events, gamesById);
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
    var spotlight = null;
    if (patterns.length && patterns[0].sample) {
      var s = patterns[0].sample;
      var sg = gamesById[s.game_id] || {};
      spotlight = {
        motif: patterns[0].motif,
        title: patterns[0].title,
        game_id: s.game_id,
        ply: s.ply,
        fen: s.fen,
        played_san: s.played_san,
        best_san: s.best_san,
        opponent: sg.opponent || "?",
        played_at: sg.played_at || null,
        lesson: s.lesson || null,
        severity: s.severity,
        wp_loss: s.wp_loss
      };
    }
    return {
      profile: profile,
      sync: sync,
      engine: { available: true, label: "Stockfish (navegador)", path: "wasm", depth: settings.depth || 12, time_classes: settings.time_classes || ["bullet"] },
      counts: counts,
      patterns: patterns.slice(0, 8),
      recent_games: recent,
      spotlight: spotlight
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
      var drillId = Number(mDrill[1]);
      var uci = String((body && body.uci) || "").trim().toLowerCase();
      var drills = await DB.getAllDrills();
      var drill = null;
      for (var i=0;i<drills.length;i++) if (Number(drills[i].id) === drillId) { drill = drills[i]; break; }
      if (!drill) throw new Error("Exercício não encontrado.");
      var ok = uci && drill.best_uci && uci.slice(0,4) === String(drill.best_uci).toLowerCase().slice(0,4);
      // update spaced repetition simply
      var next = Object.assign({}, drill);
      if (ok) { next.repetitions = (next.repetitions||0)+1; next.interval_days = Math.min(30, (next.interval_days||1) * 2); next.status = next.repetitions >= 4 ? "done" : "pending"; }
      else { next.repetitions = 0; next.interval_days = 1; next.status = "pending"; }
      next.due_at = new Date(Date.now() + next.interval_days*86400000).toISOString();
      await DB.saveDrill(next);
      return { ok: ok, correct: ok, expected_uci: drill.best_uci, expected_san: drill.best_san, played_uci: uci, drill: next };
    }
    if (method === "GET" && path.indexOf("/api/patterns") === 0) {
      var games = await DB.listGames();
      var events = await (DB.getAllEvents ? DB.getAllEvents() : []);
      var gamesById = {}; games.forEach(function(g){ gamesById[g.id]=g; });
      var patterns = computePatterns(events, gamesById).map(function(p){
        var ev = p.sample || {};
        var g = gamesById[ev.game_id] || {};
        return {
          key: p.key, motif: p.motif, title: p.title, count: p.count, cost: p.cost, severity: p.severity,
          lesson: (ev.lesson || p.lesson || null),
          examples: [{ game_id: ev.game_id, ply: ev.ply, fen: ev.fen, played_san: ev.played_san, best_san: ev.best_san, opponent: g.opponent, played_at: g.played_at, severity: ev.severity, wp_loss: ev.wp_loss, lesson: ev.lesson }]
        };
      });
      return { games: games.length, patterns: patterns };
    }
    if (method === "GET" && path.indexOf("/api/openings") === 0) {
      var gamesO = await DB.listGames();
      var by = {};
      gamesO.forEach(function(g){
        var name = g.opening_name || 'Partida';
        var key = name.toLowerCase();
        if(!by[key]) by[key] = { name:name, eco:g.opening_eco||null, games:0, wins:0, losses:0, draws:0, blunders:0, mistakes:0, inaccuracies:0, as_white:0, as_black:0 };
        var o = by[key]; o.games++; if(g.player_result==='win') o.wins++; else if(g.player_result==='loss') o.losses++; else o.draws++;
        o.blunders += (g.blunders||0); o.mistakes += (g.mistakes||0); o.inaccuracies += (g.inaccuracies||0);
        if(g.player_color==='white') o.as_white++; else o.as_black++;
      });
      var openings = Object.keys(by).map(function(k){ var o=by[k]; o.win_rate = o.games? Math.round((o.wins/o.games)*100):0; o.avg_loss = o.games? Math.round(((o.blunders*3+o.mistakes*2+o.inaccuracies)/o.games)*10)/10:0; return o; }).sort(function(a,b){ return b.games-a.games; });
      return { games: gamesO.length, openings: openings };
    }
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
      return await webSync();
    }
    if (method === "POST" && path === "/api/import/pgn") {
      var pgn = String((body && body.pgn) || "");
      if (!pgn.trim()) throw new Error("Cole ou selecione um arquivo PGN.");
      var username = String((body && body.username) || (window.TMM_WEB && TMM_WEB.username()) || "").trim();
      var maxGames = Number((body && body.max_games) || 500);
      var parsed = (window.TMM_WEB_PGN && TMM_WEB_PGN.parsePgn(pgn, username, maxGames)) || [];
      if (!parsed.length) throw new Error("Nenhuma partida encontrada nesse PGN para o usuário " + (username || "informado") + ".");
      var existing = await DB.listGames();
      var existingIds = {};
      existing.forEach(function (g) { existingIds[String(g.id)] = true; });
      var imported = 0; var skipped = 0;
      for (var i = 0; i < parsed.length; i++) {
        var g = parsed[i];
        if (existingIds[String(g.id)]) { skipped++; continue; }
        await DB.putGame(g);
        imported++;
      }
      // dispara análise no navegador em background
      if (imported > 0 && window.TMM_WEB_ANALYZER) {
        runWebAnalysis(false).catch(function(e){ console.error(e); });
      }
      return { imported: imported, skipped: skipped, total: parsed.length, analysis_started: imported > 0 };
    }
    if (method === "POST" && path === "/api/analyze/retry") {
      runWebAnalysis(body && body.all).catch(function(e){ console.error(e); });
      return { ok: true, started: true };
    }
    if (method === "GET" && path === "/api/export/report") {
      throw new Error("Exportação web ainda não implementada.");
    }
    throw new Error("Endpoint web não implementado: " + method + " " + path);
  }

  async function webSync() {
    var DB = TMM_WEB_DB;
    var profile = await DB.getProfile();
    var username = (profile && profile.username) || (window.TMM_WEB && TMM_WEB.username()) || "";
    username = String(username || "").trim().replace(/^@+/, "");
    if (!username) throw new Error("Conecte um usuário do Chess.com primeiro.");
    var base = "https://api.chess.com/pub/player/" + encodeURIComponent(username.toLowerCase());
    var headers = { "Accept": "application/json" };
    async function fetchJson(url) {
      var r = await fetch(url, { headers: headers });
      if (!r.ok) throw new Error("Chess.com respondeu " + r.status + " para " + url);
      return r.json();
    }
    async function fetchText(url) {
      var r = await fetch(url);
      if (!r.ok) throw new Error("Chess.com respondeu " + r.status + " para " + url);
      return r.text();
    }
    try {
      await DB.setSync({ last: (await DB.getSync()).last, running: true, message: "Buscando perfil..." });
      var p = await fetchJson(base);
      if (p && p.username) {
        var prof = profile || { username: username, platform: "chess.com" };
        prof.username = p.username || username;
        prof.display_name = p.name || p.username || username;
        prof.platform = "chess.com";
        prof.url = p.url || prof.url;
        await DB.setProfile(prof);
      }
      await DB.setSync({ last: null, running: true, message: "Listando partidas..." });
      var archives = await fetchJson(base + "/games/archives");
      var urls = (archives && archives.archives) || [];
      // pega últimos 3 meses para ser rápido
      urls = urls.slice(-3);
      var imported = 0, skipped = 0, total = 0;
      for (var i = urls.length - 1; i >= 0; i--) {
        var monthUrl = urls[i];
        await DB.setSync({ last: null, running: true, message: "Baixando " + monthUrl.split("/games/").pop() + "..." });
        try {
          var pgn = await fetchText(monthUrl + "/pgn");
          var parsed = (window.TMM_WEB_PGN && TMM_WEB_PGN.parsePgn(pgn, username, 500)) || [];
          total += parsed.length;
          var existing = await DB.listGames();
          var ids = {}; existing.forEach(function(g){ ids[String(g.id)] = true; });
          for (var j=0;j<parsed.length;j++) {
            var g = parsed[j];
            if (ids[String(g.id)]) { skipped++; continue; }
            await DB.putGame(g); imported++;
          }
        } catch (e) {
          console.warn("month fetch failed", monthUrl, e);
        }
      }
      var now = new Date().toISOString();
      await DB.setSync({ last: now, running: false, message: "Sync concluída: " + imported + " nova(s)." });
      if (imported > 0 && window.TMM_WEB_ANALYZER) {
        runWebAnalysis(false).catch(function(e){ console.error(e); });
      }
      return { ok: true, imported: imported, skipped: skipped, total: total };
    } catch (e) {
      var msg = String(e && e.message || e);
      if (msg.indexOf("Failed to fetch") >= 0 || msg.indexOf("NetworkError") >= 0 || msg.indexOf("CORS") >= 0) {
        msg = "Não consegui acessar o Chess.com pelo navegador (CORS/rede). Use Importar PGN em Configurações.";
      }
      await DB.setSync({ last: (await DB.getSync()).last, running: false, message: msg });
      throw new Error(msg);
    }
  }

  var _webAnalysisRunning = false;
  async function runWebAnalysis(all) {
    if (_webAnalysisRunning) return;
    if (!window.TMM_WEB_DB || !window.TMM_WEB_ANALYZER) throw new Error("Módulo de análise web não carregou.");
    _webAnalysisRunning = true;
    try {
      var DB = TMM_WEB_DB;
      var settings = await DB.getSettings();
      var games = all ? await DB.listGames() : await DB.listPendingGames();
      if (all) {
        // reset analysis markers
        for (var i=0;i<games.length;i++) { games[i].status = "pending"; }
      }
      for (var i = 0; i < games.length; i++) {
        var g = games[i];
        if (!all && g.status === "done") continue;
        try {
          var fresh = await DB.getGame(g.id);
          if (!fresh) continue;
          fresh.status = "running";
          await DB.putGame(fresh);
          var result = await TMM_WEB_ANALYZER.analyzeGame(fresh, settings, function(){});
          await DB.saveAnalysis(fresh.id, result);
        } catch (e) {
          console.error("analyze game failed", g.id, e);
          try {
            var failed = await DB.getGame(g.id);
            if (failed) { failed.status = "error"; failed.analysis_error = String(e.message||e); await DB.putGame(failed); }
          } catch(e2){}
        }
      }
    } finally {
      _webAnalysisRunning = false;
    }
  }

  window.TMM_API = { get: get, post: post, del: del, request: request, webMode: webMode, runWebAnalysis: runWebAnalysis };
})();
