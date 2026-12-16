from __future__ import annotations

from collections import Counter

from app.classify.attribution import attribute_losses
from app.classify.taxonomy import HUMAN_LABEL

BUCKETS = [
    ("0-3s", 0.0, 3.0),
    ("3-10s", 3.0, 10.0),
    ("10-30s", 10.0, 30.0),
    ("30s+", 30.0, float("inf")),
]

MIN_BUCKET_MOVES = 15
MIN_BUCKET_EVENTS = 10

# O que fazer, em ordem de retorno. Texto curto e acionavel: e a parte do
# relatorio que o jogador consegue executar hoje.
TRAINING_PLAN = {
    "hanging_piece": (
        "Checagem de 3 segundos antes de cada lance: liste as capturas "
        "possíveis do adversário, inclusive as que parecem absurdas."
    ),
    "loose_piece": (
        "Antes de mover, conte quantas peças suas estão sem defesa. "
        "Reduza para zero antes de atacar."
    ),
    "fork_allowed": (
        "Depois de cada lance seu, procure saltos de cavalo e ataques duplos "
        "do adversário. Pergunte: 'que casa ele gostaria de ocupar?'."
    ),
    "bad_trade": (
        "Não troque sem contar atacantes e defensores. Troca só é boa se "
        "sobrar material ou tempo a seu favor."
    ),
    "missed_mate": (
        "Quando o rei adversário estiver exposto, pare e procure xeques "
        "forçados antes de qualquer outro lance."
    ),
    "pawn_weakness": (
        "Evite empurrar peões que deixam buracos. Peão dobrado só compensa "
        "com coluna aberta ou iniciativa concreta."
    ),
    "time_pressure": (
        "Nos últimos 10 segundos, simplifique: troque peças em vez de criar "
        "complicação. Menos peças = menos erro por segundo."
    ),
    "other": (
        "Revise os lances listados no relatório com o engine e escreva, "
        "em uma frase, o que deveria ter visto."
    ),
}


def training_plan(losses: list[dict], limit: int = 3) -> list[dict]:
    plan = []
    for item in losses:
        action = TRAINING_PLAN.get(item["tag"])
        if not action:
            continue
        plan.append(
            {
                "label": item["label"],
                "share": item["share"],
                "events": item["count"],
                "action": action,
            }
        )
        if len(plan) >= limit:
            break
    return plan



def loss_share(events: list[dict]) -> list[dict]:
    cost, count = attribute_losses(events)
    total = sum(cost.values()) or 1.0
    items = [
        {
            "tag": tag,
            "label": HUMAN_LABEL.get(tag, tag),
            "wp_loss": round(value, 3),
            "share": round(value / total, 4),
            "count": count.get(tag, 0),
        }
        for tag, value in cost.items()
    ]
    items.sort(key=lambda item: -item["wp_loss"])
    return items


SEVERITY_ORDER = ("blunder", "mistake", "inaccuracy")


def severity_counts(events: list[dict]) -> dict[str, int]:
    """Quantos erros graves, erros e imprecisoes. Uma gravidade por lance."""
    counts = Counter(event["severity"] for event in events)
    return {level: counts.get(level, 0) for level in SEVERITY_ORDER}


def phase_distribution(events: list[dict]) -> list[dict]:
    cost: dict[str, float] = {}
    for event in events:
        cost[event["phase"]] = cost.get(event["phase"], 0.0) + event["wp_loss"]
    total = sum(cost.values()) or 1.0
    items = [
        {"phase": phase, "share": round(value / total, 4), "wp_loss": round(value, 3)}
        for phase, value in cost.items()
    ]
    items.sort(key=lambda item: -item["share"])
    return items


def collapse_curve(results: list[dict]) -> list[dict]:
    """Taxa de erro por tempo restante. A metrica central do jogador de bullet."""
    curve: list[dict] = []
    for label, low, high in BUCKETS:
        moves = 0
        bad = 0
        loss_sum = 0.0
        for result in results:
            for row in result["rows"]:
                if not row["is_player"]:
                    continue
                clock = row.get("clock_seconds", row.get("clock"))
                if clock is None or row["is_premove"]:
                    continue
                if low <= clock < high:
                    moves += 1
                    loss_sum += row["wp_loss"]
                    if row["wp_loss"] >= 0.10:
                        bad += 1
        if moves < MIN_BUCKET_MOVES:
            continue
        curve.append(
            {
                "bucket": label,
                "moves": moves,
                "errors": bad,
                "error_rate": round(bad / moves, 4),
                "avg_loss": round(loss_sum / moves, 4),
            }
        )
    return curve


def flag_stats(results: list[dict]) -> dict:
    flagged = [r for r in results if r["flagged"]]
    losing = [r for r in results if r["result"] == "loss"]
    return {
        "total": len(results),
        "losses": len(losing),
        "flagged": len(flagged),
        "flagged_winning": sum(1 for r in flagged if r["last_wp"] >= 0.75),
        "won_on_time": sum(1 for r in results if r["won_on_time"]),
    }


def conversion_stats(results: list[dict]) -> dict:
    winning = [r for r in results if r["peak_wp"] >= 0.90]
    return {
        "winning": len(winning),
        "won": sum(1 for r in winning if r["result"] == "win"),
    }


