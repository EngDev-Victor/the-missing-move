"""Banco local (SQLite) do app.

Sem ORM de proposito: o app roda no PC do jogador e um arquivo SQLite
resolve tudo. Cada funcao abre uma conexao curta, o que tambem torna o
worker de analise seguro em relacao ao servidor web.
"""
from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator

from app.core.config import settings

APP_VERSION = "0.4.0"
DB_PATH = settings.data / "app.db"

SCHEMA = """
CREATE TABLE IF NOT EXISTS profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    username TEXT NOT NULL,
    platform TEXT NOT NULL DEFAULT 'chesscom',
    display_name TEXT,
    avatar TEXT,
    country TEXT,
    joined INTEGER,
    followers INTEGER,
    rating_bullet INTEGER,
    rating_blitz INTEGER,
    rating_rapid INTEGER,
    rating_daily INTEGER,
    url TEXT,
    connected_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS games (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_key TEXT NOT NULL UNIQUE,
    url TEXT,
    platform TEXT NOT NULL DEFAULT 'chesscom',
    white TEXT,
    black TEXT,
    white_rating INTEGER,
    black_rating INTEGER,
    player_color TEXT,
    opponent TEXT,
    player_rating INTEGER,
    opponent_rating INTEGER,
    result TEXT,
    termination TEXT,
    time_class TEXT,
    time_control TEXT,
    base_seconds INTEGER,
    rated INTEGER NOT NULL DEFAULT 0,
    date TEXT,
    end_time INTEGER NOT NULL DEFAULT 0,
    opening TEXT,
    eco TEXT,
    pgn TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    error TEXT,
    acpl_wp REAL,
    peak_wp REAL,
    last_wp REAL,
    player_moves INTEGER NOT NULL DEFAULT 0,
    flagged INTEGER NOT NULL DEFAULT 0,
    won_on_time INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    analyzed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_games_status ON games(status);
CREATE INDEX IF NOT EXISTS idx_games_end ON games(end_time DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_games_opening ON games(opening);

CREATE TABLE IF NOT EXISTS moves (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    ply INTEGER NOT NULL,
    move_number INTEGER,
    mover TEXT,
    is_player INTEGER NOT NULL DEFAULT 0,
    uci TEXT,
    san TEXT,
    fen_before TEXT,
    fen_after TEXT,
    cp_best INTEGER,
    cp_played INTEGER,
    mate_best INTEGER,
    wp_loss REAL NOT NULL DEFAULT 0,
    phase TEXT,
    clock REAL,
    time_spent REAL,
    is_premove INTEGER NOT NULL DEFAULT 0,
    best_uci TEXT,
    best_san TEXT,
    pv_san TEXT,
    UNIQUE(game_id, ply)
);

CREATE INDEX IF NOT EXISTS idx_moves_game ON moves(game_id, ply);

CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    ply INTEGER NOT NULL,
    move_number INTEGER,
    phase TEXT,
    primary_tag TEXT NOT NULL,
    tags TEXT NOT NULL,
    motif TEXT,
    severity TEXT NOT NULL,
    wp_loss REAL NOT NULL DEFAULT 0,
    cp_loss INTEGER NOT NULL DEFAULT 0,
    confidence REAL NOT NULL DEFAULT 0,
    evidence TEXT,
    san TEXT,
    uci TEXT,
    fen_before TEXT,
    fen_after TEXT,
    cp_best INTEGER,
    cp_played INTEGER,
    mate_best INTEGER,
    best_uci TEXT,
    best_san TEXT,
    pv_san TEXT,
    clock REAL,
    opponent TEXT,
    result TEXT,
    date TEXT,
    UNIQUE(game_id, ply)
);

CREATE INDEX IF NOT EXISTS idx_events_game ON events(game_id, ply);
CREATE INDEX IF NOT EXISTS idx_events_tag ON events(primary_tag);
CREATE INDEX IF NOT EXISTS idx_events_motif ON events(motif);

CREATE TABLE IF NOT EXISTS drills (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id INTEGER NOT NULL UNIQUE REFERENCES events(id) ON DELETE CASCADE,
    game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    fen TEXT NOT NULL,
    solution_uci TEXT NOT NULL,
    solution_san TEXT,
    tag TEXT,
    motif TEXT,
    severity TEXT,
    due_at TEXT NOT NULL,
    streak INTEGER NOT NULL DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 0,
    correct INTEGER NOT NULL DEFAULT 0,
    last_seen TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_drills_due ON drills(due_at);
CREATE INDEX IF NOT EXISTS idx_drills_tag ON drills(tag);
CREATE INDEX IF NOT EXISTS idx_drills_motif ON drills(motif);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"""

