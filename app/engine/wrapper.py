"""Wrapper do Stockfish + engine falso para self-test."""
from __future__ import annotations

import chess
import chess.engine

from app.engine.eval_utils import score_to_cp


class EngineResult:
    __slots__ = ("cp_white", "mate_white", "best_move", "pv")

    def __init__(
        self,
        cp_white: int,
        mate_white: int | None,
        best_move: chess.Move | None,
        pv: list[chess.Move],
    ) -> None:
        self.cp_white = cp_white
        self.mate_white = mate_white
        self.best_move = best_move
        self.pv = pv


class Engine:
    """Um por processo. SimpleEngine nao e thread-safe."""

    def __init__(
        self,
        path: str,
        depth: int = 12,
        threads: int = 1,
        hash_mb: int = 256,
    ) -> None:
        self.depth = depth
        self._engine = chess.engine.SimpleEngine.popen_uci(path)
        self._engine.configure({"Threads": threads, "Hash": hash_mb})
        info = self._engine.id or {}
        name = str(info.get("name", "Stockfish"))
        self.version = name.split()[-1] if name.split() else "unknown"
        self._cache: dict[str, EngineResult] = {}

    def eval_position(self, board: chess.Board) -> EngineResult:
        key = board.fen()
        cached = self._cache.get(key)
        if cached is not None:
            return cached

        info = self._engine.analyse(board, chess.engine.Limit(depth=self.depth))
        score = info.get("score")
        pv = list(info.get("pv") or [])
        if score is None:
            cp_white = 0
            mate_white = None
        else:
            cp_white = score_to_cp(score, chess.WHITE)
            mate_white = score.pov(chess.WHITE).mate()
        result = EngineResult(
            cp_white=cp_white,
            mate_white=mate_white,
            best_move=pv[0] if pv else None,
            pv=pv,
        )
        if len(self._cache) > 200_000:
            self._cache.clear()
        self._cache[key] = result
        return result

    def close(self) -> None:
        try:
            self._engine.quit()
        except Exception:
            pass


class ScriptedEngine:
    """Engine de teste: avaliacao fixa por FEN. Nao chama Stockfish."""

    version = "scripted"

    def __init__(self, table: dict[str, tuple[int, int | None]]) -> None:
        self._table = table

    def eval_position(self, board: chess.Board) -> EngineResult:
        cp, mate = self._table.get(board.fen(), (0, None))
        return EngineResult(cp_white=cp, mate_white=mate, best_move=None, pv=[])

    def close(self) -> None:
        pass


class FakeEngine:
    """Avalia so por material. Serve para testar o pipeline sem Stockfish."""

    version = "fake"

    def __init__(self, depth: int = 12) -> None:
        self.depth = depth
        self._cache: dict[str, EngineResult] = {}

    def eval_position(self, board: chess.Board) -> EngineResult:
        key = board.fen()
        cached = self._cache.get(key)
        if cached is not None:
            return cached

        values = {
            chess.PAWN: 100,
            chess.KNIGHT: 320,
            chess.BISHOP: 330,
            chess.ROOK: 500,
            chess.QUEEN: 900,
            chess.KING: 0,
        }
        cp = 0
        for piece in board.piece_map().values():
            value = values[piece.piece_type]
            cp += value if piece.color == chess.WHITE else -value

        result = EngineResult(cp_white=cp, mate_white=None, best_move=None, pv=[])
        self._cache[key] = result
        return result

    def close(self) -> None:
        pass
