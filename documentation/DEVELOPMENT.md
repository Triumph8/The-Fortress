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
* Every feature gets tests. Use the fake providers in `tests/test_providers_and_chat.py`
  rather than a real model.
* Never commit `.env`, `configuration/fortress.json`, `database/*.db` or model files.

## Hardware budget (development laptop)

i5-4310U, 8 GB RAM, Intel HD Graphics, about 14 GB free disk at Phase 1.
The app itself uses about 60–80 MB RAM. Model weights should go on the planned
external drive. LM Studio lets you change its models folder.

## Roadmap

1. **Phase 1: foundation** (this release). UI shell, all sections, schema, provider
   abstraction, health check, tests.
2. **Phase 2: live intelligence.** Streaming replies (SSE), an LM Studio walkthrough,
   conversation search, Markdown rendering, export and backup of the database.
3. **Phase 3: knowledge.** File import into `knowledge/documents/` (txt, md, pdf),
   SQLite FTS5 search, then optional local embeddings for retrieval-augmented answers.
4. **Phase 4: memory extraction.** An opt-in agent that proposes inferred memories,
   using the existing review workflow.
5. **Phase 5: agents and integrations.** Tool use, multi-step agents, optional
   integrations (calendar, files).
6. **Hardening.** Authentication for network access, encrypted backups, schema migrations.
