from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import datetime
from pathlib import Path

from app.aggregate.patterns import build_report_data
from app.classify.taxonomy import VERSION as TAXONOMY_VERSION
from app.core.config import settings
from app.engine.wrapper import Engine, FakeEngine
from app.pipeline.evaluate import (
    evaluate_game,
    parse_games,
    pick_player,
    player_color_of,
)
from app.report.render import render_report
from app.score.tmm import missing_move_score

SELFTEST_PGN = """
[Event "Self test 1"]
[Site "local"]
[Date "2026.03.01"]
[White "TestPlayer"]
[Black "Rival A"]
[Result "1-0"]
[TimeControl "60"]
[Termination "TestPlayer won by checkmate"]
[WhiteElo "505"]
[BlackElo "500"]
[Link "https://example.com/g1"]

1. e4 {[%clk 0:00:59.5]} e5 {[%clk 0:00:59.4]} 2. Bc4 {[%clk 0:00:58.2]} Nc6 {[%clk 0:00:58.9]} 3. Qh5 {[%clk 0:00:57.1]} Nf6 {[%clk 0:00:57.3]} 4. Qxf7# {[%clk 0:00:56.4]} 1-0

[Event "Self test 2"]
[Site "local"]
[Date "2026.01.01"]
[White "TestPlayer"]
[Black "Rival B"]
[Result "0-1"]
[TimeControl "60"]
[Termination "Rival B won by checkmate"]
[WhiteElo "480"]
[BlackElo "500"]
[Link "https://example.com/g2"]

1. d4 {[%clk 0:00:59]} d5 {[%clk 0:00:59]} 2. c4 {[%clk 0:00:58]} dxc4 {[%clk 0:00:58]} 3. e3 {[%clk 0:00:57]} b5 {[%clk 0:00:57]} 4. a4 {[%clk 0:00:56]} c6 {[%clk 0:00:56]} 5. axb5 {[%clk 0:00:55]} cxb5 {[%clk 0:00:55]} 6. b3 {[%clk 0:00:54]} Qa5+ {[%clk 0:00:54]} 0-1

[Event "Self test 3"]
[Site "local"]
[Date "2026.05.01"]
[White "TestPlayer"]
[Black "Rival C"]
[Result "0-1"]
[TimeControl "60"]
[Termination "Rival C won on time"]
[WhiteElo "520"]
[BlackElo "500"]
[Link "https://example.com/g3"]

1. e4 {[%clk 0:00:59.5]} d5 {[%clk 0:00:59.4]} 2. exd5 {[%clk 0:00:58.2]} Qxd5 {[%clk 0:00:58.9]} 3. Nc3 {[%clk 0:00:57.1]} Qe4+ {[%clk 0:00:57.3]} 4. Nxe4 {[%clk 0:00:56.4]} Nf6 {[%clk 0:00:56.0]} 5. Nf3 {[%clk 0:00:00.1]} 0-1
"""


def _print_summary(data: dict, score: dict, out_path: Path) -> None:
    print()
    print("=" * 52)
    print(f"  Jogador ............ {data['player']}")
    print(f"  Partidas ........... {data['games']}")
    print(f"  Indice TMM ......... {score['tmm_index']} / 100")
    print(f"  Custo por lance .... {data['acpl_wp']:.3f} win-prob")
    if data["losses"]:
        top = data["losses"][0]
        print(f"  Maior vazamento .... {top['label']} ({top['share']:.0%} do custo)")
    print(
        f"  Rating estimado .... {score['rating_current']} -> "
        f"{score['rating_potential']} (+{score['rating_gain']})"
    )
    if score["rating_range"][1] > score["rating_range"][0]:
        print(
            f"  Faixa de amostra ... {score['rating_range'][0]} a "
            f"{score['rating_range'][1]}"
        )
    print(f"  Relatorio .......... {out_path.resolve()}")
    print("=" * 52)


def _date_key(game) -> str:
    headers = game.headers
    raw = headers.get("UTCDate") or headers.get("Date") or ""
    return raw.replace("?", "0")


