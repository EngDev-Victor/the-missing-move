"""Aulas geradas a partir dos fatos medidos pelo analisador.

Nada aqui chama engine nem inventa lance. O texto usa apenas:
- o lance jogado, o lance recomendado e a linha principal;
- as pecas ameacadas/garfadas que o classificador encontrou;
- relogio, fase, abertura e custo em win-probability.

Isso e proposital: a mesma aula pode ser reescrita por um coach de IA depois,
mas os fatos continuam auditaveis.
"""
from __future__ import annotations

import json
from typing import Any

from app.classify.taxonomy import HUMAN_LABEL

MOTIF_LABEL = {
    "knight_fork_king_rook": "Garfo de cavalo (rei + torre)",
    "knight_fork_king_queen": "Garfo de cavalo (rei + dama)",
    "knight_fork": "Garfo de cavalo",
}

SEVERITY_LABEL = {
    "blunder": "erro grave",
    "mistake": "erro",
    "inaccuracy": "imprecisão",
    "ok": "lance normal",
}

PHASE_LABEL = {
    "abertura": "abertura",
    "meio-jogo": "meio-jogo",
    "final": "final",
}

PIECES = {
    "K": ("rei", "o"),
    "Q": ("dama", "a"),
    "R": ("torre", "a"),
    "B": ("bispo", "o"),
    "N": ("cavalo", "o"),
    "P": ("peão", "o"),
}

RULES = {
    "hanging_piece": (
        "Antes de cada lance, faça a varredura das capturas do adversário. "
        "Conte atacantes e defensores de cada peça sua e só mova quando a "
        "peça mais valiosa estiver protegida."
    ),
    "loose_piece": (
        "Peça sem defesa é peça que pode cair. Antes de atacar, deixe suas "
        "peças protegidas e pergunte o que o adversário captura de graça."
    ),
    "fork_allowed": (
        "Depois de mover, procure saltos de cavalo e ataques duplos do "
        "adversário. Pergunte: 'qual casa ele gostaria de ocupar agora?'."
    ),
    "bad_trade": (
        "Não troque sem contar atacantes e defensores. Uma troca só é boa "
        "se sobrar material ou tempo a seu favor."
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
        "Nos últimos segundos, simplifique: troque peças em vez de criar "
        "complicação. Menos peças = menos erro por segundo."
    ),
    "other": (
        "Revise o lance com o motor e escreva em uma frase o que deveria "
        "ter visto. Transformar o erro em pergunta fixa é o que faz a "
        "lição grudar."
    ),
}

KNIGHT_FORK_RULE = (
    "Antes de mover, veja as casas de onde um cavalo pode dar xeque duplo. "
    "Se o rei e a torre (ou a dama) estão na mira do mesmo salto, mova uma "
    "das peças, defenda a casa de salto ou troque o cavalo."
)

CHECKLISTS = {
    "hanging_piece": [
        "Liste todas as capturas legais do adversário, inclusive as estranhas.",
        "Para cada peça sua atacada, conte atacantes e defensores.",
        "Se o número de defensores for menor, troque, defenda ou saia.",
    ],
    "loose_piece": [
        "Marque as peças suas sem nenhum defensor.",
        "Pergunte qual delas o adversário ataca em um lance.",
        "Proteja primeiro; ataque depois.",
    ],
    "fork_allowed": [
        "Veja todos os saltos de cavalo do adversário.",
        "Confira se um deles dá xeque e ataca uma peça valiosa.",
        "Controle a casa de salto ou mova uma das peças atacadas.",
    ],
    "bad_trade": [
        "Conte atacantes e defensores da casa.",
        "Some o valor que entra e o que sai.",
        "Se o saldo for negativo, procure outra captura ou lance.",
    ],
    "missed_mate": [
        "Liste todos os xeques disponíveis.",
        "Para cada xeque, veja se o rei tem fuga.",
        "Só depois olhe lances que não dão xeque.",
    ],
    "pawn_weakness": [
        "Veja se o peão ficará dobrado ou isolado.",
        "Confira se a casa em frente ficará fraca.",
        "Prefira o peão que mantém a estrutura.",
    ],
    "time_pressure": [
        "Com pouco tempo, escolha lances simples e forçados.",
        "Troque peças, não crie complicação.",
        "Se estiver ganhando, simplifique para converter.",
    ],
    "other": [
        "Compare seu lance com o do motor.",
        "Descubra qual ameaça você não viu.",
        "Escreva a pergunta que evitaria o erro.",
    ],
}

