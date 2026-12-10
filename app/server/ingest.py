"""Entrada de partidas: API publica do Chess.com e PGN manual.

Nenhuma senha e usada. O Chess.com nao oferece login oficial para apps de
terceiros, entao o app le apenas o perfil publico e as partidas publicas.
"""
from __future__ import annotations

import hashlib
import io
import json
import re
import urllib.error
import urllib.request
from datetime import datetime, timezone
from typing import Any, Callable

import chess
import chess.pgn

from app.pipeline.evaluate import (
    _opening_name,
    _parse_base,
    _time_class_from_seconds,
    parse_games,
    pick_player,
    player_color_of,
)

USER_AGENT = "TheMissingMove/0.2 (app local de treino; contato: local)"
API_ROOT = "https://api.chess.com/pub"
HTTP_TIMEOUT = 20
MAX_MONTHS = 36


class ChessComError(Exception):
    """Falha de rede ou de dados da API do Chess.com."""


def normalize_username(value: str | None) -> str:
    return (value or "").strip().lstrip("@").strip()


def _http_json(url: str) -> dict[str, Any]:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(request, timeout=HTTP_TIMEOUT) as response:
            raw = response.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            raise ChessComError("Perfil ou partidas não encontrados no Chess.com.") from exc
        if exc.code == 429:
            raise ChessComError(
                "O Chess.com limitou as requisições. Espere um minuto e tente de novo."
            ) from exc
        raise ChessComError(f"Chess.com respondeu HTTP {exc.code}.") from exc
    except Exception as exc:  # noqa: BLE001
        raise ChessComError(
            "Não consegui falar com o Chess.com. Sua rede pode estar bloqueando "
            "a API. Você pode importar um PGN em Configurações."
        ) from exc
    try:
        data = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ChessComError("O Chess.com devolveu uma resposta inesperada.") from exc
    if not isinstance(data, dict):
        raise ChessComError("O Chess.com devolveu uma resposta inesperada.")
    return data


def fetch_profile(username: str) -> dict[str, Any]:
    username = normalize_username(username)
    if not username:
        raise ChessComError("Digite seu usuário do Chess.com.")
    data = _http_json(f"{API_ROOT}/player/{username}")
    return {
        "username": data.get("username") or username,
        "platform": "chesscom",
        "display_name": data.get("name") or data.get("username") or username,
        "avatar": data.get("avatar") or "",
        "country": data.get("country") or "",
        "joined": data.get("joined") or 0,
        "followers": data.get("followers") or 0,
        "url": data.get("url") or f"https://www.chess.com/member/{username}",
    }


def fetch_stats(username: str) -> dict[str, Any]:
    username = normalize_username(username)
    try:
        data = _http_json(f"{API_ROOT}/player/{username}/stats")
    except ChessComError:
        return {}
    ratings: dict[str, Any] = {}
    for key, field in (
        ("chess_bullet", "rating_bullet"),
        ("chess_blitz", "rating_blitz"),
        ("chess_rapid", "rating_rapid"),
        ("chess_daily", "rating_daily"),
    ):
        block = data.get(key) or {}
        last = block.get("last") or {}
        if last.get("rating"):
            ratings[field] = int(last["rating"])
    return ratings


def fetch_archives(username: str) -> list[str]:
    username = normalize_username(username)
    data = _http_json(f"{API_ROOT}/player/{username}/games/archives")
    archives = data.get("archives") or []
    return [url for url in archives if isinstance(url, str)]


def _clean_country(value: str | None) -> str:
    if not value:
        return ""
    return value.rstrip("/").rsplit("/", 1)[-1]


def _end_time_from_headers(headers: chess.pgn.Headers) -> int:
    date = headers.get("UTCDate") or headers.get("Date") or ""
    time = headers.get("UTCTime") or "00:00:00"
    match = re.match(r"(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})", date)
    if not match:
        return 0
    year, month, day = (int(part) for part in match.groups())
    try:
        hour, minute, second = (int(part) for part in time.split(":")[:3])
    except ValueError:
        hour, minute, second = 0, 0, 0
    try:
        stamp = datetime(
            year, month, day, hour, minute, second, tzinfo=timezone.utc
        ).timestamp()
    except ValueError:
        return 0
    return int(stamp)


def _date_from_timestamp(timestamp: int | None) -> str:
    if not timestamp:
        return ""
    try:
        return datetime.fromtimestamp(int(timestamp), tz=timezone.utc).strftime("%Y.%m.%d")
    except (ValueError, OSError):
        return ""


def _result_for(player_color: chess.Color | None, result_pgn: str) -> str:
    if player_color is None:
        return "unknown"
    if result_pgn == "1-0":
        return "win" if player_color == chess.WHITE else "loss"
    if result_pgn == "0-1":
        return "win" if player_color == chess.BLACK else "loss"
    if result_pgn == "1/2-1/2":
        return "draw"
    return "unknown"


