from __future__ import annotations

import sqlite3
from typing import Optional

from fastapi import APIRouter, Depends, Response

from knowledge.service import search

from ..crud import delete_row, get_row, insert_row, update_row
from ..schemas import KnowledgeCreate, KnowledgeUpdate
from .deps import changes, check_fk, get_conn, or_404

router = APIRouter(prefix="/api/knowledge", tags=["knowledge"])


@router.get("")
def list_documents(q: str = "", project_id: Optional[int] = None, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    return search(conn, q, project_id)


@router.post("", status_code=201)
def create_document(body: KnowledgeCreate, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    check_fk(conn, "projects", body.project_id, "Project")
    return insert_row(conn, "knowledge_documents", body.model_dump())


@router.get("/{doc_id}")
def get_document(doc_id: int, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    return or_404(get_row(conn, "knowledge_documents", doc_id), "Document")


@router.patch("/{doc_id}")
def update_document(doc_id: int, body: KnowledgeUpdate, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    check_fk(conn, "projects", body.project_id, "Project")
    return or_404(update_row(conn, "knowledge_documents", doc_id, changes(body)), "Document")


@router.delete("/{doc_id}", status_code=204)
def delete_document(doc_id: int, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    or_404(get_row(conn, "knowledge_documents", doc_id), "Document")
    delete_row(conn, "knowledge_documents", doc_id)
    return Response(status_code=204)
