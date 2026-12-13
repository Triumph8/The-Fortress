from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends, HTTPException, Response

from ..crud import delete_row, get_row, insert_row, list_rows, update_row
from ..schemas import AgentCreate, AgentUpdate
from .deps import changes, check_fk, get_conn, or_404

router = APIRouter(prefix="/api/agents", tags=["agents"])


def _name_taken(conn: sqlite3.Connection, name: str, exclude_id: int | None = None) -> bool:
    row = conn.execute("SELECT id FROM agents WHERE name = ? COLLATE NOCASE", (name,)).fetchone()
    return row is not None and row["id"] != exclude_id


@router.get("")
def list_agents(conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    return list_rows(conn, "agents", order="id ASC")


@router.post("", status_code=201)
def create_agent(body: AgentCreate, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    check_fk(conn, "ai_providers", body.provider_id, "Provider")
    if _name_taken(conn, body.name):
        raise HTTPException(status_code=409, detail="An agent with that name already exists")
    data = body.model_dump()
    data["enabled"] = int(data["enabled"])
    return insert_row(conn, "agents", data)


@router.get("/{agent_id}")
def get_agent(agent_id: int, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    return or_404(get_row(conn, "agents", agent_id), "Agent")


@router.patch("/{agent_id}")
def update_agent(agent_id: int, body: AgentUpdate, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    check_fk(conn, "ai_providers", body.provider_id, "Provider")
    if body.name and _name_taken(conn, body.name, agent_id):
        raise HTTPException(status_code=409, detail="An agent with that name already exists")
    return or_404(update_row(conn, "agents", agent_id, changes(body)), "Agent")


@router.delete("/{agent_id}", status_code=204)
def delete_agent(agent_id: int, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    or_404(get_row(conn, "agents", agent_id), "Agent")
    delete_row(conn, "agents", agent_id)
    return Response(status_code=204)
