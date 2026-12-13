"""Provider abstraction and conversation flow, with and without an AI connected.

No real model is used: a fake provider and a tiny local HTTP server stand in.
"""

import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from backend.providers import (PROVIDER_KINDS, AIProvider, ChatResult, ProviderConfig,
                               ProviderError, build_provider, register_kind)
from backend.providers.openai_compatible import OpenAICompatibleProvider


class EchoProvider(AIProvider):
    """Test double: replies with the last user message and records prompts."""
    kind = "echo"
    last_messages: list = []

    def list_models(self):
        return ["echo-1"]

    def chat(self, messages, model="", temperature=0.7):
        EchoProvider.last_messages = messages
        return ChatResult(content="echo: " + messages[-1]["content"], model=model or "echo-1")


class FailingProvider(EchoProvider):
    kind = "failing"

    def chat(self, messages, model="", temperature=0.7):
        raise ProviderError("server is down")


@pytest.fixture(autouse=True)
def fake_kinds():
    register_kind("echo", EchoProvider, "Echo (test)", "http://localhost:1/v1", local=True)
    register_kind("failing", FailingProvider, "Failing (test)", "http://localhost:1/v1", local=True)
    yield
    PROVIDER_KINDS.pop("echo", None)
    PROVIDER_KINDS.pop("failing", None)


def _activate(client, kind="echo"):
    p = client.post("/api/providers", json={"name": kind, "kind": kind, "base_url": "http://localhost:1/v1"}).json()
    client.put("/api/settings/active_provider_id", json={"value": p["id"]})
    return p


def test_chat_without_provider_saves_message_and_returns_notice(client):
    cid = client.post("/api/conversations", json={}).json()["id"]
    r = client.post(f"/api/conversations/{cid}/messages", json={"content": "Hello"})
    assert r.status_code == 201
    body = r.json()
    assert body["assistant_message"] is None
    assert "No AI provider" in body["notice"]
    assert [m["content"] for m in client.get(f"/api/conversations/{cid}/messages").json()] == ["Hello"]
    # the first message titles the conversation
    assert client.get(f"/api/conversations/{cid}").json()["title"] == "Hello"


def test_chat_with_provider(client):
    _activate(client)
    assert client.get("/api/health").json()["ai_provider"] == {"configured": True, "name": "echo"}
    client.post("/api/memories", json={"content": "I like astronomy"})
    client.put("/api/settings/user_display_name", json={"value": "Kara"})

    cid = client.post("/api/conversations", json={}).json()["id"]
    body = client.post(f"/api/conversations/{cid}/messages", json={"content": "Hi there"}).json()
    assert body["assistant_message"]["content"] == "echo: Hi there"
    assert body["assistant_message"]["model"] == "echo-1"
    assert body["notice"] is None

    system = EchoProvider.last_messages[0]
    assert system["role"] == "system"
    assert "I like astronomy (stated by user)" in system["content"]
    assert "Kara" in system["content"]
    assert len(client.get(f"/api/conversations/{cid}/messages").json()) == 2


def test_agent_prompt_and_provider_override(client):
    p = client.post("/api/providers", json={"name": "echo", "kind": "echo", "base_url": "http://localhost:1/v1"}).json()
    agent = client.post("/api/agents", json={"name": "Poet", "system_prompt": "Answer in verse.", "provider_id": p["id"],
                                              "model": "echo-poet"}).json()
    cid = client.post("/api/conversations", json={"agent_id": agent["id"]}).json()["id"]
    body = client.post(f"/api/conversations/{cid}/messages", json={"content": "Sing"}).json()
    # no global active provider, but the agent has its own
    assert body["assistant_message"]["model"] == "echo-poet"
    assert "Answer in verse." in EchoProvider.last_messages[0]["content"]


def test_disabled_provider_is_not_used(client):
    p = _activate(client)
    client.patch(f"/api/providers/{p['id']}", json={"enabled": False})
    cid = client.post("/api/conversations", json={}).json()["id"]
    assert client.post(f"/api/conversations/{cid}/messages", json={"content": "x"}).json()["assistant_message"] is None


