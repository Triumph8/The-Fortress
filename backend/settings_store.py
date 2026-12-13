"""Typed access to the key/value settings table (values stored as JSON)."""

from __future__ import annotations

import json
import sqlite3
from typing import Any

from .crud import now

# Settings the UI is allowed to change, with the JSON types they accept.
ALLOWED: dict[str, tuple[type, ...]] = {
    "user_display_name": (str,),
    "active_provider_id": (int, type(None)),
    "personality": (str,),
    "context_message_limit": (int,),
    "reduce_motion": (bool,),
}


def get_all(conn: sqlite3.Connection) -> dict[str, Any]:
    return {r["key"]: json.loads(r["value"]) for r in conn.execute("SELECT key, value FROM settings")}


def get(conn: sqlite3.Connection, key: str, default: Any = None) -> Any:
    row = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
    return json.loads(row["value"]) if row else default


def set_value(conn: sqlite3.Connection, key: str, value: Any) -> None:
    if key not in ALLOWED:
        raise KeyError(key)
    types = ALLOWED[key]
    # bool is a subclass of int; don't let True pass as a provider id.
    if not isinstance(value, types) or (isinstance(value, bool) and bool not in types):
        raise TypeError(f"{key} expects {', '.join(t.__name__ for t in types)}")
    if key == "context_message_limit" and not 1 <= value <= 200:
        raise ValueError("context_message_limit must be between 1 and 200")
    conn.execute(
        "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)"
        " ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        (key, json.dumps(value), now()),
    )
