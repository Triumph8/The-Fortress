"""Conversation orchestration: build the prompt, call a provider, store the reply.

The Fortress must work with no AI connected. In that case the user's message
is still saved and the caller receives a notice instead of a reply.
"""

from __future__ import annotations

import re
import sqlite3
from dataclasses import dataclass, field
from typing import Any, Iterator

from memory.service import context_memories
from personality.loader import load_personality

from . import settings_store
from .crud import get_row, insert_row, list_rows, update_row
from .providers import AIProvider, ProviderError, build_provider


def resolve_provider(conn: sqlite3.Connection, agent: dict | None) -> AIProvider | None:
    """Agent's own provider if set, otherwise the globally active one."""
    provider_id = (agent or {}).get("provider_id") or settings_store.get(conn, "active_provider_id")
    if not provider_id:
        return None
    row = get_row(conn, "ai_providers", int(provider_id))
    if row is None or not row["enabled"]:
        return None
    return build_provider(row)


def build_prompt(conn: sqlite3.Connection, conversation_id: int, agent: dict | None) -> list[dict[str, str]]:
    persona = load_personality(settings_store.get(conn, "personality", "default"))
    parts = [persona["system_prompt"]]

    name = settings_store.get(conn, "user_display_name", "")
    if name:
        parts.append(f"The user's name is {name}.")
    if agent and agent.get("system_prompt"):
        parts.append(f"Current role — {agent['name']}: {agent['system_prompt']}")

    memories = context_memories(conn)
    if memories:
        lines = []
        for m in memories:
            label = "stated by user" if m["source_type"] == "explicit" else "inferred, confirmed by user"
            lines.append(f"- {m['content']} ({label})")
        parts.append("Known facts about the user:\n" + "\n".join(lines))

    limit = int(settings_store.get(conn, "context_message_limit", 20))
    history = list_rows(conn, "messages", "conversation_id = ? AND role IN ('user','assistant')",
                        (conversation_id,), order="id DESC", limit=limit)
    history.reverse()
    return [{"role": "system", "content": "\n\n".join(parts)}] + [
        {"role": m["role"], "content": strip_reasoning(m["content"]) if m["role"] == "assistant" else m["content"]}
        for m in history
    ]


_THINK = re.compile(r"^\s*<think>.*?(</think>|$)\s*", re.DOTALL)


def strip_reasoning(text: str) -> str:
    """Drop a model's <think>…</think> preamble; it only wastes context later."""
    return _THINK.sub("", text, count=1)


NO_PROVIDER_NOTICE = ("No AI provider is connected. Your message was saved. "
                      "Connect LM Studio or another provider in Settings.")


@dataclass
class Turn:
    """A user message that has been saved and is ready to be answered."""
    conversation_id: int
    user_message: dict
    provider: AIProvider | None = None
    prompt: list[dict[str, str]] = field(default_factory=list)
    model: str = ""
    temperature: float = 0.7
    notice: str | None = None


def begin_turn(conn: sqlite3.Connection, conversation: dict, content: str) -> Turn:
    """Save the user's message, then work out who (if anyone) answers it."""
    user_msg = insert_row(conn, "messages", {
        "conversation_id": conversation["id"], "role": "user", "content": content,
    })
    # First message names an untitled conversation.
    if conversation["title"] == "New conversation":
        title = content.strip().splitlines()[0][:60] or "New conversation"
        update_row(conn, "conversations", conversation["id"], {"title": title})
    else:
        conn.execute("UPDATE conversations SET updated_at = ? WHERE id = ?",
                     (user_msg["created_at"], conversation["id"]))

    turn = Turn(conversation_id=conversation["id"], user_message=user_msg)
    agent = get_row(conn, "agents", conversation["agent_id"]) if conversation.get("agent_id") else None
    try:
        turn.provider = resolve_provider(conn, agent)
    except ProviderError as exc:
        turn.notice = str(exc)
        return turn
    if turn.provider is None:
        turn.notice = NO_PROVIDER_NOTICE
        return turn
    turn.prompt = build_prompt(conn, conversation["id"], agent)
    turn.model = (agent or {}).get("model", "") or ""
    turn.temperature = float((agent or {}).get("temperature", 0.7))
    return turn


def save_reply(conn: sqlite3.Connection, turn: Turn, content: str, model: str) -> dict:
    msg = insert_row(conn, "messages", {
        "conversation_id": turn.conversation_id, "role": "assistant", "content": content,
        "provider": turn.provider.config.name if turn.provider else None, "model": model,
    })
    conn.execute("UPDATE conversations SET updated_at = ? WHERE id = ?", (msg["created_at"], turn.conversation_id))
    return msg


def send_message(conn: sqlite3.Connection, conversation: dict, content: str) -> dict[str, Any]:
    """Blocking form: wait for the whole reply, then return it."""
    turn = begin_turn(conn, conversation, content)
    result = {"user_message": turn.user_message, "assistant_message": None, "notice": turn.notice}
    if turn.provider is None:
        return result
    conn.commit()  # keep the user's message even if the model call fails or takes minutes
    try:
        reply = turn.provider.chat(turn.prompt, model=turn.model, temperature=turn.temperature)
    except ProviderError as exc:
        result["notice"] = str(exc)
        return result
    result["assistant_message"] = save_reply(conn, turn, reply.content, reply.model)
    return result


def stream_turn(db, turn: Turn) -> Iterator[tuple[str, dict]]:
    """Streaming form: yields (event, data) pairs.

    Events: `user` (the saved message), `meta` (model chosen), `delta` (a piece
    of text), `notice` (why there is no reply), `done` (the saved reply, or
    null). The reply is saved with a fresh connection because this runs after
    the request's own connection has been released. If the client goes away
    mid-reply, whatever text arrived is still saved.
    """
    yield "user", turn.user_message
    if turn.provider is None:
        yield "notice", {"message": turn.notice}
        yield "done", {"assistant_message": None}
        return

    parts: list[str] = []
    model = turn.model
    saved = False
    pieces = None

    def persist() -> dict | None:
        nonlocal saved
        saved = True
        text = "".join(parts)
        if not text.strip():
            return None
        with db.session() as conn:
            return save_reply(conn, turn, text, model)

    try:
        try:
            model, pieces = turn.provider.stream(turn.prompt, model=turn.model, temperature=turn.temperature)
            yield "meta", {"provider": turn.provider.config.name, "model": model}
            for piece in pieces:
                parts.append(piece)
                yield "delta", {"text": piece}
        except ProviderError as exc:
            msg = persist()
            yield "notice", {"message": str(exc) + (" The partial reply was kept." if msg else "")}
            yield "done", {"assistant_message": msg}
            return
        yield "done", {"assistant_message": persist()}
    finally:
        if pieces is not None and hasattr(pieces, "close"):
            pieces.close()  # hang up on the model server so it stops generating
        if not saved:  # client disconnected (e.g. pressed Stop)
            persist()
