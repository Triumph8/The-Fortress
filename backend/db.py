"""SQLite access: one short-lived connection per request, WAL journaling."""

from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from .config import ROOT
from .crud import now

SCHEMA_PATH = ROOT / "database" / "schema.sql"
SCHEMA_VERSION = 1

DEFAULT_SETTINGS: dict[str, object] = {
    "user_display_name": "",
    "active_provider_id": None,
    "personality": "default",
    "context_message_limit": 20,
    "reduce_motion": False,
}


class Database:
    def __init__(self, path: Path):
        self.path = Path(path)

    def connect(self) -> sqlite3.Connection:
        # FastAPI may open a request's connection (dependency) and use it (endpoint)
        # on different worker threads. Each connection still serves one request at
        # a time, so disabling sqlite3's same-thread check is safe here.
        conn = sqlite3.connect(self.path, timeout=10, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    @contextmanager
    def session(self) -> Iterator[sqlite3.Connection]:
        conn = self.connect()
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def initialize(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.session() as conn:
            conn.execute("PRAGMA journal_mode = WAL")
            conn.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
            conn.execute(
                "INSERT OR IGNORE INTO schema_version (version, applied_at) VALUES (?, ?)",
                (SCHEMA_VERSION, now()),
            )
            self._seed(conn)

    @staticmethod
    def _seed(conn: sqlite3.Connection) -> None:
        """Insert defaults only when absent. Never seeds memories."""
        ts = now()
        for key, value in DEFAULT_SETTINGS.items():
            conn.execute(
                "INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)",
                (key, json.dumps(value), ts),
            )

        if conn.execute("SELECT COUNT(*) FROM ai_providers").fetchone()[0] == 0:
            # A ready-made, DISABLED entry for LM Studio's local server.
            conn.execute(
                "INSERT INTO ai_providers (name, kind, base_url, enabled, created_at, updated_at)"
                " VALUES (?, ?, ?, 0, ?, ?)",
                ("LM Studio (local)", "lmstudio", "http://localhost:1234/v1", ts, ts),
            )

        from agents.defaults import DEFAULT_AGENTS

        for agent in DEFAULT_AGENTS:
            conn.execute(
                "INSERT OR IGNORE INTO agents (name, description, system_prompt, created_at, updated_at)"
                " VALUES (?, ?, ?, ?, ?)",
                (agent["name"], agent["description"], agent["system_prompt"], ts, ts),
            )


def backup_to(conn: sqlite3.Connection, target: Path) -> None:
    """Consistent online copy using SQLite's backup API (safe while running)."""
    target.parent.mkdir(parents=True, exist_ok=True)
    dest = sqlite3.connect(target)
    try:
        conn.backup(dest)
    finally:
        dest.close()
