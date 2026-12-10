"""Prepara o ambiente: copia o PGN e baixa o Stockfish se necessario."""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
SF_DIR = DATA / "stockfish"
SF_EXE = SF_DIR / "stockfish.exe"

CANDIDATES = [
    "https://github.com/official-stockfish/Stockfish/releases/download/sf_19/stockfish-windows-x86-64-universal.zip",
    "https://github.com/official-stockfish/Stockfish/releases/download/sf_18/stockfish-windows-x86-64-avx2.zip",
    "https://github.com/official-stockfish/Stockfish/releases/download/sf_18/stockfish-windows-x86-64-sse41-popcnt.zip",
]

UA = {"User-Agent": "the-missing-move/0.1"}


def works(exe: Path) -> bool:
    try:
        # input= fecha o stdin; sem isso o Stockfish fica esperando comandos
        # para sempre e o run estoura o timeout, descartando um binario bom.
        out = subprocess.run(
            [str(exe)],
            input="uci\nquit\n",
            capture_output=True,
            text=True,
            timeout=25,
        )
        return "uciok" in (out.stdout + out.stderr).lower()
    except Exception:
        return False


def download(url: str, dest: Path) -> None:
    print(f"  baixando {url.rsplit('/', 1)[-1]} ...")
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=180) as resp, open(dest, "wb") as fh:
        shutil.copyfileobj(resp, fh)


def copy_pgn() -> None:
    folder = DATA / "pgn"
    folder.mkdir(parents=True, exist_ok=True)
    dst = folder / "rakerls.pgn"
    if dst.exists():
        return

    # Junta qualquer .pgn que o usuario tenha colocado na pasta. O Chess.com
    # exporta um arquivo por mes, entao isso evita ter que mesclar na mao.
    parts = sorted(item for item in folder.glob("*.pgn") if item != dst)
    if parts:
        merged = "\n\n".join(
            item.read_text(encoding="utf-8", errors="replace") for item in parts
        )
        dst.write_text(merged, encoding="utf-8")
        print(f"  {len(parts)} arquivo(s) PGN juntados em {dst}")
        return

    tmp = os.environ.get("TEMP") or os.environ.get("TMP")
    src = Path(tmp) / "chesscom-bullet-filtrado.pgn" if tmp else None
    if src is not None and src.exists():
        shutil.copy(src, dst)
        print(f"  PGN copiado para {dst}")
        return
    print("  [AVISO] PGN nao encontrado.")
    print(f"  Salve suas partidas em: {dst}")
    print("  Ou arraste o arquivo .pgn para cima do RODAR.bat.")


def main() -> int:
    print("[1/2] Arquivos")
    DATA.mkdir(exist_ok=True)
    SF_DIR.mkdir(parents=True, exist_ok=True)
    copy_pgn()

    print("[2/2] Stockfish")
    if SF_EXE.exists() and works(SF_EXE):
        print(f"  ja instalado: {SF_EXE}")
        return 0

    tmpdir = Path(tempfile.mkdtemp(prefix="tmm-sf-"))
    for url in CANDIDATES:
        try:
            zip_path = tmpdir / "sf.zip"
            download(url, zip_path)
            extract = tmpdir / "extract"
            shutil.rmtree(extract, ignore_errors=True)
            extract.mkdir(parents=True, exist_ok=True)
            with zipfile.ZipFile(zip_path) as zf:
                zf.extractall(extract)
            exes = sorted(extract.rglob("stockfish*.exe"))
            if not exes:
                print("  zip sem executavel, tentando proximo")
                continue
            # Prefere o binario base: os com sufixo de CPU (avx2, bmi2...)
            # podem nao rodar em maquinas antigas.
            generic = [
                exe
                for exe in exes
                if not any(
                    tag in exe.stem.lower()
                    for tag in ("avx2", "avx512", "sse41", "bmi2", "vnni")
                )
            ]
            shutil.copy((generic or exes)[0], SF_EXE)
            if works(SF_EXE):
                print(f"  instalado: {SF_EXE}")
                return 0
            print("  executavel nao respondeu, tentando proximo")
            SF_EXE.unlink(missing_ok=True)
        except Exception as exc:  # noqa: BLE001
            print(f"  falhou: {exc}")

    print("  [AVISO] Nao consegui baixar o Stockfish automaticamente.")
    print("  Baixe em https://stockfishchess.org/download/windows/")
    print(f"  e salve como: {SF_EXE}")
    print("  O relatorio precisa dele. Para testar sem engine: --engine fake")
    return 0


if __name__ == "__main__":
    sys.exit(main())
