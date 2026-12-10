from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data"


def _int_env(name: str, default: int) -> int:
    raw = os.environ.get(name, "")
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError:
        return default


class Settings:
    def __init__(self) -> None:
        self.root = ROOT
        self.data = DATA
        self.stockfish_path = os.environ.get("STOCKFISH_PATH") or str(
            DATA / "stockfish" / "stockfish.exe"
        )
        self.depth = _int_env("TMM_DEPTH", 12)
        self.threads = _int_env("TMM_THREADS", max(1, (os.cpu_count() or 4) // 2))
        self.hash_mb = _int_env("TMM_HASH_MB", 256)


settings = Settings()
