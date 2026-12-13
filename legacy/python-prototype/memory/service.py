"""Memory rules for The Fortress.

Two kinds of memory are kept strictly apart:

* explicit  — a fact the user stated or entered directly. Active immediately.
* inferred  — something derived from a conversation. It must cite the
              message it came from, carries a confidence score, and starts in
              `pending_review`. It is never used as context until the user
              confirms it, and confirming it does NOT relabel it as explicit.

Nothing in the application fabricates memories: every write goes through
these functions and needs either a direct user action or a source message.
"""

from __future__ import annotations

import sqlite3
from typing import Any

from backend.crud import get_row, insert_row, list_rows, now, update_row


class MemoryError(ValueError):
    pass


def create_explicit(conn: sqlite3.Connection, content: str, category: str = "general") -> dict[str, Any]:
    content = content.strip()
    if not content:
        raise MemoryError("Memory content cannot be empty")
    return insert_row(conn, "memories", {
        "content": content,
        "category": category.strip() or "general",
        "source_type": "explicit",
        "status": "active",
        "confidence": None,
    })


def propose_inferred(conn: sqlite3.Connection, content: str, source_message_id: int,
                     confidence: float, category: str = "general") -> dict[str, Any]:
    content = content.strip()
    if not content:
        raise MemoryError("Memory content cannot be empty")
    if not 0.0 <= confidence <= 1.0:
        raise MemoryError("Confidence must be between 0 and 1")
    if get_row(conn, "messages", source_message_id) is None:
        raise MemoryError("An inferred memory must cite an existing source message")
    return insert_row(conn, "memories", {
        "content": content,
        "category": category.strip() or "general",
        "source_type": "inferred",
        "status": "pending_review",
        "confidence": confidence,
        "source_message_id": source_message_id,
    })


def confirm(conn: sqlite3.Connection, memory_id: int) -> dict[str, Any] | None:
    return update_row(conn, "memories", memory_id, {"status": "active", "reviewed_at": now()})


def archive(conn: sqlite3.Connection, memory_id: int) -> dict[str, Any] | None:
    return update_row(conn, "memories", memory_id, {"status": "archived", "reviewed_at": now()})


def list_memories(conn: sqlite3.Connection, source_type: str | None = None,
                  status: str | None = None) -> list[dict[str, Any]]:
    clauses, params = [], []
    if source_type:
        clauses.append("source_type = ?")
        params.append(source_type)
    if status:
        clauses.append("status = ?")
        params.append(status)
    return list_rows(conn, "memories", " AND ".join(clauses), tuple(params))


def context_memories(conn: sqlite3.Connection, limit: int = 50) -> list[dict[str, Any]]:
    """Memories that may be shown to a model: active ones only."""
    return list_rows(conn, "memories", "status = 'active'", order="source_type ASC, updated_at DESC",
                     limit=limit)
