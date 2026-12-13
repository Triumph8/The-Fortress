# Contributing

## Setup

Requires Node.js 22 or later (developed on Node 26) and npm. Nothing else.

```
npm ci
npm run dev        # http://localhost:5173
```

On Windows PowerShell, if `npm` is blocked by the execution policy, use `npm.cmd`.

## Checks (run before every commit)

```
npm run check      # typecheck + architecture lint + all tests
npm run build      # production build of the web app
```

| Command | What it does |
|---|---|
| `npm run typecheck` | `tsc` on each package with its own settings (core has no DOM or Node types) and on the tests |
| `npm run lint` | `scripts/check-architecture.mjs`: network APIs only in `egress-web`, package dependency direction, core purity |
| `npm test` | Vitest: packages in Node (real SQLite via WebAssembly, real HTTP stub server), the web app in jsdom |

## Layout

```
contracts/        language-neutral source of truth: SQL schema, JSON Schemas, specs, conformance vectors
packages/core     domain logic: pure TypeScript, no DOM, no network, no storage, no dependencies
packages/storage-web    SQLite (wasm) in a Web Worker on OPFS; FortressStore; bundle zip
packages/egress-web     the only code allowed to use the network; policy check + audit
packages/providers-web  test provider, OpenAI-compatible provider and embeddings
packages/ingest   text extraction for the library (TXT, Markdown, HTML, DOCX, EPUB; PDF via an injected reader)
apps/web          React UI (Command, Library, Memory, Personality, Settings)
samples/          the small demonstration library (rebuilt by scripts/make-samples.ts)
legacy/python-prototype frozen v0.2.0 app (reference only; do not develop)
docs/             architecture, decisions, platform limitations
```

## Rules

* **Contracts first.** A behaviour shared with the future Swift app is specified in
  `contracts/` and covered by a conformance vector before it is implemented. Vectors are
  worked out by hand, not generated from the implementation.
* **Network.** Only `packages/egress-web` may use `fetch`, `XMLHttpRequest`, `WebSocket`
  or `EventSource`. Everything else receives an `Egress`. The lint fails otherwise.
* **No silent fallback.** Never add code that tries a less local provider when a more
  local one fails. Selection lives only in `core/src/policy.ts`.
* **Data.** Schema changes are new numbered migrations in `contracts/sqlite/migrations/`,
  never edits to existing ones once released. An unreleased migration that changes after
  your browser applied it leaves that dev database behind: delete the site's storage
  (DevTools → Application → Storage) to start again. Anything the user owns must appear in the export bundle.
* **No placeholders.** A screen or control either works or is not shown.
* **Architecture changes** need the owner's approval first; record them in `docs/decisions.md`.
* **Secrets** are never committed. Phase 1 stores no API keys.

## Commits

Small, meaningful commits on a branch; `main` stays green. Run `npm run check` first.
