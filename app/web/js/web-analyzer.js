/* Análise no navegador (Stockfish WASM/JS) - MVP. */
(function () {
  "use strict";

  var STOCKFISH_URL = "https://cdnjs.cloudflare.com/ajax/libs/stockfish.js/10.0.2/stockfish.js";
  var THRESHOLDS = { inaccuracy: 80, mistake: 180, blunder: 400 };

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function cpToWinProb(cp) { return 1 / (1 + Math.pow(10, (-clamp(cp, -1000, 1000)) / 400)); }
  function mateToWinProb(mate) { return mate > 0 ? 1 : 0; }
  function toWinProb(ev) {
    if (!ev) return 0.5;
    if (ev.mate !== null && ev.mate !== undefined) return mateToWinProb(ev.mate);
    return cpToWinProb(ev.cp || 0);
  }
  function pov(ev, color) { return color === "white" ? toWinProb(ev) : (1 - toWinProb(ev)); }
  function wpLoss(before, after, color) { return Math.max(0, pov(before, color) - pov(after, color)) * 100; }
  function classify(loss) {
    if (loss >= THRESHOLDS.blunder) return "blunder";
    if (loss >= THRESHOLDS.mistake) return "mistake";
    if (loss >= THRESHOLDS.inaccuracy) return "inaccuracy";
    return "ok";
  }
  function severityWeight(sev) { return sev === "blunder" ? 3 : (sev === "mistake" ? 2 : 1); }

  function createEngine() {
    return new Worker(STOCKFISH_URL);
  }

  function analyzeFen(engine, fen, depth) {
    return new Promise(function (resolve) {
      var best = null; var scoreCp = 0; var scoreMate = null; var pv = "";
      var done = false;
      function finish() {
        if (done) return; done = true;
        engine.removeEventListener("message", onMsg);
        resolve({ cp: scoreMate == null ? scoreCp : null, mate: scoreMate, best_move: best, pv: pv });
      }
      function onMsg(e) {
        var line = String(e.data || "");
        if (line.indexOf("info ") === 0) {
          var mMate = line.match(/ score mate (-?\d+)/);
          var mCp = line.match(/ score cp (-?\d+)/);
          if (mMate) { scoreMate = parseInt(mMate[1], 10); scoreCp = null; }
          else if (mCp) { scoreCp = parseInt(mCp[1], 10); scoreMate = null; }
          var mPv = line.match(/ pv (.+)$/);
          if (mPv) pv = mPv[1].trim();
          var bm = line.match(/ pv ([a-h][1-8][a-h][1-8][qrbn]?)/);
          if (bm) best = bm[1];
        }
        if (line.indexOf("bestmove ") === 0) {
          var b = line.match(/^bestmove ([a-h][1-8][a-h][1-8][qrbn]?)/);
          if (b) best = b[1];
          finish();
        }
      }
      engine.addEventListener("message", onMsg);
      engine.postMessage("ucinewgame");
      engine.postMessage("position fen " + fen);
      engine.postMessage("go depth " + depth);
      setTimeout(finish, 15000); // safety
    });
  }

  function uciToSan(chess, uci) {
    if (!uci) return null;
    var from = uci.slice(0,2), to = uci.slice(2,4), prom = uci.length > 4 ? uci[4] : undefined;
    var move = chess.move({ from: from, to: to, promotion: prom || "q" });
    if (!move) return null;
    var san = move.san;
    chess.undo();
    return san;
  }

  function classifyMotifs(chessBefore, moveSan, bestSan) {
    // Simplified motif detection: hanging piece / missed capture / knight fork
    var motifs = [];
    var before = new Chess(chessBefore.fen());
    var turn = before.turn(); // 'w' or 'b'
    var moved = before.move(moveSan);
    if (!moved) return ["erro tático"];
    // after player's move, see if opponent can capture a hanging piece for free (simple)
    var afterFen = before.fen();
    var after = new Chess(afterFen);
    var oppMoves = after.moves({ verbose: true });
    for (var i = 0; i < oppMoves.length; i++) {
      var m = oppMoves[i];
      if (m.captured && !m.flags.includes("e")) {
        // rough: capture gives material and capturing piece not obviously recapturable cheaply
        motifs.push("peça pendurada");
        break;
      }
    }
    // knight fork: best move or opponent response gives knight attacking king and rook/queen
    motifs = motifs.concat(detectKnightFork(afterFen, turn));
    if (!motifs.length) motifs.push("lance impreciso");
    return uniq(motifs).slice(0, 2);
  }

  function detectKnightFork(fen, playerTurnColor) {
    // detect if a knight attacks king and rook/queen at same time (for either side, simplified)
    try {
      var c = new Chess(fen);
      // Look at all knight moves/captures from side to move
      var board = c.board();
      var forks = [];
      for (var r = 0; r < 8; r++) {
        for (var f = 0; f < 8; f++) {
          var p = board[r][f];
          if (!p || p.type !== 'n') continue;
          var sq = String.fromCharCode(97+f) + (8-r);
          var moves = c.moves({ square: sq, verbose: true });
          var attacked = [];
          for (var i = 0; i < moves.length; i++) {
            var t = moves[i].captured;
            if (t) attacked.push(t);
          }
          var hasKing = attacked.indexOf('k') >= 0;
          var hasRook = attacked.indexOf('r') >= 0 || attacked.indexOf('q') >= 0;
          if (hasKing && hasRook) forks.push("garfo de cavalo (rei + torre)");
        }
      }
      return uniq(forks);
    } catch (e) { return []; }
  }

  function uniq(arr) { var o={}; var out=[]; arr.forEach(function(x){ if(!o[x]){o[x]=1; out.push(x);} }); return out; }

  function lessonFor(motifs, sev) {
    var motif = (motifs && motifs[0]) || "erro tático";
    var title = "Evite " + motif;
    var rule = "Antes de jogar, confira se sua peça fica desprotegida.";
    var why = "No bullet, lances naturais podem deixar tática simples para o adversário.";
    var checklist = ["Qual foi a última ameaça do rival?", "Minha peça fica sem defesa?", "Existe garfo de cavalo?"];
    if (motif.indexOf("garfo de cavalo") >= 0) {
      title = "Cuidado com garfo de cavalo";
      rule = "Antes de jogar, olhe os saltos de cavalo do adversário sobre rei e torre.";
      why = "O cavalo ataca em L e pode atacar duas peças valiosas ao mesmo tempo.";
      checklist = ["O cavalo inimigo pode dar xeque?", "No mesmo salto ele ameaça minha torre?", "Posso tirar rei/torre da mesma linha do salto?"];
    } else if (motif.indexOf("peça pendurada") >= 0) {
      title = "Não deixe peça pendurada";
      rule = "Depois do seu lance, toda peça sua deve estar defendida ou segura.";
      why = "Peça sem defesa vira alvo imediato, principalmente no bullet.";
      checklist = ["Minha peça ficou sem defesa?", "O adversário consegue capturar com lucro?", "Tenho uma casa mais segura?"];
    }
    return { title: title, severity: sev, motif: motif, rule: rule, why: why, checklist: checklist, one_liner: rule };
  }

  async function analyzeGame(game, settings, onProgress) {
    if (typeof Chess !== "function") throw new Error("Chess.js não carregou.");
    var depth = Math.max(4, Math.min(20, Number((settings && settings.depth) || 12)));
    var chess = new Chess();
    // load PGN to get starting position (supports custom FEN rarely, but mostly normal)
    var loaded = false;
    try { loaded = chess.load_pgn(game.pgn, { sloppy: true }); } catch (e) { loaded = false; }
    if (!loaded) {
      // replay SANs
      chess.reset();
      var sans = game.moves_san || [];
      for (var i = 0; i < sans.length; i++) {
        try { chess.move(sans[i], { sloppy: true }); } catch (e) { /* skip */ }
      }
    }
    // We need move-by-move replay with FEN before each move.
    var replay = new Chess();
    // try set from PGN headers start? normal start
    replay.reset();
    var sanMoves = [];
    var tmp = new Chess();
    try { tmp.load_pgn(game.pgn, { sloppy: true }); sanMoves = tmp.history(); } catch(e) { sanMoves = game.moves_san || []; }
    if (!sanMoves.length) sanMoves = game.moves_san || [];

    var engine = createEngine();
    await new Promise(function (resolve) { engine.onmessage = function(e){ if(String(e.data).indexOf("uciok")>=0) resolve(); }; engine.postMessage("uci"); setTimeout(resolve, 2000); });

    var movesOut = [];
    var events = [];
    var playerColor = game.player_color || "white";
    var prevEval = await analyzeFen(engine, replay.fen(), Math.min(depth, 10));

    for (var ply = 0; ply < sanMoves.length; ply++) {
      var san = sanMoves[ply];
      var fenBefore = replay.fen();
      var turn = replay.turn(); // 'w' or 'b'
      var isPlayer = (turn === 'w' && playerColor === 'white') || (turn === 'b' && playerColor === 'black');
      var moveObj = replay.move(san);
      if (!moveObj) break;
      var fenAfter = replay.fen();
      var evalAfter = await analyzeFen(engine, fenAfter, Math.min(depth, 10));
      // get best move from before position for player moves
      var beforeEval = prevEval;
      if (isPlayer) {
        // ensure we have before eval (from previous iteration)
      }
      var loss = 0; var severity = "ok"; var motifs = []; var bestSan = null;
      if (isPlayer) {
        // compute loss: beforeEval (best for side to move) vs evalAfter (after played move, from opponent perspective in engine but score is from side to move)
        // engine scores are from side to move of the position evaluated.
        // beforeEval is from player's perspective at fenBefore (player to move). Good.
        // evalAfter is from opponent perspective at fenAfter.
        // convert evalAfter to player's perspective: negate
        var afterForPlayer = { cp: evalAfter.mate != null ? null : -(evalAfter.cp || 0), mate: evalAfter.mate != null ? -evalAfter.mate : null };
        loss = wpLoss(beforeEval, afterForPlayer, "white") ; // both already in white-perspective-like? easier normalize
        // better: use pov in white terms
        var beforeWP = toWinProb(beforeEval); // white win prob when player to move? wait: score is side-to-move
        var beforeWPWhite = (turn === 'w') ? beforeWP : (1 - beforeWP);
        var afterWP = toWinProb(evalAfter); // side to move now is opponent
        var afterWPWhite = (replay.turn() === 'w') ? afterWP : (1 - afterWP);
        loss = Math.max(0, (playerColor === 'white' ? (beforeWPWhite - afterWPWhite) : (afterWPWhite - beforeWPWhite)) * 100);
        severity = classify(loss);
        if (severity !== "ok") {
          var beforeChess = new Chess(fenBefore);
          bestSan = beforeEval.best_move ? uciToSan(beforeChess, beforeEval.best_move) : null;
          motifs = classifyMotifs(beforeChess, san, bestSan);
        }
      }

      movesOut.push({
        ply: ply + 1,
        san: san,
        uci: moveObj.from + moveObj.to + (moveObj.promotion || ""),
        fen_before: fenBefore,
        fen_after: fenAfter,
        move_number: Math.floor(ply/2) + 1,
        color: turn === 'w' ? 'white' : 'black',
        is_player: isPlayer,
        cp_before: beforeEval ? beforeEval.cp : null,
        mate_before: beforeEval ? beforeEval.mate : null,
        cp_after: evalAfter ? evalAfter.cp : null,
        mate_after: evalAfter ? evalAfter.mate : null,
        best_uci: (isPlayer && beforeEval) ? beforeEval.best_move : null,
        best_san: bestSan,
        wp_loss: loss,
        severity: severity,
        motifs: motifs
      });

      if (isPlayer && severity !== "ok") {
        var evId = (game.id * 1000) + ply + 1;
        var lesson = lessonFor(motifs, severity);
        events.push({
          id: evId,
          game_id: game.id,
          ply: ply + 1,
          severity: severity,
          wp_loss: loss,
          best_uci: beforeEval ? beforeEval.best_move : null,
          played_uci: moveObj.from + moveObj.to + (moveObj.promotion || ""),
          best_san: bestSan,
          played_san: san,
          motifs: motifs,
          fen: fenBefore,
          lesson: lesson
        });
      }

      prevEval = evalAfter;
      if (onProgress) onProgress(ply + 1, sanMoves.length);
    }

    try { engine.terminate(); } catch (e) {}

    // summarize
    var blunders=0,mistakes=0,inaccuracies=0;
    events.forEach(function(ev){ if(ev.severity==='blunder') blunders++; else if(ev.severity==='mistake') mistakes++; else if(ev.severity==='inaccuracy') inaccuracies++; });
    var lessons = buildLessons(events);
    return { moves: movesOut, events: events, lessons: lessons, blunders: blunders, mistakes: mistakes, inaccuracies: inaccuracies, status: 'done' };
  }

  function buildLessons(events) {
    var byMotif = {};
    events.forEach(function (ev) {
      var motif = (ev.motifs && ev.motifs[0]) || 'erro tático';
      if (!byMotif[motif]) byMotif[motif] = { motif: motif, count: 0, cost: 0, severity: ev.severity, sample: ev, lesson: ev.lesson };
      byMotif[motif].count++;
      byMotif[motif].cost += (ev.wp_loss || 0) * severityWeight(ev.severity);
      if (severityWeight(ev.severity) > severityWeight(byMotif[motif].severity)) {
        byMotif[motif].severity = ev.severity;
        byMotif[motif].sample = ev;
        byMotif[motif].lesson = ev.lesson;
      }
    });
    return Object.keys(byMotif).map(function (k) { return byMotif[k]; }).sort(function(a,b){ return b.cost-a.cost; }).slice(0,3);
  }

  window.TMM_WEB_ANALYZER = { analyzeGame: analyzeGame, classify: classify, wpLoss: wpLoss };
})();
