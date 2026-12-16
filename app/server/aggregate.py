"""Agregacoes que alimentam as telas do app."""
from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import chess

from app.aggregate.patterns import build_report_data, format_time_control, training_plan
from app.classify.attribution import attribute_losses
from app.classify.taxonomy import HUMAN_LABEL, VERSION as TAXONOMY_VERSION
from app.coach.lessons import MOTIF_LABEL, SEVERITY_LABEL, build_lesson
from app.core.config import settings as app_settings
from app.score.tmm import missing_move_score, tmm_index
from app.server import db

TAG_DESCRIPTION = {
    "hanging_piece": "Peças suas que o adversário podia capturar com lucro.",
    "loose_piece": "Peças sem defesa suficiente, mesmo quando não caem na hora.",
    "fork_allowed": "Ataques duplos, principalmente saltos de cavalo.",
    "bad_trade": "Trocas em que você entrega mais material do que recebe.",
    "missed_mate": "Xeques e mates que estavam na posição e passaram.",
    "pawn_weakness": "Peões dobrados ou isolados criados pelo seu lance.",
    "time_pressure": "Parte do custo que pertence ao relógio, não à visão.",
    "other": "Erros que ainda não se encaixam em uma regra específica.",
}

CLOCK_BUCKETS = [
    ("0-3s", 0.0, 3.0),
    ("3-10s", 3.0, 10.0),
    ("10-30s", 10.0, 30.0),
    ("30s+", 30.0, float("inf")),
]


DEFAULT_PERIOD = "3m"
PERIOD_OPTIONS = [
    {"key": "last", "label": "Última partida"},
    {"key": "month", "label": "Este mês"},
    {"key": "30d", "label": "Últimos 30 dias"},
    {"key": "3m", "label": "Últimos 3 meses"},
    {"key": "6m", "label": "Últimos 6 meses"},
    {"key": "12m", "label": "Últimos 12 meses"},
    {"key": "all", "label": "Todo o período"},
]


def _normalize_period(period: str | None) -> str:
    allowed = {item["key"] for item in PERIOD_OPTIONS}
    value = str(period or DEFAULT_PERIOD).strip().lower()
    aliases = {
        "": DEFAULT_PERIOD,
        "default": DEFAULT_PERIOD,
        "ultima": "last",
        "última": "last",
        "last_game": "last",
        "latest": "last",
        "this_month": "month",
        "mes": "month",
        "mês": "month",
        "30": "30d",
        "90d": "3m",
        "180d": "6m",
        "365d": "12m",
        "1y": "12m",
    }
    value = aliases.get(value, value)
    return value if value in allowed else DEFAULT_PERIOD


