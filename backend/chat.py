"""Conversation orchestration: build the prompt, call a provider, store the reply.

The Fortress must work with no AI connected. In that case the user's message
is still saved and the caller receives a notice instead of a reply.
"""

from __future__ import annotations

import sqlite3
from typing import Any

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
        {"role": m["role"], "content": m["content"]} for m in history
    ]


def send_message(conn: sqlite3.Connection, conversation: dict, content: str) -> dict[str, Any]:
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

    agent = get_row(conn, "agents", conversation["agent_id"]) if conversation.get("agent_id") else None
    try:
        provider = resolve_provider(conn, agent)
    except ProviderError as exc:
        return {"user_message": user_msg, "assistant_message": None, "notice": str(exc)}
    if provider is None:
        return {
            "user_message": user_msg,
            "assistant_message": None,
            "notice": "No AI provider is connected. Your message was saved. "
                      "Connect LM Studio or another provider in Settings.",
        }

    # Commit the user's message before a potentially long model call.
    conn.commit()
    try:
        result = provider.chat(
            build_prompt(conn, conversation["id"], agent),
            model=(agent or {}).get("model", ""),
            temperature=float((agent or {}).get("temperature", 0.7)),
        )
    except ProviderError as exc:
        return {"user_message": user_msg, "assistant_message": None, "notice": str(exc)}

    assistant_msg = insert_row(conn, "messages", {
        "conversation_id": conversation["id"], "role": "assistant", "content": result.content,
        "provider": provider.config.name, "model": result.model,
    })
    return {"user_message": user_msg, "assistant_message": assistant_msg, "notice": None}
