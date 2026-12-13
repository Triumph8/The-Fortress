from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends, HTTPException

from personality.loader import list_personalities

from .. import settings_store
from ..schemas import SettingUpdate
from .deps import check_fk, get_conn

router = APIRouter(prefix="/api/settings", tags=["settings"])


@router.get("")
def get_settings(conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    return settings_store.get_all(conn)


@router.get("/personalities")
def personalities():
    return list_personalities()


@router.put("/{key}")
def put_setting(key: str, body: SettingUpdate, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    if key == "active_provider_id" and body.value is not None:
        check_fk(conn, "ai_providers", body.value if isinstance(body.value, int) else -1, "Provider")
    try:
        settings_store.set_value(conn, key, body.value)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=f"Unknown setting: {key}") from exc
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return settings_store.get_all(conn)
