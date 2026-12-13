"""Knowledge library queries.

Phase 1 uses plain substring search (fast enough for thousands of notes on
this hardware). Full-text (SQLite FTS5) and embeddings come later.
"""

from __future__ import annotations

import sqlite3
from typing import Any

from backend.crud import list_rows


def search(conn: sqlite3.Connection, query: str = "", project_id: int | None = None) -> list[dict[str, Any]]:
    clauses, params = [], []
    if query.strip():
        like = f"%{query.strip()}%"
        clauses.append("(title LIKE ? OR content LIKE ? OR tags LIKE ?)")
        params += [like, like, like]
    if project_id is not None:
        clauses.append("project_id = ?")
        params.append(project_id)
    return list_rows(conn, "knowledge_documents", " AND ".join(clauses), tuple(params))