DEFAULT_SETTINGS: dict[str, Any] = {
    "auto_sync": True,
    "time_classes": ["bullet"],
    "max_games": 300,
    "depth": settings.depth,
    "threads": settings.threads,
    "hash_mb": settings.hash_mb,
}

SETTING_LIMITS = {
    "max_games": (1, 5000),
    "depth": (4, 22),
    "threads": (1, 32),
    "hash_mb": (16, 4096),
}


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def period_bounds(period: str | None = None) -> dict[str, Any]:
    """Resolve um filtro de período para uso em consultas/listagens.

    Períodos suportados:
      - last: última partida (importada/analisada)
      - month: mês atual
      - 30d: últimos 30 dias
      - 3m (padrão): últimos 3 meses
      - 6m / 12m
      - all: todo o período
    """
    p = str(period or "3m").strip().lower()
    now = datetime.now(timezone.utc)
    today = now.date()
    out: dict[str, Any] = {
        "period": "3m",
        "label": "Últimos 3 meses",
        "since_ts": int((now - timedelta(days=91)).timestamp()),
        "until_ts": None,
        "last": False,
    }
    if p in ("all", "tudo", "sempre"):
        out.update({"period": "all", "label": "Todo o período", "since_ts": None})
    elif p in ("last", "ultima", "última", "last_game", "latest"):
        out.update({"period": "last", "label": "Última partida", "since_ts": None, "last": True})
    elif p in ("month", "this_month", "mes", "mês", "este_mes"):
        start = datetime(today.year, today.month, 1, tzinfo=timezone.utc)
        out.update({"period": "month", "label": "Este mês", "since_ts": int(start.timestamp())})
    elif p in ("30d", "30", "30days"):
        out.update({"period": "30d", "label": "Últimos 30 dias", "since_ts": int((now - timedelta(days=30)).timestamp())})
    elif p in ("6m", "180d"):
        out.update({"period": "6m", "label": "Últimos 6 meses", "since_ts": int((now - timedelta(days=182)).timestamp())})
    elif p in ("12m", "365d", "1y", "ano"):
        out.update({"period": "12m", "label": "Últimos 12 meses", "since_ts": int((now - timedelta(days=365)).timestamp())})
    elif p in ("3m", "90d", "default"):
        pass
    else:
        # fallback seguro para padrão do produto
        pass
    return out


def latest_game_id(*, done_only: bool = False) -> int | None:
    where = "WHERE status='done'" if done_only else ""
    with db() as conn:
        row = conn.execute(
            f"SELECT id FROM games {where} ORDER BY COALESCE(end_time,0) DESC, id DESC LIMIT 1"
        ).fetchone()
    return int(row["id"]) if row else None


def resolve_period_game_id(period: str | None = None, *, done_only: bool = False) -> dict[str, Any]:
    bounds = period_bounds(period)
    game_id = None
    if bounds["last"]:
        # Prefer latest analyzed game; fall back to latest imported game.
        game_id = latest_game_id(done_only=True)
        if game_id is None:
            game_id = latest_game_id(done_only=False)
        # If caller explicitly asked for done_only context and there is no done game, keep None.
        if done_only and latest_game_id(done_only=True) is None:
            game_id = None
    bounds["game_id"] = game_id
    return bounds