def cmd_analyze(args: argparse.Namespace) -> int:
    pgn_path = Path(args.pgn)
    if not pgn_path.exists():
        print(f"[ERRO] PGN nao encontrado: {pgn_path}")
        return 1

    started = time.time()
    text = pgn_path.read_text(encoding="utf-8", errors="replace")
    games = list(parse_games(text))
    if not games:
        print("[ERRO] Nenhuma partida encontrada no PGN.")
        return 1

    player = args.player or pick_player(games)
    games.sort(key=_date_key)

    selected = [game for game in games if player_color_of(game, player) is not None]
    if args.limit and args.limit > 0:
        selected = selected[-args.limit:]
    if not selected:
        names = sorted(
            {
                (game.headers.get(key) or "").strip()
                for game in games
                for key in ("White", "Black")
            }
        )
        print(f"[ERRO] Nenhuma partida de '{player}'.")
        print("       Nomes encontrados: " + ", ".join(name for name in names if name))
        return 1

    depth = args.depth or settings.depth
    threads = args.threads or settings.threads

    engine = None
    engine_label = ""
    if args.engine == "fake":
        engine = FakeEngine(depth=depth)
        engine_label = "fake (material)"
    else:
        path = settings.stockfish_path
        if not Path(path).exists():
            print("[ERRO] Stockfish nao encontrado em:")
            print(f"       {path}")
            print("       Rode RODAR.bat de novo (ele baixa) ou use --engine fake.")
            return 1
        try:
            engine = Engine(
                path, depth=depth, threads=threads, hash_mb=settings.hash_mb
            )
        except Exception as exc:  # noqa: BLE001
            print(f"[ERRO] Nao consegui iniciar o Stockfish: {exc}")
            return 1
        engine_label = f"Stockfish {engine.version}"

    print(f"Jogador: {player}")
    print(f"Partidas: {len(selected)} | profundidade {depth} | threads {threads}")
    print()

    results: list[dict] = []
    errors_found = 0
    skipped = 0
    engine_started = time.time()

    try:
        for index, game in enumerate(selected, 1):
            color = player_color_of(game, player)
            if color is None:
                continue
            try:
                result = evaluate_game(game, engine, color)
            except Exception as exc:  # noqa: BLE001
                skipped += 1
                print(f"  [AVISO] partida {index} ignorada: {exc}")
                continue
            results.append(result)
            errors_found += len(result["events"])
            if index % 25 == 0 or index == len(selected):
                elapsed = time.time() - engine_started
                rate = elapsed / index
                eta = rate * (len(selected) - index)
                print(
                    f"  {index:4d}/{len(selected)}  {elapsed:6.0f}s  "
                    f"faltam ~{eta:4.0f}s  erros={errors_found}"
                )
    finally:
        if engine is not None:
            engine.close()

    if skipped:
        print(f"  [AVISO] {skipped} partida(s) ignorada(s) por erro de leitura.")

    if not results:
        print("[ERRO] Nenhuma partida pode ser avaliada.")
        return 1

    data = build_report_data(results, player)
    rating = data["rating_current"] or 600
    score = missing_move_score(
        data["events"],
        data["events_by_game"],
        data["games"],
        rating,
        data["acpl_wp"],
    )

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
        "engine_label": engine_label,
        "depth": depth,
        "taxonomy_version": TAXONOMY_VERSION,
        "analysis_seconds": round(time.time() - started),
    }

    html = render_report(context)
    out_path = Path(args.out)
    if out_path.parent and not out_path.parent.exists():
        out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(html, encoding="utf-8")

    if args.json:
        summary = {
            "gerado_em": context["generated_at"],
            "jogador": data["player"],
            "partidas": data["games"],
            "periodo": [data["date_from"], data["date_to"]],
            "time_control": data["time_control"],
            "indice_tmm": score["tmm_index"],
            "acpl_winprob": data["acpl_wp"],
            "rating_atual": score["rating_current"],
            "rating_potencial": score["rating_potential"],
            "faixa": score["rating_range"],
            "categorias": score["by_category"],
            "insights": data["insights"],
            "curva_relogio": data["curve"],
            "flags": data["flags"],
            "conversao": data["conversion"],
        }
        Path(args.json).write_text(
            json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8"
        )

    _print_summary(data, score, out_path)
    return 0


