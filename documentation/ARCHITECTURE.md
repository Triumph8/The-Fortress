# Architecture

## Overview

```
Browser (frontend/: HTML + CSS + vanilla JS, no build step)
   │  fetch /api/...
   ▼
FastAPI (backend/main.py → create_app)
   ├── api/          routers: thin HTTP layer and validation (pydantic schemas)
   ├── chat.py       conversation orchestration (prompt building, provider call)
   ├── providers/    AIProvider abstraction → OpenAICompatibleProvider (stdlib HTTP)
   ├── settings_store.py   typed key/value settings
   └── db.py / crud.py     SQLite access (one short connection per request, WAL)
        │
        ├── memory/service.py       memory rules
        ├── knowledge/service.py    library search
        ├── personality/loader.py   persona profiles
        └── agents/defaults.py      seed agents
   ▼
SQLite (database/fortress.db, schema in database/schema.sql)
```

The server serves the static interface itself, so the whole application is one
process on one port (default `127.0.0.1:8700`).

## Design choices

* **Minimal dependencies.** The runtime needs only `fastapi` and `uvicorn`. HTTP calls
  to model servers use `urllib` from the standard library. No ORM: SQL lives in
  `schema.sql` and simple helpers in `crud.py`.
* **No build step for the UI.** Plain files are easy to change, quick to load, and
  need no Node.js toolchain.
* **Light on hardware.** No `backdrop-filter`. Animations change only opacity and
  transform. All motion respects `prefers-reduced-motion` and the in-app "Reduce motion"
  setting. The status poll pauses while the tab is hidden.
* **App factory.** `create_app(Config)` makes the app testable with a temporary database.

## Data model

| Table | Purpose |
|---|---|
| `conversations` | Threads. Optional link to a project and an agent. Can be archived. |
| `messages` | `user` / `assistant` / `system` messages. Records which provider and model answered. |
| `memories` | User memories with `source_type` (`explicit` / `inferred`), `status`, `confidence` and `source_message_id`. |
| `projects` | Projects with status (`active`, `paused`, `completed`, `archived`). |
| `knowledge_documents` | Notes and documents: content, type, tags, source, optional project. |
| `agents` | Agent configurations: instructions, optional provider and model, temperature. |
| `ai_providers` | Provider connections. Holds the *name* of an env var for keys, never the key itself. |
| `settings` | Key/value application settings, stored as JSON. |
| `schema_version` | Applied schema versions, ready for future migrations. |

Deleting a project, agent or provider *unlinks* what referenced it (`ON DELETE SET NULL`).
Deleting a conversation removes its messages (`CASCADE`).

## Memory rules

1. **Explicit**: something the user entered directly. It is `active` at once and has no
   confidence score.
2. **Inferred**: something derived from conversation. It must cite an existing
   `source_message_id`, carries a confidence from 0 to 1, and is created as
   `pending_review`.
3. Only `active` memories are put into a model's context. Each one is labelled
   "stated by user" or "inferred, confirmed by user".
4. Confirming an inference does **not** relabel it as explicit. Its origin is kept.
5. Phase 1 creates no memories on its own. `POST /api/memories/inferred` exists for a
   future extraction agent, and even then every inference waits for review.
6. Nothing is seeded into `memories`.

## AI providers

```python
class AIProvider(ABC):
    def list_models(self) -> list[str]
    def chat(self, messages, model="", temperature=0.7) -> ChatResult
    def health(self) -> dict
```

The registry (`backend/providers/__init__.py`) maps a `kind` to a class. Built-in kinds
are `lmstudio`, `openai_compatible` and `external`; all three use `OpenAICompatibleProvider`.
To add a new backend (a native llama.cpp binding, for example), subclass `AIProvider`
and call `register_kind(...)`.

**Which provider answers:** the conversation's agent provider if it has one, otherwise
the globally active provider (`settings.active_provider_id`), otherwise none.

**Which model:** the agent's model, then the provider's default model, then the first
model the server reports. Nothing is hardcoded.

If no provider is available, or the call fails, the user's message is still saved and
the API returns a `notice` instead of an assistant message.

## Prompt construction (`backend/chat.py`)

1. The personality profile's system prompt (`personality/<name>.json`)
2. The user's display name, if set
3. The active agent's instructions
4. Active memories, each labelled with its origin
5. The last *N* user/assistant messages (`context_message_limit`, default 20)

## Security posture

* The server binds to localhost by default and has no authentication. Do not expose
  it to a network until authentication is added.
* All user content is rendered with `textContent`, never `innerHTML`.
* SQL values always go through parameters. Table and column names come only from code.
* Secrets come only from the environment. `.env`, `configuration/fortress.json` and the
  database are git-ignored.
