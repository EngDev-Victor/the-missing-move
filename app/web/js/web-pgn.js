/* Parser PGN simples para o modo web. */
(function () {
  "use strict";

  function parseHeaders(block) {
    var h = {};
    var re = /\[(\w+)\s+"([^"]*)"\]/g;
    var m;
    while ((m = re.exec(block))) h[m[1]] = m[2];
    return h;
  }

  function cleanPgnMoves(text) {
    // remove headers, comments, variations, NAGs
    var t = text.replace(/\{[^}]*\}/g, " ");
    t = t.replace(/\([^)]*\)/g, " ");
    t = t.replace(/\$\d+/g, " ");
    t = t.replace(/\d+\.+\s*/g, " ");
    t = t.replace(/(1-0|0-1|1\/2-1\/2|\*)\s*$/g, " ");
    t = t.replace(/\s+/g, " ").trim();
    if (!t) return [];
    return t.split(" ").filter(Boolean);
  }

  function splitGames(pgnText) {
    var text = String(pgnText || "").replace(/\r\n/g, "\n");
    // split on blank line followed by [Event or just on [Event at start
    var chunks = [];
    var current = [];
    var lines = text.split("\n");
    var seenHeader = false;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (/^\[Event\s+"/.test(line) && seenHeader && current.length) {
        chunks.push(current.join("\n").trim());
        current = [line];
        seenHeader = true;
        continue;
      }
      if (/^\[\w+\s+"/.test(line)) seenHeader = true;
      current.push(line);
    }
    if (current.join("").trim()) chunks.push(current.join("\n").trim());
    return chunks.filter(function (c) { return c && /\[/.test(c); });
  }

  function mapResult(result, playerColor) {
    if (result === "1-0") return playerColor === "white" ? "win" : "loss";
    if (result === "0-1") return playerColor === "black" ? "win" : "loss";
    if (result === "1/2-1/2") return "draw";
    return "";
  }

  function parseGame(chunk, username) {
    var headers = parseHeaders(chunk);
    var white = headers.White || "";
    var black = headers.Black || "";
    var user = String(username || "").toLowerCase();
    var playerColor = null;
    if (white.toLowerCase() === user) playerColor = "white";
    else if (black.toLowerCase() === user) playerColor = "black";
    else if (!user) playerColor = "white";
    else return null; // not this user's game

    var body = chunk.replace(/\[[^\]]+\]\s*/g, "").trim();
    var moves = cleanPgnMoves(body);
    var result = headers.Result || "*";
    var tc = headers.TimeControl || "";
    var opening = headers.Opening || headers.ECOUrl || headers.ECO || "Partida";
    if (opening.indexOf("chess.com/openings/") >= 0) {
      opening = opening.split("/openings/").pop().replace(/-/g, " ").replace(/\b\w/g, function (c) { return c.toUpperCase(); });
    }
    var endTime = headers.EndTime || "00:00:00";
    var date = headers.UTCDate || headers.Date || "";
    var playedAt = null;
    if (date && date !== "????.??.??") {
      playedAt = date.replace(/\./g, "-") + "T" + (headers.UTCTime || endTime) + "Z";
    }
    var link = headers.Link || headers.Site || "";
    var idSource = link || (headers.UTCDate + "_" + headers.UTCTime + "_" + white + "_" + black);
    var gameId = hashStr(idSource);
    return {
      id: gameId,
      source_id: link || idSource,
      source_url: link || null,
      played_at: playedAt,
      time_control: tc,
      time_class: (headers.TimeClass || (tc.indexOf("60") >= 0 ? "bullet" : "rapid")).toLowerCase(),
      white: white,
      black: black,
      white_rating: headers.WhiteElo ? Number(headers.WhiteElo) : null,
      black_rating: headers.BlackElo ? Number(headers.BlackElo) : null,
      player_color: playerColor,
      opponent: playerColor === "white" ? black : white,
      result: result,
      player_result: mapResult(result, playerColor),
      opening_name: opening,
      opening_eco: headers.ECO || null,
      pgn: chunk,
      status: "pending",
      moves_san: moves,
      moves: [],
      lessons: [],
      blunders: 0,
      mistakes: 0,
      inaccuracies: 0
    };
  }

  function hashStr(str) {
    var h = 2166136261;
    var s = String(str || "");
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0);
  }

  function parsePgn(pgnText, username, maxGames) {
    var chunks = splitGames(pgnText);
    var games = [];
    var limit = maxGames || 500;
    for (var i = 0; i < chunks.length && games.length < limit; i++) {
      var g = parseGame(chunks[i], username);
      if (g && g.moves_san && g.moves_san.length) games.push(g);
    }
    return games;
  }

  window.TMM_WEB_PGN = { parsePgn: parsePgn, parseGame: parseGame, splitGames: splitGames, hashStr: hashStr };
})();
