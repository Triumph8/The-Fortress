"""End-to-end: run the real server (Uvicorn, real sockets, real threads).

TestClient runs everything in-process and missed a threading bug in Phase 1
(SQLite connections used across threads). These tests exercise the app the
way the browser does.
"""

import http.client
import json
import socket
import threading
import time
import urllib.error
import urllib.request

import pytest
import uvicorn

from backend.config import Config
from backend.main import create_app
from tests.llm_stub import MODEL, REPLY_PIECES, StubLLMHandler, parse_sse


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture()
def live_server(tmp_path):
    port = _free_port()
    app = create_app(Config(db_path=tmp_path / "live.db", port=port))
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    deadline = time.time() + 15
    while not server.started:
        if time.time() > deadline or not thread.is_alive():
            raise RuntimeError("live server did not start")
        time.sleep(0.05)
    yield f"http://127.0.0.1:{port}"
    server.should_exit = True
    thread.join(timeout=10)


def call(base, method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(base + path, data=data, method=method,
                                 headers={"Content-Type": "application/json"} if data else {})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            raw = r.read()
            return r.status, r.headers, raw
    except urllib.error.HTTPError as exc:
        return exc.code, exc.headers, exc.read()


def jcall(base, method, path, body=None):
    status, _, raw = call(base, method, path, body)
    return status, (json.loads(raw) if raw else None)


def test_live_health_and_interface(live_server):
    status, health = jcall(live_server, "GET", "/api/health")
    assert status == 200 and health["status"] == "ok" and health["database"]["ok"]
    status, headers, page = call(live_server, "GET", "/")
    assert status == 200 and b"The Fortress" in page
    for asset in ("/js/markdown.js", "/js/views.js", "/css/fortress.css"):
        assert call(live_server, "GET", asset)[0] == 200


def test_live_crud_across_every_section(live_server):
    """Each request runs its dependency and endpoint on separate worker threads."""
    for path, body in [("/api/projects", {"name": "Observatory"}),
                       ("/api/knowledge", {"title": "Star chart", "content": "Orion"}),
                       ("/api/memories", {"content": "I live near the coast"}),
                       ("/api/agents", {"name": "Navigator"})]:
        status, created = jcall(live_server, "POST", path, body)
        assert status == 201, (path, created)
        status, listed = jcall(live_server, "GET", path)
        assert status == 200 and created["id"] in [row["id"] for row in listed]
    assert jcall(live_server, "PUT", "/api/settings/user_display_name", {"value": "Kal"})[0] == 200


def test_live_chat_without_provider(live_server):
    _, conv = jcall(live_server, "POST", "/api/conversations", {})
    status, body = jcall(live_server, "POST", f"/api/conversations/{conv['id']}/messages", {"content": "Hello"})
    assert status == 201 and "No AI provider" in body["notice"]


def test_live_streaming_with_stub_model_server(live_server, stub_llm):
    _, provider = jcall(live_server, "POST", "/api/providers",
                        {"name": "Stub LM Studio", "kind": "lmstudio", "base_url": stub_llm})
    assert jcall(live_server, "POST", f"/api/providers/{provider['id']}/test")[1]["ok"] is True
    jcall(live_server, "PUT", "/api/settings/active_provider_id", {"value": provider["id"]})
    _, conv = jcall(live_server, "POST", "/api/conversations", {})

    status, headers, raw = call(live_server, "POST", f"/api/conversations/{conv['id']}/messages/stream",
                                {"content": "Greet me"})
    assert status == 200 and headers["Content-Type"].startswith("text/event-stream")
    events = parse_sse(raw.decode())
    assert "".join(d["text"] for e, d in events if e == "delta") == "".join(REPLY_PIECES)
    assert events[-1][1]["assistant_message"]["model"] == MODEL

    _, msgs = jcall(live_server, "GET", f"/api/conversations/{conv['id']}/messages")
    assert [m["role"] for m in msgs] == ["user", "assistant"]

    # search, export and backup on the same running server
    _, found = jcall(live_server, "GET", "/api/search?q=stub")
    assert found["results"][0]["conversation_id"] == conv["id"]
    status, headers, md = call(live_server, "GET", f"/api/conversations/{conv['id']}/export")
    assert status == 200 and b"Hello from the **stub**." in md
    status, backup = jcall(live_server, "POST", "/api/backups")
    assert status == 201
    assert call(live_server, "GET", f"/api/backups/{backup['name']}")[2].startswith(b"SQLite format 3")


def test_live_stop_mid_reply_saves_partial_and_hangs_up_on_model(live_server, stub_llm):
    """What the Stop button does: the client disconnects part-way through a reply."""
    _, provider = jcall(live_server, "POST", "/api/providers", {"name": "Stub", "kind": "lmstudio", "base_url": stub_llm})
    jcall(live_server, "PUT", "/api/settings/active_provider_id", {"value": provider["id"]})
    _, conv = jcall(live_server, "POST", "/api/conversations", {})

    host, port = live_server.removeprefix("http://").split(":")
    c = http.client.HTTPConnection(host, int(port), timeout=20)
    c.request("POST", f"/api/conversations/{conv['id']}/messages/stream", body=json.dumps({"content": "slow"}),
              headers={"Content-Type": "application/json"})
    resp = c.getresponse()
    received = b""
    while received.count(b"event: delta") < 5:
        received += resp.read1(4096)
    c.sock.shutdown(socket.SHUT_RDWR)
    c.close()

    # the model server is told to stop (instead of generating all 200 pieces) ...
    assert StubLLMHandler.disconnected.wait(timeout=8), "upstream model connection was left open"
    # ... and the text that arrived is kept
    deadline = time.time() + 8
    while time.time() < deadline:
        _, msgs = jcall(live_server, "GET", f"/api/conversations/{conv['id']}/messages")
        if len(msgs) == 2:
            break
        time.sleep(0.1)
    assert [m["role"] for m in msgs] == ["user", "assistant"]
    partial = msgs[1]["content"]
    assert partial.startswith("w0 w1 w2 w3 w4") and "w199" not in partial
