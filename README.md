# The Fortress

A private, local-first AI companion. It runs in the browser today; a native SwiftUI iPhone
app with on-device models comes later. Your data stays on your device unless you switch a
connection on, and you can inspect, export and delete all of it.

**Status: v0.3.0, Phase 1 of the [architecture](docs/ARCHITECTURE.md).** A browser
prototype with one complete feature, the *Command* conversation, plus Settings.

## What works

* **Conversations:** create, rename and delete them. Replies stream in, **Stop** keeps
  the partial reply, and Markdown renders safely.
* **Storage:** everything is kept in SQLite inside the browser (OPFS), so it survives reloads.
* **Providers:**
  * a **test provider**, which repeats your message (it is *not* AI)
  * any **OpenAI-compatible server**, such as LM Studio, llama.cpp server or Ollama
* **Network switches:** *Local network* and *Internet* are each off until you switch them
  on. The app never falls back to a less private option when a local model fails.
* **Audit log:** every network request (sent, failed or blocked) and every export,
  import and deletion.
* **Your data:**
  * export everything to a `.fortress` file (a zip of JSON lines)
  * import it back with a preview, choosing to skip or replace existing items
  * delete everything
* **Prompt assembly:** a fixed token budget. It keeps the persona and its rules
  (including "does not claim to be conscious"), then confirmed memories, then as much
  recent history as fits, and tells you what was left out.

Not yet built (later phases): memory and knowledge screens, agents and tools, the
dashboard, the native iPhone app and on-device models. See
[ARCHITECTURE.md §8–10](docs/ARCHITECTURE.md) and
[platform limitations](docs/platform-limitations.md).

## Run it

Needs Node.js 22+ only.

```
npm ci
npm run dev
```

Open http://localhost:5173. To get replies, go to **Settings → AI providers**:
* **Add test provider** checks the app without AI.
* **Add a model server…** connects LM Studio (enable CORS in LM Studio first). Then
  switch **Local network** on.

## Develop

```
npm run check     # typecheck, architecture lint, 149 tests
npm run build
```

See [CONTRIBUTING.md](docs/CONTRIBUTING.md) for layout and rules, and
[decisions.md](docs/decisions.md) for the approved architecture decisions.

## History

Versions 0.1–0.2 were a Python/FastAPI app for Windows. It is frozen under
[legacy/python-prototype](legacy/python-prototype/README.md) (tag `v0.2.0-python`) as
a reference, and its tests still run in CI.