def _classifier_checks() -> list[str]:
    """Testa as regras com posicoes e avaliacoes fixas. Sem engine."""
    import chess as _chess

    from app.classify.attribution import attribute_losses
    from app.classify.classifier import classify_move
    from app.features.see import fork_targets, see_capture

    failures: list[str] = []

    def check(name: str, ok: bool) -> None:
        if not ok:
            failures.append(name)

    def position(sans: list[str]) -> _chess.Board:
        b = _chess.Board()
        for san in sans:
            b.push_san(san)
        return b

    def play(b: _chess.Board, san: str) -> tuple[_chess.Move, _chess.Board]:
        move = b.parse_san(san)
        after = b.copy(stack=False)
        after.push(move)
        return move, after

    # 1. Cavalo pendurado (Nxe5 com o cavalo sem defesa)
    b = position(["e4", "e5", "Nf3", "Nc6"])
    move, after = play(b, "Nxe5")
    hung = classify_move(
        ply=5,
        move_number=3,
        mover=_chess.WHITE,
        board_before=b,
        move=move,
        board_after=after,
        cp_best_white=60,
        cp_played_white=-260,
        mate_best_white=None,
        pv_after=[],
        phase="abertura",
        clock_seconds=45.0,
    )
    check("peca pendurada", hung is not None and "hanging_piece" in hung.tags)
    check("apuro nao marca com 45s", hung is not None and "time_pressure" not in hung.tags)

    pressured = classify_move(
        ply=5,
        move_number=3,
        mover=_chess.WHITE,
        board_before=b,
        move=move,
        board_after=after,
        cp_best_white=60,
        cp_played_white=-260,
        mate_best_white=None,
        pv_after=[],
        phase="abertura",
        clock_seconds=7.0,
    )
    check("apuro marca com 7s", pressured is not None and "time_pressure" in pressured.tags)

    # 2. Mate perdido (Qxf7# disponivel, jogou Qf3)
    b = position(["e4", "e5", "Bc4", "Nc6", "Qh5", "Nf6"])
    move, after = play(b, "Qf3")
    mate = classify_move(
        ply=7,
        move_number=4,
        mover=_chess.WHITE,
        board_before=b,
        move=move,
        board_after=after,
        cp_best_white=9990,
        cp_played_white=120,
        mate_best_white=1,
        pv_after=[],
        phase="abertura",
        clock_seconds=40.0,
    )
    check("mate perdido", mate is not None and "missed_mate" in mate.tags)

    # 3. Troca ruim (Qxf7+ com o rei defendendo)
    b = position(["e4", "e5", "Qh5", "Nc6"])
    move, after = play(b, "Qxf7")
    check("see negativo", see_capture(b, move) <= -300)
    trade = classify_move(
        ply=5,
        move_number=3,
        mover=_chess.WHITE,
        board_before=b,
        move=move,
        board_after=after,
        cp_best_white=20,
        cp_played_white=-900,
        mate_best_white=None,
        pv_after=[],
        phase="abertura",
        clock_seconds=40.0,
    )
    check("troca ruim", trade is not None and "bad_trade" in trade.tags)

    # 4. Geometria do garfo: cavalo em c2 ataca rei e torre
    fork_board = _chess.Board("4k3/8/8/8/8/8/2n5/R3K3 w - - 0 1")
    targets = fork_targets(fork_board, _chess.C2, _chess.BLACK)
    check("garfo rei+torre", "a1" in targets and "e1" in targets)

    # 5. Split de tempo: 35% do custo vai para time_pressure
    cost, _ = attribute_losses(
        [
            {
                "primary_tag": "hanging_piece",
                "tags": ["hanging_piece", "time_pressure"],
                "wp_loss": 0.40,
            }
        ]
    )
    check(
        "split de tempo",
        abs(cost.get("hanging_piece", 0.0) - 0.26) < 1e-6
        and abs(cost.get("time_pressure", 0.0) - 0.14) < 1e-6,
    )

    # 6. Score fica dentro dos limites e nao satura no teto
    event = {
        "primary_tag": "hanging_piece",
        "tags": ["hanging_piece"],
        "wp_loss": 0.5,
        "phase": "meio-jogo",
    }
    score = missing_move_score(
        [event] * 40, [[event]] * 40, 40, 550, 0.067
    )
    check("indice 0-100", 0.0 <= score["tmm_index"] <= 100.0)
    check("ganho positivo", score["rating_gain"] > 0)
    check("ganho abaixo do teto", score["rating_gain"] <= 210)

    return failures


HANG_TEST_PGN = """
[Event "Integration hang"]
[Site "local"]
[Date "2026.02.02"]
[White "TestPlayer"]
[Black "Rival Z"]
[Result "0-1"]
[TimeControl "60"]
[Termination "Rival Z won by checkmate"]
[WhiteElo "500"]
[BlackElo "500"]

1. e4 {[%clk 0:00:59]} e5 {[%clk 0:00:59]} 2. Nf3 {[%clk 0:00:58]} Nc6 {[%clk 0:00:58]} 3. Nxe5 {[%clk 0:00:08]} Nxe5 {[%clk 0:00:40]} 4. d4 {[%clk 0:00:07]} 0-1
"""