def _json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, default=str)


def _loads(value: str | None, default: Any = None) -> Any:
    if not value:
        return default
    try:
        return json.loads(value)
    except Exception:
        return default


def connect() -> sqlite3.Connection:
    settings.data.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA busy_timeout=5000")
    return conn


@contextmanager
def db() -> Iterator[sqlite3.Connection]:
    conn = connect()
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db() -> None:
    settings.data.mkdir(parents=True, exist_ok=True)
    with db() as conn:
        conn.executescript(SCHEMA)
        conn.execute("PRAGMA user_version = 1")
    # Uma analise interrompida por fechar o app volta para a fila.
    with db() as conn:
        conn.execute("UPDATE games SET status='pending' WHERE status='analyzing'")


# ---------------------------------------------------------------------------
# Configuracoes e metadados
# ---------------------------------------------------------------------------


def get_settings() -> dict[str, Any]:
    with db() as conn:
        rows = conn.execute("SELECT key, value FROM settings").fetchall()
    stored = {row["key"]: _loads(row["value"]) for row in rows}
    result = dict(DEFAULT_SETTINGS)
    result.update({key: value for key, value in stored.items() if value is not None})
    result["depth"] = int(result.get("depth") or settings.depth)
    result["threads"] = int(result.get("threads") or settings.threads)
    result["hash_mb"] = int(result.get("hash_mb") or settings.hash_mb)
    result["max_games"] = int(result.get("max_games") or 300)
    result["auto_sync"] = bool(result.get("auto_sync", True))
    classes = result.get("time_classes") or ["bullet"]
    if isinstance(classes, str):
        classes = [classes]
    result["time_classes"] = [str(item) for item in classes if item]
    return result


def save_settings(patch: dict[str, Any]) -> dict[str, Any]:
    allowed = set(DEFAULT_SETTINGS)
    with db() as conn:
        for key, value in patch.items():
            if key not in allowed:
                continue
            if key in SETTING_LIMITS:
                low, high = SETTING_LIMITS[key]
                try:
                    value = max(low, min(high, int(value)))
                except (TypeError, ValueError):
                    continue
            if key == "time_classes":
                if isinstance(value, str):
                    value = [value]
                value = [
                    item
                    for item in value
                    if item in ("bullet", "blitz", "rapid", "daily", "classical")
                ]
                if not value:
                    value = ["bullet"]
            if key == "auto_sync":
                value = bool(value)
            conn.execute(
                "INSERT INTO settings(key, value) VALUES(?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (key, _json(value)),
            )
    return get_settings()


def get_meta(key: str, default: Any = None) -> Any:
    with db() as conn:
        row = conn.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
    return _loads(row["value"], default) if row else default


def set_meta(key: str, value: Any) -> None:
    with db() as conn:
        conn.execute(
            "INSERT INTO meta(key, value) VALUES(?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (key, _json(value)),
        )


# ---------------------------------------------------------------------------
# Perfil
# ---------------------------------------------------------------------------


def profile() -> dict[str, Any] | None:
    with db() as conn:
        row = conn.execute("SELECT * FROM profile WHERE id=1").fetchone()
    return dict(row) if row else None


