"""Fila de analise com Stockfish, rodando em segundo plano no proprio app."""
from __future__ import annotations

import json
import threading
import time
from pathlib import Path
from typing import Any

from app.core.config import settings
from app.engine.wrapper import Engine
from app.pipeline.evaluate import evaluate_game, parse_games, player_color_of
from app.server import db

ENGINE_ERROR = (
    "Stockfish não encontrado. Feche o app, rode ABRIR.bat de novo para baixar "
    "o engine, ou salve o executável em data\\stockfish\\stockfish.exe."
)


class EngineUnavailable(Exception):
    pass


_engine: Engine | None = None
_engine_label = ""
_engine_lock = threading.Lock()


def engine_status() -> dict[str, Any]:
    path = Path(settings.stockfish_path)
    return {
        "available": path.exists(),
        "path": str(path),
        "label": _engine_label or db.get_meta("engine_label", ""),
        "depth": int(db.get_settings().get("depth") or settings.depth),
    }


def ensure_engine() -> Engine:
    global _engine, _engine_label
    with _engine_lock:
        if _engine is not None:
            return _engine
        path = Path(settings.stockfish_path)
        if not path.exists():
            db.set_meta("engine_status", "missing")
            raise EngineUnavailable(ENGINE_ERROR)
        config = db.get_settings()
        try:
            _engine = Engine(
                str(path),
                depth=int(config["depth"]),
                threads=int(config["threads"]),
                hash_mb=int(config["hash_mb"]),
            )
        except Exception as exc:  # noqa: BLE001
            db.set_meta("engine_status", "error")
            db.set_meta("engine_message", str(exc)[:500])
            raise EngineUnavailable(f"Não consegui iniciar o Stockfish: {exc}") from exc
        _engine_label = f"Stockfish {_engine.version}"
        db.set_meta("engine_status", "ok")
        db.set_meta("engine_label", _engine_label)
        db.set_meta("engine_depth", int(config["depth"]))
        return _engine


def reset_engine() -> None:
    global _engine, _engine_label
    with _engine_lock:
        if _engine is not None:
            _engine.close()
        _engine = None
        _engine_label = ""


