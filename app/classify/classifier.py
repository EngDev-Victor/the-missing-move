"""Classificador puro: recebe avaliacoes + tabuleiros, devolve um evento.

Nenhuma chamada de engine aqui. Isso permite re-treinar a taxonomia sem
reanalisar partida nenhuma.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import chess

from app.classify.taxonomy import PRECEDENCE
from app.engine.eval_utils import severity, wp_loss
from app.features.see import fork_targets, material_threats, see_capture


@dataclass
class ClassifiedMove:
    ply: int
    move_number: int
    phase: str
    tags: list[str] = field(default_factory=list)
    severity: str = "ok"
    wp_loss: float = 0.0
    cp_loss: int = 0
    confidence: float = 0.8
    evidence: dict = field(default_factory=dict)
    motif: str = ""

    @property
    def primary_tag(self) -> str:
        for tag in PRECEDENCE:
            if tag in self.tags:
                return tag
        return "other"


def _pawn_weakness(board: chess.Board, color: chess.Color) -> tuple[int, int]:
    files = [chess.square_file(sq) for sq in board.pieces(chess.PAWN, color)]
    unique = set(files)
    doubled = len(files) - len(unique)
    isolated = sum(
        1 for f in unique if (f - 1) not in unique and (f + 1) not in unique
    )
    return doubled, isolated


def classify_move(
    *,
    ply: int,
    move_number: int,
    mover: chess.Color,
    board_before: chess.Board,
    move: chess.Move,
    board_after: chess.Board,
    cp_best_white: int,
    cp_played_white: int,
    mate_best_white: int | None,
    pv_after: list[chess.Move],
    phase: str,
    clock_seconds: float | None,
) -> ClassifiedMove | None:
    loss = wp_loss(cp_best_white, cp_played_white, mover)
    level = severity(loss)
    if level == "ok":
        return None

    tags: list[str] = []
    evidence: dict = {"rule_version": "1.0.0"}
    confidence = 0.6
    motif = ""

    # 1. Mate perdido
    mate_for_mover: int | None = None
    if mate_best_white is not None:
        mate_for_mover = mate_best_white if mover == chess.WHITE else -mate_best_white
    if mate_for_mover is not None and mate_for_mover > 0:
        if not board_after.is_checkmate():
            tags.append("missed_mate")
            evidence["mate_in"] = mate_for_mover
            confidence = 0.95

    # 2. Material deixado em prise
    threats = material_threats(board_after, mover)
    if threats:
        worst = threats[0]
        tag = "hanging_piece" if worst["hanging"] else "loose_piece"
        tags.append(tag)
        evidence["threats"] = threats[:3]
        if pv_after:
            captured = {threat["square"] for threat in threats}
            pv_hits = chess.square_name(pv_after[0].to_square) in captured
            evidence["pv_confirms"] = pv_hits
            try:
                evidence["pv"] = board_after.variation_san(pv_after[:4])
            except Exception:
                evidence["pv"] = " ".join(getattr(m, "uci", lambda: str(m))() for m in pv_after[:4] if m is not None)
            if pv_hits:
                confidence = 0.92
        if worst["gain"] >= 200:
            confidence = max(confidence, 0.88)

    # 3. Garfo permitido (a resposta do engine cria o garfo)
    if pv_after:
        reply = pv_after[0] if pv_after else None
        after_reply = None
        targets = []
        if reply is not None and reply in board_after.legal_moves:
            try:
                after_reply = board_after.copy(stack=False)
                after_reply.push(reply)
                targets = fork_targets(after_reply, reply.to_square, board_after.turn)
            except Exception:
                targets = []
                after_reply = None
        if len(targets) >= 2 and loss >= 0.10:
            tags.append("fork_allowed")
            attacker = board_after.piece_at(reply.from_square)
            details: list[dict] = []
            for target_name in targets:
                target_square = chess.parse_square(target_name)
                victim = after_reply.piece_at(target_square) if after_reply is not None else None
                details.append(
                    {
                        "square": target_name,
                        "piece": victim.symbol().upper() if victim else "?",
                        "type": (
                            victim.symbol().upper() if victim else "?"
                        ),
                    }
                )
            try:
                reply_san = board_after.san(reply)
            except Exception:
                reply_san = reply.uci()
            fork = {
                "by": reply.uci(),
                "san": reply_san,
                "from": chess.square_name(reply.from_square),
                "to": chess.square_name(reply.to_square),
                "targets": targets,
                "details": details,
                "attacker": attacker.symbol().upper() if attacker else "?",
            }
            if attacker is not None and attacker.piece_type == chess.KNIGHT:
                types = {item["type"] for item in details}
                fork["knight"] = True
                fork["king_rook"] = "K" in types and "R" in types
                fork["king_queen"] = "K" in types and "Q" in types
                if fork["king_rook"]:
                    motif = "knight_fork_king_rook"
                elif fork["king_queen"]:
                    motif = "knight_fork_king_queen"
                else:
                    motif = "knight_fork"
            evidence["fork"] = fork
            confidence = max(confidence, 0.85)

    # 4. Troca ruim
    if board_before.is_capture(move):
        net = see_capture(board_before, move)
        if net <= -100:
            tags.append("bad_trade")
            evidence["see"] = net
            confidence = max(confidence, 0.8)

    # 5. Estrutura de peoes
    doubled_before, isolated_before = _pawn_weakness(board_before, mover)
    doubled_after, isolated_after = _pawn_weakness(board_after, mover)
    delta_doubled = doubled_after - doubled_before
    delta_isolated = isolated_after - isolated_before
    if delta_doubled + delta_isolated > 0 and loss >= 0.05:
        tags.append("pawn_weakness")
        evidence["pawn_delta"] = {"doubled": delta_doubled, "isolated": delta_isolated}

    if not tags:
        tags.append("other")

    # 6. Apuro e modificador, nunca tag primaria
    if clock_seconds is not None:
        evidence["clock"] = clock_seconds
        if clock_seconds <= 30 and level in ("mistake", "blunder"):
            tags.append("time_pressure")
            evidence["under_pressure"] = True

    return ClassifiedMove(
        ply=ply,
        move_number=move_number,
        phase=phase,
        tags=sorted(set(tags)),
        severity=level,
        wp_loss=round(loss, 4),
        cp_loss=abs(cp_best_white - cp_played_white),
        confidence=confidence,
        evidence=evidence,
        motif=motif,
    )