def upsert_profile(data: dict[str, Any]) -> dict[str, Any]:
    values = {
        "username": (data.get("username") or "").strip(),
        "platform": data.get("platform") or "chesscom",
        "display_name": data.get("display_name") or data.get("name") or data.get("username"),
        "avatar": data.get("avatar") or "",
        "country": data.get("country") or "",
        "joined": data.get("joined") or 0,
        "followers": data.get("followers") or 0,
        "rating_bullet": data.get("rating_bullet"),
        "rating_blitz": data.get("rating_blitz"),
        "rating_rapid": data.get("rating_rapid"),
        "rating_daily": data.get("rating_daily"),
        "url": data.get("url") or "",
        "connected_at": data.get("connected_at") or now_iso(),
    }
    with db() as conn:
        conn.execute(
            """
            INSERT INTO profile(
                id, username, platform, display_name, avatar, country, joined,
                followers, rating_bullet, rating_blitz, rating_rapid,
                rating_daily, url, connected_at
            ) VALUES(1, :username, :platform, :display_name, :avatar, :country,
                     :joined, :followers, :rating_bullet, :rating_blitz,
                     :rating_rapid, :rating_daily, :url, :connected_at)
            ON CONFLICT(id) DO UPDATE SET
                username=excluded.username,
                platform=excluded.platform,
                display_name=excluded.display_name,
                avatar=excluded.avatar,
                country=excluded.country,
                joined=excluded.joined,
                followers=excluded.followers,
                rating_bullet=COALESCE(excluded.rating_bullet, profile.rating_bullet),
                rating_blitz=COALESCE(excluded.rating_blitz, profile.rating_blitz),
                rating_rapid=COALESCE(excluded.rating_rapid, profile.rating_rapid),
                rating_daily=COALESCE(excluded.rating_daily, profile.rating_daily),
                url=excluded.url,
                connected_at=excluded.connected_at
            """,
            values,
        )
    return profile() or values


def delete_profile() -> None:
    with db() as conn:
        conn.execute("DELETE FROM profile WHERE id=1")


# ---------------------------------------------------------------------------
# Contagens e limpeza
# ---------------------------------------------------------------------------


def _period_filter_clause(
    period: str | None = None,
    *,
    alias: str = "g",
    done_only: bool = False,
    date_col: str = "end_time",
) -> tuple[str, list[Any], dict[str, Any]]:
    bounds = resolve_period_game_id(period, done_only=done_only)
    clauses: list[str] = []
    params: list[Any] = []
    if done_only:
        clauses.append(f"{alias}.status='done'")
    if bounds.get("game_id"):
        clauses.append(f"{alias}.id=?")
        params.append(bounds["game_id"])
    else:
        since = bounds.get("since_ts")
        if since is not None:
            clauses.append(f"COALESCE({alias}.{date_col},0) >= ?")
            params.append(int(since))
        until = bounds.get("until_ts")
        if until is not None:
            clauses.append(f"COALESCE({alias}.{date_col},0) <= ?")
            params.append(int(until))
    where = ("WHERE " + " AND ".join(clauses)) if clauses else ""
    return where, params, bounds


def counts(period: str | None = None) -> dict[str, int]:
    where, params, bounds = _period_filter_clause(period, alias="g", done_only=False)
    with db() as conn:
        status_rows = conn.execute(
            f"SELECT status, COUNT(*) AS n FROM games g {where} GROUP BY status",
            params,
        ).fetchall()
        by_status = {row["status"]: row["n"] for row in status_rows}
        game_ids = [
            row["id"]
            for row in conn.execute(
                f"SELECT id FROM games g {where}",
                params,
            ).fetchall()
        ]
        if game_ids:
            placeholders = ",".join("?" for _ in game_ids)
            events = conn.execute(
                f"SELECT COUNT(*) AS n FROM events WHERE game_id IN ({placeholders})",
                game_ids,
            ).fetchone()["n"]
            moves = conn.execute(
                f"SELECT COUNT(*) AS n FROM moves WHERE game_id IN ({placeholders})",
                game_ids,
            ).fetchone()["n"]
            drills = conn.execute(
                f"""
                SELECT COUNT(*) AS n
                FROM drills d
                JOIN games g ON g.id=d.game_id
                {where}
                """,
                params,
            ).fetchone()["n"]
        else:
            events = 0
            moves = 0
            drills = 0
    total = sum(by_status.values())
    return {
        "games": total,
        "done": by_status.get("done", 0),
        "pending": by_status.get("pending", 0),
        "analyzing": by_status.get("analyzing", 0),
        "error": by_status.get("error", 0),
        "events": events,
        "moves": moves,
        "drills": drills,
        "period": bounds.get("period", "3m"),
    }


