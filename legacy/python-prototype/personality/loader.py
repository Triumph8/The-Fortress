"""Load personality profiles (personality/*.json)."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

PERSONALITY_DIR = Path(__file__).resolve().parent
_SAFE_NAME = re.compile(r"^[a-z0-9_-]+$")

FALLBACK = {"name": "default", "display_name": "Fortress", "system_prompt": "You are a helpful assistant."}


def list_personalities(directory: Path = PERSONALITY_DIR) -> list[dict[str, Any]]:
    out = []
    for path in sorted(directory.glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        out.append({"name": path.stem, "display_name": data.get("display_name", path.stem),
                    "description": data.get("description", "")})
    return out


def load_personality(name: str, directory: Path = PERSONALITY_DIR) -> dict[str, Any]:
    if not _SAFE_NAME.match(name or ""):
        return FALLBACK
    path = directory / f"{name}.json"
    if not path.is_file():
        return FALLBACK
    return {"name": name, **json.loads(path.read_text(encoding="utf-8"))}
