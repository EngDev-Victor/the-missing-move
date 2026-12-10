"""Deteccao geometrica: material em prise e garfos."""
from __future__ import annotations

import chess

PIECE_VALUES = {
    chess.PAWN: 100,
    chess.KNIGHT: 320,
    chess.BISHOP: 330,
    chess.ROOK: 500,
    chess.QUEEN: 900,
    chess.KING: 20_000,
}


def exchange_gain(board: chess.Board, square: chess.Square, depth: int = 6) -> int:
    """Quanto o lado a jogar ganha (>= 0) capturando em `square`.

    Permite "parar", por isso nunca retorna negativo.
    """
    if depth <= 0:
        return 0

    best = 0
    for move in board.legal_moves:
        if move.to_square != square or not board.is_capture(move):
            continue
        if board.is_en_passant(move):
            gained = PIECE_VALUES[chess.PAWN]
        else:
            victim = board.piece_at(move.to_square)
            gained = PIECE_VALUES[victim.piece_type] if victim else 0
        child = board.copy(stack=False)
        child.push(move)
        best = max(best, gained - exchange_gain(child, square, depth - 1))
    return max(0, best)


def see_capture(board: chess.Board, move: chess.Move, depth: int = 6) -> int:
    """Valor liquido de uma captura especifica. Pode ser negativo."""
    if board.is_en_passant(move):
        gained = PIECE_VALUES[chess.PAWN]
    else:
        victim = board.piece_at(move.to_square)
        if victim is None:
            return 0
        gained = PIECE_VALUES[victim.piece_type]
    child = board.copy(stack=False)
    child.push(move)
    return gained - exchange_gain(child, move.to_square, depth - 1)


def material_threats(board: chess.Board, color: chess.Color) -> list[dict]:
    """Pecas de `color` que o lado a jogar consegue capturar com lucro."""
    out: list[dict] = []
    for square, piece in board.piece_map().items():
        if piece.color != color or piece.piece_type == chess.KING:
            continue
        if not board.attackers(not color, square):
            continue
        gain = exchange_gain(board, square)
        if gain < 100:
            continue
        defended = bool(board.attackers(color, square))
        out.append(
            {
                "square": chess.square_name(square),
                "piece": piece.symbol().upper(),
                "gain": gain,
                "defended": defended,
                "hanging": gain >= PIECE_VALUES[piece.piece_type] * 0.9,
            }
        )
    out.sort(key=lambda item: -item["gain"])
    return out


def fork_targets(
    board: chess.Board, square: chess.Square, color: chess.Color
) -> list[str]:
    """Pecas inimigas atacadas por uma peca em `square` que valham >= cavalo."""
    piece = board.piece_at(square)
    if piece is None or piece.color != color:
        return []
    targets: list[str] = []
    for attacked in board.attacks(square):
        victim = board.piece_at(attacked)
        if victim is None or victim.color == color:
            continue
        if PIECE_VALUES[victim.piece_type] < PIECE_VALUES[chess.BISHOP]:
            continue
        # Rei nao conta como "defendido": o xeque obriga o rei a sair e a
        # outra peca cai. Defensores so importam para pecas capturaveis.
        if victim.piece_type == chess.KING or not board.attackers(
            victim.color, attacked
        ):
            targets.append(chess.square_name(attacked))
    return targets