def _chesscom_result(player_color: str, item: dict[str, Any]) -> str:
    white = (item.get("white") or {}).get("result") or ""
    black = (item.get("black") or {}).get("result") or ""
    mine = white if player_color == "white" else black
    theirs = black if player_color == "white" else white
    if mine == "win":
        return "win"
    if theirs == "win":
        return "loss"
    return "draw"


def _source_key(
    headers: chess.pgn.Headers, white: str, black: str, date: str, result: str
) -> str:
    link = (headers.get("Link") or "").strip()
    if link:
        return link
    raw = f"{white}|{black}|{date}|{result}|{headers.get('UTCTime','')}"
    digest = hashlib.sha1(raw.encode("utf-8", errors="replace")).hexdigest()
    return f"local:{digest}"


def record_from_game(
    game: chess.pgn.Game,
    username: str,
    *,
    platform: str = "pgn",
    extra: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    """Converte uma partida python-chess em registro do banco."""
    extra = extra or {}
    color = player_color_of(game, username)
    if color is None:
        return None

    headers = game.headers
    white = headers.get("White") or ""
    black = headers.get("Black") or ""
    player_color = "white" if color == chess.WHITE else "black"
    opponent = black if color == chess.WHITE else white
    result_pgn = headers.get("Result") or "*"
    result = _result_for(color, result_pgn)
    if platform == "chesscom" and result == "unknown":
        result = _chesscom_result(player_color, extra)

    date = headers.get("UTCDate") or headers.get("Date") or ""
    date = date.replace("?", "0")
    end_time = int(extra.get("end_time") or _end_time_from_headers(headers) or 0)
    if not date and end_time:
        date = _date_from_timestamp(end_time)

    time_control = headers.get("TimeControl") or str(extra.get("time_control") or "")
    base = _parse_base(time_control)
    time_class = str(extra.get("time_class") or "") or _time_class_from_seconds(base)

    white_rating = extra.get("white_rating")
    black_rating = extra.get("black_rating")
    if white_rating is None:
        white_rating = _int(headers.get("WhiteElo"))
    if black_rating is None:
        black_rating = _int(headers.get("BlackElo"))

    pgn_text = str(game)
    key = (headers.get("Link") or "").strip() or str(extra.get("url") or "").strip()
    if not key:
        # Tambem usa o conteudo para evitar duplicatas quando o PGN nao tem Link.
        key = _source_key(headers, white, black, date, result_pgn) + ":" + hashlib.sha1(
            pgn_text[:1200].encode("utf-8", errors="replace")
        ).hexdigest()

    return {
        "source_key": key,
        "url": (headers.get("Link") or extra.get("url") or "").strip(),
        "platform": platform,
        "white": white,
        "black": black,
        "white_rating": white_rating,
        "black_rating": black_rating,
        "player_color": player_color,
        "opponent": opponent,
        "player_rating": white_rating if color == chess.WHITE else black_rating,
        "opponent_rating": black_rating if color == chess.WHITE else white_rating,
        "result": result,
        "termination": headers.get("Termination") or "",
        "time_class": time_class,
        "time_control": time_control,
        "base_seconds": base,
        "rated": 1 if (headers.get("Rated") or "").lower() in ("1", "true") else int(
            bool(extra.get("rated"))
        ),
        "date": date,
        "end_time": end_time,
        "opening": _opening_name(headers),
        "eco": (headers.get("ECO") or "").strip(),
        "pgn": pgn_text,
    }


def _int(value: Any) -> int | None:
    try:
        text = str(value).strip()
        return int(text) if text else None
    except (TypeError, ValueError):
        return None


def _insert_records(records: list[dict[str, Any]]) -> int:
    # Import tardio evita ciclo (db -> config, ingest -> db).
    from app.server import db

    if not records:
        return 0
    created = db.now_iso()
    inserted = 0
    with db.db() as conn:
        for record in records:
            cursor = conn.execute(
                """
                INSERT OR IGNORE INTO games(
                    source_key, url, platform, white, black, white_rating,
                    black_rating, player_color, opponent, player_rating,
                    opponent_rating, result, termination, time_class,
                    time_control, base_seconds, rated, date, end_time,
                    opening, eco, pgn, status, created_at
                ) VALUES(
                    :source_key, :url, :platform, :white, :black, :white_rating,
                    :black_rating, :player_color, :opponent, :player_rating,
                    :opponent_rating, :result, :termination, :time_class,
                    :time_control, :base_seconds, :rated, :date, :end_time,
                    :opening, :eco, :pgn, 'pending', :created_at
                )
                """,
                {**record, "created_at": created},
            )
            if cursor.rowcount:
                inserted += 1
    return inserted


def ingest_pgn(
    text: str,
    username: str | None = None,
    *,
    max_games: int = 500,
) -> dict[str, Any]:
    """Importa um texto PGN e coloca as partidas na fila."""
    from app.server import db

    games = list(parse_games(text))
    if not games:
        raise ValueError("Nenhuma partida encontrada no arquivo PGN.")

    profile = db.profile()
    player = normalize_username(username) or (profile or {}).get("username") or pick_player(games)
    if not player:
        raise ValueError("Não consegui identificar o jogador dentro do PGN.")

    # Se o PGN tem outra conta, ainda importamos o jogador mais frequente.
    matched = [game for game in games if player_color_of(game, player) is not None]
    if not matched:
        fallback = pick_player(games)
        matched = [game for game in games if player_color_of(game, fallback) is not None]
        if matched:
            player = fallback

    if not matched:
        raise ValueError(
            f"Nenhuma partida de '{player}' foi encontrada no PGN. "
            "Verifique o nome ou o arquivo."
        )

    matched.sort(key=lambda game: (
        game.headers.get("UTCDate") or game.headers.get("Date") or "",
        game.headers.get("UTCTime") or "",
    ), reverse=True)
    if max_games > 0:
        matched = matched[:max_games]

    records = []
    for game in matched:
        record = record_from_game(game, player, platform="pgn")
        if record:
            records.append(record)

    inserted = _insert_records(records)

    if profile is None:
        db.upsert_profile(
            {
                "username": player,
                "platform": "local",
                "display_name": player,
                "rating_bullet": records[0]["player_rating"] if records else None,
                "url": f"https://www.chess.com/member/{player}",
            }
        )

    return {
        "player": player,
        "found": len(matched),
        "new": inserted,
        "skipped": len(matched) - inserted,
        "total": db.counts()["games"],
    }


def sync_chesscom(
    username: str,
    time_classes: list[str] | None = None,
    max_new: int = 300,
    progress: Callable[[str], None] | None = None,
) -> dict[str, Any]:
    """Baixa partidas novas dos arquivos mensais publicos do Chess.com."""
    from app.server import db

    username = normalize_username(username)
    if not username:
        raise ChessComError("Nenhuma conta conectada.")
    allowed = set(time_classes or ["bullet"])
    if not allowed or "all" in allowed:
        allowed = {"bullet", "blitz", "rapid", "daily", "classical"}

    if progress:
        progress("Lendo perfil do Chess.com...")
    profile_data = fetch_profile(username)
    profile_data["country"] = _clean_country(profile_data.get("country"))
    profile_data.update(fetch_stats(username))
    db.upsert_profile(profile_data)

    if progress:
        progress("Procurando arquivos de partidas...")
    archives = fetch_archives(username)
    if not archives:
        raise ChessComError("O Chess.com não devolveu nenhum arquivo de partidas.")

    total_new = 0
    months = 0
    examined = 0
    limit = max_new if max_new and max_new > 0 else 10_000

    for month_url in reversed(archives[-MAX_MONTHS:]):
        if total_new >= limit:
            break
        if progress:
            progress(f"Lendo {month_url.rsplit('/', 2)[-2]}/{month_url.rsplit('/', 1)[-1]}...")
        try:
            data = _http_json(month_url)
        except ChessComError:
            # Um mes corrompido nao deve impedir os outros.
            continue
        months += 1
        games = data.get("games") or []
        games.sort(key=lambda item: int(item.get("end_time") or 0), reverse=True)
        records: list[dict[str, Any]] = []
        for item in games:
            if total_new + len(records) >= limit:
                break
            if str(item.get("rules") or "chess") != "chess":
                continue
            if str(item.get("time_class") or "") not in allowed:
                continue
            url = str(item.get("url") or "")
            if url:
                with db.db() as conn:
                    exists = conn.execute(
                        "SELECT 1 FROM games WHERE source_key=? LIMIT 1", (url,)
                    ).fetchone()
                if exists:
                    continue
            pgn_text = item.get("pgn") or ""
            if not pgn_text:
                continue
            try:
                game = next(parse_games(pgn_text))
            except Exception:
                continue
            examined += 1
            white = item.get("white") or {}
            black = item.get("black") or {}
            record = record_from_game(
                game,
                username,
                platform="chesscom",
                extra={
                    "url": url,
                    "end_time": item.get("end_time"),
                    "time_control": item.get("time_control"),
                    "time_class": item.get("time_class"),
                    "rated": item.get("rated"),
                    "white_rating": white.get("rating"),
                    "black_rating": black.get("rating"),
                },
            )
            if record:
                records.append(record)

        inserted = _insert_records(records)
        total_new += inserted
        if progress:
            progress(f"{total_new} partida(s) nova(s) até agora...")

    counts = db.counts()
    return {
        "player": username,
        "new": total_new,
        "examined": examined,
        "months": months,
        "total": counts["games"],
    }
