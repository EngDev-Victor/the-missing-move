"""Sincronizacao em segundo plano enquanto o app esta aberto."""
from __future__ import annotations

import threading

from app.server import db, ingest


class SyncWorker:
    def __init__(self) -> None:
        self._thread: threading.Thread | None = None
        self._stop = threading.Event()
        self._wake = threading.Event()
        self._running = False
        self._first_run = True
        self._forced = False

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._loop, name="tmm-sync", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._wake.set()

    def trigger(self, force: bool = True) -> None:
        if force:
            self._forced = True
        self._wake.set()

    def is_running(self) -> bool:
        return self._running

    def _loop(self) -> None:
        while not self._stop.is_set():
            config = db.get_settings()
            auto = bool(config.get("auto_sync"))
            wait = 300.0 if auto else 60.0
            if self._first_run:
                self._first_run = False
                if auto and db.profile():
                    self._wake.set()
            self._wake.wait(wait)
            self._wake.clear()
            if self._stop.is_set():
                break
            if not auto and not self._forced:
                continue
            self._forced = False
            self._run_once()

    def _run_once(self) -> None:
        if self._running:
            return
        profile = db.profile()
        if not profile:
            return
        self._running = True
        db.set_meta("sync_requested", False)
        db.set_meta("sync_status", "running")
        db.set_meta("sync_message", "Buscando partidas no Chess.com...")
        db.set_meta("sync_last_try", db.now_iso())
        started = db.now_iso()
        try:
            config = db.get_settings()
            result = ingest.sync_chesscom(
                profile["username"],
                time_classes=config.get("time_classes") or ["bullet"],
                max_new=int(config.get("max_games") or 300),
                progress=lambda message: db.set_meta("sync_message", message),
            )
            message = f"{result['new']} partida(s) nova(s). Total: {result['total']}."
            db.set_meta("sync_status", "ok")
            db.set_meta("sync_message", message)
            db.set_meta("sync_last", db.now_iso())
            db.set_meta("sync_new", result["new"])
        except ingest.ChessComError as exc:
            db.set_meta("sync_status", "error")
            db.set_meta("sync_message", str(exc))
            db.set_meta("sync_last", db.now_iso())
        except Exception as exc:  # noqa: BLE001
            db.set_meta("sync_status", "error")
            db.set_meta("sync_message", f"Falha na sincronização: {exc}")
            db.set_meta("sync_last", db.now_iso())
        finally:
            db.set_meta("sync_started", started)
            self._running = False


worker = SyncWorker()