def _period_meta(period: str | None, *, results: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    key = _normalize_period(period)
    label = next((item["label"] for item in PERIOD_OPTIONS if item["key"] == key), "Últimos 3 meses")
    meta: dict[str, Any] = {
        "period": key,
        "period_label": label,
        "period_options": PERIOD_OPTIONS,
    }
    if results is not None:
        dates = [str(r.get("date") or "")[:10] for r in results if str(r.get("date") or "")[:10]]
        meta["date_from"] = min(dates) if dates else ""
        meta["date_to"] = max(dates) if dates else ""
        meta["games_in_period"] = len(results)
    return meta


def _all_results(period: str | None = None) -> list[dict[str, Any]]:
    return db.load_results(period=_normalize_period(period))


def _all_events(results: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [event for result in results for event in result["events"]]


def _label(key: str) -> str:
    if key.startswith("motif:"):
        return MOTIF_LABEL.get(key.split(":", 1)[1], key.split(":", 1)[1])
    return HUMAN_LABEL.get(key, key)


def _events_for_key(events: list[dict[str, Any]], key: str) -> list[dict[str, Any]]:
    if key.startswith("motif:"):
        motif = key.split(":", 1)[1]
        return [event for event in events if event.get("motif") == motif]
    if key == "time_pressure":
        return [event for event in events if "time_pressure" in (event.get("tags") or [])]
    return [event for event in events if event.get("primary_tag") == key]


def _counts_by_tag(events: list[dict[str, Any]]) -> tuple[dict[str, float], dict[str, int]]:
    return attribute_losses(events)


def _severity_counts(events: list[dict[str, Any]]) -> dict[str, int]:
    counts = Counter(event.get("severity") for event in events)
    return {level: counts.get(level, 0) for level in ("blunder", "mistake", "inaccuracy")}


def _clock_buckets(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    out = []
    for label, low, high in CLOCK_BUCKETS:
        selected = [
            event
            for event in events
            if event.get("clock_seconds") is not None
            and low <= float(event["clock_seconds"]) < high
        ]
        out.append(
            {
                "bucket": label,
                "errors": len(selected),
                "cost": round(sum(float(event.get("wp_loss") or 0) for event in selected), 3),
            }
        )
    return out


def _openings(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    grouped: dict[str, dict[str, Any]] = defaultdict(lambda: {"count": 0, "cost": 0.0})
    for event in events:
        opening = event.get("opening") or "Sem abertura"
        grouped[opening]["count"] += 1
        grouped[opening]["cost"] += float(event.get("wp_loss") or 0)
    items = [
        {
            "opening": opening,
            "count": data["count"],
            "cost": round(data["cost"], 3),
        }
        for opening, data in grouped.items()
    ]
    items.sort(key=lambda item: (-item["cost"], -item["count"]))
    return items[:6]


def _examples(events: list[dict[str, Any]], limit: int = 4) -> list[dict[str, Any]]:
    ordered = sorted(events, key=lambda event: -float(event.get("wp_loss") or 0))[:limit]
    out = []
    for event in ordered:
        lesson = build_lesson(event)
        out.append(
            {
                **event,
                "lesson": lesson,
            }
        )
    return out


def _pattern_card(
    key: str,
    events: list[dict[str, Any]],
    all_events: list[dict[str, Any]],
    n_games: int,
    total_cost: float,
    cost_map: dict[str, float],
    count_map: dict[str, int],
    gains: dict[str, dict[str, Any]],
    *,
    example_limit: int = 3,
) -> dict[str, Any]:
    selected = _events_for_key(events, key)
    is_motif = key.startswith("motif:")
    cost = (
        sum(float(event.get("wp_loss") or 0) for event in selected)
        if is_motif
        else float(cost_map.get(key, 0.0))
    )
    count = len(selected) if is_motif else int(count_map.get(key, len(selected)))
    gain = None if is_motif else gains.get(key)
    examples = _examples(selected, example_limit)
    lesson = examples[0]["lesson"] if examples else None
    motif_counts = Counter(
        event.get("motif")
        for event in selected
        if event.get("motif")
    ) if key == "fork_allowed" else Counter()
    motifs = [
        {
            "key": f"motif:{motif}",
            "label": MOTIF_LABEL.get(motif, motif),
            "count": number,
            "cost": round(
                sum(
                    float(event.get("wp_loss") or 0)
                    for event in selected
                    if event.get("motif") == motif
                ),
                3,
            ),
        }
        for motif, number in motif_counts.most_common()
    ]
    return {
        "key": key,
        "label": _label(key),
        "description": TAG_DESCRIPTION.get(key, ""),
        "count": count,
        "cost_wp": round(cost, 3),
        "share": round(cost / total_cost, 4) if total_cost else 0.0,
        "cost_per_game": round(cost / n_games, 3) if n_games else 0.0,
        "delta_rating": round(gain["delta_rating"], 1) if gain else None,
        "severity": _severity_counts(selected),
        "phases": dict(Counter(event.get("phase") or "" for event in selected)),
        "clock": _clock_buckets(selected),
        "openings": _openings(selected),
        "games": len({event.get("game_id") for event in selected if event.get("game_id")}),
        "examples": examples,
        "lesson": lesson,
        "motifs": motifs,
    }


def _spotlight(events: list[dict[str, Any]], total_cost: float) -> dict[str, Any] | None:
    if not events:
        return None
    # Sinal > volume: prioriza capivaradas e erros (maior custo), sem esconder os demais.
    severe = [e for e in events if e.get("severity") in ("blunder", "mistake")]
    pool = severe or list(events)
    top = sorted(
        pool,
        key=lambda e: (
            0 if e.get("severity") == "blunder" else 1 if e.get("severity") == "mistake" else 2,
            -float(e.get("wp_loss") or 0),
        ),
    )[0]
    top_tag = top.get("primary_tag") or top.get("tag") or "other"
    top_motif = str(top.get("motif") or "")
    selected = _events_for_key(events, f"motif:{top_motif}" if top_motif else top_tag) or [top]
    cost = sum(float(event.get("wp_loss") or 0) for event in selected)
    openings = Counter(event.get("opening") or "Sem abertura" for event in selected)
    label = HUMAN_LABEL.get(top_tag, top_tag)
    if top_motif.startswith("knight_fork"):
        label = "Garfo de cavalo (rei + torre)"
    return {
        "key": f"motif:{top_motif}" if top_motif else top_tag,
        "label": label,
        "count": len(selected),
        "cost_wp": round(cost, 3),
        "share": round(cost / total_cost, 4) if total_cost else 0.0,
        "games": len({event.get("game_id") for event in selected}),
        "top_opening": openings.most_common(1)[0][0] if openings else "",
        "severity_focus": top.get("severity"),
        "example": build_lesson(
            sorted(selected, key=lambda event: -float(event.get("wp_loss") or 0))[0]
        ),
    }


def patterns_payload(period: str | None = None) -> dict[str, Any]:
    period = _normalize_period(period)
    results = _all_results(period)
    if not results:
        return {
            "patterns": [],
            "spotlight": None,
            "games": 0,
            "total_cost": 0.0,
            **_period_meta(period, results=[]),
        }
    data = build_report_data(results, db.profile()["username"] if db.profile() else "?")
    events = data["events"]
    n_games = data["games"]
    cost_map, count_map = _counts_by_tag(events)
    total_cost = sum(cost_map.values())
    gains = {
        item["tag"]: item
        for item in (missing_move_score(
            events,
            data["events_by_game"],
            n_games,
            data["rating_current"] or 600,
            data["acpl_wp"],
        )["by_category"])
    }
    patterns = [
        _pattern_card(
            key,
            events,
            events,
            n_games,
            total_cost,
            cost_map,
            count_map,
            gains,
        )
        for key in cost_map
    ]
    patterns.sort(key=lambda item: -item["cost_wp"])
    return {
        "patterns": patterns,
        "spotlight": _spotlight(events, total_cost),
        "games": n_games,
        "total_cost": round(total_cost, 3),
        "player_moves": data["player_moves"],
        **_period_meta(period, results=results),
    }


def pattern_detail(key: str, period: str | None = None) -> dict[str, Any] | None:
    period = _normalize_period(period)
    results = _all_results(period)
    if not results:
        return None
    data = build_report_data(results, db.profile()["username"] if db.profile() else "?")
    events = data["events"]
    if not _events_for_key(events, key):
        return None
    n_games = data["games"]
    cost_map, count_map = _counts_by_tag(events)
    total_cost = sum(cost_map.values())
    score = missing_move_score(
        events,
        data["events_by_game"],
        n_games,
        data["rating_current"] or 600,
        data["acpl_wp"],
    )
    gains = {item["tag"]: item for item in score["by_category"]}
    card = _pattern_card(
        key,
        events,
        events,
        n_games,
        total_cost,
        cost_map,
        count_map,
        gains,
        example_limit=8,
    )
    selected = _events_for_key(events, key)
    monthly: dict[str, dict[str, Any]] = defaultdict(lambda: {"count": 0, "cost": 0.0})
    for event in selected:
        month = (event.get("date") or "")[:7] or "sem data"
        monthly[month]["count"] += 1
        monthly[month]["cost"] += float(event.get("wp_loss") or 0)
    card["trend"] = [
        {"month": month, **values}
        for month, values in sorted(monthly.items())
    ]
    card["plan"] = training_plan(
        [
            {
                "tag": "fork_allowed" if key.startswith("motif:") else key,
                "label": card["label"],
                "share": card["share"],
                "count": card["count"],
            }
        ],
        limit=1,
    )
    card.update(_period_meta(period, results=results))
    return card


def openings_payload(color: str | None = None, period: str | None = None) -> dict[str, Any]:
    period = _normalize_period(period)
    results = _all_results(period)
    if color in ("white", "black"):
        results = [result for result in results if result.get("player_color") == color]
    if not results:
        return {"openings": [], "games": 0, "totals": {}, **_period_meta(period, results=[])}

    grouped: dict[str, dict[str, Any]] = {}
    for result in results:
        opening = result.get("opening") or "Sem abertura"
        item = grouped.setdefault(
            opening,
            {
                "opening": opening,
                "games": 0,
                "wins": 0,
                "draws": 0,
                "losses": 0,
                "acpl": [],
                "cost": 0.0,
                "errors": 0,
                "blunders": 0,
                "knight_forks": 0,
                "tags": Counter(),
                "colors": Counter(),
            },
        )
        item["games"] += 1
        item["colors"][result.get("player_color") or "white"] += 1
        if result.get("result") == "win":
            item["wins"] += 1
        elif result.get("result") == "draw":
            item["draws"] += 1
        elif result.get("result") == "loss":
            item["losses"] += 1
        if result.get("acpl_wp") is not None:
            item["acpl"].append(float(result["acpl_wp"]))
        for event in result.get("events") or []:
            item["cost"] += float(event.get("wp_loss") or 0)
            item["errors"] += 1
            if event.get("severity") == "blunder":
                item["blunders"] += 1
            if event.get("motif") == "knight_fork_king_rook":
                item["knight_forks"] += 1
            item["tags"][event.get("primary_tag") or "other"] += 1

    openings = []
    for item in grouped.values():
        decided = item["wins"] + item["draws"] + item["losses"]
        win_rate = item["wins"] / decided if decided else 0.0
        top_tag = item["tags"].most_common(1)[0][0] if item["tags"] else ""
        if item["games"] >= 5 and win_rate < 0.45:
            suggestion = "Estudar ou testar outra linha nesta abertura."
        elif item["games"] >= 3 and win_rate >= 0.60:
            suggestion = "Manter. Você pontua bem aqui."
        else:
            suggestion = "Observar mais partidas antes de mudar."
        if item["knight_forks"] >= 2:
            suggestion += " Treine a defesa contra o garfo de cavalo."
        openings.append(
            {
                "opening": item["opening"],
                "games": item["games"],
                "wins": item["wins"],
                "draws": item["draws"],
                "losses": item["losses"],
                "win_rate": round(win_rate, 4),
                "acpl_wp": round(sum(item["acpl"]) / len(item["acpl"]), 4)
                if item["acpl"]
                else 0.0,
                "errors": item["errors"],
                "errors_per_game": round(item["errors"] / item["games"], 2)
                if item["games"]
                else 0.0,
                "blunders": item["blunders"],
                "cost_wp": round(item["cost"], 3),
                "top_tag": top_tag,
                "top_tag_label": HUMAN_LABEL.get(top_tag, top_tag),
                "knight_forks": item["knight_forks"],
                "colors": dict(item["colors"]),
                "suggestion": suggestion,
            }
        )
    openings.sort(key=lambda item: (-item["games"], -item["win_rate"]))
    total_games = len(results)
    total_wins = sum(item["wins"] for item in openings)
    return {
        "openings": openings,
        "games": total_games,
        "totals": {
            "wins": total_wins,
            "win_rate": round(total_wins / total_games, 4) if total_games else 0.0,
        },
        **_period_meta(period, results=results),
    }


def progress_payload(period: str | None = None) -> dict[str, Any]:
    period = _normalize_period(period)
    points = db.progress_points(period)
    out = []
    window: list[float] = []
    for index, point in enumerate(points, 1):
        rating = point.get("player_rating") or 600
        acpl = float(point.get("acpl_wp") or 0.0)
        value = tmm_index(acpl, int(rating))
        window.append(value)
        if len(window) > 10:
            window.pop(0)
        out.append(
            {
                "game_id": point.get("id"),
                "date": point.get("date") or "",
                "result": point.get("result") or "",
                "opponent": point.get("opponent") or "",
                "rating": point.get("player_rating"),
                "tmm": value,
                "tmm_avg": round(sum(window) / len(window), 1),
                "acpl_wp": round(acpl, 4),
                "errors": int(point.get("errors") or 0),
                "blunders": int(point.get("blunders") or 0),
                "mistakes": int(point.get("mistakes") or 0),
                "opening": point.get("opening") or "",
                "color": point.get("player_color") or "white",
            }
        )
    first = out[0]["tmm_avg"] if out else 0.0
    last = out[-1]["tmm_avg"] if out else 0.0
    return {
        "points": out,
        "summary": {
            "games": len(out),
            "tmm_start": first,
            "tmm_now": last,
            "tmm_delta": round(last - first, 1),
        },
        **_period_meta(period),
    }


def _defeat_reason(termination: str) -> str:
    text = (termination or "").lower()
    if "time" in text:
        return "Tempo"
    if "checkmate" in text or "mate" in text:
        return "Xeque-mate"
    if "resign" in text or "desist" in text:
        return "Desistência"
    if "abandon" in text:
        return "Abandono"
    if "stalemate" in text:
        return "Afogamento"
    return "Outros"


def _defeats(results: list[dict[str, Any]], flags: dict[str, Any]) -> dict[str, Any]:
    losses = [result for result in results if result.get("result") == "loss"]
    reasons = Counter(_defeat_reason(result.get("termination") or "") for result in losses)
    top_errors = []
    for result in losses:
        for event in result.get("events") or []:
            top_errors.append(event)
    top_errors.sort(key=lambda event: -float(event.get("wp_loss") or 0))
    return {
        "losses": len(losses),
        "reasons": [
            {"reason": reason, "count": count}
            for reason, count in reasons.most_common()
        ],
        "flagged_winning": flags.get("flagged_winning", 0),
        "top_errors": [
            {**event, "lesson": build_lesson(event)}
            for event in top_errors[:3]
        ],
    }


def dashboard_payload(period: str | None = None) -> dict[str, Any]:
    period = _normalize_period(period)
    results = _all_results(period)
    profile = db.profile() or {}
    counts = db.counts(period)
    sync = {
        "status": db.get_meta("sync_status", "idle"),
        "message": db.get_meta("sync_message", ""),
        "last": db.get_meta("sync_last", ""),
        "last_try": db.get_meta("sync_last_try", ""),
        "running": db.get_meta("sync_status", "idle") == "running",
        "new": db.get_meta("sync_new", 0),
    }
    period_meta = _period_meta(period, results=results)
    if not results:
        return {
            "empty": True,
            "profile": profile,
            "counts": counts,
            "sync": sync,
            "progress": progress_payload(period),
            "patterns": [],
            "spotlight": None,
            "openings": [],
            **period_meta,
        }

    data = build_report_data(results, profile.get("username") or "?")
    rating = data.get("rating_current") or results[-1].get("rating") or 600
    score = missing_move_score(
        data["events"],
        data["events_by_game"],
        data["games"],
        int(rating),
        data["acpl_wp"],
    )
    patterns = patterns_payload(period)
    spotlight = patterns.get("spotlight")
    recent = []
    for result in sorted(
        results,
        key=lambda item: (item.get("date") or "", item.get("id") or 0),
        reverse=True,
    )[:6]:
        result_events = result.get("events") or []
        recent.append(
            {
                "id": result.get("id"),
                "date": result.get("date"),
                "opponent": result.get("opponent"),
                "opponent_rating": result.get("opp_rating"),
                "player_color": result.get("player_color"),
                "result": result.get("result"),
                "opening": result.get("opening"),
                "acpl_wp": result.get("acpl_wp") or 0.0,
                "tmm": tmm_index(
                    float(result.get("acpl_wp") or 0.0),
                    int(result.get("rating") or rating),
                ),
                "blunders": sum(
                    1 for event in result_events if event.get("severity") == "blunder"
                ),
                "mistakes": sum(
                    1 for event in result_events if event.get("severity") == "mistake"
                ),
                "url": result.get("url"),
            }
        )

    openings = openings_payload(period=period)
    return {
        "empty": False,
        "player": data["player"],
        "profile": profile,
        "counts": counts,
        "sync": sync,
        "games": data["games"],
        "date_from": data["date_from"],
        "date_to": data["date_to"],
        "time_control": data["time_control"],
        "rating_start": data["rating_start"],
        "rating_current": data["rating_current"],
        "tmm": score["tmm_index"],
        "rating_gain": score["rating_gain"],
        "rating_potential": score["rating_potential"],
        "rating_range": score["rating_range"],
        "acpl_wp": data["acpl_wp"],
        "cost_per_100": round(data["acpl_wp"] * 100, 2),
        "player_moves": data["player_moves"],
        "severity": data["severity"],
        "losses": data["losses"][:6],
        "insights": data["insights"],
        "curve": data["curve"],
        "flags": data["flags"],
        "conversion": data["conversion"],
        "outcomes": data["outcomes"],
        "plan": data["plan"],
        "patterns": patterns.get("patterns", [])[:4],
        "spotlight": spotlight,
        "openings": openings.get("openings", [])[:4],
        "defeats": _defeats(results, data["flags"]),
        "progress": progress_payload(period),
        "recent": recent,
        "lesson": (
            patterns.get("patterns", [])[0]["lesson"]
            if patterns.get("patterns")
            else None
        ),
        "top_errors": [
            {**event, "lesson": build_lesson(event)}
            for event in sorted(
                data["events"], key=lambda event: -float(event.get("wp_loss") or 0)
            )[:3]
        ],
        **period_meta,
    }


def review_payload(game_id: int) -> dict[str, Any] | None:
    game = db.get_game(game_id)
    if game is None:
        return None
    events_by_ply = {int(event["ply"]): event for event in game.get("events") or []}
    for event in game.get("events") or []:
        event["lesson"] = build_lesson(event, game)
    moves = game.get("moves") or []
    event_list = game.get("events") or []
    rating = game.get("player_rating") or 600
    acpl = float(game.get("acpl_wp") or 0.0)
    return {
        "game": {key: value for key, value in game.items() if key not in ("moves", "events", "pgn")},
        "moves": moves,
        "events": event_list,
        "events_by_ply": events_by_ply,
        "stats": {
            "acpl_wp": round(acpl, 4),
            "tmm": tmm_index(acpl, int(rating)),
            "player_moves": game.get("player_moves") or 0,
            "blunders": sum(1 for event in event_list if event.get("severity") == "blunder"),
            "mistakes": sum(1 for event in event_list if event.get("severity") == "mistake"),
            "inaccuracies": sum(
                1 for event in event_list if event.get("severity") == "inaccuracy"
            ),
            "cost_wp": round(sum(float(event.get("wp_loss") or 0) for event in event_list), 3),
        },
        "status": game.get("status"),
    }


def events_payload(
    *,
    tag: str | None = None,
    severity: str | None = None,
    phase: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    events, total = db.events_with_games(
        tag=tag, severity=severity, phase=phase, limit=limit, offset=offset
    )
    return {
        "events": [{**event, "lesson": build_lesson(event)} for event in events],
        "total": total,
        "limit": limit,
        "offset": offset,
    }


def _drill_row(row: dict[str, Any]) -> dict[str, Any]:
    board = chess.Board(row["fen"])
    legal = [move.uci() for move in board.legal_moves]
    played = row.get("san") or ""
    return {
        "id": row["id"],
        "fen": row["fen"],
        "orientation": row.get("player_color") or "white",
        "tag": row.get("tag") or "other",
        "tag_label": HUMAN_LABEL.get(row.get("tag") or "other", row.get("tag") or "other"),
        "motif": row.get("motif") or "",
        "motif_label": MOTIF_LABEL.get(row.get("motif") or "", ""),
        "severity": row.get("severity") or "mistake",
        "prompt": (
            "Evite o garfo de cavalo. Qual é o melhor lance?"
            if (row.get("motif") or "").startswith("knight_fork")
            else "Qual é o melhor lance nesta posição?"
        ),
        "game": {
            "opponent": row.get("opponent") or "",
            "opening": row.get("opening") or "",
            "date": row.get("date") or "",
            "url": row.get("game_url") or "",
            "move_number": row.get("move_number"),
            "clock": row.get("clock"),
        },
        "legal_moves": legal,
        "streak": row.get("streak") or 0,
        "attempts": row.get("attempts") or 0,
        "correct": row.get("correct") or 0,
        "due_at": row.get("due_at"),
        "played_san": played,
    }


def _drill_stats(period: str | None = None) -> dict[str, Any]:
    period = _normalize_period(period)
    where, params, bounds = db._period_filter_clause(period, alias="g", done_only=False)
    period_sql = (" AND " + where[6:]) if where.startswith("WHERE ") else ""
    with db.db() as conn:
        row = conn.execute(
            f"""
            SELECT COUNT(*) AS total,
                   SUM(CASE WHEN d.due_at <= ? THEN 1 ELSE 0 END) AS due,
                   SUM(CASE WHEN d.streak >= 3 THEN 1 ELSE 0 END) AS learned,
                   SUM(d.attempts) AS attempts, SUM(d.correct) AS correct
            FROM drills d
            JOIN games g ON g.id=d.game_id
            WHERE 1=1 {period_sql}
            """,
            [db.now_iso(), *params],
        ).fetchone()
        _by_motif = conn.execute(
            f"""
            SELECT d.motif, COUNT(*) AS n
            FROM drills d
            JOIN games g ON g.id=d.game_id
            WHERE d.motif != '' {period_sql}
            GROUP BY d.motif
            """,
            params,
        ).fetchall()
    total = int(row["total"] or 0)
    attempts = int(row["attempts"] or 0)
    correct = int(row["correct"] or 0)
    return {
        "total": total,
        "due": int(row["due"] or 0),
        "learned": int(row["learned"] or 0),
        "attempts": attempts,
        "correct": correct,
        "accuracy": round(correct / attempts, 4) if attempts else 0.0,
        "motifs": {item["motif"]: item["n"] for item in _by_motif},
        **_period_meta(period),
    }


def drills_payload(
    *,
    limit: int = 20,
    tag: str | None = None,
    motif: str | None = None,
    period: str | None = None,
) -> dict[str, Any]:
    period = _normalize_period(period)
    where, params, bounds = db._period_filter_clause(period, alias="g", done_only=False)
    period_sql = (" AND " + where[6:]) if where.startswith("WHERE ") else ""
    base_params: list[Any] = [db.now_iso(), *params]
    clauses = ["d.due_at <= ?"]
    if tag:
        clauses.append("(d.tag=? OR d.motif=?)")
        base_params.extend([tag, tag])
    if motif:
        clauses.append("d.motif=?")
        base_params.append(motif)
    clause = " AND ".join(clauses) + period_sql
    limit = max(1, min(50, int(limit)))
    with db.db() as conn:
        rows = conn.execute(
            f"""
            SELECT d.*, e.primary_tag, e.tags, e.evidence, e.san, e.uci,
                   e.best_san, e.best_uci, e.move_number, e.phase, e.clock,
                   e.wp_loss, e.cp_loss, e.confidence, e.fen_before,
                   g.player_color, g.opponent, g.opening, g.date AS game_date,
                   g.url AS game_url
            FROM drills d
            JOIN events e ON e.id=d.event_id
            JOIN games g ON g.id=d.game_id
            WHERE {clause}
            ORDER BY
                CASE e.severity WHEN 'blunder' THEN 0 WHEN 'mistake' THEN 1 WHEN 'inaccuracy' THEN 2 ELSE 3 END,
                e.wp_loss DESC,
                d.due_at,
                d.id
            LIMIT ?
            """,
            [*base_params, limit],
        ).fetchall()
        next_row = conn.execute(
            f"""
            SELECT d.due_at
            FROM drills d JOIN games g ON g.id=d.game_id
            WHERE 1=1 {period_sql}
            ORDER BY d.due_at LIMIT 1
            """,
            params,
        ).fetchone()
        waiting = conn.execute(
            f"""
            SELECT COUNT(*) AS n
            FROM drills d JOIN games g ON g.id=d.game_id
            WHERE {clause}
            """,
            base_params,
        ).fetchone()["n"]
    drills = []
    for raw in rows:
        item = dict(raw)
        item["game_date"] = item.get("game_date")
        item["date"] = item.get("game_date")
        item["game_url"] = item.get("game_url")
        drills.append(_drill_row(item))
    return {
        "drills": drills,
        "total_waiting": int(waiting or 0),
        "next_due": next_row["due_at"] if next_row else None,
        "stats": _drill_stats(period),
        "filters": {"tag": tag, "motif": motif, "period": period},
        **_period_meta(period),
    }


def answer_drill(drill_id: int, uci: str, period: str | None = None) -> dict[str, Any] | None:
    with db.db() as conn:
        row = conn.execute(
            """
            SELECT d.*, e.primary_tag, e.tags, e.evidence, e.san, e.uci,
                   e.best_san, e.best_uci, e.move_number, e.phase,
                   e.clock, e.wp_loss, e.cp_loss, e.confidence, e.fen_before,
                   g.player_color, g.opponent, g.opening, g.date AS game_date,
                   g.url AS game_url
            FROM drills d
            JOIN events e ON e.id=d.event_id
            JOIN games g ON g.id=d.game_id
            WHERE d.id=?
            """,
            (drill_id,),
        ).fetchone()
    if row is None:
        return None
    item = dict(row)
    try:
        board = chess.Board(item["fen"])
        move = board.parse_uci(uci.strip().lower())
    except Exception:
        raise ValueError("Lance inválido para esta posição.")
    if move not in board.legal_moves:
        raise ValueError("Lance ilegal para esta posição.")

    solution = item["solution_uci"]
    correct = move.uci() == solution
    now = datetime.now(timezone.utc)
    streak = int(item.get("streak") or 0)
    attempts = int(item.get("attempts") or 0) + 1
    correct_count = int(item.get("correct") or 0) + (1 if correct else 0)
    if correct:
        streak += 1
        days = [1, 2, 4, 7, 14, 30][min(streak - 1, 5)]
        due = now + timedelta(days=days)
    else:
        streak = 0
        due = now + timedelta(minutes=10)
    due_text = due.replace(microsecond=0).isoformat()
    with db.db() as conn:
        conn.execute(
            "UPDATE drills SET attempts=?, correct=?, streak=?, due_at=?, last_seen=? "
            "WHERE id=?",
            (attempts, correct_count, streak, due_text, now.isoformat(), drill_id),
        )
    event = {
        **item,
        "primary_tag": item.get("primary_tag"),
        "tags": [],
        "evidence": item.get("evidence"),
        "fen_before": item.get("fen"),
        "clock_seconds": item.get("clock"),
    }
    # tags/evidence chegam como texto do SQLite; build_lesson sabe lidar.
    event["evidence"] = item.get("evidence")
    lesson = build_lesson(event)
    return {
        "correct": correct,
        "solution_uci": solution,
        "solution_san": item.get("solution_san") or "",
        "played_san": item.get("san") or "",
        "streak": streak,
        "attempts": attempts,
        "correct_count": correct_count,
        "next_due": due_text,
        "lesson": lesson,
        "stats": _drill_stats(period),
    }


def settings_payload() -> dict[str, Any]:
    profile = db.profile()
    counts = db.counts()
    return {
        "profile": profile,
        "settings": db.get_settings(),
        "counts": counts,
        "engine": {
            "available": Path(app_settings.stockfish_path).exists(),
            "label": db.get_meta("engine_label", ""),
            "depth": db.get_settings().get("depth"),
        },
        "sync": {
            "status": db.get_meta("sync_status", "idle"),
            "message": db.get_meta("sync_message", ""),
            "last": db.get_meta("sync_last", ""),
        },
        "version": db.APP_VERSION,
        "taxonomy_version": TAXONOMY_VERSION,
        "db_path": str(db.DB_PATH),
    }


def export_report() -> str:
    from app.report.render import render_report

    results = _all_results("all")
    if not results:
        raise ValueError("Ainda não há partidas analisadas para exportar.")
    profile = db.profile() or {}
    data = build_report_data(results, profile.get("username") or "?")
    score = missing_move_score(
        data["events"],
        data["events_by_game"],
        data["games"],
        data["rating_current"] or 600,
        data["acpl_wp"],
    )
    config = db.get_settings()
    context = {
        "player": data["player"],
        "games": data["games"],
        "date_from": data["date_from"],
        "date_to": data["date_to"],
        "time_control": data["time_control"],
        "rating_start": data["rating_start"],
        "rating_current": data["rating_current"],
        "score": score,
        "insights": data["insights"],
        "severity": data["severity"],
        "phases": data["phases"],
        "curve": data["curve"],
        "flags": data["flags"],
        "conversion": data["conversion"],
        "top_errors": data["top_errors"],
        "player_moves": data["player_moves"],
        "plan": data["plan"],
        "generated_at": datetime.now().strftime("%d/%m/%Y %H:%M"),
        "engine_label": db.get_meta("engine_label", "Stockfish local"),
        "depth": config.get("depth"),
        "taxonomy_version": TAXONOMY_VERSION,
        "analysis_seconds": 0,
    }
    return render_report(context)
