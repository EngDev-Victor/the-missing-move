/* ==========================================================================
   THE MISSING MOVE — tabuleiro reutilizável (vanilla JS)
   Sem dependências externas. API:
     var board = TMM_BOARD.create(host, {
       fen, orientation: "white" | "black", interactive, promotion, onMove
     });
     board.setPosition(fen); board.setOrientation(o); board.setLastMove({from,to});
     board.setArrows([{from,to,color}]); board.setCheck(square);
     board.setSelected(square); board.setLegalTargets([squares]);
     board.setInteractive(bool); board.onMove(fn); board.destroy();
   ========================================================================== */
(function () {
  "use strict";

  var FILES = "abcdefgh";
  var GLYPH = {
    k: "\u265A",
    q: "\u265B",
    r: "\u265C",
    b: "\u265D",
    n: "\u265E",
    p: "\u265F"
  };
  var ARROW_COLORS = {
    green: "#95c95a",
    red: "#e06c6c",
    blue: "#6aa8e8",
    yellow: "#f0c15c",
    white: "#f2f0ea"
  };
  var SVGNS = "http://www.w3.org/2000/svg";

  function parseFen(fen) {
    var clean = String(fen || "").trim();
    var parts = clean.split(/\s+/);
    var placement = parts[0] || "8/8/8/8/8/8/8/8";
    var rows = placement.split("/");
    var pieces = {};
    for (var row = 0; row < rows.length && row < 8; row++) {
      var file = 0;
      for (var i = 0; i < rows[row].length; i++) {
        var ch = rows[row][i];
        if (ch >= "1" && ch <= "8") {
          file += Number(ch);
          continue;
        }
        if (file > 7) break;
        if ("kqrbnpKQRBNP".indexOf(ch) === -1) continue;
        pieces[FILES[file] + (8 - row)] = {
          color: ch === ch.toUpperCase() ? "w" : "b",
          type: ch.toLowerCase()
        };
        file++;
      }
    }
    return { pieces: pieces, turn: parts[1] === "b" ? "b" : "w" };
  }

  function squareShade(square) {
    var file = FILES.indexOf(square.charAt(0));
    var rank = Number(square.charAt(1));
    return (file + rank) % 2 === 0 ? "light" : "dark";
  }

  function create(host, options) {
    if (!host) throw new Error("TMM_BOARD.create: elemento hospedeiro ausente.");
    var opts = options || {};

    var root = document.createElement("div");
    root.className = "tmm-board";
    root.setAttribute("role", "img");
    root.setAttribute("aria-label", opts.label || "Tabuleiro de xadrez");

    var grid = document.createElement("div");
    grid.className = "tmm-board-grid";
    root.appendChild(grid);

    var svg = document.createElementNS(SVGNS, "svg");
    svg.setAttribute("class", "tmm-arrows");
    svg.setAttribute("viewBox", "0 0 8 8");
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("aria-hidden", "true");
    root.appendChild(svg);

    var squares = {};
    var listeners = [];
    var state = {
      fen: "",
      pieces: {},
      turn: "w",
      orientation: opts.orientation === "black" ? "black" : "white",
      interactive: opts.interactive !== false,
      selected: null,
      legal: [],
      lastMove: null,
      check: null,
      arrows: [],
      moveCb: typeof opts.onMove === "function" ? opts.onMove : null,
      promotion: opts.promotion || "q",
      drag: null,
      ghost: null
    };

    function on(target, type, handler, extra) {
      target.addEventListener(type, handler, extra);
      listeners.push([target, type, handler, extra]);
    }

    function isWhiteView() {
      return state.orientation !== "black";
    }

    function centerOf(square) {
      if (!/^[a-h][1-8]$/.test(square || "")) return null;
      var file = FILES.indexOf(square.charAt(0));
      var rank = 8 - Number(square.charAt(1));
      var white = isWhiteView();
      return {
        x: (white ? file : 7 - file) + 0.5,
        y: (white ? rank : 7 - rank) + 0.5
      };
    }

    function removeCoords(node) {
      var coords = node.querySelectorAll(".tmm-coord");
      for (var i = 0; i < coords.length; i++) coords[i].remove();
    }

    function addCoord(node, text, kind) {
      var span = document.createElement("span");
      span.className = "tmm-coord tmm-coord-" + kind;
      span.textContent = text;
      node.appendChild(span);
    }

    function layout() {
      var white = isWhiteView();
      for (var row = 0; row < 8; row++) {
        for (var col = 0; col < 8; col++) {
          var file = white ? col : 7 - col;
          var rank = white ? 8 - row : row + 1;
          var square = FILES.charAt(file) + rank;
          var node = squares[square];
          grid.appendChild(node);
          removeCoords(node);
          if (row === 7) addCoord(node, FILES.charAt(file), "file");
          if (col === 0) addCoord(node, String(rank), "rank");
        }
      }
    }

    function renderSquares() {
      for (var square in squares) {
        if (!Object.prototype.hasOwnProperty.call(squares, square)) continue;
        var node = squares[square];
        node.classList.toggle("is-selected", state.selected === square);
        node.classList.toggle(
          "is-last",
          !!(
            state.lastMove &&
            (state.lastMove.from === square || state.lastMove.to === square)
          )
        );
        node.classList.toggle("is-check", state.check === square);
        node.classList.toggle("is-legal", state.legal.indexOf(square) !== -1);
        node.classList.toggle("is-occupied", !!state.pieces[square]);

        var pieceEl = node.querySelector(".tmm-piece");
        var piece = state.pieces[square];
        if (!piece) {
          if (pieceEl) pieceEl.remove();
          continue;
        }
        if (!pieceEl) {
          pieceEl = document.createElement("span");
          node.appendChild(pieceEl);
        }
        pieceEl.textContent = GLYPH[piece.type] || "";
        pieceEl.className =
          "tmm-piece " + (piece.color === "w" ? "is-white" : "is-black");
      }
    }

    function drawArrows() {
      while (svg.firstChild) svg.removeChild(svg.firstChild);
      for (var i = 0; i < state.arrows.length; i++) {
        var arrow = state.arrows[i] || {};
        var from = centerOf(arrow.from);
        var to = centerOf(arrow.to);
        if (!from || !to) continue;

        var dx = to.x - from.x;
        var dy = to.y - from.y;
        var len = Math.sqrt(dx * dx + dy * dy);
        if (len < 0.25) continue;

        var ux = dx / len;
        var uy = dy / len;
        var startX = from.x + ux * 0.2;
        var startY = from.y + uy * 0.2;
        var head = Math.min(0.42, len * 0.42);
        var half = Math.min(0.2, len * 0.2);
        var baseX = to.x - ux * head;
        var baseY = to.y - uy * head;
        var color = ARROW_COLORS[arrow.color] || arrow.color || ARROW_COLORS.green;

        var line = document.createElementNS(SVGNS, "line");
        line.setAttribute("x1", startX.toFixed(3));
        line.setAttribute("y1", startY.toFixed(3));
        line.setAttribute("x2", baseX.toFixed(3));
        line.setAttribute("y2", baseY.toFixed(3));
        line.setAttribute("stroke", color);
        line.setAttribute("stroke-width", "0.16");
        line.setAttribute("opacity", arrow.opacity == null ? "0.86" : arrow.opacity);
        svg.appendChild(line);

        var poly = document.createElementNS(SVGNS, "polygon");
        poly.setAttribute(
          "points",
          [
            to.x.toFixed(3) + "," + to.y.toFixed(3),
            (baseX - uy * half).toFixed(3) + "," + (baseY + ux * half).toFixed(3),
            (baseX + uy * half).toFixed(3) + "," + (baseY - ux * half).toFixed(3)
          ].join(" ")
        );
        poly.setAttribute("fill", color);
        poly.setAttribute("opacity", arrow.opacity == null ? "0.86" : arrow.opacity);
        svg.appendChild(poly);
      }
    }

    function clearSelection() {
      state.selected = null;
      state.legal = [];
      renderSquares();
    }

    function select(square) {
      state.selected = square;
      renderSquares();
    }

    function emitMove(to) {
      var from = state.selected;
      if (!from || !to || from === to) {
        clearSelection();
        return;
      }
      clearSelection();
      if (state.moveCb) {
        try {
          state.moveCb({ from: from, to: to, promotion: state.promotion });
        } catch (err) {
          // evita quebrar a UI por callback externo
          console.error("onMove callback error", err);
        }
      }
    }

    function createGhost(size, piece) {
      var ghost = document.createElement("span");
      ghost.className =
        "tmm-piece tmm-drag " + (piece.color === "w" ? "is-white" : "is-black");
      ghost.textContent = GLYPH[piece.type] || "";
      ghost.style.fontSize = Math.round(size * 0.86) + "px";
      document.body.appendChild(ghost);
      state.ghost = ghost;
    }

    function moveGhost(x, y) {
      if (!state.ghost) return;
      state.ghost.style.left = x + "px";
      state.ghost.style.top = y + "px";
    }

    function removeGhost() {
      if (state.ghost && state.ghost.parentNode) state.ghost.parentNode.removeChild(state.ghost);
      state.ghost = null;
    }

    function pointerDown(event) {
      if (!state.interactive) return;
      if (event.button !== undefined && event.button !== 0) return;
      var node = event.target.closest(".tmm-sq");
      if (!node) return;
      var square = node.dataset.square;

      if (state.selected && square !== state.selected) {
        var target = state.pieces[square];
        if (!target || target.color !== state.turn) {
          emitMove(square);
          event.preventDefault();
          return;
        }
        // clicou em outra peça própria: troca seleção e permite arrastar
        select(square);
      } else {
        var piece = state.pieces[square];
        if (!piece || piece.color !== state.turn) {
          clearSelection();
          return;
        }
        if (state.selected === square) {
          clearSelection();
          return;
        }
        select(square);
      }

      var selectedPiece = state.pieces[square];
      if (!selectedPiece || selectedPiece.color !== state.turn) return;
      var rect = node.getBoundingClientRect();
      state.drag = {
        from: square,
        node: node,
        piece: selectedPiece,
        startX: event.clientX,
        startY: event.clientY,
        size: rect.width,
        moved: false
      };
      root.classList.add("is-dragging");
      try {
        root.setPointerCapture(event.pointerId);
      } catch (error) {
        /* alguns navegadores antigos não suportam captura */
      }
      event.preventDefault();
    }

    function pointerMove(event) {
      var drag = state.drag;
      if (!drag) return;
      if (!drag.moved) {
        if (Math.abs(event.clientX - drag.startX) + Math.abs(event.clientY - drag.startY) < 5) {
          return;
        }
        drag.moved = true;
        createGhost(drag.size, drag.piece);
        drag.node.classList.add("is-drag-origin");
      }
      moveGhost(event.clientX, event.clientY);
    }

    function pointerUp(event) {
      var drag = state.drag;
      if (!drag) return;
      state.drag = null;
      root.classList.remove("is-dragging");
      removeGhost();
      drag.node.classList.remove("is-drag-origin");

      if (!drag.moved) return;
      var hit = document.elementFromPoint(event.clientX, event.clientY);
      var node = hit && hit.closest ? hit.closest(".tmm-sq") : null;
      if (node && node.dataset.square !== drag.from) {
        emitMove(node.dataset.square);
      }
    }

    var api = {
      el: root,
      setPosition: function (fen) {
        state.fen = fen || "";
        var parsed = parseFen(fen);
        state.pieces = parsed.pieces;
        state.turn = parsed.turn;
        state.selected = null;
        state.legal = [];
        renderSquares();
        return api;
      },
      getPosition: function () {
        return state.fen;
      },
      setOrientation: function (orientation) {
        state.orientation = orientation === "black" ? "black" : "white";
        layout();
        renderSquares();
        drawArrows();
        return api;
      },
      setInteractive: function (value) {
        state.interactive = !!value;
        root.classList.toggle("is-static", !state.interactive);
        return api;
      },
      setLastMove: function (move) {
        state.lastMove =
          move && move.from && move.to ? { from: move.from, to: move.to } : null;
        renderSquares();
        return api;
      },
      setSelected: function (square) {
        state.selected = square || null;
        renderSquares();
        return api;
      },
      setLegalTargets: function (list) {
        state.legal = Array.isArray(list) ? list.slice() : [];
        renderSquares();
        return api;
      },
      setCheck: function (square) {
        state.check = square || null;
        renderSquares();
        return api;
      },
      setArrows: function (list) {
        state.arrows = Array.isArray(list) ? list : [];
        drawArrows();
        return api;
      },
      onMove: function (fn) {
        state.moveCb = typeof fn === "function" ? fn : null;
        return api;
      },
      destroy: function () {
        removeGhost();
        for (var i = 0; i < listeners.length; i++) {
          var entry = listeners[i];
          entry[0].removeEventListener(entry[1], entry[2], entry[3]);
        }
        listeners = [];
        if (root.parentNode) root.parentNode.removeChild(root);
      }
    };

    for (var rank = 1; rank <= 8; rank++) {
      for (var file = 0; file < 8; file++) {
        var square = FILES.charAt(file) + rank;
        var node = document.createElement("div");
        node.className = "tmm-sq " + squareShade(square);
        node.dataset.square = square;
        node.setAttribute("role", "gridcell");
        node.setAttribute("aria-label", square);
        squares[square] = node;
        grid.appendChild(node);
      }
    }
    grid.setAttribute("role", "grid");

    on(root, "pointerdown", pointerDown);
    on(root, "pointermove", pointerMove);
    on(root, "pointerup", pointerUp);
    on(root, "pointercancel", pointerUp);

    layout();
    api.setPosition(opts.fen || "8/8/8/8/8/8/8/8");
    if (opts.lastMove) api.setLastMove(opts.lastMove);
    if (opts.check) api.setCheck(opts.check);
    if (opts.arrows) api.setArrows(opts.arrows);
    api.setInteractive(state.interactive);
    host.appendChild(root);

    return api;
  }

  window.TMM_BOARD = {
    create: create,
    parseFen: parseFen
  };
})();
