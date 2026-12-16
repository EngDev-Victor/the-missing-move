"""API local do app (FastAPI)."""
from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import Body, FastAPI, HTTPException, Query
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from app.server import aggregate, analysis, db, ingest, sync

WEB_DIR = Path(__file__).resolve().parents[1] / "web"


class ConnectBody(BaseModel):
    username: str
    offline: bool = False


class ImportBody(BaseModel):
    pgn: str
    username: str | None = None
    max_games: int = 500


class RetryBody(BaseModel):
    all: bool = False


class ResetBody(BaseModel):
    scope: str = "analysis"


class AnswerBody(BaseModel):
    uci: str


def _error(message: str, status: int = 400) -> HTTPException:
    return HTTPException(status_code=status, detail={"message": message})


@asynccontextmanager
async def lifespan(app: FastAPI):
    db.init_db()
    analysis.worker.start()
    sync.worker.start()
    try:
        yield
    finally:
        analysis.worker.stop()
        sync.worker.stop()


def create_app() -> FastAPI:
    app = FastAPI(title="The Missing Move", version=db.APP_VERSION, lifespan=lifespan)
    if WEB_DIR.exists():
        app.mount("/static", StaticFiles(directory=str(WEB_DIR)), name="static")

    @app.get("/")
    def index():
        index_file = WEB_DIR / "index.html"
        if not index_file.exists():
            return HTMLResponse("<h1>The Missing Move</h1><p>Interface não encontrada.</p>")
        return FileResponse(str(index_file))

    @app.get("/favicon.ico")
    def favicon():
        return HTMLResponse("", status_code=204)

    # ------------------------------------------------------------------
    # Estado / conta
    # ------------------------------------------------------------------
    @app.get("/api/state")
    def state():
        profile = db.profile()
        counts = db.counts("all")
        return {
            "profile": profile,
            "counts": counts,
            "settings": db.get_settings(),
            "engine": analysis.engine_status(),
            "sync": {
                "status": db.get_meta("sync_status", "idle"),
                "message": db.get_meta("sync_message", ""),
                "last": db.get_meta("sync_last", ""),
                "last_try": db.get_meta("sync_last_try", ""),
                "new": db.get_meta("sync_new", 0),
            },
            "analysis": {
                "message": db.get_meta("analysis_message", ""),
                "last": db.get_meta("analysis_last", ""),
                "generation": db.get_meta("analysis_generation", 0),
                "engine_message": db.get_meta("engine_message", ""),
            },
            "version": db.APP_VERSION,
            "has_data": counts["games"] > 0,
        }

    @app.post("/api/connect")
    def connect(body: ConnectBody):
        username = ingest.normalize_username(body.username)
        if not username:
            raise _error("Digite seu usuário do Chess.com.")
        if body.offline:
            db.upsert_profile(
                {
                    "username": username,
                    "platform": "local",
                    "display_name": username,
                    "url": f"https://www.chess.com/member/{username}",
                }
            )
            db.set_meta("sync_status", "idle")
            db.set_meta(
                "sync_message",
                "Conta local. Importe um PGN em Configurações para começar.",
            )
            return {"profile": db.profile(), "offline": True}

        try:
            profile_data = ingest.fetch_profile(username)
            profile_data["country"] = ingest._clean_country(profile_data.get("country"))
            profile_data.update(ingest.fetch_stats(username))
            db.upsert_profile(profile_data)
        except ingest.ChessComError as exc:
            raise HTTPException(
                status_code=502,
                detail={
                    "message": str(exc),
                    "can_offline": True,
                    "username": username,
                },
            ) from exc
        db.set_meta("sync_status", "idle")
        db.set_meta("sync_message", "Conta conectada. Preparando sincronização...")
        sync.worker.trigger()
        return {"profile": db.profile(), "offline": False}

    @app.post("/api/disconnect")
    def disconnect():
        db.delete_profile()
        db.set_meta("sync_status", "idle")
        db.set_meta("sync_message", "")
        return {"ok": True}

    # ------------------------------------------------------------------
    # Entrada de partidas
    # ------------------------------------------------------------------
    @app.post("/api/sync")
    def sync_now():
        profile = db.profile()
        if not profile:
            raise _error("Conecte uma conta antes de sincronizar.")
        db.set_meta("sync_status", "running")
        db.set_meta("sync_message", "Sincronização solicitada...")
        sync.worker.trigger(force=True)
        return {"ok": True, "message": "Sincronização iniciada."}

    @app.post("/api/import/pgn")
    def import_pgn(body: ImportBody):
        if not body.pgn.strip():
            raise _error("O arquivo PGN está vazio.")
        if len(body.pgn) > 40_000_000:
            raise _error("PGN muito grande. Exporte por mês e importe em partes.")
        try:
            result = ingest.ingest_pgn(
                body.pgn,
                username=body.username,
                max_games=max(1, min(2000, int(body.max_games or 500))),
            )
        except ValueError as exc:
            raise _error(str(exc)) from exc
        except Exception as exc:  # noqa: BLE001
            raise _error(f"Não consegui importar o PGN: {exc}") from exc
        return result

    @app.post("/api/analyze/retry")
    def retry_analysis(body: RetryBody):
        count = db.retry_analysis(all_games=body.all)
        if body.all:
            analysis.reset_engine()
        return {"ok": True, "games": count}

    # ------------------------------------------------------------------
    # Telas
    # ------------------------------------------------------------------
    @app.get("/api/dashboard")
    def dashboard(period: str | None = None):
        return aggregate.dashboard_payload(period)

    @app.get("/api/games")
    def games(
        status: str | None = None,
        result: str | None = None,
        color: str | None = None,
        opening: str | None = None,
        tag: str | None = None,
        period: str | None = None,
        limit: int = 40,
        offset: int = 0,
    ):
        rows, total, period_meta = db.query_games(
            status=status,
            result=result,
            color=color,
            opening=opening,
            tag=tag,
            period=period,
            limit=limit,
            offset=offset,
        )
        return {
            "games": rows,
            "total": total,
            "limit": limit,
            "offset": offset,
            "period": period_meta.get("period"),
            "period_label": period_meta.get("label"),
        }

    @app.get("/api/games/{game_id}")
    def game_detail(game_id: int):
        payload = aggregate.review_payload(game_id)
        if payload is None:
            raise _error("Partida não encontrada.", 404)
        return payload

    @app.get("/api/patterns")
    def patterns(period: str | None = None):
        return aggregate.patterns_payload(period)

    @app.get("/api/patterns/{key:path}")
    def pattern_detail(key: str, period: str | None = None):
        payload = aggregate.pattern_detail(key, period)
        if payload is None:
            raise _error("Padrão não encontrado.", 404)
        return payload

    @app.get("/api/openings")
    def openings(color: str | None = None, period: str | None = None):
        return aggregate.openings_payload(color, period)

    @app.get("/api/progress")
    def progress(period: str | None = None):
        return aggregate.progress_payload(period)

    @app.get("/api/events")
    def events(
        tag: str | None = None,
        severity: str | None = None,
        phase: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ):
        return aggregate.events_payload(
            tag=tag, severity=severity, phase=phase, limit=limit, offset=offset
        )

    @app.get("/api/drills")
    def drills(
        limit: int = 20,
        tag: str | None = None,
        motif: str | None = None,
        period: str | None = None,
    ):
        return aggregate.drills_payload(limit=limit, tag=tag, motif=motif, period=period)

    @app.get("/api/drills/stats")
    def drill_stats(period: str | None = None):
        return aggregate._drill_stats(period)

    @app.post("/api/drills/{drill_id}/answer")
    def drill_answer(drill_id: int, body: AnswerBody, period: str | None = None):
        try:
            payload = aggregate.answer_drill(drill_id, body.uci, period)
        except ValueError as exc:
            raise _error(str(exc)) from exc
        if payload is None:
            raise _error("Exercício não encontrado.", 404)
        return payload

    # ------------------------------------------------------------------
    # Configuracoes
    # ------------------------------------------------------------------
    @app.get("/api/settings")
    def settings_get():
        return aggregate.settings_payload()

    @app.post("/api/settings")
    def settings_post(patch: dict[str, Any] = Body(...)):
        before = db.get_settings()
        updated = db.save_settings(patch)
        if any(
            before.get(key) != updated.get(key)
            for key in ("depth", "threads", "hash_mb")
        ):
            analysis.reset_engine()
        return {"settings": updated}

    @app.post("/api/reset")
    def reset(body: ResetBody):
        if body.scope == "all":
            db.clear_all()
            analysis.reset_engine()
        else:
            db.clear_analysis()
        return {"ok": True, "scope": body.scope, "counts": db.counts()}

    # ------------------------------------------------------------------
    # Exportacao
    # ------------------------------------------------------------------
    @app.get("/api/export/report")
    def export_report():
        try:
            html = aggregate.export_report()
        except ValueError as exc:
            raise _error(str(exc)) from exc
        return HTMLResponse(
            html,
            headers={
                "Content-Disposition": "attachment; filename=the-missing-move.html"
            },
        )

    @app.get("/api/export/json")
    def export_json():
        payload = aggregate.dashboard_payload()
        import json

        return HTMLResponse(
            json.dumps(payload, ensure_ascii=False, default=str),
            media_type="application/json",
            headers={
                "Content-Disposition": "attachment; filename=the-missing-move.json"
            },
        )

    # Os arquivos do frontend usam caminhos relativos (styles.css, js/app.js).
    # Montar a raiz no fim deixa as rotas /api/* com prioridade.
    if WEB_DIR.exists():
        app.mount("/", StaticFiles(directory=str(WEB_DIR), html=True), name="web")

    return app


app = create_app()
