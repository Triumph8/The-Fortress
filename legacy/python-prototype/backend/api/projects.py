from __future__ import annotations

import sqlite3
from typing import Optional

from fastapi import APIRouter, Depends, Response

from ..crud import delete_row, get_row, insert_row, list_rows, update_row
from ..schemas import ProjectCreate, ProjectUpdate
from .deps import changes, get_conn, or_404

router = APIRouter(prefix="/api/projects", tags=["projects"])


@router.get("")
def list_projects(status: Optional[str] = None, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    projects = list_rows(conn, "projects", "status = ?" if status else "", (status,) if status else ())
    counts = {
        r["project_id"]: (r["c"], r["k"]) for r in conn.execute(
            "SELECT p.id AS project_id,"
            " (SELECT COUNT(*) FROM conversations c WHERE c.project_id = p.id) AS c,"
            " (SELECT COUNT(*) FROM knowledge_documents k WHERE k.project_id = p.id) AS k"
            " FROM projects p")
    }
    for p in projects:
        p["conversation_count"], p["document_count"] = counts.get(p["id"], (0, 0))
    return projects


@router.post("", status_code=201)
def create_project(body: ProjectCreate, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    return insert_row(conn, "projects", body.model_dump())


@router.get("/{project_id}")
def get_project(project_id: int, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    return or_404(get_row(conn, "projects", project_id), "Project")


@router.patch("/{project_id}")
def update_project(project_id: int, body: ProjectUpdate, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    return or_404(update_row(conn, "projects", project_id, changes(body)), "Project")


@router.delete("/{project_id}", status_code=204)
def delete_project(project_id: int, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    or_404(get_row(conn, "projects", project_id), "Project")
    delete_row(conn, "projects", project_id)  # linked items are kept, unlinked
    return Response(status_code=204)