def clear_analysis() -> None:
    with db() as conn:
        conn.execute("DELETE FROM drills")
        conn.execute("DELETE FROM events")
        conn.execute("DELETE FROM moves")
        conn.execute(
            """
            UPDATE games SET status='pending', error=NULL, acpl_wp=NULL,
                peak_wp=NULL, last_wp=NULL, player_moves=0, analyzed_at=NULL,
                flagged=0, won_on_time=0
            """
        )


def clear_all() -> None:
    with db() as conn:
        conn.execute("DELETE FROM drills")
        conn.execute("DELETE FROM events")
        conn.execute("DELETE FROM moves")
        conn.execute("DELETE FROM games")
        conn.execute("DELETE FROM profile")
        conn.execute("DELETE FROM meta")


def retry_analysis(all_games: bool = False) -> int:
    with db() as conn:
        if all_games:
            cursor = conn.execute(
                "UPDATE games SET status='pending', error=NULL WHERE status IN ('done','error')"
            )
        else:
            cursor = conn.execute(
                "UPDATE games SET status='pending', error=NULL WHERE status='error'"
            )
        return cursor.rowcount


# ---------------------------------------------------------------------------
# Leitura de partidas
# ---------------------------------------------------------------------------


def _row_to_game(row: sqlite3.Row) -> dict[str, Any]:
    game = dict(row)
    game["flagged"] = bool(game.get("flagged"))
    game["won_on_time"] = bool(game.get("won_on_time"))
    game["rated"] = bool(game.get("rated"))
    game["rating"] = game.get("player_rating")
    game["opp_rating"] = game.get("opponent_rating")
    return game


def _row_to_move(row: sqlite3.Row) -> dict[str, Any]:
    move = dict(row)
    move["is_player"] = bool(move.get("is_player"))
    move["is_premove"] = bool(move.get("is_premove"))
    # Compatibilidade: pipeline usa clock_seconds; o banco guarda como clock.
    if "clock_seconds" not in move and "clock" in move:
        move["clock_seconds"] = move.get("clock")
    return move


def _row_to_event(row: sqlite3.Row) -> dict[str, Any]:
    event = dict(row)
    event["tags"] = _loads(event.get("tags"), []) or []
    event["evidence"] = _loads(event.get("evidence"), {}) or {}
    if "clock_seconds" not in event and "clock" in event:
        event["clock_seconds"] = event.get("clock")
    if "url" not in event and event.get("game_url"):
        event["url"] = event.get("game_url")
    return event