def _store_result(
    game_id: int,
    result: dict[str, Any],
    *,
    engine_label: str,
) -> dict[str, int]:
    events = result.get("events") or []
    rows = result.get("rows") or []
    now = db.now_iso()
    drills = 0

    with db.db() as conn:
        conn.execute("DELETE FROM drills WHERE game_id=?", (game_id,))
        conn.execute("DELETE FROM events WHERE game_id=?", (game_id,))
        conn.execute("DELETE FROM moves WHERE game_id=?", (game_id,))

        for row in rows:
            conn.execute(
                """
                INSERT OR REPLACE INTO moves(
                    game_id, ply, move_number, mover, is_player, uci, san,
                    fen_before, fen_after, cp_best, cp_played, mate_best,
                    wp_loss, phase, clock, time_spent, is_premove, best_uci,
                    best_san, pv_san
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    game_id,
                    row.get("ply"),
                    row.get("move_number"),
                    row.get("mover"),
                    1 if row.get("is_player") else 0,
                    row.get("uci"),
                    row.get("san"),
                    row.get("fen_before"),
                    row.get("fen_after"),
                    row.get("cp_best"),
                    row.get("cp_played"),
                    row.get("mate_best"),
                    row.get("wp_loss") or 0.0,
                    row.get("phase"),
                    row.get("clock_seconds"),
                    row.get("time_spent"),
                    1 if row.get("is_premove") else 0,
                    row.get("best_uci"),
                    row.get("best_san"),
                    row.get("pv_san"),
                ),
            )

        for event in events:
            cursor = conn.execute(
                """
                INSERT OR REPLACE INTO events(
                    game_id, ply, move_number, phase, primary_tag, tags, motif,
                    severity, wp_loss, cp_loss, confidence, evidence, san, uci,
                    fen_before, fen_after, cp_best, cp_played, mate_best,
                    best_uci, best_san, pv_san, clock, opponent, result, date
                ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,
                (
                    game_id,
                    event.get("ply"),
                    event.get("move_number"),
                    event.get("phase"),
                    event.get("primary_tag") or "other",
                    json.dumps(event.get("tags") or [], ensure_ascii=False),
                    event.get("motif") or "",
                    event.get("severity") or "mistake",
                    event.get("wp_loss") or 0.0,
                    event.get("cp_loss") or 0,
                    event.get("confidence") or 0.0,
                    json.dumps(
                        event.get("evidence") or {},
                        ensure_ascii=False,
                        default=str,
                    ),
                    event.get("san"),
                    event.get("uci"),
                    event.get("fen_before"),
                    event.get("fen_after"),
                    event.get("cp_best"),
                    event.get("cp_played"),
                    event.get("mate_best"),
                    event.get("best_uci"),
                    event.get("best_san"),
                    event.get("pv_san"),
                    event.get("clock_seconds"),
                    event.get("opponent"),
                    event.get("result"),
                    event.get("date"),
                ),
            )
            event_id = cursor.lastrowid
            if (
                event_id
                and event.get("severity") in ("blunder", "mistake")
                and event.get("best_uci")
                and event.get("fen_before")
            ):
                conn.execute(
                    """
                    INSERT OR IGNORE INTO drills(
                        event_id, game_id, fen, solution_uci, solution_san,
                        tag, motif, severity, due_at, created_at
                    ) VALUES(?,?,?,?,?,?,?,?,?,?)
                    """,
                    (
                        event_id,
                        game_id,
                        event.get("fen_before"),
                        event.get("best_uci"),
                        event.get("best_san"),
                        event.get("primary_tag"),
                        event.get("motif") or "",
                        event.get("severity"),
                        now,
                        now,
                    ),
                )
                drills += 1

        conn.execute(
            """
            UPDATE games SET
                status='done', error=NULL, acpl_wp=?, peak_wp=?, last_wp=?,
                player_moves=?, flagged=?, won_on_time=?,
                opening=COALESCE(NULLIF(opening,''), ?),
                time_class=COALESCE(NULLIF(time_class,''), ?),
                termination=COALESCE(NULLIF(termination,''), ?),
                analyzed_at=?
            WHERE id=?
            """,
            (
                result.get("acpl_wp") or 0.0,
                result.get("peak_wp") or 0.0,
                result.get("last_wp") or 0.0,
                result.get("player_moves") or len(rows),
                1 if result.get("flagged") else 0,
                1 if result.get("won_on_time") else 0,
                result.get("opening") or "",
                result.get("time_class") or "",
                result.get("termination") or "",
                now,
                game_id,
            ),
        )

    generation = int(db.get_meta("analysis_generation", 0) or 0) + 1
    db.set_meta("analysis_generation", generation)
    db.set_meta("analysis_last", now)
    db.set_meta("engine_label", engine_label)

    return {"moves": len(rows), "events": len(events), "drills": drills}


def analyze_game(game_id: int, engine: Engine | None = None) -> dict[str, Any]:
    """Analisa uma partida ja salva. Pode receber um engine de teste."""
    with db.db() as conn:
        row = conn.execute("SELECT * FROM games WHERE id=?", (game_id,)).fetchone()
    if row is None:
        raise ValueError(f"Partida {game_id} não encontrada.")

    game = next(parse_games(row["pgn"]), None)
    if game is None:
        raise ValueError("PGN vazio ou inválido.")

    color = player_color_of(game, row["white"] if row["player_color"] == "white" else row["black"])
    if color is None:
        # Fallback: usa o header/registro.
        color = player_color_of(game, row["white"]) or player_color_of(game, row["black"])
    if color is None:
        raise ValueError("Não consegui identificar o jogador nesta partida.")

    active_engine = engine or ensure_engine()
    label = getattr(active_engine, "version", "engine")
    result = evaluate_game(game, active_engine, color)
    result["player_moves"] = sum(1 for item in result["rows"] if item.get("is_player"))
    stats = _store_result(game_id, result, engine_label=label)
    return {
        "game_id": game_id,
        "engine": label,
        "moves": stats["moves"],
        "events": stats["events"],
        "drills": stats["drills"],
        "acpl_wp": result.get("acpl_wp"),
    }


def mark_error(game_id: int, message: str) -> None:
    with db.db() as conn:
        conn.execute(
            "UPDATE games SET status='error', error=?, analyzed_at=? WHERE id=?",
            (str(message)[:800], db.now_iso(), game_id),
        )


def _claim_next() -> int | None:
    with db.db() as conn:
        row = conn.execute(
            "SELECT id FROM games WHERE status='pending' "
            "ORDER BY COALESCE(end_time,0) DESC, id DESC LIMIT 1"
        ).fetchone()
        if row is None:
            return None
        game_id = int(row["id"])
        conn.execute(
            "UPDATE games SET status='analyzing', error=NULL WHERE id=?",
            (game_id,),
        )
    return game_id


class AnalysisWorker:
    def __init__(self) -> None:
        self._thread: threading.Thread | None = None
        self._stop = threading.Event()

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(
            target=self._loop, name="tmm-analysis", daemon=True
        )
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        reset_engine()

    def _loop(self) -> None:
        while not self._stop.is_set():
            try:
                engine = ensure_engine()
            except EngineUnavailable as exc:
                db.set_meta("engine_message", str(exc))
                self._stop.wait(10)
                continue

            game_id = _claim_next()
            if game_id is None:
                db.set_meta("engine_status", "ok")
                self._stop.wait(2)
                continue

            try:
                stats = analyze_game(game_id, engine=engine)
                db.set_meta(
                    "analysis_message",
                    f"Partida {game_id}: {stats['events']} erro(s) gravado(s).",
                )
            except Exception as exc:  # noqa: BLE001
                mark_error(game_id, f"{type(exc).__name__}: {exc}")
                db.set_meta("analysis_message", f"Partida {game_id} falhou: {exc}")
                # Se o engine morreu, recria na proxima volta.
                if "engine" in str(exc).lower() or "stockfish" in str(exc).lower():
                    reset_engine()


worker = AnalysisWorker()