def test_provider_failure_keeps_user_message(client):
    _activate(client, "failing")
    cid = client.post("/api/conversations", json={}).json()["id"]
    body = client.post(f"/api/conversations/{cid}/messages", json={"content": "Are you there?"}).json()
    assert body["assistant_message"] is None
    assert "server is down" in body["notice"]
    assert len(client.get(f"/api/conversations/{cid}/messages").json()) == 1


def test_context_limit_is_respected(client):
    _activate(client)
    client.put("/api/settings/context_message_limit", json={"value": 3})
    cid = client.post("/api/conversations", json={}).json()["id"]
    for i in range(4):
        client.post(f"/api/conversations/{cid}/messages", json={"content": f"m{i}"})
    # system prompt + 3 most recent messages
    assert len(EchoProvider.last_messages) == 4
    assert EchoProvider.last_messages[-1]["content"] == "m3"


def test_provider_crud_and_validation(client):
    kinds = {k["kind"] for k in client.get("/api/providers/kinds").json()}
    assert {"lmstudio", "openai_compatible", "external"} <= kinds

    assert client.post("/api/providers", json={"name": "x", "kind": "nope", "base_url": "http://a"}).status_code == 422
    assert client.post("/api/providers", json={"name": "x", "kind": "lmstudio", "base_url": "ftp://a"}).status_code == 422
    assert client.post("/api/providers", json={"name": "x", "kind": "external", "base_url": "https://a",
                                               "api_key_env": "sk-not-a-var-name"}).status_code == 422

    p = _activate(client)
    assert client.delete(f"/api/providers/{p['id']}").status_code == 204
    assert client.get("/api/settings").json()["active_provider_id"] is None


def test_unreachable_provider_reports_cleanly(client):
    # The seeded LM Studio entry points at localhost:1234; use a closed port instead.
    p = client.post("/api/providers", json={"name": "Nowhere", "kind": "lmstudio", "base_url": "http://127.0.0.1:9/v1"}).json()
    r = client.post(f"/api/providers/{p['id']}/test").json()
    assert r["ok"] is False and "unreachable" in r["error"]


def test_api_key_comes_from_environment(monkeypatch):
    cfg = ProviderConfig(id=1, name="Ext", kind="external", base_url="https://x", api_key_env="FORTRESS_TEST_KEY")
    assert cfg.api_key() is None
    monkeypatch.setenv("FORTRESS_TEST_KEY", "secret")
    assert cfg.api_key() == "secret"


def test_build_provider_unknown_kind():
    with pytest.raises(ProviderError):
        build_provider({"name": "x", "kind": "mystery", "base_url": "http://x"})


# ---------------------------------------------- real HTTP against a stub server
class _StubHandler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def _send(self, payload):
        data = json.dumps(payload).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/v1/models":
            self._send({"data": [{"id": "local-model-q4"}]})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        _StubHandler.last_auth = self.headers.get("Authorization")
        self._send({"model": body["model"], "choices": [{"message": {"role": "assistant", "content": "pong"}}]})


@pytest.fixture()
def stub_server():
    server = HTTPServer(("127.0.0.1", 0), _StubHandler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}/v1"
    server.shutdown()


def test_openai_compatible_provider_over_http(stub_server, monkeypatch):
    monkeypatch.setenv("STUB_KEY", "abc")
    prov = OpenAICompatibleProvider(ProviderConfig(id=1, name="Stub", kind="lmstudio", base_url=stub_server,
                                                   api_key_env="STUB_KEY"))
    assert prov.health() == {"ok": True, "models": ["local-model-q4"]}
    result = prov.chat([{"role": "user", "content": "ping"}])
    assert result.content == "pong"
    assert result.model == "local-model-q4"  # picked the loaded model; nothing hardcoded
    assert _StubHandler.last_auth == "Bearer abc"


def test_provider_test_endpoint_against_stub(client, stub_server):
    p = client.post("/api/providers", json={"name": "Stub", "kind": "lmstudio", "base_url": stub_server}).json()
    assert client.post(f"/api/providers/{p['id']}/test").json() == {"ok": True, "models": ["local-model-q4"]}
