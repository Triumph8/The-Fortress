"""Streaming replies: event order, saving, failures, disconnects, and real SSE over HTTP."""

import pytest

from backend.chat import begin_turn, strip_reasoning, stream_turn
from backend.crud import get_row, list_rows
from backend.providers import PROVIDER_KINDS, AIProvider, ChatResult, ProviderConfig, ProviderError, register_kind
from backend.providers.openai_compatible import OpenAICompatibleProvider
from tests.llm_stub import MODEL, REPLY_PIECES, StubLLMHandler, parse_sse


class ChunkProvider(AIProvider):
    """Streams a fixed reply in pieces; records the prompt it was given."""
    kind = "chunks"
    pieces = ["Crystal ", "clear", "."]
    last_messages: list = []

    def list_models(self):
        return ["chunk-1"]

    def chat(self, messages, model="", temperature=0.7):
        return ChatResult("".join(self.pieces), model or "chunk-1")

    def stream(self, messages, model="", temperature=0.7):
        ChunkProvider.last_messages = messages
        return model or "chunk-1", iter(self.pieces)


class BreaksMidway(ChunkProvider):
    kind = "breaks"

    def stream(self, messages, model="", temperature=0.7):
        def gen():
            yield "Half an ans"
            raise ProviderError("connection lost while streaming")
        return "chunk-1", gen()


class Unreachable(ChunkProvider):
    kind = "unreachable"

    def stream(self, messages, model="", temperature=0.7):
        raise ProviderError("Unreachable is unreachable at http://localhost:1/v1")


@pytest.fixture(autouse=True)
def fake_kinds():
    for cls in (ChunkProvider, BreaksMidway, Unreachable):
        register_kind(cls.kind, cls, cls.kind, "http://localhost:1/v1", local=True)
    yield
    for cls in (ChunkProvider, BreaksMidway, Unreachable):
        PROVIDER_KINDS.pop(cls.kind, None)


def _activate(client, kind, base_url="http://localhost:1/v1"):
    p = client.post("/api/providers", json={"name": kind, "kind": kind, "base_url": base_url}).json()
    client.put("/api/settings/active_provider_id", json={"value": p["id"]})
    return p


def _stream(client, cid, content):
    r = client.post(f"/api/conversations/{cid}/messages/stream", json={"content": content})
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/event-stream")
    return parse_sse(r.text)


def _messages(client, cid):
    return client.get(f"/api/conversations/{cid}/messages").json()


def test_stream_without_provider(client):
    cid = client.post("/api/conversations", json={}).json()["id"]
    events = _stream(client, cid, "Anyone home?")
    assert [e for e, _ in events] == ["user", "notice", "done"]
    assert events[0][1]["content"] == "Anyone home?"
    assert "No AI provider" in events[1][1]["message"]
    assert events[2][1] == {"assistant_message": None}
    assert [m["content"] for m in _messages(client, cid)] == ["Anyone home?"]
    assert client.get(f"/api/conversations/{cid}").json()["title"] == "Anyone home?"


def test_stream_in_pieces_and_saved(client):
    _activate(client, "chunks")
    cid = client.post("/api/conversations", json={}).json()["id"]
    events = _stream(client, cid, "Describe it")
    names = [e for e, _ in events]
    assert names == ["user", "meta", "delta", "delta", "delta", "done"]
    assert events[1][1] == {"provider": "chunks", "model": "chunk-1"}
    assert "".join(d["text"] for e, d in events if e == "delta") == "Crystal clear."
    saved = events[-1][1]["assistant_message"]
    assert saved["content"] == "Crystal clear." and saved["model"] == "chunk-1" and saved["provider"] == "chunks"
    assert [m["role"] for m in _messages(client, cid)] == ["user", "assistant"]


def test_default_stream_falls_back_to_chat(client):
    """A provider that only implements chat() still works with the streaming endpoint."""
    class ChatOnly(AIProvider):
        kind = "chatonly"

        def list_models(self):
            return ["c"]

        def chat(self, messages, model="", temperature=0.7):
            return ChatResult("whole reply", "c")

    register_kind("chatonly", ChatOnly, "chat only", "http://localhost:1/v1", local=True)
    try:
        _activate(client, "chatonly")
        cid = client.post("/api/conversations", json={}).json()["id"]
        events = _stream(client, cid, "hi")
        assert [d for e, d in events if e == "delta"] == [{"text": "whole reply"}]
    finally:
        PROVIDER_KINDS.pop("chatonly", None)


