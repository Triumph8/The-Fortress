# The Fortress

A standalone, local-first personal AI operating system.

The Fortress runs entirely on your own machine: a Python/FastAPI backend, a
SQLite database and a plain HTML/CSS/JavaScript interface. It needs no cloud
service and keeps working with no AI model connected. When you are ready, point it
at LM Studio or any OpenAI-compatible model server.

**Status:** Phase 2, live intelligence (v0.2.0): streaming replies, Markdown,
search, backups and exports, on top of the Phase 1 foundation.

---

## Quick start (Windows)

You need Python 3.11+ (3.12 recommended) and Git.

```powershell
cd Fortress
.\launch.ps1
```

The first run creates a virtual environment in `.venv\` and installs the two
runtime dependencies. Then it starts the server and opens
**http://127.0.0.1:8700** in your browser. Press `Ctrl+C` in the window to stop it.

If PowerShell blocks scripts, double-click `launch.bat`, or run:

```powershell
powershell -ExecutionPolicy Bypass -File .\launch.ps1
```

### Manual start

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m backend --open
```

Options: `--port 8800`, `--host 127.0.0.1`, `--reload` (auto-restart while developing).

The server binds to `127.0.0.1` (this computer only) by default.

---

## Features

| Section | What it does |
|---|---|
| **Command** | Central conversation screen. Replies stream in word by word, with a **Stop** button (what has arrived is kept). Replies are formatted as Markdown: headings, lists, tables, code with a Copy button. A model's private reasoning (`<think>` blocks) is folded away. Search across all conversations, export a conversation as Markdown, agent selection, rename and delete. Messages are saved whether or not an AI is connected. |
| **Projects** | Create, edit, filter and delete projects. Shows how many conversations and documents are linked to each. |
| **Knowledge** | Library of notes and documents with type, tags, source, project link and live search. |
| **Memory** | Stated facts kept apart from inferred memories. Inferred memories wait for your review (confirm, reject, archive, restore). |
| **Agents** | Configure specialist agents: instructions, optional provider and model, temperature, enable/disable. |
| **Settings** | Your name, personality, context size, reduced motion, AI provider management (add, test, activate), and **Your data**: one-click database backups and a full JSON export. |
| **API** | REST API under `/api`, health check at `/api/health`, interactive docs at `/api/docs`. |

## Connecting a local model (optional)

1. Install [LM Studio](https://lmstudio.ai/). Before downloading anything, open its
   settings and point the **models folder** at your external drive (C: is nearly full).
2. Download a small instruct model: about 1–4B parameters, **Q4_K_M** quantisation
   (roughly 1–2.5 GB). Larger models will be very slow on this CPU.
3. Load the model, open **Developer** and press **Start Server** (default port 1234).
4. In The Fortress, open **Settings → AI providers**. On **LM Studio (local)**, press
   **Test connection** (it should list your model), then **Make active**.
5. Open **Command** and say hello. The reply streams in as it is generated.
   Press **Stop** at any time; LM Studio stops generating and the partial reply is kept.

No model is hardcoded. If you don't name a model, The Fortress uses whichever one
the server has loaded. Other servers (llama.cpp, Ollama's `/v1`, vLLM) work as
"Local OpenAI-compatible server". External APIs can be added as
"External provider". Put the key in `.env` and enter only the variable's *name*.

> **Hardware note:** on an 8 GB, 4th-gen i5 laptop, use small quantised models
> (about 1–4B parameters, Q4) and keep "Conversation context" low.

## Project layout

```
Fortress/
├── backend/          FastAPI app: config, database, API routers, AI providers
│   ├── api/          one router per section (health, conversations, projects, …)
│   └── providers/    provider abstraction + OpenAI-compatible implementation
├── frontend/         static interface (index.html, css/, js/, assets/)
├── database/         schema.sql (the database file fortress.db is created here, git-ignored)
├── memory/           memory rules: explicit vs. inferred, review workflow
├── knowledge/        knowledge search; documents/ reserved for imported files
├── personality/      personality profiles (JSON) used to build the system prompt
├── agents/           default agent configurations
├── integrations/     future optional integrations (empty in Phase 1)
├── configuration/    fortress.example.json (copy to fortress.json to customise)
├── documentation/    architecture, API and development notes
└── tests/            pytest suite
```

## Configuration and secrets

* `configuration/fortress.json` sets host, port and database path. Copy it from
  `fortress.example.json`. It is git-ignored.
* `.env` holds environment variables such as API keys. Copy it from `.env.example`.
  It is git-ignored.
* Environment variables `FORTRESS_HOST`, `FORTRESS_PORT` and `FORTRESS_DB_PATH`
  override the file.
* API keys are **never** stored in the database or in source control.

## Backups and exports

* **Settings → Your data → Back up now** writes a complete copy of the database to
  `database/backups/` (set `FORTRESS_BACKUP_DIR` in `.env` to use another folder,
  such as your external drive). Backups are safe to take while the Fortress is running.
* To restore: stop the Fortress, then copy a backup over `database/fortress.db`.
* **Export everything (JSON)** downloads every table in a readable form.
  **Export** in a conversation's header downloads that conversation as Markdown.

## Tests

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m pytest
```

No model is needed: a small stand-in server (`tests/llm_stub.py`) speaks LM Studio's
protocol, including streaming. `tests/test_live_server.py` runs the real server on a
real port, as the browser does.

## Documentation

* [documentation/ARCHITECTURE.md](documentation/ARCHITECTURE.md): design, data model and memory rules
* [documentation/API.md](documentation/API.md): endpoint reference
* [documentation/DEVELOPMENT.md](documentation/DEVELOPMENT.md): workflow, conventions and roadmap

## Principles

* Local-first: everything works offline. Cloud providers are optional.
* No invented memories: only stated facts, or inferences you have confirmed, are used.
* Model-agnostic: providers can be swapped and no model is baked in.
* Light enough for modest hardware.
* Claude Code and similar tools are used to *build* The Fortress. The Fortress does not depend on them at runtime.
