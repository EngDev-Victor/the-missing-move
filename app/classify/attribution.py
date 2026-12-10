"""Atribuicao de custo.

Um erro no apuro e UMA ocorrencia, mas parte do custo pertence a gestao de
tempo. Sem esse split, "erros de tempo" nunca aparece como categoria e o
relatorio de um jogador de bullet fica incompleto.
"""
from __future__ import annotations

from collections import Counter, defaultdict

TIME_TAG = "time_pressure"
TIME_SHARE = 0.35


def attribute_losses(events: list[dict]) -> tuple[dict[str, float], dict[str, int]]:
    cost: dict[str, float] = defaultdict(float)
    count: Counter[str] = Counter()

    for event in events:
        tags = set(event.get("tags") or [])
        loss = float(event.get("wp_loss") or 0.0)
        primary = event["primary_tag"]

        if TIME_TAG in tags and primary != TIME_TAG:
            cost[primary] += loss * (1.0 - TIME_SHARE)
            cost[TIME_TAG] += loss * TIME_SHARE
            count[TIME_TAG] += 1
        else:
            cost[primary] += loss
        count[primary] += 1

    return dict(cost), dict(count)