KNIGHT_FORK_CHECKLIST = [
    "Localize o rei e as peças valiosas na mesma área.",
    "Veja as casas de onde um cavalo dá xeque duplo.",
    "Mova o rei, a peça valiosa ou controle a casa de salto.",
]


def _as_dict(value: Any) -> dict:
    if isinstance(value, dict):
        return value
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
            return parsed if isinstance(parsed, dict) else {}
        except Exception:
            return {}
    return {}


def _piece_phrase(symbol: str, square: str) -> str:
    name, article = PIECES.get((symbol or "?").upper(), ("peça", "a"))
    return f"{article} {name} em {square}"


def _clock_phrase(clock: Any) -> str:
    try:
        value = float(clock)
    except (TypeError, ValueError):
        return ""
    if value <= 3:
        return "nos últimos 3 segundos"
    if value <= 10:
        return "com menos de 10 segundos"
    if value <= 30:
        return "com menos de 30 segundos"
    return f"com {value:.0f} segundos no relógio"


def _gain_phrase(gain: Any) -> str:
    try:
        value = abs(float(gain))
    except (TypeError, ValueError):
        return ""
    if value >= 900:
        return "material de uma dama"
    if value >= 500:
        return "cerca de uma torre"
    if value >= 300:
        return "cerca de uma peça menor"
    if value >= 100:
        return f"cerca de {value / 100:.1f} peões"
    return ""


