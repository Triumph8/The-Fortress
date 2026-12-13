"""Small, generic row helpers.

Table and column names are only ever supplied by application code (never by
request data), and values always go through SQLite parameters.
"""

from __future__ import annotations

import sqlite3
from datetime import datetime, timezone
from typing import Any


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def as_dict(row: sqlite3.Row | None) -> dict[str, Any] | None:
    return dict(row) if row is not None else None


def list_rows(
    conn: sqlite3.Connection,
    table: str,
    where: str = "",
    params: tuple = (),
    order: str = "updated_at DESC",
    limit: int = 500,
) -> list[dict[str, Any]]:
    sql = f"SELECT * FROM {table}"
    if where:
        sql += f" WHERE {where}"
    sql += f" ORDER BY {order} LIMIT ?"
    return [dict(r) for r in conn.execute(sql, (*params, limit))]


def get_row(conn: sqlite3.Connection, table: str, row_id: int) -> dict[str, Any] | None:
    return as_dict(conn.execute(f"SELECT * FROM {table} WHERE id = ?", (row_id,)).fetchone())


def insert_row(conn: sqlite3.Connection, table: str, data: dict[str, Any]) -> dict[str, Any]:
    ts = now()
    data = {**data, "created_at": ts}
    if table != "messages":
        data["updated_at"] = ts
    cols = ", ".join(data)
    marks = ", ".join("?" for _ in data)
    cur = conn.execute(f"INSERT INTO {table} ({cols}) VALUES ({marks})", tuple(data.values()))
    return get_row(conn, table, cur.lastrowid)  # type: ignore[return-value]


def update_row(
    conn: sqlite3.Connection, table: str, row_id: int, data: dict[str, Any]
) -> dict[str, Any] | None:
    if get_row(conn, table, row_id) is None:
        return None
    if data:
        data = {**data, "updated_at": now()}
        assignments = ", ".join(f"{col} = ?" for col in data)
        conn.execute(f"UPDATE {table} SET {assignments} WHERE id = ?", (*data.values(), row_id))
    return get_row(conn, table, row_id)


def delete_row(conn: sqlite3.Connection, table: str, row_id: int) -> bool:
    return conn.execute(f"DELETE FROM {table} WHERE id = ?", (row_id,)).rowcount > 0
