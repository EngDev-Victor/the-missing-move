"""Matematica de avaliacao. Pura: sem engine, sem banco, sem I/O."""
from __future__ import annotations

import math

import chess
import chess.engine

# Curva lichess de win probability: 100 / (1 + e^(-k * cp))
WINPROB_K = 0.00368208
CP_CLAMP = 1000
MATE_CP = 10_000

BLUNDER = 0.20
MISTAKE = 0.10
INACCURACY = 0.05


def score_to_cp(score: chess.engine.PovScore, pov: chess.Color = chess.WHITE) -> int:
    """Converte PovScore (inclusive mate) em centipawns, do ponto de vista fixo."""
    side = score.pov(pov)
    mate = side.mate()
    if mate is not None:
        sign = 1 if mate > 0 else -1
        return sign * (MATE_CP - min(abs(mate), 100) * 10)
    raw = side.score()
    if raw is None:
        return 0
    return max(-MATE_CP, min(MATE_CP, raw))


def win_prob(cp: int) -> float:
    """0..1. Simetrica em 0.5. Clamp evita que posicoes mortas dominem."""
    cp = max(-CP_CLAMP, min(CP_CLAMP, cp))
    return 1.0 / (1.0 + math.exp(-WINPROB_K * cp))


def wp_loss(cp_best_white: int, cp_played_white: int, mover: chess.Color) -> float:
    """Perda de win-probability do ponto de vista de quem jogou."""
    if mover == chess.WHITE:
        return max(0.0, win_prob(cp_best_white) - win_prob(cp_played_white))
    return max(0.0, win_prob(cp_played_white) - win_prob(cp_best_white))


def wp_for(cp_white: int, color: chess.Color) -> float:
    """Win probability do ponto de vista de `color`."""
    base = win_prob(cp_white)
    return base if color == chess.WHITE else 1.0 - base


def severity(loss: float) -> str:
    if loss >= BLUNDER:
        return "blunder"
    if loss >= MISTAKE:
        return "mistake"
    if loss >= INACCURACY:
        return "inaccuracy"
    return "ok"


_NPM = {chess.QUEEN: 9, chess.ROOK: 5, chess.BISHOP: 3, chess.KNIGHT: 3}


def phase_of(board: chess.Board) -> str:
    npm = sum(
        len(board.pieces(pt, color)) * value
        for pt, value in _NPM.items()
        for color in (chess.WHITE, chess.BLACK)
    )
    if npm <= 13:
        return "final"
    if board.fullmove_number <= 12 and npm >= 40:
        return "abertura"
    return "meio-jogo"
