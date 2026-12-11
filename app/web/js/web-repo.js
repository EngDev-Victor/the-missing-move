/* Armazenamento local (IndexedDB) para o modo web. MVP. */
(function () {
  "use strict";

  var DB_NAME = "tmm-web";
  var DB_VER = 1;
  var dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
        if (!db.objectStoreNames.contains("games")) db.createObjectStore("games", { keyPath: "id" });
        if (!db.objectStoreNames.contains("moves")) {
          var ms = db.createObjectStore("moves", { keyPath: "id", autoIncrement: true });
          ms.createIndex("game_id", "game_id", { unique: false });
        }
        if (!db.objectStoreNames.contains("events")) {
          var es = db.createObjectStore("events", { keyPath: "id", autoIncrement: true });
          es.createIndex("game_id", "game_id", { unique: false });
        }
        if (!db.objectStoreNames.contains("drills")) db.createObjectStore("drills", { keyPath: "id", autoIncrement: true });
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error("IndexedDB falhou")); };
    });
    return dbPromise;
  }

  function tx(storeNames, mode, fn) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(storeNames, mode);
        var out;
        t.oncomplete = function () { resolve(out); };
        t.onerror = function () { reject(t.error || new Error("Transação falhou")); };
        t.onabort = function () { reject(t.error || new Error("Transação abortada")); };
        try { out = fn(t); } catch (e) { reject(e); }
      });
    });
  }

  function reqToPromise(req) {
    return new Promise(function (resolve, reject) {
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function getKV(key) {
    return tx(["kv"], "readonly", function (t) { return reqToPromise(t.objectStore("kv").get(key)); });
  }
  function setKV(key, value) {
    return tx(["kv"], "readwrite", function (t) { t.objectStore("kv").put(value, key); return value; });
  }
  function delKV(key) {
    return tx(["kv"], "readwrite", function (t) { t.objectStore("kv").delete(key); });
  }

  function defaultSettings() {
    return {
      time_classes: ["bullet"],
      max_games: 300,
      depth: 12,
      threads: 1,
      hash_mb: 64,
      auto_sync: false
    };
  }

  function getSettings() {
    return getKV("settings").then(function (s) { return Object.assign(defaultSettings(), s || {}); });
  }
  function saveSettings(patch) {
    return getSettings().then(function (cur) {
      var next = Object.assign({}, cur, patch || {});
      // normalize
      if (next.depth) next.depth = Math.max(4, Math.min(30, Number(next.depth) || 12));
      return setKV("settings", next);
    });
  }

  function getProfile() { return getKV("profile"); }
  function setProfile(profile) { return setKV("profile", profile); }

  function listGames() {
    return tx(["games"], "readonly", function (t) { return reqToPromise(t.objectStore("games").getAll()); })
      .then(function (games) {
        games = games || [];
        games.sort(function (a, b) { return String(b.played_at || "").localeCompare(String(a.played_at || "")); });
        return games;
      });
  }

  function getGame(id) {
    return tx(["games"], "readonly", function (t) { return reqToPromise(t.objectStore("games").get(Number(id))); });
  }
  function putGame(game) {
    return tx(["games"], "readwrite", function (t) { t.objectStore("games").put(game); return game; });
  }

  function clearAll() {
    return tx(["games", "moves", "events", "drills", "kv"], "readwrite", function (t) {
      t.objectStore("games").clear();
      t.objectStore("moves").clear();
      t.objectStore("events").clear();
      t.objectStore("drills").clear();
      t.objectStore("kv").delete("profile");
      t.objectStore("kv").delete("settings");
      t.objectStore("kv").delete("sync");
      t.objectStore("kv").delete("dashboard");
    });
  }
  function clearAnalysis() {
    return tx(["moves", "events", "drills", "games"], "readwrite", function (t) {
      t.objectStore("moves").clear();
      t.objectStore("events").clear();
      t.objectStore("drills").clear();
      // reset game statuses
      var store = t.objectStore("games");
      var req = store.openCursor();
      req.onsuccess = function () {
        var cur = req.result;
        if (!cur) return;
        var g = cur.value;
        g.status = "pending";
        g.analyzed_at = null;
        g.analysis_error = null;
        cur.update(g);
        cur.continue();
      };
    });
  }

  function counts() {
    return Promise.all([
      tx(["games"], "readonly", function (t) { return reqToPromise(t.objectStore("games").getAll()); }),
      tx(["moves"], "readonly", function (t) { return reqToPromise(t.objectStore("moves").count()); }),
      tx(["events"], "readonly", function (t) { return reqToPromise(t.objectStore("events").count()); }),
      tx(["drills"], "readonly", function (t) { return reqToPromise(t.objectStore("drills").count()); })
    ]).then(function (res) {
      var games = res[0] || [];
      var done = games.filter(function (g) { return g.status === "done"; }).length;
      var pending = games.filter(function (g) { return g.status === "pending" || g.status === "running"; }).length;
      var error = games.filter(function (g) { return g.status === "error"; }).length;
      return { games: games.length, done: done, pending: pending, error: error, moves: res[1] || 0, events: res[2] || 0, drills: res[3] || 0 };
    });
  }

  function getSync() { return getKV("sync").then(function (s) { return s || { last: null, running: false, message: "" }; }); }
  function setSync(v) { return setKV("sync", v); }

  function getDrills() {
    return tx(["drills"], "readonly", function (t) { return reqToPromise(t.objectStore("drills").getAll()); })
      .then(function (drills) {
        drills = (drills || []).filter(function (d) { return (d.status || "pending") === "pending"; });
        drills.sort(function (a, b) { return String(a.due_at || "").localeCompare(String(b.due_at || "")); });
        return drills;
      });
  }

  function saveAnalysis(gameId, result) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(["games", "events", "drills"], "readwrite");
        t.onerror = function () { reject(t.error); };
        t.oncomplete = function () { resolve(true); };
        var gReq = t.objectStore("games").get(Number(gameId));
        gReq.onsuccess = function () {
          var g = gReq.result;
          if (!g) return;
          g.status = result.status || "done";
          g.moves = result.moves || [];
          g.lessons = result.lessons || [];
          g.blunders = result.blunders || 0;
          g.mistakes = result.mistakes || 0;
          g.inaccuracies = result.inaccuracies || 0;
          g.analyzed_at = new Date().toISOString();
          t.objectStore("games").put(g);
          // replace events/drills for game (simple: just add; clear old by scan)
          (result.events || []).forEach(function (ev, idx) {
            var drill = {
              id: ev.id || (gameId * 1000 + idx + 1),
              game_id: Number(gameId),
              ply: ev.ply,
              severity: ev.severity,
              status: "pending",
              due_at: new Date().toISOString(),
              interval_days: 1,
              ease: 2.3,
              repetitions: 0,
              fen: ev.fen,
              best_uci: ev.best_uci,
              best_san: ev.best_san,
              played_san: ev.played_san,
              motifs: ev.motifs || [],
              lesson: ev.lesson || null
            };
            try { t.objectStore("events").put(ev); } catch(e) {}
            try { t.objectStore("drills").put(drill); } catch(e) {}
          });
        };
      });
    });
  }

  function listPendingGames() {
    return listGames().then(function (games) { return games.filter(function(g){ return g.status === "pending" || g.status === "error"; }); });
  }

  function getAllEvents() {
    return tx(["events"], "readonly", function (t) { return reqToPromise(t.objectStore("events").getAll()); }).then(function(x){ return x||[]; });
  }
  function getAllDrills() {
    return tx(["drills"], "readonly", function (t) { return reqToPromise(t.objectStore("drills").getAll()); }).then(function(x){ return x||[]; });
  }
  function saveDrill(drill) {
    return tx(["drills"], "readwrite", function (t) { t.objectStore("drills").put(drill); return drill; });
  }

  window.TMM_WEB_DB = {
    openDB: openDB,
    getKV: getKV, setKV: setKV, delKV: delKV,
    getSettings: getSettings, saveSettings: saveSettings,
    getProfile: getProfile, setProfile: setProfile,
    listGames: listGames, getGame: getGame, putGame: putGame,
    clearAll: clearAll, clearAnalysis: clearAnalysis,
    counts: counts, getSync: getSync, setSync: setSync,
    getDrills: getDrills,
    saveAnalysis: saveAnalysis, listPendingGames: listPendingGames,
    getAllEvents: getAllEvents, getAllDrills: getAllDrills, saveDrill: saveDrill,
    defaultSettings: defaultSettings
  };
})();
