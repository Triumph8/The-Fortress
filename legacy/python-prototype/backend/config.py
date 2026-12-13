"""Configuration loading.

Precedence (lowest to highest):
  1. Built-in defaults
  2. configuration/fortress.json   (optional, git-ignored; copy fortress.example.json)
  3. Environment variables          (FORTRESS_*; may come from a git-ignored .env file)

Secrets (API keys) are only ever read from environment variables.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def load_env_file(path: Path) -> None:
    """Minimal .env reader (KEY=VALUE lines). Existing env vars win."""
    if not path.is_file():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


@dataclass
class Config:
    host: str = "127.0.0.1"
    port: int = 8700
    db_path: Path = field(default_factory=lambda: ROOT / "database" / "fortress.db")
    frontend_dir: Path = field(default_factory=lambda: ROOT / "frontend")
    personality_dir: Path = field(default_factory=lambda: ROOT / "personality")
    knowledge_dir: Path = field(default_factory=lambda: ROOT / "knowledge" / "documents")
    backup_dir: Path | None = None  # default: a "backups" folder beside the database

    def __post_init__(self) -> None:
        if self.backup_dir is None:
            self.backup_dir = Path(self.db_path).parent / "backups"


def load_config(root: Path = ROOT) -> Config:
    load_env_file(root / ".env")
    cfg = Config()

    file_path = root / "configuration" / "fortress.json"
    if file_path.is_file():
        data = json.loads(file_path.read_text(encoding="utf-8"))
        cfg.host = data.get("host", cfg.host)
        cfg.port = int(data.get("port", cfg.port))
        if data.get("db_path"):
            cfg.db_path = (root / data["db_path"]).resolve()
            cfg.backup_dir = cfg.db_path.parent / "backups"
        if data.get("backup_dir"):
            cfg.backup_dir = (root / data["backup_dir"]).resolve()

    cfg.host = os.environ.get("FORTRESS_HOST", cfg.host)
    cfg.port = int(os.environ.get("FORTRESS_PORT", cfg.port))
    if os.environ.get("FORTRESS_DB_PATH"):
        cfg.db_path = Path(os.environ["FORTRESS_DB_PATH"]).resolve()
        cfg.backup_dir = cfg.db_path.parent / "backups"
    if os.environ.get("FORTRESS_BACKUP_DIR"):
        cfg.backup_dir = Path(os.environ["FORTRESS_BACKUP_DIR"]).resolve()
    return cfg
