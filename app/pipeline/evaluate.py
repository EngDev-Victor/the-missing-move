from __future__ import annotations

import io
from collections import Counter

import chess
import chess.pgn

from app.classify.classifier import classify_move
from app.engine.eval_utils import phase_of, wp_for, wp_loss


def parse_games(pgn_text: str):
    stream = io.StringIO(pgn_text)
    while True:
        game = chess.pgn.read_game(stream)
        if game is None:
            return
        yield game


def pick_player(games) -> str:
    counter: Counter[str] = Counter()
    for game in games:
        for key in ("White", "Black"):
            name = (game.headers.get(key) or "").strip()
            if name and name != "?":
                counter[name] += 1
    if not counter:
        return "?"
    return counter.most_common(1)[0][0]


def player_color_of(game: chess.pgn.Game, player: str) -> chess.Color | None:
    target = player.strip().lower()
    if (game.headers.get("White", "") or "").strip().lower() == target:
        return chess.WHITE
    if (game.headers.get("Black", "") or "").strip().lower() == target:
        return chess.BLACK
    return None


def _parse_base(time_control: str) -> int | None:
    if not time_control:
        return None
    head = time_control.split("+")[0].strip()
    if not head.isdigit():
        return None
    return int(head)


def _int_or_none(value: str | None) -> int | None:
    if not value:
        return None
    value = value.strip()
    if not value.isdigit():
        return None
    return int(value)


def _opening_name(headers: chess.pgn.Headers) -> str:
    """Nome legivel da abertura a partir dos headers do Chess.com."""
    opening = (headers.get("Opening") or "").strip()
    if opening:
        return opening
    url = (headers.get("ECOUrl") or headers.get("ECOLink") or "").strip()
    if url:
        slug = url.rstrip("/").rsplit("/", 1)[-1]
        slug = slug.replace("-", " ").replace("_", " ").strip()
        if slug:
            return slug.title()
    return (headers.get("ECO") or "").strip()


def _time_class_from_seconds(base: int | None) -> str:
    if not base:
        return ""
    if base <= 180:
        return "bullet"
    if base <= 600:
        return "blitz"
    if base <= 1800:
        return "rapid"
    return "classical"


def _move_label(board: chess.Board, move: chess.Move | None) -> tuple[str, str]:
    """Devolve (uci, san) de um lance, tolerando lances ausentes/ilegais."""
    if move is None:
        return "", ""
    try:
        return move.uci(), board.san(move)
    except Exception:
        return move.uci(), ""


def _pv_san(board: chess.Board, pv: list[chess.Move], limit: int = 6) -> str:
    if not pv:
        return ""
    try:
        return board.variation_san(pv[:limit])
    except Exception:
        return " ".join(move.uci() for move in pv[:limit])