def load_results(period: str | None = None) -> list[dict[str, Any]]:
    """Reconstroi os objetos usados pelo relatorio/agregacoes."""
    where, params, _bounds = _period_filter_clause(period, alias="g", done_only=True)
    order = "ORDER BY COALESCE(g.end_time,0), COALESCE(g.date,''), g.id"
    with db() as conn:
        games = [
            _row_to_game(row)
            for row in conn.execute(
                f"SELECT g.* FROM games g {where} {order}",
                params,
            ).fetchall()
        ]
        if not games:
            return []
        ids = [game["id"] for game in games]
        placeholders = ",".join("?" for _ in ids)
        moves_rows = conn.execute(
            f"SELECT * FROM moves WHERE game_id IN ({placeholders}) ORDER BY game_id, ply",
            ids,
        ).fetchall()
        event_rows = conn.execute(
            f"SELECT * FROM events WHERE game_id IN ({placeholders}) ORDER BY game_id, ply",
            ids,
        ).fetchall()

    moves_by_game: dict[int, list[dict]] = {}
    for row in moves_rows:
        moves_by_game.setdefault(row["game_id"], []).append(_row_to_move(row))
    events_by_game: dict[int, list[dict]] = {}
    for row in event_rows:
        events_by_game.setdefault(row["game_id"], []).append(_row_to_event(row))

    results: list[dict[str, Any]] = []
    for game in games:
        rows = moves_by_game.get(game["id"], [])
        events = events_by_game.get(game["id"], [])
        for event in events:
            event["game_id"] = game["id"]
            event["opening"] = game.get("opening")
            event["game_url"] = game.get("url")
            event["game_date"] = game.get("date")
            event["game_result"] = game.get("result")
            event["player_color"] = game.get("player_color")
            event["opponent_rating"] = game.get("opponent_rating")
            event["time_class"] = game.get("time_class")
        results.append(
            {
                "id": game["id"],
                "player_color": game.get("player_color") or "white",
                "opponent": game.get("opponent") or "?",
                "result": game.get("result") or "unknown",
                "termination": game.get("termination") or "",
                "flagged": game["flagged"],
                "won_on_time": game["won_on_time"],
                "date": game.get("date") or "",
                "url": game.get("url") or "",
                "time_control": game.get("time_control") or "",
                "time_class": game.get("time_class") or "",
                "base_seconds": game.get("base_seconds"),
                "opening": game.get("opening") or "",
                "rating": game.get("player_rating"),
                "opp_rating": game.get("opponent_rating"),
                "acpl_wp": game.get("acpl_wp") or 0.0,
                "peak_wp": game.get("peak_wp") or 0.0,
                "last_wp": game.get("last_wp") or 0.0,
                "rows": rows,
                "events": events,
                "ply_count": len(rows),
                "analyzed_at": game.get("analyzed_at"),
            }
        )
    return results


def get_game(game_id: int) -> dict[str, Any] | None:
    with db() as conn:
        row = conn.execute("SELECT * FROM games WHERE id=?", (game_id,)).fetchone()
        if row is None:
            return None
        game = _row_to_game(row)
        moves = [
            _row_to_move(item)
            for item in conn.execute(
                "SELECT * FROM moves WHERE game_id=? ORDER BY ply", (game_id,)
            ).fetchall()
        ]
        events = [
            _row_to_event(item)
            for item in conn.execute(
                "SELECT * FROM events WHERE game_id=? ORDER BY ply", (game_id,)
            ).fetchall()
        ]
    game["moves"] = moves
    game["events"] = events
    return game


def query_games(
    *,
    status: str | None = None,
    result: str | None = None,
    color: str | None = None,
    opening: str | None = None,
    tag: str | None = None,
    period: str | None = None,
    limit: int = 40,
    offset: int = 0,
) -> tuple[list[dict[str, Any]], int, dict[str, Any]]:
    where_parts: list[str] = []
    params: list[Any] = []
    period_where, period_params, bounds = _period_filter_clause(period, alias="g", done_only=False)
    if period_where.startswith("WHERE "):
        where_parts.append(period_where[6:])
        params.extend(period_params)
    if status and status != "all":
        where_parts.append("g.status = ?")
        params.append(status)
    if result and result != "all":
        where_parts.append("g.result = ?")
        params.append(result)
    if color and color in ("white", "black"):
        where_parts.append("g.player_color = ?")
        params.append(color)
    if opening:
        where_parts.append("g.opening LIKE ?")
        params.append(f"%{opening}%")
    if tag:
        where_parts.append(
            "EXISTS (SELECT 1 FROM events e WHERE e.game_id=g.id "
            "AND (e.primary_tag=? OR e.motif=?))"
        )
        params.extend([tag, tag])
    clause = ("WHERE " + " AND ".join(where_parts)) if where_parts else ""
    limit = max(1, min(200, int(limit)))
    offset = max(0, int(offset))

    with db() as conn:
        total = conn.execute(
            f"SELECT COUNT(*) AS n FROM games g {clause}", params
        ).fetchone()["n"]
        rows = conn.execute(
            f"""
            SELECT g.*,
                (SELECT COUNT(*) FROM events e WHERE e.game_id=g.id
                    AND e.severity='blunder') AS blunders,
                (SELECT COUNT(*) FROM events e WHERE e.game_id=g.id
                    AND e.severity='mistake') AS mistakes,
                (SELECT COUNT(*) FROM events e WHERE e.game_id=g.id
                    AND e.severity='inaccuracy') AS inaccuracies
            FROM games g {clause}
            ORDER BY COALESCE(g.end_time,0) DESC, g.id DESC
            LIMIT ? OFFSET ?
            """,
            [*params, limit, offset],
        ).fetchall()
    games = [_row_to_game(row) for row in rows]
    return games, total, bounds


