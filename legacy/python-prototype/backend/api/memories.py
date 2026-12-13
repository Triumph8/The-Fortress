from __future__ import annotations

import sqlite3
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Response

from memory import service

from ..crud import delete_row, get_row, update_row
from ..schemas import InferredMemoryCreate, MemoryCreate, MemoryUpdate
from .deps import changes, get_conn, or_404

router = APIRouter(prefix="/api/memories", tags=["memories"])


@router.get("")
def list_memories(
    source_type: Optional[Literal["explicit", "inferred"]] = None,
    status: Optional[Literal["active", "pending_review", "archived"]] = None,
    conn: sqlite3.Connection = Depends(get_conn, scope="function"),
):
    return service.list_memories(conn, source_type, status)


@router.post("", status_code=201)
def create_explicit_memory(body: MemoryCreate, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    try:
        return service.create_explicit(conn, body.content, body.category)
    except service.MemoryError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/inferred", status_code=201)
def propose_inferred_memory(body: InferredMemoryCreate, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    """For future extraction agents. Always lands in pending_review."""
    try:
        return service.propose_inferred(conn, body.content, body.source_message_id, body.confidence, body.category)
    except service.MemoryError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.patch("/{memory_id}")
def update_memory(memory_id: int, body: MemoryUpdate, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    return or_404(update_row(conn, "memories", memory_id, changes(body)), "Memory")


@router.post("/{memory_id}/confirm")
def confirm_memory(memory_id: int, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    return or_404(service.confirm(conn, memory_id), "Memory")


@router.post("/{memory_id}/archive")
def archive_memory(memory_id: int, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    return or_404(service.archive(conn, memory_id), "Memory")


@router.delete("/{memory_id}", status_code=204)
def delete_memory(memory_id: int, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    or_404(get_row(conn, "memories", memory_id), "Memory")
    delete_row(conn, "memories", memory_id)
    return Response(status_code=204)
