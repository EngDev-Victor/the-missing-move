"""The Missing Move Score.

Tres numeros, sempre separados:
  - custo medido (win-probability perdida por categoria)
  - ganho estimado (com fatores de recuperacao declarados)
  - faixa de amostragem (bootstrap sobre partidas)
"""
from __future__ import annotations

import math
import random

from app.classify.attribution import attribute_losses
from app.classify.taxonomy import HUMAN_LABEL, RECOVERY

LN10_400 = math.log(10) / 400

# Perda media de win-probability por lance, por faixa de rating.
# PLACEHOLDERS: calibrar com o proprio corpus quando houver volume.
ACPL_WP_REF = {
    400: 0.078,
    600: 0.062,
    800: 0.050,
    1000: 0.041,
    1200: 0.034,
    1500: 0.026,
    1800: 0.019,
    2100: 0.014,
}

# O integral de win-prob ao longo da partida superestima o ganho: corrigir um
# erro geralmente evita os seguintes, e muitos erros sao em posicoes ja
# decididas. Este fator converte o integral em score real. Calibrado para que
# um jogador na mediana da propria faixa veja ~+50 de rating, nao o teto.
RAW_TO_REAL = 0.06
MAX_DELTA_SCORE = 0.30


def ref_acpl(rating: int) -> float:
    keys = sorted(ACPL_WP_REF)
    if rating <= keys[0]:
        return ACPL_WP_REF[keys[0]]
    if rating >= keys[-1]:
        return ACPL_WP_REF[keys[-1]]
    for low, high in zip(keys, keys[1:]):
        if low <= rating <= high:
            t = (rating - low) / (high - low)
            return ACPL_WP_REF[low] * (1 - t) + ACPL_WP_REF[high] * t
    return ACPL_WP_REF[1500]


def tmm_index(acpl_wp: float, rating: int) -> float:
    """0-100. 50 = mediana da sua faixa. 100 = impecavel."""
    reference = ref_acpl(rating)
    if reference <= 0:
        return 0.0
    value = 100.0 * (0.5 ** (acpl_wp / reference))
    return round(max(0.0, min(100.0, value)), 1)


def rating_delta(delta_score: float, score: float = 0.5) -> float:
    """dS/dR = ln(10)/400 * S(1-S). Em S=0.5, ~695 de rating por unidade de score."""
    return delta_score / (LN10_400 * score * (1 - score))


def per_category_gain(events: list[dict], n_games: int) -> list[dict]:
    if n_games <= 0:
        return []
    cost, count = attribute_losses(events)
    total_wp = sum(cost.values()) or 1.0

    items = []
    for tag, value in cost.items():
        raw = (value / n_games) * RECOVERY.get(tag, 0.30) * RAW_TO_REAL
        items.append(
            {
                "tag": tag,
                "label": HUMAN_LABEL.get(tag, tag),
                "share": round(value / total_wp, 4),
                "events": count.get(tag, 0),
                "delta_score_raw": raw,
            }
        )

    raw_total = sum(item["delta_score_raw"] for item in items)
    scale = 1.0
    if raw_total > MAX_DELTA_SCORE:
        scale = MAX_DELTA_SCORE / raw_total

    for item in items:
        delta_score = item.pop("delta_score_raw") * scale
        item["delta_score"] = round(delta_score, 5)
        item["delta_rating"] = round(rating_delta(delta_score), 1)

    items.sort(key=lambda item: -item["delta_score"])
    return items


def _total_delta_score(events_by_game: list[list[dict]]) -> float:
    flat = [event for game in events_by_game for event in game]
    n_games = len(events_by_game)
    return sum(item["delta_score"] for item in per_category_gain(flat, n_games))


def bootstrap_ci(
    events_by_game: list[list[dict]], n_iter: int = 400, seed: int = 7
) -> tuple[float, float]:
    n_games = len(events_by_game)
    if n_games < 20:
        return (0.0, 0.0)

    rng = random.Random(seed)
    deltas: list[float] = []
    for _ in range(n_iter):
        sample = [rng.choice(events_by_game) for _ in range(n_games)]
        flat = [event for game in sample for event in game]
        delta_score = sum(
            item["delta_score"] for item in per_category_gain(flat, n_games)
        )
        deltas.append(rating_delta(delta_score))

    deltas.sort()
    low = deltas[int(0.10 * len(deltas))]
    high = deltas[int(0.90 * len(deltas))]
    return (round(low, 1), round(high, 1))


def missing_move_score(
    events: list[dict],
    events_by_game: list[list[dict]],
    n_games: int,
    rating: int,
    acpl_wp: float,
) -> dict:
    gains = per_category_gain(events, n_games)
    total_delta = sum(item["delta_score"] for item in gains)
    low, high = bootstrap_ci(events_by_game)
    gain = round(rating_delta(total_delta))
    cost_total = sum(attribute_losses(events)[0].values())

    return {
        "tmm_index": tmm_index(acpl_wp, rating),
        "acpl_wp": round(acpl_wp, 4),
        "confidence": "preliminar" if n_games < 50 else "ok",
        "by_category": gains,
        "delta_score": round(total_delta, 4),
        "cost_wp_per_game": round(cost_total / n_games, 3) if n_games else 0.0,
        "rating_current": rating,
        "rating_gain": gain,
        "rating_potential": rating + gain,
        "rating_range": [rating + round(low), rating + round(high)],
    }
