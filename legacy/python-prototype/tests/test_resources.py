"""CRUD for projects, knowledge, agents and conversations."""


def test_project_crud(client):
    r = client.post("/api/projects", json={"name": "Crystal archive", "description": "Index everything"})
    assert r.status_code == 201
    pid = r.json()["id"]

    projects = client.get("/api/projects").json()
    assert projects[0]["name"] == "Crystal archive"
    assert projects[0]["conversation_count"] == 0

    r = client.patch(f"/api/projects/{pid}", json={"status": "paused"})
    assert r.json()["status"] == "paused"
    assert client.get("/api/projects?status=paused").json()[0]["id"] == pid
    assert client.get("/api/projects?status=active").json() == []

    assert client.patch(f"/api/projects/{pid}", json={"status": "bogus"}).status_code == 422
    assert client.delete(f"/api/projects/{pid}").status_code == 204
    assert client.get(f"/api/projects/{pid}").status_code == 404


def test_project_validation(client):
    assert client.post("/api/projects", json={"name": ""}).status_code == 422
    assert client.delete("/api/projects/12345").status_code == 404


def test_deleting_project_keeps_linked_items(client):
    pid = client.post("/api/projects", json={"name": "P"}).json()["id"]
    doc = client.post("/api/knowledge", json={"title": "Doc", "project_id": pid}).json()
    client.delete(f"/api/projects/{pid}")
    assert client.get(f"/api/knowledge/{doc['id']}").json()["project_id"] is None


def test_knowledge_crud_and_search(client):
    client.post("/api/knowledge", json={"title": "Kryptonian history", "content": "Ancient records", "tags": "lore"})
    client.post("/api/knowledge", json={"title": "Recipes", "content": "Pancakes"})

    assert len(client.get("/api/knowledge").json()) == 2
    assert [d["title"] for d in client.get("/api/knowledge?q=ancient").json()] == ["Kryptonian history"]
    assert [d["title"] for d in client.get("/api/knowledge?q=lore").json()] == ["Kryptonian history"]
    assert client.get("/api/knowledge?q=zzz").json() == []

    doc = client.get("/api/knowledge?q=pancakes").json()[0]
    r = client.patch(f"/api/knowledge/{doc['id']}", json={"content": "Waffles"})
    assert r.json()["content"] == "Waffles"
    assert client.post("/api/knowledge", json={"title": "x", "project_id": 999}).status_code == 422


def test_agent_crud(client):
    seeded = client.get("/api/agents").json()
    assert {a["name"] for a in seeded} == {"Fortress Core", "Archivist"}

    r = client.post("/api/agents", json={"name": "Strategist", "system_prompt": "Plan carefully.", "temperature": 0.3})
    assert r.status_code == 201
    aid = r.json()["id"]
    assert client.post("/api/agents", json={"name": "strategist"}).status_code == 409

    r = client.patch(f"/api/agents/{aid}", json={"enabled": False})
    assert r.json()["enabled"] == 0
    assert client.post("/api/agents", json={"name": "Bad", "temperature": 5}).status_code == 422
    assert client.delete(f"/api/agents/{aid}").status_code == 204


def test_conversation_lifecycle(client):
    r = client.post("/api/conversations", json={})
    assert r.status_code == 201
    cid = r.json()["id"]
    assert r.json()["title"] == "New conversation"

    r = client.patch(f"/api/conversations/{cid}", json={"title": "Plans"})
    assert r.json()["title"] == "Plans"

    r = client.patch(f"/api/conversations/{cid}", json={"archived": True})
    assert client.get("/api/conversations").json() == []
    assert len(client.get("/api/conversations?archived=true").json()) == 1

    assert client.delete(f"/api/conversations/{cid}").status_code == 204
    assert client.get(f"/api/conversations/{cid}/messages").status_code == 404
