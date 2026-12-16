"""Roda o app e salva um log com tudo que aparecer no console.

Uso (na pasta do projeto):
  .venv\Scripts\python scripts\run_with_log.py
"""
from __future__ import annotations

import datetime
import os
import platform
import subprocess
import sys
from pathlib import Path


def main() -> int:
    root = Path(__file__).resolve().parents[1]
    log_dir = root / "data" / "logs"
    log_dir.mkdir(parents=True, exist_ok=True)

    stamp = datetime.datetime.now().strftime("%Y-%m-%d_%H-%M-%S")
    log_path = log_dir / f"app-{stamp}.log"
    latest_path = log_dir / "ultimo.log"

    cmd = [sys.executable, "-u", "-m", "app.server.main"]
    env = os.environ.copy()
    env.setdefault("PYTHONUNBUFFERED", "1")
    env.setdefault("TMM_OPEN_BROWSER", "1")

    header = [
        "# The Missing Move - log",
        f"# data: {datetime.datetime.now().isoformat(timespec='seconds')}",
        f"# pasta: {root}",
        f"# python: {sys.version.replace(os.linesep, ' ')}",
        f"# plataforma: {platform.platform()}",
        f"# comando: {' '.join(cmd)}",
        "",
    ]

    print("=" * 56)
    print("  THE MISSING MOVE  -  modo com log")
    print("=" * 56)
    print(f"  Log: {log_path}")
    print("  Abra no navegador: http://127.0.0.1:8765")
    print("  Para encerrar: pressione Ctrl+C")
    print()

    with open(log_path, "w", encoding="utf-8", buffering=1) as log_file:
        log_file.write("\n".join(header) + "\n")
        process = subprocess.Popen(
            cmd,
            cwd=str(root),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            env=env,
        )
        try:
            assert process.stdout is not None
            for line in process.stdout:
                sys.stdout.write(line)
                sys.stdout.flush()
                log_file.write(line)
        except KeyboardInterrupt:
            print("\nEncerrando...")
            try:
                process.terminate()
            except Exception:
                pass
        finally:
            try:
                code = process.wait(timeout=10)
            except Exception:
                try:
                    process.kill()
                except Exception:
                    pass
                code = process.wait()
            footer = f"\n# codigo de saida: {code}\n"
            log_file.write(footer)

    # Copia como "ultimo.log" para facilitar achar.
    try:
        latest_path.write_text(log_path.read_text(encoding="utf-8", errors="replace"), encoding="utf-8")
    except Exception:
        pass

    print()
    print(f"Log salvo em: {log_path}")
    print(f"Copia rapida: {latest_path}")
    return code


if __name__ == "__main__":
    raise SystemExit(main())
