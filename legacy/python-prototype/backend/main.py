"""Application factory. Run with:  python -m backend"""

from __future__ import annotations

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from . import APP_NAME, __version__
from .api import agents, conversations, data, health, knowledge, memories, projects, providers, settings
from .config import Config, load_config
from .db import Database


def create_app(config: Config | None = None) -> FastAPI:
    config = config or load_config()
    db = Database(config.db_path)
    db.initialize()

    app = FastAPI(title=APP_NAME, version=__version__, docs_url="/api/docs", redoc_url=None,
                  openapi_url="/api/openapi.json")
    app.state.config = config
    app.state.db = db

    for module in (health, conversations, projects, knowledge, memories, agents, settings, providers, data):
        app.include_router(module.router)

    @app.api_route("/api/{path:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
                   include_in_schema=False)
    def api_not_found(path: str):
        return JSONResponse({"detail": f"No API route: /api/{path}"}, status_code=404)

    # The interface is plain static files: no build step.
    app.mount("/", StaticFiles(directory=config.frontend_dir, html=True), name="frontend")
    return app
