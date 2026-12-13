"""Health, schema, frontend serving, and settings."""


def test_health_ok(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert body["app"] == "The Fortress"
    assert body["database"] == {"ok": True, "schema_version": 1}
    assert body["ai_provider"]["configured"] is False


def test_schema_has_all_tables(conn):
    tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    for t in ("conversations", "messages", "memories", "projects", "knowledge_documents",
              "agents", "settings", "ai_providers", "schema_version"):
        assert t in tables


def test_initialize_is_idempotent(app):
    app.state.db.initialize()
    app.state.db.initialize()
    with app.state.db.session() as c:
        assert c.execute("SELECT COUNT(*) FROM ai_providers").fetchone()[0] == 1
        assert c.execute("SELECT COUNT(*) FROM agents").fetchone()[0] == 2


def test_connection_usable_across_threads(app):
    """Regression: uvicorn runs a request's dependency and endpoint on different threads."""
    import threading

    errors = []
    with app.state.db.session() as c:
        def use():
            try:
                c.execute("SELECT 1").fetchone()
            except Exception as exc:  # pragma: no cover - only on failure
                errors.append(exc)
        t = threading.Thread(target=use)
        t.start()
        t.join()
    assert errors == []


def test_no_memories_are_seeded(client):
    assert client.get("/api/memories").json() == []


def test_frontend_is_served(client):
    r = client.get("/")
    assert r.status_code == 200
    assert "The Fortress" in r.text
    for asset in ("/css/fortress.css", "/js/api.js", "/js/ui.js", "/js/views.js", "/js/app.js", "/assets/crystal.svg"):
        assert client.get(asset).status_code == 200, asset


def test_unknown_api_route_is_json_404(client):
    r = client.get("/api/does-not-exist")
    assert r.status_code == 404
    assert "detail" in r.json()


def test_settings_defaults_and_update(client):
    s = client.get("/api/settings").json()
    assert s["active_provider_id"] is None
    assert s["personality"] == "default"

    r = client.put("/api/settings/user_display_name", json={"value": "Kal"})
    assert r.status_code == 200 and r.json()["user_display_name"] == "Kal"


def test_settings_validation(client):
    assert client.put("/api/settings/not_a_setting", json={"value": 1}).status_code == 404
    assert client.put("/api/settings/reduce_motion", json={"value": "yes"}).status_code == 422
    assert client.put("/api/settings/context_message_limit", json={"value": 0}).status_code == 422
    assert client.put("/api/settings/active_provider_id", json={"value": 999}).status_code == 422
    assert client.put("/api/settings/active_provider_id", json={"value": True}).status_code == 422


def test_personalities_listed(client):
    names = [p["name"] for p in client.get("/api/settings/personalities").json()]
    assert "default" in names


def test_every_endpoint_commits_before_responding():
    """get_conn must use scope="function" so data is committed before the client hears back."""
    from fastapi.routing import APIRoute

    from backend.api import agents, conversations, data, health, knowledge, memories, projects, providers, settings
    from backend.api.deps import get_conn

    def walk(dependant):
        for sub in dependant.dependencies:
            yield sub
            yield from walk(sub)

    checked = 0
    for module in (agents, conversations, data, health, knowledge, memories, projects, providers, settings):
        for route in module.router.routes:
            if isinstance(route, APIRoute):
                for dep in walk(route.dependant):
                    if dep.call is get_conn:
                        assert dep.scope == "function", f"{route.path} uses get_conn without scope='function'"
                        checked += 1
    assert checked > 30
