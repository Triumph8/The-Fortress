from __future__ import annotations

import sqlite3

from fastapi import APIRouter, Depends, Response

from ..chat import send_message
from ..crud import delete_row, get_row, insert_row, list_rows, update_row
from ..schemas import ConversationCreate, ConversationUpdate, MessageCreate
from .deps import changes, check_fk, get_conn, or_404

router = APIRouter(prefix="/api/conversations", tags=["conversations"])


@router.get("")
def list_conversations(archived: bool = False, conn: sqlite3.Connection = Depends(get_conn)):
    return list_rows(conn, "conversations", "archived = ?", (int(archived),))


@router.post("", status_code=201)
def create_conversation(body: ConversationCreate, conn: sqlite3.Connection = Depends(get_conn)):
    check_fk(conn, "projects", body.project_id, "Project")
    check_fk(conn, "agents", body.agent_id, "Agent")
    return insert_row(conn, "conversations", body.model_dump())


@router.get("/{conversation_id}")
def get_conversation(conversation_id: int, conn: sqlite3.Connection = Depends(get_conn)):
    return or_404(get_row(conn, "conversations", conversation_id), "Conversation")


@router.patch("/{conversation_id}")
def update_conversation(conversation_id: int, body: ConversationUpdate,
                        conn: sqlite3.Connection = Depends(get_conn)):
    check_fk(conn, "projects", body.project_id, "Project")
    check_fk(conn, "agents", body.agent_id, "Agent")
    return or_404(update_row(conn, "conversations", conversation_id, changes(body)), "Conversation")


@router.delete("/{conversation_id}", status_code=204)
def delete_conversation(conversation_id: int, conn: sqlite3.Connection = Depends(get_conn)):
    or_404(get_row(conn, "conversations", conversation_id), "Conversation")
    delete_row(conn, "conversations", conversation_id)
    return Response(status_code=204)


@router.get("/{conversation_id}/messages")
def list_messages(conversation_id: int, conn: sqlite3.Connection = Depends(get_conn)):
    or_404(get_row(conn, "conversations", conversation_id), "Conversation")
    return list_rows(conn, "messages", "conversation_id = ?", (conversation_id,), order="id ASC", limit=5000)


@router.post("/{conversation_id}/messages", status_code=201)
def post_message(conversation_id: int, body: MessageCreate, conn: sqlite3.Connection = Depends(get_conn)):
    conversation = or_404(get_row(conn, "conversations", conversation_id), "Conversation")
    return send_message(conn, conversation, body.content)