def test_unreachable_provider_notice(client):
    _activate(client, "unreachable")
    cid = client.post("/api/conversations", json={}).json()["id"]
    events = _stream(client, cid, "hello?")
    assert [e for e, _ in events] == ["user", "notice", "done"]
    assert "unreachable" in events[1][1]["message"]
    assert events[2][1]["assistant_message"] is None
    assert len(_messages(client, cid)) == 1


def test_failure_midway_keeps_partial_reply(client):
    _activate(client, "breaks")
    cid = client.post("/api/conversations", json={}).json()["id"]
    events = _stream(client, cid, "Tell me")
    notice = [d for e, d in events if e == "notice"][0]["message"]
    assert "connection lost" in notice and "partial reply was kept" in notice
    assert events[-1][1]["assistant_message"]["content"] == "Half an ans"
    assert [m["content"] for m in _messages(client, cid)] == ["Tell me", "Half an ans"]


def test_disconnect_mid_reply_saves_what_arrived(app, client):
    """Pressing Stop closes the stream; text received so far is still saved."""
    _activate(client, "chunks")
    cid = client.post("/api/conversations", json={}).json()["id"]
    db = app.state.db
    with db.session() as conn:
        turn = begin_turn(conn, get_row(conn, "conversations", cid), "Go")
    gen = stream_turn(db, turn)
    seen = [next(gen) for _ in range(3)]          # user, meta, first delta
    assert [e for e, _ in seen] == ["user", "meta", "delta"]
    gen.close()                                    # what Starlette does on disconnect
    with db.session() as conn:
        msgs = list_rows(conn, "messages", "conversation_id = ?", (cid,), order="id ASC")
    assert [m["content"] for m in msgs] == ["Go", "Crystal "]


def test_reasoning_is_not_sent_back_to_the_model(client, conn):
    _activate(client, "chunks")
    cid = client.post("/api/conversations", json={}).json()["id"]
    conn.execute("INSERT INTO messages (conversation_id, role, content, created_at) VALUES (?, 'assistant', ?, 'x')",
                 (cid, "<think>long private musing</think>\n\nThe answer is 4."))
    conn.commit()
    _stream(client, cid, "And again?")
    history = ChunkProvider.last_messages
    assert history[-2] == {"role": "assistant", "content": "The answer is 4."}


def test_strip_reasoning():
    assert strip_reasoning("<think>a\nb</think>\n\nAnswer") == "Answer"
    assert strip_reasoning("  <think>unfinished") == ""
    assert strip_reasoning("No reasoning <think>here</think>") == "No reasoning <think>here</think>"


# ------------------------------------------------- real SSE over HTTP (stub server)
def test_openai_compatible_stream_over_http(stub_llm):
    prov = OpenAICompatibleProvider(ProviderConfig(id=1, name="Stub", kind="lmstudio", base_url=stub_llm))
    model, pieces = prov.stream([{"role": "user", "content": "hi"}])
    assert model == MODEL                          # picked the loaded model
    assert list(pieces) == REPLY_PIECES
    assert StubLLMHandler.requests[-1]["stream"] is True


def test_stream_endpoint_against_stub_server(client, stub_llm):
    _activate(client, "lmstudio", stub_llm)
    cid = client.post("/api/conversations", json={}).json()["id"]
    events = _stream(client, cid, "Say hello")
    assert "".join(d["text"] for e, d in events if e == "delta") == "".join(REPLY_PIECES)
    assert events[-1][1]["assistant_message"]["model"] == MODEL
    assert StubLLMHandler.requests[-1]["messages"][-1] == {"role": "user", "content": "Say hello"}


def test_stream_connect_failure_is_reported_before_streaming():
    prov = OpenAICompatibleProvider(ProviderConfig(id=1, name="Gone", kind="lmstudio",
                                                   base_url="http://127.0.0.1:9/v1", default_model="m"))
    with pytest.raises(ProviderError, match="unreachable"):
        prov.stream([{"role": "user", "content": "hi"}])
