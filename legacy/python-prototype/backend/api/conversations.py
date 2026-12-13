from __future__ import annotations

import json
import sqlite3

import anyio

from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import StreamingResponse

from ..chat import begin_turn, send_message, stream_turn
from ..crud import delete_row, get_row, insert_row, list_rows, update_row
from ..schemas import ConversationCreate, ConversationUpdate, MessageCreate
from .deps import changes, check_fk, get_conn, or_404

router = APIRouter(prefix="/api/conversations", tags=["conversations"])


@router.get("")
def list_conversations(archived: bool = False, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    return list_rows(conn, "conversations", "archived = ?", (int(archived),))


@router.post("", status_code=201)
def create_conversation(body: ConversationCreate, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    check_fk(conn, "projects", body.project_id, "Project")
    check_fk(conn, "agents", body.agent_id, "Agent")
    return insert_row(conn, "conversations", body.model_dump())


@router.get("/{conversation_id}")
def get_conversation(conversation_id: int, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    return or_404(get_row(conn, "conversations", conversation_id), "Conversation")


@router.patch("/{conversation_id}")
def update_conversation(conversation_id: int, body: ConversationUpdate,
                        conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    check_fk(conn, "projects", body.project_id, "Project")
    check_fk(conn, "agents", body.agent_id, "Agent")
    return or_404(update_row(conn, "conversations", conversation_id, changes(body)), "Conversation")


@router.delete("/{conversation_id}", status_code=204)
def delete_conversation(conversation_id: int, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    or_404(get_row(conn, "conversations", conversation_id), "Conversation")
    delete_row(conn, "conversations", conversation_id)
    return Response(status_code=204)


@router.get("/{conversation_id}/messages")
def list_messages(conversation_id: int, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    or_404(get_row(conn, "conversations", conversation_id), "Conversation")
    return list_rows(conn, "messages", "conversation_id = ?", (conversation_id,), order="id ASC", limit=5000)


@router.post("/{conversation_id}/messages", status_code=201)
def post_message(conversation_id: int, body: MessageCreate, conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    conversation = or_404(get_row(conn, "conversations", conversation_id), "Conversation")
    return send_message(conn, conversation, body.content)


class ClosingStreamingResponse(StreamingResponse):
    """Streams a sync generator and always closes it when the request ends.

    When the browser disconnects (the Stop button), Starlette cancels the
    stream but leaves the generator suspended, so its cleanup would never run.
    Closing it here saves the partial reply and hangs up on the model server,
    which stops it generating — important on a laptop CPU.
    """

    def __init__(self, generator, **kwargs):
        super().__init__(generator, **kwargs)
        self._generator = generator

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            with anyio.CancelScope(shield=True):
                await anyio.to_thread.run_sync(self._generator.close)


@router.post("/{conversation_id}/messages/stream")
def stream_message(conversation_id: int, body: MessageCreate, request: Request,
                   conn: sqlite3.Connection = Depends(get_conn, scope="function")):
    """Like POST /messages, but the reply arrives as server-sent events."""
    conversation = or_404(get_row(conn, "conversations", conversation_id), "Conversation")
    turn = begin_turn(conn, conversation, body.content)
    conn.commit()
    turns = stream_turn(request.app.state.db, turn)

    def events():
        try:
            for event, data in turns:
                yield f"event: {event}\ndata: {json.dumps(data)}\n\n"
        finally:
            turns.close()

    return ClosingStreamingResponse(events(), media_type="text/event-stream",
                                    headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
