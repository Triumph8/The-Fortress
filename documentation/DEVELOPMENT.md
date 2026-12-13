# Development guide

## Setup

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m backend --reload --open
.\.venv\Scripts\python.exe -m pytest
```

## Conventions

* Keep runtime dependencies minimal. Justify any new one in the commit message.
* Each section of the app has one router in `backend/api/`. Put domain rules in the
  matching top-level package (`memory/`, `knowledge/`, …), not in routers.
* Schema changes: add idempotent statements to `database/schema.sql` for new tables.
  For changes to existing tables, add a numbered migration and bump `SCHEMA_VERSION`
  in `backend/db.py`. Never drop user data.
* Frontend: insert user content with `h()` / `textContent` only. Keep animations to
  `opacity` and `transform`.
* Every feature gets tests. Use the fake providers (`tests/test_providers_and_chat.py`,
  `tests/test_streaming.py`) or the stand-in model server (`tests/llm_stub.py`, fixture
  `stub_llm`) rather than a real model.
* TestClient runs everything in one process and has missed real bugs twice (threading
  in Phase 1, commit timing in Phase 2). For anything involving threads, streaming or
  request lifecycle, add a case to `tests/test_live_server.py`, which runs Uvicorn on a real port.
* Endpoints take `conn = Depends(get_conn, scope="function")`. A test enforces it.
* On Windows, open text files with `encoding="utf-8"` explicitly. The default codepage
  (cp1252) silently corrupts characters such as — and ….
* Never commit `.env`, `configuration/fortress.json`, `database/*.db` or model files.

## Hardware budget (development laptop)

i5-4310U, 8 GB RAM, Intel HD Graphics, about 14 GB free disk at Phase 1.
The app itself uses about 60–80 MB RAM. Model weights should go on the planned
external drive. LM Studio lets you change its models folder.

## Roadmap

1. **Phase 1: foundation** (v0.1.0). UI shell, all sections, schema, provider
   abstraction, health check, tests.
2. **Phase 2: live intelligence** (v0.2.0, this release). Streaming replies (SSE) with
   Stop, Markdown rendering, reasoning blocks folded, conversation search, Markdown/JSON
   export, one-click database backups, live-server tests, LM Studio walkthrough.
   *Still to do:* a first session against a real local model (needs a model downloaded
   to the external drive).
3. **Phase 3: knowledge.** File import into `knowledge/documents/` (txt, md, pdf),
   SQLite FTS5 search, then optional local embeddings for retrieval-augmented answers.
4. **Phase 4: memory extraction.** An opt-in agent that proposes inferred memories,
   using the existing review workflow.
5. **Phase 5: agents and integrations.** Tool use, multi-step agents, optional
   integrations (calendar, files).
6. **Hardening.** Authentication for network access, encrypted backups, schema migrations.