def top_errors(events: list[dict], limit: int = 10) -> list[dict]:
    ordered = sorted(events, key=lambda event: -event["wp_loss"])[:limit]
    out = []
    for event in ordered:
        out.append(
            {
                "tag": event["primary_tag"],
                "label": HUMAN_LABEL.get(event["primary_tag"], event["primary_tag"]),
                "move_number": event["move_number"],
                "san": event["san"],
                "phase": event["phase"],
                "severity": event["severity"],
                "wp_loss": event["wp_loss"],
                "clock": event.get("clock_seconds", event.get("clock")),
                "opponent": event["opponent"],
                "result": event["result"],
                "url": event.get("url") or event.get("game_url") or "",
                "confidence": event["confidence"],
            }
        )
    return out


def build_insights(data: dict) -> list[dict]:
    insights: list[dict] = []
    losses = data["losses"]
    flags = data["flags"]
    conversion = data["conversion"]
    curve = data["curve"]
    games = data["games"]

    if losses:
        top = losses[0]
        insights.append(
            {
                "priority": 1,
                "kind": "alocacao",
                "n": top["count"],
                "statement": (
                    f"{top['share']:.0%} do seu custo total vem de {top['label']} "
                    f"({top['count']} ocorrências em {games} partidas)."
                ),
            }
        )
    else:
        insights.append(
            {
                "priority": 1,
                "kind": "amostra",
                "n": games,
                "statement": (
                    "Nenhum erro acima do limite de 5% de win-probability foi "
                    "detectado. Amostra pequena, engine sem sinal ou partidas "
                    "muito curtas."
                ),
            }
        )

    usable = [bucket for bucket in curve if bucket["moves"] >= MIN_BUCKET_MOVES]
    if len(usable) >= 2:
        worst = max(usable, key=lambda item: item["error_rate"])
        best = min(usable, key=lambda item: item["error_rate"])
        if best["error_rate"] > 0 and worst["error_rate"] / best["error_rate"] >= 1.4:
            ratio = worst["error_rate"] / best["error_rate"]
            insights.append(
                {
                    "priority": 2,
                    "kind": "tempo",
                    "n": worst["moves"] + best["moves"],
                    "statement": (
                        f"Com {best['bucket']} no relógio você erra "
                        f"{best['error_rate']:.0%} dos lances; com {worst['bucket']}, "
                        f"{worst['error_rate']:.0%}. É {ratio:.1f}x pior."
                    ),
                }
            )

    if flags["flagged_winning"] >= 3:
        insights.append(
            {
                "priority": 3,
                "kind": "tempo",
                "n": flags["flagged"],
                "statement": (
                    f"Você perdeu {flags['flagged_winning']} partidas no tempo "
                    f"estando com vantagem (de {flags['losses']} derrotas)."
                ),
            }
        )

    if conversion["winning"] >= MIN_BUCKET_EVENTS:
        rate = conversion["won"] / conversion["winning"]
        insights.append(
            {
                "priority": 4,
                "kind": "conversao",
                "n": conversion["winning"],
                "statement": (
                    f"Você esteve ganhando em {conversion['winning']} partidas e "
                    f"ganhou {conversion['won']} ({rate:.0%})."
                ),
            }
        )

    start = data.get("rating_start")
    current = data.get("rating_current")
    if start and current and abs(current - start) >= 10:
        direction = "subiu" if current > start else "caiu"
        insights.append(
            {
                "priority": 5,
                "kind": "progresso",
                "n": games,
                "statement": (
                    f"Seu rating {direction} de {start} para {current} "
                    f"nessas {games} partidas."
                ),
            }
        )

    insights.sort(key=lambda item: item["priority"])
    return insights


def format_time_control(raw: str) -> str:
    """'60' -> '1+0'. Mantem o original se nao for numerico."""
    if not raw:
        return ""
    head = raw.split("+")[0].strip()
    if not head.isdigit():
        return raw
    seconds = int(head)
    if seconds < 60:
        return f"{seconds}s"
    return f"{seconds // 60}+{seconds % 60}"


def build_report_data(results: list[dict], player: str) -> dict:
    events = [event for result in results for event in result["events"]]
    ordered = sorted(results, key=lambda result: result["date"] or "")
    rated = [result for result in ordered if result["rating"] and result["date"]]
    dates = [result["date"] for result in results if result["date"]]
    time_controls = Counter(
        result["time_control"] for result in results if result["time_control"]
    )

    player_moves = 0
    total_loss = 0.0
    for result in results:
        for row in result["rows"]:
            if row["is_player"]:
                player_moves += 1
                total_loss += row["wp_loss"]

    acpl = total_loss / player_moves if player_moves else 0.0
    outcomes = Counter(result["result"] for result in results)

    data = {
        "player": player,
        "games": len(results),
        "date_from": min(dates) if dates else "",
        "date_to": max(dates) if dates else "",
        "time_control": (
            format_time_control(time_controls.most_common(1)[0][0])
            if time_controls
            else ""
        ),
        "rating_start": rated[0]["rating"] if rated else None,
        "rating_current": rated[-1]["rating"] if rated else None,
        "events": events,
        "events_by_game": [result["events"] for result in results],
        "acpl_wp": round(acpl, 4),
        "player_moves": player_moves,
        "losses": loss_share(events),
        "severity": severity_counts(events),
        "phases": phase_distribution(events),
        "curve": collapse_curve(results),
        "flags": flag_stats(results),
        "conversion": conversion_stats(results),
        "top_errors": top_errors(events, 10),
        "outcomes": dict(outcomes),
    }
    data["insights"] = build_insights(data)
    data["plan"] = training_plan(data["losses"])
    return data
