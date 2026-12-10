"""Ponto de entrada: sobe o servidor local e abre o navegador."""
from __future__ import annotations

import os
import socket
import threading
import time
import webbrowser

import uvicorn

from app.server.api import app


def _free_port(start: int = 8765) -> int:
    for port in range(start, start + 30):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            try:
                sock.bind(("127.0.0.1", port))
            except OSError:
                continue
            return port
    return start


def main() -> None:
    port = int(os.environ.get("TMM_PORT") or _free_port())
    url = f"http://127.0.0.1:{port}"
    print("=" * 56)
    print("  THE MISSING MOVE  -  seu treinador de bullet")
    print("=" * 56)
    print(f"  Abra no navegador: {url}")
    print("  Para encerrar: feche esta janela ou pressione Ctrl+C")
    print()
    if os.environ.get("TMM_OPEN_BROWSER") == "1":
        def _open() -> None:
            time.sleep(1.4)
            try:
                webbrowser.open(url)
            except Exception:
                pass

        threading.Thread(target=_open, daemon=True).start()
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="info")


if __name__ == "__main__":
    main()
