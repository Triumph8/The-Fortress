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
| `npm run lint` | `scripts/check-architecture.mjs`: network APIs only in the platform wiring, package dependency direction, every package has a rule, shared packages platform-neutral (no bundler-only imports such as `?raw`), core purity |
| `npm run check:mobile` | the iPhone app: typecheck, jest-expo tests, and a Metro bundle for iOS. Run `npm ci` in `apps/mobile` first (about 450 MB) |
| (GitHub only) | native iOS compilation: the "iPhone build" workflow on macOS runners, an unsigned `.ipa`, a Simulator smoke test, and `swift test` for the native modules' Swift. It runs on pushes to `main` and `m*/…` branches that touch the app or packages. Install steps: [IPHONE-INSTALL.md](IPHONE-INSTALL.md) |
| `npm run schema` | regenerates `packages/storage/src/schema.ts` from `contracts/sqlite/migrations/`; run it after changing a migration (a test fails until you do) |
| `npm test` | Vitest: packages in Node (real SQLite via WebAssembly, real HTTP stub server), the web app in jsdom |

## Layout

```
contracts/        language-neutral source of truth: SQL schema, JSON Schemas, specs, conformance vectors
packages/core     domain logic: pure TypeScript, no DOM, no network, no storage, no dependencies
packages/storage        FortressStore on SQL (SqliteStore), migrations, bundle zip: shared by both apps
packages/storage-web    SQL driver for the browser: SQLite (wasm) in a Web Worker on OPFS
packages/storage-native SQL driver for the iPhone: expo-sqlite (given the database by apps/mobile)
packages/egress         the network gateway (policy check, audit, timeouts, streaming); given a transport
packages/egress-web     the browser's fetch wired into egress: the only code allowed to name the network
packages/egress-native  Expo's fetch wired into egress: the iPhone app's only network code (needs apps/mobile installed)
packages/providers      test provider, OpenAI-compatible provider and embeddings (shared with the iPhone app)
packages/mcp            MCP client (Streamable HTTP over egress) and MCP servers as tool sources (M5)
packages/ingest   text extraction for the library (TXT, Markdown, HTML, DOCX, EPUB; PDF via an injected reader)
apps/web          React UI (Command, Library, Memory, Personality, Settings)
apps/mobile       the iPhone app: Expo + React Native (Command, Library, Memory, Personality, Settings). Its own install, not a root workspace
apps/mobile/ios-ci  macOS-only scripts for .github/workflows/ios.yml: compile, check, Simulator smoke test, Swift tests
                  (.github/workflows/ios-retry.yml re-runs its jobs that got no Mac: GitHub's macOS pool is often full)
apps/mobile/modules  the app's native Expo modules (Swift). fortress-foundation-models: Apple's on-device model (M3);
                  fortress-documents: PDF text (PDFKit) and OCR (Vision); fortress-embeddings: sentence embeddings (NaturalLanguage) (M4)
samples/          the small demonstration library (rebuilt by scripts/make-samples.ts)
legacy/python-prototype frozen v0.2.0 app (reference only; do not develop)
docs/             architecture, decisions, platform limitations
```

## Rules

* **Contracts first.** A behaviour shared with the future Swift app is specified in
  `contracts/` and covered by a conformance vector before it is implemented. Vectors are
  worked out by hand, not generated from the implementation.
* **Network.** Only the platform wiring (`packages/egress-web`, later `egress-native`) may use
  `fetch`, `XMLHttpRequest`, `WebSocket` or `EventSource`. Everything else receives an `Egress`.
  The lint fails otherwise.
* **Shared means platform-neutral.** `core`, `egress`, `providers`, `mcp` and `ingest` run unchanged in
  the browser and on the iPhone: no DOM library, no React, React Native, Expo or Node imports.
  A new package needs a dependency rule in `scripts/check-architecture.mjs` before the lint passes.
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
