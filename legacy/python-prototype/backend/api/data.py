"""Search across conversations, database backups, and exports.

Everything stays on this machine: backups are written to the configured
backup folder, exports are downloaded by the browser.
"""

from __future__ import annotations

import json
import re
import sqlite3
from datetime import datetime
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse, Response

from .. import __version__
from ..crud import as_dict, get_row, list_rows
from ..db import backup_to
from .deps import get_conn, or_404

router = APIRouter(prefix="/api", tags=["data"])

BACKUP_NAME = re.compile(r"^fortress-\d{8}-\d{6}(-\d+)?\.db$")
# Tables in a full export. No secrets live in the database (API keys are env vars).
EXPORT_TABLES = ("projects", "conversations", "messages", "memories", "knowledge_documents",
                 "agents", "ai_providers", "settings")


# ---------------------------------------------------------------- search
def _like(q: str) -> str:
    return "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def _snippet(text: str, q: str, width: int = 70) -> str:
    i = text.lower().find(q.lower())
    if i < 0:
        return text[: width * 2]
    start, end = max(0, i - width), min(len(text), i + len(q) + width)
    return ("…" if start else "") + text[start:end].replace("\n", " ") + ("…" if end < len(text) else "")


@router.get("/search")
def search(q: str, limit: int = 50, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    """Find conversations by title or by the text of any message."""
    q = q.strip()
    if len(q) < 2:
        return {"query": q, "results": []}
    limit = max(1, min(limit, 200))
    pattern = _like(q)
    rows = conn.execute(
        """
        SELECT c.id AS conversation_id, c.title, c.updated_at, c.archived,
               m.id AS message_id, m.role, m.content, m.created_at
        FROM conversations c
        LEFT JOIN messages m ON m.conversation_id = c.id AND m.content LIKE :p ESCAPE '\\'
        WHERE c.title LIKE :p ESCAPE '\\' OR m.id IS NOT NULL
        ORDER BY c.updated_at DESC, m.id ASC
        """,
        {"p": pattern},
    ).fetchall()

    results: dict[int, dict] = {}
    for r in rows:
        entry = results.get(r["conversation_id"])
        if entry is None:
            if len(results) >= limit:
                break
            entry = results[r["conversation_id"]] = {
                "conversation_id": r["conversation_id"], "title": r["title"], "updated_at": r["updated_at"],
                "archived": bool(r["archived"]), "match_count": 0, "matches": [],
            }
        if r["message_id"] is not None:
            entry["match_count"] += 1
            if len(entry["matches"]) < 3:
                entry["matches"].append({"message_id": r["message_id"], "role": r["role"],
                                         "snippet": _snippet(r["content"], q), "created_at": r["created_at"]})
    return {"query": q, "results": list(results.values())}


# ---------------------------------------------------------------- backups
def _backup_dir(request: Request):
    return request.app.state.config.backup_dir


@router.get("/backups")
def list_backups(request: Request):
    folder = _backup_dir(request)
    if not folder.is_dir():
        return []
    files = [f for f in folder.iterdir() if f.is_file() and BACKUP_NAME.match(f.name)]
    files.sort(key=lambda f: f.name, reverse=True)
    return [{"name": f.name, "size": f.stat().st_size,
             "created_at": datetime.fromtimestamp(f.stat().st_mtime).astimezone().isoformat(timespec="seconds")}
            for f in files]


@router.post("/backups", status_code=201)
def create_backup(request: Request, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    folder = _backup_dir(request)
    stem = "fortress-" + datetime.now().strftime("%Y%m%d-%H%M%S")
    target, n = folder / f"{stem}.db", 1
    while target.exists():
        n += 1
        target = folder / f"{stem}-{n}.db"
    conn.commit()
    backup_to(conn, target)
    return {"name": target.name, "size": target.stat().st_size, "folder": str(folder)}


@router.get("/backups/{name}")
def download_backup(name: str, request: Request):
    if not BACKUP_NAME.match(name):
        raise HTTPException(status_code=404, detail="Backup not found")
    path = _backup_dir(request) / name
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Backup not found")
    return FileResponse(path, filename=name, media_type="application/vnd.sqlite3")


@router.delete("/backups/{name}", status_code=204)
def delete_backup(name: str, request: Request):
    path = _backup_dir(request) / name
    if not BACKUP_NAME.match(name) or not path.is_file():
        raise HTTPException(status_code=404, detail="Backup not found")
    path.unlink()
    return Response(status_code=204)


# ---------------------------------------------------------------- exports
def _download(content: str, filename: str, media_type: str) -> Response:
    # HTTP headers are Latin-1: give an ASCII name plus the UTF-8 one (RFC 5987).
    stem, dot, ext = filename.rpartition(".")
    ascii_stem = re.sub(r"-{2,}", "-", stem.encode("ascii", "ignore").decode()).strip("-") or "export"
    ascii_name = ascii_stem + dot + ext
    disposition = f'attachment; filename="{ascii_name}"; filename*=UTF-8\'\'{quote(filename)}'
    return Response(content, media_type=media_type, headers={"Content-Disposition": disposition})


def _safe_filename(title: str) -> str:
    cleaned = re.sub(r"[^\w\- ]+", " ", title)
    cleaned = re.sub(r"[\s_-]+", "-", cleaned).strip("-")[:50].strip("-")
    return cleaned or "conversation"


@router.get("/export")
def export_all(conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    """Everything in the database as one JSON file."""
    data = {"app": "The Fortress", "version": __version__,
            "exported_at": datetime.now().astimezone().isoformat(timespec="seconds"), "tables": {}}
    for table in EXPORT_TABLES:
        order = "key" if table == "settings" else "id"
        data["tables"][table] = [as_dict(r) for r in conn.execute(f"SELECT * FROM {table} ORDER BY {order}")]
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    return _download(json.dumps(data, indent=2, ensure_ascii=False), f"fortress-export-{stamp}.json",
                     "application/json")


@router.get("/conversations/{conversation_id}/export")
def export_conversation(conversation_id: int, format: str = "md", conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    conv = or_404(get_row(conn, "conversations", conversation_id), "Conversation")
    msgs = list_rows(conn, "messages", "conversation_id = ?", (conversation_id,), order="id ASC", limit=100000)
    name = _safe_filename(conv["title"])
    if format == "json":
        return _download(json.dumps({"conversation": conv, "messages": msgs}, indent=2, ensure_ascii=False),
                         f"{name}.json", "application/json")
    if format != "md":
        raise HTTPException(status_code=422, detail="format must be 'md' or 'json'")
    lines = [f"# {conv['title']}", "", f"_Exported from The Fortress · started {conv['created_at']}_", ""]
    for m in msgs:
        who = {"user": "You", "assistant": "Fortress", "system": "System"}[m["role"]]
        meta = f" · {m['model']}" if m.get("model") else ""
        lines += [f"### {who} — {m['created_at']}{meta}", "", m["content"], ""]
    return _download("\n".join(lines), f"{name}.md", "text/markdown; charset=utf-8")
