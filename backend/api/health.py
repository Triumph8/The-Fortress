"""Health check. Does no network calls, so it is always fast."""

from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends

from .. import APP_NAME, __version__, settings_store
from ..crud import get_row
from .deps import get_conn

router = APIRouter(prefix="/api", tags=["health"])


@router.get("/health")
def health(conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    db_ok = conn.execute("SELECT 1").fetchone()[0] == 1
    version = conn.execute("SELECT MAX(version) FROM schema_version").fetchone()[0]
    active_id = settings_store.get(conn, "active_provider_id")
    active = get_row(conn, "ai_providers", active_id) if active_id else None
    return {
        "status": "ok" if db_ok else "degraded",
        "app": APP_NAME,
        "version": __version__,
        "database": {"ok": db_ok, "schema_version": version},
        "ai_provider": {
            "configured": bool(active and active["enabled"]),
            "name": active["name"] if active else None,
        },
    }
