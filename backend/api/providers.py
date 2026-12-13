from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends, HTTPException, Response

from .. import settings_store
from ..crud import delete_row, get_row, insert_row, list_rows, update_row
from ..providers import PROVIDER_KINDS, ProviderError, build_provider, describe_kinds
from ..schemas import ProviderCreate, ProviderUpdate
from .deps import changes, get_conn, or_404

router = APIRouter(prefix="/api/providers", tags=["providers"])


def _check_kind(kind: str | None) -> None:
    if kind is not None and kind not in PROVIDER_KINDS:
        raise HTTPException(status_code=422, detail=f"Unknown provider kind: {kind}")


@router.get("/kinds")
def kinds():
    return describe_kinds()


@router.get("")
def list_providers(conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    return list_rows(conn, "ai_providers", order="id ASC")


@router.post("", status_code=201)
def create_provider(body: ProviderCreate, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    _check_kind(body.kind)
    data = body.model_dump()
    data["enabled"] = int(data["enabled"])
    return insert_row(conn, "ai_providers", data)


@router.patch("/{provider_id}")
def update_provider(provider_id: int, body: ProviderUpdate, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    _check_kind(body.kind)
    return or_404(update_row(conn, "ai_providers", provider_id, changes(body)), "Provider")


@router.delete("/{provider_id}", status_code=204)
def delete_provider(provider_id: int, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    or_404(get_row(conn, "ai_providers", provider_id), "Provider")
    if settings_store.get(conn, "active_provider_id") == provider_id:
        settings_store.set_value(conn, "active_provider_id", None)
    delete_row(conn, "ai_providers", provider_id)
    return Response(status_code=204)


@router.post("/{provider_id}/test")
def test_provider(provider_id: int, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    """Contact the provider and list its models. Network call: may take seconds."""
    row = or_404(get_row(conn, "ai_providers", provider_id), "Provider")
    try:
        return build_provider(row).health()
    except ProviderError as exc:
        return {"ok": False, "error": str(exc), "models": []}
