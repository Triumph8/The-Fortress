"""Conversation search, database backups, and exports."""

import json
import sqlite3

import pytest

from backend.config import Config
from backend.main import create_app


def _conversation(client, title, *messages):
    cid = client.post("/api/conversations", json={"title": title}).json()["id"]
    for m in messages:
        client.post(f"/api/conversations/{cid}/messages", json={"content": m})
    return cid


# ---------------------------------------------------------------- search
def test_search_finds_titles_and_message_text(client):
    a = _conversation(client, "Telescope planning", "Which eyepiece for Saturn?")
    b = _conversation(client, "Garden", "Plant tomatoes after the frost.", "Saturn is visible tonight too")
    _conversation(client, "Unrelated", "Nothing to see")

    res = client.get("/api/search", params={"q": "saturn"}).json()["results"]
    by_id = {r["conversation_id"]: r for r in res}
    assert set(by_id) == {a, b}
    assert by_id[b]["match_count"] == 1
    assert "Saturn" in by_id[b]["matches"][0]["snippet"]

    res = client.get("/api/search", params={"q": "telescope"}).json()["results"]
    assert [r["conversation_id"] for r in res] == [a]
    assert res[0]["match_count"] == 0          # matched on the title only


def test_search_treats_wildcards_literally(client):
    _conversation(client, "Rates", "Growth was 50% this year")
    _conversation(client, "Other", "Growth was 500 units")
    res = client.get("/api/search", params={"q": "50%"}).json()["results"]
    assert len(res) == 1 and res[0]["title"] == "Rates"
    assert client.get("/api/search", params={"q": "a_b"}).json()["results"] == []


def test_search_ignores_tiny_queries_and_long_snippets_are_trimmed(client):
    assert client.get("/api/search", params={"q": " a "}).json()["results"] == []
    _conversation(client, "Long", "x" * 500 + " needle " + "y" * 500)
    snip = client.get("/api/search", params={"q": "needle"}).json()["results"][0]["matches"][0]["snippet"]
    assert snip.startswith("…") and snip.endswith("…") and len(snip) < 200


# ---------------------------------------------------------------- backups
def test_backup_create_list_download_delete(client, app):
    _conversation(client, "Keep me", "precious words")
    r = client.post("/api/backups")
    assert r.status_code == 201
    name = r.json()["name"]

    listed = client.get("/api/backups").json()
    assert [b["name"] for b in listed] == [name]

    # the copy is a real, complete SQLite database
    path = app.state.config.backup_dir / name
    copy = sqlite3.connect(path)
    assert copy.execute("SELECT content FROM messages").fetchone()[0] == "precious words"
    copy.close()

    dl = client.get(f"/api/backups/{name}")
    assert dl.status_code == 200 and dl.content.startswith(b"SQLite format 3")

    assert client.delete(f"/api/backups/{name}").status_code == 204
    assert client.get("/api/backups").json() == []


def test_two_backups_in_the_same_second_do_not_collide(client):
    names = {client.post("/api/backups").json()["name"] for _ in range(3)}
    assert len(names) == 3


@pytest.mark.parametrize("name", ["../test.db", "fortress.db", "fortress-20260101-000000.txt", "..%2Ftest.db"])
def test_backup_names_are_validated(client, name):
    assert client.get(f"/api/backups/{name}").status_code == 404
    assert client.delete(f"/api/backups/{name}").status_code == 404


def test_backup_dir_follows_database_and_can_be_overridden(tmp_path):
    assert Config(db_path=tmp_path / "x.db").backup_dir == tmp_path / "backups"
    assert Config(db_path=tmp_path / "x.db", backup_dir=tmp_path / "ext").backup_dir == tmp_path / "ext"
    app = create_app(Config(db_path=tmp_path / "x.db", backup_dir=tmp_path / "ext"))
    assert app.state.config.backup_dir == tmp_path / "ext"


# ---------------------------------------------------------------- exports
def test_export_everything(client):
    _conversation(client, "Exported", "hello")
    client.post("/api/memories", json={"content": "I like tea"})
    r = client.get("/api/export")
    assert r.status_code == 200
    assert "attachment" in r.headers["content-disposition"]
    data = json.loads(r.content)
    t = data["tables"]
    assert set(t) >= {"conversations", "messages", "memories", "projects", "knowledge_documents", "agents", "settings"}
    assert t["messages"][0]["content"] == "hello"
    assert t["memories"][0]["content"] == "I like tea"


def test_export_conversation_markdown_and_json(client):
    cid = _conversation(client, "Notes / ideas: 2026?", "First thought", "**Second** thought")
    md = client.get(f"/api/conversations/{cid}/export")
    assert md.status_code == 200
    assert md.headers["content-type"].startswith("text/markdown")
    assert 'filename="Notes-ideas-2026.md"' in md.headers["content-disposition"]
    text = md.text
    assert text.startswith("# Notes / ideas: 2026?")
    assert "### You" in text and "**Second** thought" in text

    js = client.get(f"/api/conversations/{cid}/export", params={"format": "json"}).json()
    assert [m["content"] for m in js["messages"]] == ["First thought", "**Second** thought"]

    assert client.get(f"/api/conversations/{cid}/export", params={"format": "pdf"}).status_code == 422
    assert client.get("/api/conversations/9999/export").status_code == 404


def test_export_filename_with_non_ascii_title(client):
    cid = _conversation(client, "Café — 日本", "hi")
    r = client.get(f"/api/conversations/{cid}/export")
    assert r.status_code == 200
    cd = r.headers["content-disposition"]
    assert 'filename="Caf.md"' in cd
    assert "filename*=UTF-8''Caf%C3%A9-%E6%97%A5%E6%9C%AC.md" in cd