def _pipeline_checks() -> list[str]:
    """Roda um erro plantado pelo pipeline inteiro, com engine fixo."""
    import chess as _chess

    from app.engine.wrapper import ScriptedEngine

    failures: list[str] = []
    game = next(parse_games(HANG_TEST_PGN))

    board = game.board()
    table: dict[str, tuple[int, int | None]] = {}
    for node in game.mainline():
        move = node.move
        if move is None:
            continue
        board.push(move)
        table[board.fen()] = (-300 if board.ply() == 5 else 0, None)

    result = evaluate_game(game, ScriptedEngine(table), _chess.WHITE)
    if len(result["events"]) != 1:
        failures.append(f"esperava 1 evento, veio {len(result['events'])}")
        return failures

    event = result["events"][0]
    if event["primary_tag"] != "hanging_piece":
        failures.append(f"tag primaria {event['primary_tag']}")
    if "time_pressure" not in event["tags"]:
        failures.append("time_pressure ausente")
    if event["san"] != "Nxe5":
        failures.append(f"lance errado: {event['san']}")
    if abs((event["clock_seconds"] or 0) - 8.0) > 0.2:
        failures.append(f"relogio errado: {event['clock_seconds']}")
    return failures


def cmd_selftest(args: argparse.Namespace) -> int:
    print("Self-test: pipeline completo sem Stockfish")
    games = list(parse_games(SELFTEST_PGN))
    print(f"  partidas lidas ....... {len(games)}")

    engine = FakeEngine()
    results = []
    try:
        for game in games:
            color = player_color_of(game, "TestPlayer")
            if color is None:
                continue
            results.append(evaluate_game(game, engine, color))
    finally:
        engine.close()

    if len(results) != 3:
        print(f"  [FALHOU] esperava 3 partidas, veio {len(results)}")
        return 1
    print("  avaliacao ........... ok")

    problems = _classifier_checks()
    if problems:
        print("  classificador ....... [FALHOU] " + ", ".join(problems))
        return 1
    print("  classificador ....... ok (6 regras)")

    problems = _pipeline_checks()
    if problems:
        print("  integracao .......... [FALHOU] " + ", ".join(problems))
        return 1
    print("  integracao .......... ok (erro plantado detectado)")

    data = build_report_data(results, "TestPlayer")
    if data["games"] != 3 or data["player_moves"] <= 0:
        print("  [FALHOU] agregacao vazia")
        return 1
    print(f"  agregacao ........... ok ({data['player_moves']} lances)")

    if data["flags"]["flagged"] != 1 or data["flags"]["flagged_winning"] != 1:
        print(f"  [FALHOU] flags inesperadas: {data['flags']}")
        return 1
    if (data["date_from"], data["date_to"]) != ("2026.01.01", "2026.05.01"):
        print(f"  [FALHOU] periodo fora de ordem: {data['date_from']}..{data['date_to']}")
        return 1
    if (data["rating_start"], data["rating_current"]) != (480, 520):
        print(
            "  [FALHOU] rating fora de ordem: "
            f"{data['rating_start']}..{data['rating_current']}"
        )
        return 1
    print(
        "  tempo/datas ......... ok "
        f"(1 flag ganho, {data['rating_start']}->{data['rating_current']})"
    )

    score = missing_move_score(
        data["events"],
        data["events_by_game"],
        data["games"],
        data["rating_current"] or 500,
        data["acpl_wp"],
    )
    print(f"  score ............... ok (indice {score['tmm_index']})")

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
        "engine_label": "fake (material)",
        "depth": 0,
        "taxonomy_version": TAXONOMY_VERSION,
        "analysis_seconds": 0,
    }
    html = render_report(context)
    if "The Missing Move" not in html:
        print("  [FALHOU] relatorio vazio")
        return 1

    out = Path("data") / "selftest.html"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(html, encoding="utf-8")
    print(f"  relatorio ........... ok ({out})")
    print()
    print("Tudo funcionando. Agora rode: RODAR.bat")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="tmm", description="The Missing Move — analise de padroes"
    )
    sub = parser.add_subparsers(dest="command", required=True)

    analyze = sub.add_parser("analyze", help="analisa um PGN e gera relatorio HTML")
    analyze.add_argument("--pgn", required=True, help="caminho do arquivo .pgn")
    analyze.add_argument("--out", default="relatorio.html", help="saida HTML")
    analyze.add_argument("--json", default="relatorio.json", help="resumo JSON")
    analyze.add_argument("--player", default=None, help="nome do jogador")
    analyze.add_argument("--limit", type=int, default=None, help="ultimas N partidas")
    analyze.add_argument("--depth", type=int, default=None, help="profundidade")
    analyze.add_argument("--threads", type=int, default=None, help="threads do engine")
    analyze.add_argument(
        "--engine", choices=["stockfish", "fake"], default="stockfish"
    )
    analyze.set_defaults(func=cmd_analyze)

    selftest = sub.add_parser("selftest", help="testa o pipeline sem Stockfish")
    selftest.set_defaults(func=cmd_selftest)
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    func = getattr(args, "func", None)
    if func is None:
        parser.print_help()
        return 1
    return func(args)


if __name__ == "__main__":
    sys.exit(main())