def build_lesson(event: dict[str, Any], game: dict[str, Any] | None = None) -> dict[str, Any]:
    tag = event.get("primary_tag") or "other"
    motif = event.get("motif") or ""
    evidence = _as_dict(event.get("evidence"))
    played = event.get("san") or "?"
    best = event.get("best_san") or event.get("best_uci") or ""
    pv_san = event.get("pv_san") or ""
    severity = event.get("severity") or "mistake"
    phase = event.get("phase") or ""
    clock = event.get("clock_seconds")
    move_number = event.get("move_number")
    try:
        cost_pct = max(0, round(float(event.get("wp_loss") or 0.0) * 100))
    except (TypeError, ValueError):
        cost_pct = 0

    label = HUMAN_LABEL.get(tag, tag)
    motif_label = MOTIF_LABEL.get(motif, "")
    headline = label.capitalize()
    why: list[str] = []

    if move_number:
        why.append(f"Na jogada {move_number}, você jogou {played}.")
    else:
        why.append(f"Você jogou {played}.")

    # ------------------------------------------------------------------
    # Fatos especificos de cada tag
    # ------------------------------------------------------------------
    if tag == "hanging_piece" or tag == "loose_piece":
        threats = evidence.get("threats") or []
        if threats:
            worst = threats[0]
            piece = str(worst.get("piece") or "?")
            square = str(worst.get("square") or "?")
            headline = f"{label.capitalize()}: {_piece_phrase(piece, square)}"
            if tag == "hanging_piece":
                why.append(
                    f"Depois do seu lance, {_piece_phrase(piece, square)} "
                    f"ficou sem defesa suficiente."
                )
            else:
                why.append(
                    f"Depois do seu lance, {_piece_phrase(piece, square)} "
                    f"ficou vulnerável."
                )
            gain = _gain_phrase(worst.get("gain"))
            if gain:
                why.append(f"A captura vale {gain}.")

    if tag == "fork_allowed":
        fork = _as_dict(evidence.get("fork"))
        if fork:
            to_square = fork.get("to") or "?"
            details = fork.get("details") or []
            names = [
                _piece_phrase(str(item.get("piece") or "?"), str(item.get("square") or "?"))
                for item in details
                if item.get("square")
            ]
            if motif == "knight_fork_king_rook":
                rook = next(
                    (
                        item
                        for item in details
                        if str(item.get("type") or "").upper() == "R"
                    ),
                    None,
                )
                rook_phrase = (
                    _piece_phrase("R", str(rook.get("square")))
                    if rook
                    else "a torre"
                )
                headline = "Garfo de cavalo: rei + torre"
                why.append(
                    f"O cavalo saltou para {to_square} dando xeque e atacando "
                    f"{rook_phrase}. O rei precisa sair e a torre cai."
                )
            elif motif == "knight_fork_king_queen":
                headline = "Garfo de cavalo: rei + dama"
                why.append(
                    f"O cavalo saltou para {to_square} dando xeque e atacando "
                    f"a dama. Você não consegue salvar as duas peças."
                )
            elif motif:
                headline = "Garfo de cavalo"
                why.append(
                    f"O cavalo saltou para {to_square} atacando "
                    f"{' e '.join(names) if names else 'duas peças'}."
                )
            else:
                headline = f"Garfo permitido em {to_square}"
                why.append(
                    f"Depois do seu lance, o adversário criou um ataque duplo "
                    f"em {to_square}."
                )
            if names and motif not in ("knight_fork_king_rook", "knight_fork_king_queen"):
                why.append("Alvos do garfo: " + ", ".join(names) + ".")

    if tag == "bad_trade":
        see = evidence.get("see")
        try:
            loss = abs(float(see))
        except (TypeError, ValueError):
            loss = 0
        if loss:
            headline = "Troca ruim"
            why.append(
                f"A troca deixava cerca de {loss / 100:.1f} peões de material "
                f"a menos do que a melhor continuação."
            )

    if tag == "missed_mate":
        mate_in = evidence.get("mate_in")
        if mate_in:
            headline = f"Mate perdido em {mate_in}"
            why.append(f"Você tinha mate em {mate_in} e jogou outra coisa.")

    if tag == "pawn_weakness":
        delta = _as_dict(evidence.get("pawn_delta"))
        doubled = int(delta.get("doubled") or 0)
        isolated = int(delta.get("isolated") or 0)
        parts = []
        if doubled:
            parts.append(f"{doubled} peão(ões) dobrado(s)")
        if isolated:
            parts.append(f"{isolated} peão(ões) isolado(s)")
        if parts:
            headline = "Estrutura de peões"
            why.append("Seu lance criou " + " e ".join(parts) + ".")

    if tag == "time_pressure":
        phrase = _clock_phrase(clock)
        if phrase:
            why.append(f"O erro aconteceu {phrase}.")

    if best:
        why.append(
            f"O Stockfish indica {best} nesta posição."
        )
    if pv_san:
        why.append(f"Linha principal: {pv_san}.")
    if phase:
        why.append(f"Fase da partida: {PHASE_LABEL.get(phase, phase)}.")
    if cost_pct:
        why.append(
            f"Esse lance custou cerca de {cost_pct} pontos percentuais de "
            f"chance de vitória."
        )

    rule = KNIGHT_FORK_RULE if motif.startswith("knight_fork") else RULES.get(tag, RULES["other"])
    checklist = (
        KNIGHT_FORK_CHECKLIST
        if motif.startswith("knight_fork")
        else CHECKLISTS.get(tag, CHECKLISTS["other"])
    )

    opening = (game or {}).get("opening") or event.get("opening") or ""
    opponent = (game or {}).get("opponent") or event.get("opponent") or ""

    return {
        "headline": headline,
        "tag": tag,
        "tag_label": label,
        "motif": motif,
        "motif_label": motif_label,
        "severity": severity,
        "severity_label": SEVERITY_LABEL.get(severity, severity),
        "played": played,
        "best": best,
        "why": " ".join(part for part in why if part),
        "rule": rule,
        "checklist": checklist,
        "cost_pct": cost_pct,
        "phase": phase,
        "phase_label": PHASE_LABEL.get(phase, phase),
        "clock": clock,
        "move_number": move_number,
        "pv": pv_san,
        "opening": opening,
        "opponent": opponent,
        "fen": event.get("fen_before") or "",
        "best_uci": event.get("best_uci") or "",
        "played_uci": event.get("uci") or "",
        "player_color": (game or {}).get("player_color") or event.get("player_color") or "white",
    }