def evaluate_game(
    game: chess.pgn.Game, engine, player_color: chess.Color
) -> dict:
    board = game.board()
    headers = game.headers
    white = headers.get("White", "?")
    black = headers.get("Black", "?")
    opponent = black if player_color == chess.WHITE else white

    time_control = headers.get("TimeControl", "")
    base = _parse_base(time_control)
    result_pgn = headers.get("Result", "*")
    termination = headers.get("Termination", "")
    term_lower = termination.lower()

    if result_pgn == "1-0":
        player_result = "win" if player_color == chess.WHITE else "loss"
    elif result_pgn == "0-1":
        player_result = "win" if player_color == chess.BLACK else "loss"
    elif result_pgn == "1/2-1/2":
        player_result = "draw"
    else:
        player_result = "unknown"

    flagged = ("on time" in term_lower) and player_result == "loss"
    won_on_time = ("on time" in term_lower) and player_result == "win"

    clocks: dict[chess.Color, float | None] = {
        chess.WHITE: float(base) if base else None,
        chess.BLACK: float(base) if base else None,
    }

    rows: list[dict] = []
    events: list[dict] = []
    peak_wp = 0.0
    last_wp = 0.0
    total_loss = 0.0
    player_moves = 0

    info_before = engine.eval_position(board)

    for node in game.mainline():
        move = node.move
        if move is None:
            break

        mover = board.turn
        is_player = mover == player_color

        board_after = board.copy(stack=False)
        board_after.push(move)
        info_after = engine.eval_position(board_after)

        clock = node.clock()
        spent: float | None = None
        before_clock = clocks.get(mover)
        if clock is not None and before_clock is not None:
            spent = round(max(0.0, before_clock - clock), 2)

        phase = phase_of(board)
        try:
            san = board.san(move)
        except Exception:
            san = move.uci()
        loss = wp_loss(info_before.cp_white, info_after.cp_white, mover)
        best_move = info_before.best_move or (info_before.pv[0] if info_before.pv else None)
        best_uci, best_san = _move_label(board, best_move)
        pv_san = _pv_san(board, info_before.pv)

        row = {
            "ply": board.ply() + 1,
            "move_number": board.fullmove_number,
            "mover": "w" if mover == chess.WHITE else "b",
            "is_player": is_player,
            "uci": move.uci(),
            "san": san,
            "fen_before": board.fen(),
            "fen_after": board_after.fen(),
            "cp_best": info_before.cp_white,
            "cp_played": info_after.cp_white,
            "mate_best": info_before.mate_white,
            "wp_loss": round(loss, 4),
            "phase": phase,
            "clock_seconds": clock,
            "time_spent": spent,
            "is_premove": bool(spent is not None and spent < 0.2),
            "best_uci": best_uci,
            "best_san": best_san,
            "pv_best": " ".join(m.uci() for m in info_before.pv[:6]),
            "pv_san": pv_san,
        }
        rows.append(row)

        if is_player:
            player_moves += 1
            total_loss += loss
            current_wp = wp_for(info_after.cp_white, player_color)
            peak_wp = max(peak_wp, current_wp)
            last_wp = current_wp

            try:
                classified = classify_move(
                    ply=row["ply"],
                    move_number=row["move_number"],
                    mover=mover,
                    board_before=board,
                    move=move,
                    board_after=board_after,
                    cp_best_white=info_before.cp_white,
                    cp_played_white=info_after.cp_white,
                    mate_best_white=info_before.mate_white,
                    pv_after=info_after.pv,
                    phase=phase,
                    clock_seconds=clock,
                )
            except Exception:
                classified = None
            if classified is not None:
                events.append(
                    {
                        "ply": row["ply"],
                        "move_number": row["move_number"],
                        "phase": classified.phase,
                        "primary_tag": classified.primary_tag,
                        "tags": classified.tags,
                        "motif": classified.motif,
                        "severity": classified.severity,
                        "wp_loss": classified.wp_loss,
                        "cp_loss": classified.cp_loss,
                        "confidence": classified.confidence,
                        "evidence": classified.evidence,
                        "clock_seconds": clock,
                        "san": san,
                        "uci": move.uci(),
                        "fen_before": row["fen_before"],
                        "fen_after": row["fen_after"],
                        "cp_best": row["cp_best"],
                        "cp_played": row["cp_played"],
                        "mate_best": row["mate_best"],
                        "best_uci": row["best_uci"],
                        "best_san": row["best_san"],
                        "pv_san": row["pv_san"],
                        "url": headers.get("Link", ""),
                        "opponent": opponent,
                        "result": player_result,
                        "date": headers.get("UTCDate") or headers.get("Date", ""),
                        "opening": _opening_name(headers),
                    }
                )

        board = board_after
        info_before = info_after
        if clock is not None:
            clocks[mover] = clock

    acpl = (total_loss / player_moves) if player_moves else 0.0
    opening = _opening_name(headers)
    time_class = _time_class_from_seconds(base)

    return {
        "player_color": "white" if player_color == chess.WHITE else "black",
        "opponent": opponent,
        "result": player_result,
        "termination": termination,
        "flagged": flagged,
        "won_on_time": won_on_time,
        "date": headers.get("UTCDate") or headers.get("Date", ""),
        "url": headers.get("Link", ""),
        "time_control": time_control,
        "time_class": time_class,
        "base_seconds": base,
        "opening": opening,
        "eco": (headers.get("ECO") or "").strip(),
        "rating": _int_or_none(
            headers.get("WhiteElo" if player_color == chess.WHITE else "BlackElo")
        ),
        "opp_rating": _int_or_none(
            headers.get("BlackElo" if player_color == chess.WHITE else "WhiteElo")
        ),
        "acpl_wp": round(acpl, 4),
        "peak_wp": round(peak_wp, 4),
        "last_wp": round(last_wp, 4),
        "rows": rows,
        "events": events,
        "ply_count": len(rows),
    }
