"""Shared FastAPI dependencies and helpers."""

from __future__ import annotations

import sqlite3
from typing import Any, Iterator

from fastapi import HTTPException, Request
from pydantic import BaseModel


def get_conn(request: Request) -> Iterator[sqlite3.Connection]:
    """One connection per request, committed when the endpoint returns.

    Always use as Depends(get_conn, scope="function"): with FastAPI's default
    scope the commit would run *after* the response is sent, so the browser
    could be told "saved" and then not find the row on its next request.
    """
    with request.app.state.db.session() as conn:
        yield conn


def or_404(row: dict[str, Any] | None, what: str = "Item") -> dict[str, Any]:
    if row is None:
        raise HTTPException(status_code=404, detail=f"{what} not found")
    return row


def changes(body: BaseModel) -> dict[str, Any]:
    """Fields the client actually sent; bools stored as 0/1."""
    data = body.model_dump(exclude_unset=True)
    return {k: int(v) if isinstance(v, bool) else v for k, v in data.items()}


def check_fk(conn: sqlite3.Connection, table: str, row_id: int | None, what: str) -> None:
    if row_id is not None and conn.execute(f"SELECT 1 FROM {table} WHERE id = ?", (row_id,)).fetchone() is None:
        raise HTTPException(status_code=422, detail=f"{what} {row_id} does not exist")