def events_with_games(
    *,
    tag: str | None = None,
    severity: str | None = None,
    phase: str | None = None,
    game_id: int | None = None,
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[dict[str, Any]], int]:
    where = ["g.status='done'"]
    params: list[Any] = []
    if tag:
        where.append("(e.primary_tag=? OR e.motif=?)")
        params.extend([tag, tag])
    if severity and severity != "all":
        where.append("e.severity=?")
        params.append(severity)
    if phase and phase != "all":
        where.append("e.phase=?")
        params.append(phase)
    if game_id:
        where.append("e.game_id=?")
        params.append(game_id)
    clause = " AND ".join(where)
    limit = max(1, min(500, int(limit)))
    offset = max(0, int(offset))
    with db() as conn:
        total = conn.execute(
            f"SELECT COUNT(*) AS n FROM events e JOIN games g ON g.id=e.game_id "
            f"WHERE {clause}",
            params,
        ).fetchone()["n"]
        rows = conn.execute(
            f"""
            SELECT e.*, g.player_color, g.opponent, g.opening, g.url AS game_url,
                   g.date AS game_date, g.result AS game_result,
                   g.player_rating, g.opponent_rating, g.time_class
            FROM events e JOIN games g ON g.id=e.game_id
            WHERE {clause}
            ORDER BY e.wp_loss DESC, e.id DESC
            LIMIT ? OFFSET ?
            """,
            [*params, limit, offset],
        ).fetchall()
    return [_row_to_event(row) for row in rows], total


def recent_games(limit: int = 6) -> list[dict[str, Any]]:
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM games WHERE status='done' "
            "ORDER BY COALESCE(end_time,0) DESC, id DESC LIMIT ?",
            (max(1, min(50, limit)),),
        ).fetchall()
    return [_row_to_game(row) for row in rows]


def progress_points(period: str | None = None) -> list[dict[str, Any]]:
    where, params, _bounds = _period_filter_clause(period, alias="g", done_only=True)
    with db() as conn:
        rows = conn.execute(
            f"""
            SELECT g.id, g.date, g.end_time, g.opponent, g.result, g.player_rating,
                   g.acpl_wp, g.opening, g.player_color
            FROM games g
            {where}
            ORDER BY COALESCE(g.end_time,0), COALESCE(g.date,''), g.id
            """,
            params,
        ).fetchall()
        game_ids = [row["id"] for row in rows]
        by_game: dict[int, dict[str, Any]] = {}
        if game_ids:
            placeholders = ",".join("?" for _ in game_ids)
            event_rows = conn.execute(
                f"""
                SELECT game_id,
                       SUM(CASE WHEN severity='blunder' THEN 1 ELSE 0 END) AS blunders,
                       SUM(CASE WHEN severity='mistake' THEN 1 ELSE 0 END) AS mistakes,
                       COUNT(*) AS errors,
                       SUM(wp_loss) AS cost
                FROM events
                WHERE game_id IN ({placeholders})
                GROUP BY game_id
                """,
                game_ids,
            ).fetchall()
            by_game = {row["game_id"]: dict(row) for row in event_rows}
    return [{**dict(row), **by_game.get(row["id"], {})} for row in rows]
