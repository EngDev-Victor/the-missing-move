"""Taxonomia de erros. Versione sempre que mudar uma regra."""
from __future__ import annotations

VERSION = "1.0.0"

PRECEDENCE = [
    "missed_mate",
    "hanging_piece",
    "loose_piece",
    "fork_allowed",
    "bad_trade",
    "pawn_weakness",
    "other",
]

# Quanto do custo de cada categoria um jogador realisticamente recupera
# com treino deliberado. Sao SUPOSICOES declaradas, nao fisica.
RECOVERY = {
    "hanging_piece": 0.80,
    "loose_piece": 0.75,
    "fork_allowed": 0.65,
    "missed_mate": 0.45,
    "bad_trade": 0.65,
    "pawn_weakness": 0.40,
    "time_pressure": 0.55,
    "other": 0.35,
}

HUMAN_LABEL = {
    "hanging_piece": "peça pendurada",
    "loose_piece": "peça indefesa",
    "fork_allowed": "garfo permitido",
    "missed_mate": "mate perdido",
    "bad_trade": "troca ruim",
    "pawn_weakness": "estrutura de peões",
    "time_pressure": "erro no apuro",
    "other": "outros",
}

SEVERITY_LABEL = {
    "blunder": "erro grave",
    "mistake": "erro",
    "inaccuracy": "imprecisão",
    "ok": "ok",
}
