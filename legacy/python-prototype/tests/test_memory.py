"""Memory rules: explicit vs. inferred, review workflow, no fabrication."""

import pytest

from memory import service


def _message_id(client):
    cid = client.post("/api/conversations", json={}).json()["id"]
    return client.post(f"/api/conversations/{cid}/messages", json={"content": "I live in Metropolis"}).json()["user_message"]["id"]


def test_explicit_memory_is_active_immediately(client):
    r = client.post("/api/memories", json={"content": "I prefer tea", "category": "preference"})
    assert r.status_code == 201
    m = r.json()
    assert m["source_type"] == "explicit"
    assert m["status"] == "active"
    assert m["confidence"] is None


def test_api_cannot_create_explicit_memory_as_inferred(client):
    # Extra fields on the explicit endpoint are ignored: it can only make explicit facts.
    m = client.post("/api/memories", json={"content": "x", "source_type": "inferred", "status": "pending_review"}).json()
    assert m["source_type"] == "explicit" and m["status"] == "active"


def test_inferred_memory_requires_source_and_starts_pending(client):
    mid = _message_id(client)
    r = client.post("/api/memories/inferred",
                    json={"content": "User lives in Metropolis", "source_message_id": mid, "confidence": 0.8})
    assert r.status_code == 201
    m = r.json()
    assert m["source_type"] == "inferred"
    assert m["status"] == "pending_review"
    assert m["source_message_id"] == mid

    bad = client.post("/api/memories/inferred", json={"content": "Guess", "source_message_id": 9999, "confidence": 0.5})
    assert bad.status_code == 422
    assert client.post("/api/memories/inferred", json={"content": "x", "source_message_id": mid, "confidence": 2}).status_code == 422


def test_confirm_keeps_inferred_label(client):
    mid = _message_id(client)
    m = client.post("/api/memories/inferred", json={"content": "Lives in Metropolis", "source_message_id": mid, "confidence": 0.7}).json()
    confirmed = client.post(f"/api/memories/{m['id']}/confirm").json()
    assert confirmed["status"] == "active"
    assert confirmed["source_type"] == "inferred"
    assert confirmed["reviewed_at"]


def test_filters_and_archive(client):
    mid = _message_id(client)
    client.post("/api/memories", json={"content": "Fact A"})
    client.post("/api/memories/inferred", json={"content": "Guess B", "source_message_id": mid, "confidence": 0.4})

    assert len(client.get("/api/memories?source_type=explicit").json()) == 1
    pending = client.get("/api/memories?source_type=inferred&status=pending_review").json()
    assert len(pending) == 1

    client.post(f"/api/memories/{pending[0]['id']}/archive")
    assert client.get("/api/memories?status=archived").json()[0]["content"] == "Guess B"
    assert client.get("/api/memories?status=bogus").status_code == 422


def test_only_active_memories_reach_the_model(conn):
    service.create_explicit(conn, "Stated fact")
    conn.execute("INSERT INTO conversations (title, created_at, updated_at) VALUES ('c', 'now', 'now')")
    conn.execute("INSERT INTO messages (conversation_id, role, content, created_at) VALUES (1, 'user', 'hi', 'now')")
    service.propose_inferred(conn, "Unreviewed guess", source_message_id=1, confidence=0.9)
    contents = [m["content"] for m in service.context_memories(conn)]
    assert contents == ["Stated fact"]


def test_empty_memory_rejected(conn):
    with pytest.raises(service.MemoryError):
        service.create_explicit(conn, "   ")


def test_memory_edit_and_delete(client):
    m = client.post("/api/memories", json={"content": "Old"}).json()
    assert client.patch(f"/api/memories/{m['id']}", json={"content": "New"}).json()["content"] == "New"
    assert client.delete(f"/api/memories/{m['id']}").status_code == 204
    assert client.post(f"/api/memories/{m['id']}/confirm").status_code == 404
