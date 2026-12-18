# The Fortress: Architecture v2

**Status:** approved on 2026-12-13 ("Approve, start Phase 1"). Phase 1 is implemented (§10);
the personality and knowledge architecture is implemented in v0.4.0 (§11).
**Supersedes:** the Python/FastAPI architecture of v0.1–v0.2 (now `legacy/python-prototype/documentation/ARCHITECTURE.md`).
**Amended 2026-12-13:** the iPhone app is now React Native + Expo with Swift native modules
(decisions D11–D13). Where this document says SwiftUI or a Swift mirror of `core`, read
[MIGRATION-RN-EXPO.md](MIGRATION-RN-EXPO.md), which takes precedence.
**Governed by:** *Final Architecture Decisions* (approved). Changes to this document need
the owner's approval first; record them in [decisions.md](decisions.md).

---

## 0. Decisions (approved 2026-12-13)

These are the points where the approved decisions, the existing code and practical
constraints met. All ten recommendations below were approved together; each is recorded
as an ADR in [decisions.md](decisions.md).

| # | Question | Recommendation |
|---|---|---|
| D1 | **The existing Python/FastAPI app (v0.2.0).** The new direction makes a Windows server unnecessary at runtime. | Keep it, untouched, as a frozen reference: tag it `v0.2.0-python` and move it under `legacy/python-prototype/`. Port its schema, memory rules, prompt assembly, Markdown renderer and test cases into the new code. Do not delete it. Do not develop it further. |
| D2 | **How shared logic is kept "portable".** TypeScript cannot run natively in SwiftUI without embedding a JavaScript engine. | **Contracts first, two implementations.** The language-neutral contracts (SQL schema, JSON Schemas, provider capability spec, export format, *conformance test vectors*) are the source of truth. TypeScript (prototype) and Swift (product) each implement them and must pass the same vectors. Rejected alternatives: running the TS core in JavaScriptCore on iOS (a bridge layer, hard to debug, streaming awkward), or Rust/Kotlin Multiplatform (heavy toolchains on this laptop). |
| D3 | **Phase 1 scope.** Brief 1 asks for a prototype with every section; the approved rules say "one working vertical slice at a time" and sequence the foundation first. | Phase 1 = repository foundation + contracts + core + **one complete vertical slice** (Command conversation, persisted in SQLite, with the provider interface, policy gate and export/import). Phase 2 adds the other sections, ported from v0.2.0's design. Every screen that ships works; no placeholder screens. |
| D4 | **GitHub.** No remote exists. The project currently lives in a folder this app made for the session, which is deleted with the session. | Create a **private** GitHub repository (you create it, or approve me to), push `main`, and work from there. Optionally use GitHub Codespaces as the browser-accessible environment (free monthly allowance; nothing permanent). Node 26 is already installed here, so local development also works without heavy installs. |
| D5 | **Where LM Studio fits.** It runs on a computer, not the iPhone. | Classify it as **development infrastructure** with locality `local-network`. It is available in the browser prototype for testing real models (needs LM Studio's "Enable CORS"), is never required, and is off by default. It is not part of the iOS product unless you later ask for a "use my computer's model" option. |
| D6 | **Network categories.** The approved rules forbid cloud by default; LM Studio over the LAN is neither on-device nor cloud. | Three localities: `on-device` (always allowed), `local-network` (separate opt-in), `internet` (cloud master switch, off by default). Each needs its own explicit enable. Nothing ever falls back across a locality boundary automatically. |
| D7 | **IDs.** v0.2.0 uses integer IDs, which collide when data from two devices or exports is merged. | Use UUIDv7 (time-ordered) text IDs everywhere. Required for clean import/merge between the browser prototype and the iPhone. |
| D8 | **macOS compilation.** "Do not begin native iOS compilation until a suitable macOS build environment is available." | Agree. Note for later: GitHub Actions macOS runners could compile and unit-test the Swift `FortressCore` package without owning a Mac (with a limited free allowance on private repos). That would still not test Apple Foundation Models, which need a real Apple Intelligence device. Proposed for a later decision, not now. |
| D9 | **"Dashboard / System Status"** is a new section relative to v0.2.0. | Add it in Phase 2: provider availability and capabilities, network policy state, storage use, index health, last backup. |
| D10 | **Gamification / progression data** is listed as Fortress-owned data but has no specification yet. | Reserve it in the data model (§3) with no implementation until you describe what it should do. |

---

## 1. Platforms and boundaries

The brief asks that these be kept distinct. Every module in §2 belongs to exactly one of them.

| Layer | What it is | Runs where | Required at runtime? |
|---|---|---|---|
| **Contracts** | Schemas, specs, test vectors. No code. | Nowhere (documents) | — |
| **Browser prototype** | React + TypeScript app. Proves the design and UX. | Any modern browser, fully client-side. No server. | No (the iPhone app does not use it) |
| **Native iOS application** | SwiftUI app. The product. | iPhone | Yes (it *is* the product) |
| **On-device inference** | Apple Foundation Models; later MLX Swift / llama.cpp. | iPhone (only on capable devices) | No: the app must work without it |
| **Optional remote services** | Cloud model APIs, sync, web tools. | Internet | No: off by default |
| **Development infrastructure** | GitHub, Codespaces, CI, Claude Code, LM Studio, the v0.2.0 Python app. | Developer machines / cloud | **Never** |

**Key consequence:** the browser prototype is not a client of a server. It holds its
own SQLite database in the browser (origin-private file system) and calls model
providers directly. This mirrors the iPhone app, which also holds its own database
and calls on-device models directly. A Python server would teach the wrong shape.

---

## 2. Project structure, components and dependencies

### 2.1 Repository layout (monorepo)

```
fortress/
├─ contracts/                     # SOURCE OF TRUTH: language-neutral
│  ├─ sqlite/migrations/          # 0001_init.sql, 0002_…  (run by both platforms)
│  ├─ json-schema/                # entity + export-bundle schemas
│  ├─ provider-spec.md            # §4, normative
│  ├─ policy-spec.md              # §6–7, normative
│  └─ conformance/                # test vectors: input → expected output (JSON)
│     ├─ prompt-assembly/         #   e.g. budget 4096 tokens → which items survive
│     ├─ memory-rules/            #   e.g. inferred memory without source → rejected
│     ├─ policy/                  #   e.g. cloud off + remote provider → blocked
│     └─ export-import/           #   bundle round-trips
├─ packages/                      # TypeScript (browser prototype)
│  ├─ core/                       # pure domain logic: no DOM, no fetch, no storage
│  ├─ storage/                    # FortressStore on SQL (SqliteStore), migrations, bundle zip; shared (M2b)
│  ├─ storage-web/                # SQL driver: sqlite-wasm + OPFS in a Web Worker
│  ├─ storage-native/             # SQL driver: expo-sqlite, for the iPhone app (M2b)
│  ├─ providers/                  # provider implementations, shared by browser and iPhone (M2a rename)
│  ├─ ingest/                     # text extraction for the library, and reading web pages (web-spec), shared
│  ├─ egress/                     # the network gateway: policy, audit, streaming; names no network API
│  ├─ egress-web/                 # wires the browser's fetch into egress: the ONLY network code
│  └─ egress-native/             # wires Expo's fetch into egress: the iPhone's only network code (M2c)
├─ apps/
│  ├─ web/                        # React UI (Vite). Depends on the packages above.
│  ├─ mobile/                     # the iPhone app: Expo + React Native (D11, M2c); installed on its own
│  └─ ios/                        # SwiftUI app (superseded by D11: Swift remains only for native modules)
│     ├─ FortressCore/            #   Swift mirror of packages/core, same conformance vectors
│     ├─ FortressStorage/         #   SQLite via GRDB (or the sqlite3 C API)
│     ├─ FortressProviders/       #   FoundationModels, MLX, remote
│     └─ FortressApp/             #   SwiftUI
├─ docs/                          # architecture, ADRs, platform limitations
└─ legacy/python-prototype/       # v0.2.0, frozen (D1)
```

### 2.2 Dependency rules (enforced by lint and tests, not just convention)

```
apps/web    ──▶ core, storage-web, egress, egress-web, providers, ingest
apps/mobile ──▶ core, storage, storage-native, egress, egress-native, providers, ingest   (M2c; ingest from M4)
               native modules: fortress-foundation-models, fortress-documents, fortress-embeddings,
               fortress-mlx, fortress-images (D23: on-device Stable Diffusion)
apps/mobile/modules (Swift, no network): fortress-foundation-models (M3), fortress-documents, fortress-embeddings (M4)
egress-web, egress-native ──▶ core, egress
storage-web, storage-native ──▶ core, storage
providers, ingest, egress, storage ──▶ core (interfaces)
core ──▶ (nothing: no I/O of any kind)
```

* `core` is pure. It defines interfaces (`Repository`, `ModelProvider`, `Egress`,
  `Clock`, `IdGenerator`) and receives implementations. This is what makes it
  testable and what the Swift mirror copies.
* Only the platform wiring (`egress-web`, later `egress-native`) may name `fetch`, `XMLHttpRequest`,
  `WebSocket` or `EventSource`. The policy check, audit, timeouts and stream parsing live once, in
  `egress`, which receives the platform's transport. Shared packages (`core`, `egress`,
  `providers`, `ingest`) may not use the DOM library or import React, React Native, Expo or Node,
  and every package must have a dependency rule in `scripts/check-architecture.mjs`.
  An ESLint `no-restricted-globals` rule fails the build elsewhere. The Swift side
  applies the same rule: only `FortressEgress` imports `URLSession`.

### 2.3 Dependencies (deliberately few)

| Purpose | Browser prototype | iOS (later) |
|---|---|---|
| UI | React, React DOM | SwiftUI |
| Language/build | TypeScript, Vite | Swift, Xcode |
| Database | `@sqlite.org/sqlite-wasm` (official; includes FTS5; `opfs-sahpool` VFS needs no special server headers) | GRDB.swift or system `sqlite3` |
| Tests | Vitest; Testing Library + jsdom for components | XCTest / Swift Testing |
| Bundle zip | `fflate` (small, no dependencies) | Apple `Compression`, or a small zip library |
| PDF text (v0.4.0, D14) | `pdfjs-dist`, loaded only when a PDF is imported | PDFKit (native module) |
| On-device AI | none in Phase 1 (see §4.5) | `FoundationModels`; later MLX Swift |

No state-management library, router library or CSS framework in Phase 1; the
hash router and design tokens from v0.2.0 are ported directly.

---

## 3. Core data models

Carried over from v0.2.0 where they worked, with four changes: UUIDv7 IDs (D7),
explicit **provenance** on everything the user didn't type, **knowledge chunks**
for retrieval, and **agent tool permissions**.

### 3.1 Provenance (applies to memories and knowledge)

The approved decisions require distinguishing four kinds of information:

| `origin` | Meaning | Example | Enters model context? |
|---|---|---|---|
| `user_stated` | The user said or typed it as a fact | "I prefer metric units" | Yes, labelled "stated by user" |
| `imported` | From source material the user supplied | a PDF's contents | Yes, as quoted source, labelled with the document |
| `inferred` | A model proposed it | "User seems to like astronomy" | Only after the user confirms it; labelled "inferred, confirmed" |
| `unverified` | Captured without confirmation (e.g. from a web tool later) | | No, until reviewed |

Plus `review_status`: `pending` · `confirmed` · `rejected`; and `status`: `active` · `archived`.
An `inferred` memory **must** cite its source (message or document ID). This is
enforced in `core` and checked by conformance vectors. No memory is ever created
silently. Nothing is seeded.

### 3.2 Entities

```
Conversation   id, title, project_id?, agent_id?, archived, created_at, updated_at
Message        id, conversation_id, role(user|assistant|system|tool), content,
               provider_id?, model_id?, status(complete|partial|error), created_at
Memory         id, content, category, origin, review_status, status, confidence?,
               source_message_id?, source_document_id?, created_at, updated_at, reviewed_at?
Project        id, name, description, status(active|paused|completed|archived), …
Document       id, title, source(uri|filename), mime, content_hash, project_id?, tags[],
               origin(imported|user_stated), created_at, updated_at
Chunk          id, document_id, ordinal, text, token_estimate           (+ FTS5 index)
Embedding      chunk_id, model_key, dimensions, vector(blob)           (rebuildable)
Agent          id, name, description, instructions, persona_id?, provider_pref?,
               model_pref?, temperature, tool_grants[], enabled
ToolGrant      agent_id, tool_id, mode(allow|ask|deny)
Persona        id, name, version, system_prompt, guardrails, source(bundled|user)
ProviderConfig id, kind, locality, display_name, endpoint?, enabled, options(json)
Setting        key, value(json)
AuditEvent     id, at, kind(egress|tool|approval|data), detail(json)   (user-visible)
ProgressTrack  id, name, description, status, review_status, origin, created_at, updated_at   (D10)
ProgressSkill  id, track_id, name, description, status, review_status, origin, …
ProgressQuest  id, track_id, skill_id?, title, criteria, difficulty(1–5), cadence(once|daily|weekly),
               due_on?, status(active|completed|archived), review_status, origin, …
ProgressEntry  id, track_id, skill_id?, quest_id?, kind(assessment|completion|progress), note, xp,
               level?, period?, review_status, origin, conversation_id?, message_id?, …
               (contracts/progression-spec.md; XP and levels are computed, never stored)
```

* **Derived data is rebuildable**: FTS indexes and embeddings are not exported. They
  are regenerated on import, because embeddings depend on the model and platform.
* **Deletion is real**: deleting a document deletes its chunks, embeddings and FTS
  rows. "Forget" on a memory deletes it, not just hides it. Archive exists separately.

### 3.3 Export / import bundle (`.fortress`)

A zip containing `manifest.json` (format version, app version, created_at, counts),
one `*.jsonl` file per entity, and `documents/` with original files. No indexes,
no API keys, no audit-log secrets. Import validates against the JSON Schemas, shows
a preview (counts, conflicts), then merges by ID: skip, replace or keep both. The same
bundle opens in the browser prototype and the iPhone app. This is the portability guarantee.

---

## 4. Model-provider interface (normative summary of `contracts/provider-spec.md`)

### 4.1 Interface

```ts
interface ModelProvider {
  readonly id: string;                       // stable instance id
  readonly kind: ProviderKind;               // 'apple-foundation' | 'mlx' | 'llama-cpp'
                                             // | 'openai-compatible' | 'mock' | …
  readonly locality: 'on-device' | 'local-network' | 'internet';
  discover(): Promise<ProviderStatus>;       // cheap; safe to call often
  generate(req: GenerateRequest, signal: AbortSignal): AsyncIterable<GenerateEvent>;
}

interface ProviderStatus {
  availability: 'available' | 'unavailable' | 'preparing' | 'needs-user-action';
  reason?: string;                           // e.g. 'device-not-eligible', 'model-downloading',
                                             //      'apple-intelligence-off', 'server-unreachable'
  models: ModelInfo[];
}

interface ModelInfo {
  id: string;
  contextWindow: number;                     // tokens; drives prompt budgeting
  maxOutputTokens?: number;
  capabilities: {
    streaming: boolean;
    structuredOutput: 'none' | 'json-mode' | 'json-schema' | 'guided';
    toolCalling: boolean;
    imageInput: boolean;
  };
}

type GenerateEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool-call'; id: string; tool: string; arguments: unknown }
  | { type: 'structured'; value: unknown }
  | { type: 'done'; finishReason: 'stop' | 'length' | 'tool' | 'cancelled'; usage?: Usage }
  | { type: 'error'; error: ProviderError };

interface ProviderError {
  code: 'unavailable' | 'context-overflow' | 'guardrail' | 'cancelled'
      | 'network' | 'policy-blocked' | 'unsupported' | 'internal';
  retryable: boolean;
  message: string;
}
```

The Swift mirror is a protocol with the same shape (`AsyncThrowingStream<GenerateEvent>`).

### 4.2 Capability handling: the core never assumes

| Capability missing | What `core` does instead |
|---|---|
| Streaming | Treats the single response as one `text` event. The UI is identical. |
| Structured output | Asks for JSON in the prompt, parses, validates against the schema, retries once. Then it fails clearly. |
| Tool calling | The agent runs without tools, and the UI says tools are unavailable with this model. No fake tool protocol in Phase 1. |
| Large context | Prompt assembly budgets to `contextWindow` (see §5.3). Essential for Apple's on-device model, whose context is small (about 4K tokens at the time of writing). |

### 4.3 Selection and fallback

1. Use the agent's preferred provider/model if it is available **and** the policy allows it.
2. Otherwise the user's default provider, under the same two conditions.
3. Otherwise **no provider**: the message is saved, and the user sees why (unavailable,
   not permitted, or not configured) and what they can do.

Fallback may move between providers **of the same or a more local locality only**.
It never moves from `on-device` to `local-network` or `internet`. A conformance
vector checks this. The user can see which provider and model produced each reply.

### 4.4 Planned providers

| Provider | Platform | Locality | Phase |
|---|---|---|---|
| `mock`: deterministic, scripted, labelled "Test provider, not AI" | both | on-device | 1 (tests and demos) |
| `openai-compatible` (LM Studio, llama.cpp server, Ollama /v1) | browser | local-network | 1 (dev, off by default) |
| `remote` (hosted APIs, user-supplied key) | both | internet | 3, behind the cloud switch |
| `apple-foundation` | iOS 26+ | on-device | M3 (built 2026-12-14; see MIGRATION-RN-EXPO.md) |
| `mlx` / `llama-cpp` | iOS | on-device | 7 (investigation) |

### 4.5 On-device inference: platform facts and limitations (to re-verify at implementation)

* **Apple Foundation Models** (`FoundationModels` framework, iOS 26+): only on
  Apple Intelligence–capable iPhones (iPhone 15 Pro and later at the time of writing),
  with Apple Intelligence turned on and the model downloaded. Availability is reported
  by `SystemLanguageModel.default.availability`, with reasons we map to `ProviderStatus`.
  Offers streaming, guided generation (structured output via `@Generable`) and tool
  calling. Small context window. On-device only; no data leaves the phone.
* **MLX Swift / llama.cpp**: run open models on-device. Limits are memory (a 3B Q4 model
  needs about 2 GB), thermal throttling and app size. Models must be downloaded by the
  app, so they are an explicit user action with a size warning. The increased-memory
  entitlement and its availability for sideloaded apps must be confirmed.
* **Sideloading:** free Apple ID provisioning expires after 7 days and limits
  entitlements; a paid developer account lasts a year. To verify before Phase 6.
* **Browser prototype:** no in-browser model in Phase 1 (downloading models to this
  laptop is excluded). Browser-native options (Chrome's built-in model, WebLLM) are
  noted for later investigation only.

---

## 5. Memory and knowledge architecture

### 5.1 Memory

* Users add `user_stated` memories directly; they are active immediately.
* Models may only **propose** `inferred` memories (with a source). They wait in a
  review queue until the user confirms, edits or rejects them. Ported unchanged
  from v0.2.0's tested rules, now as conformance vectors.
* Memory extraction (a model proposing memories from conversations) is a later,
  opt-in feature that uses this same review queue.

### 5.2 Knowledge

```
import file ─▶ extract text ─▶ chunk (~400–800 tokens, overlapping) ─▶ store chunks
                                                      ├─▶ FTS5 index (always, both platforms)
                                                      └─▶ embeddings (when an embedding model is available)
query ─▶ FTS5 candidates ∪ vector candidates ─▶ merge (reciprocal-rank fusion) ─▶ top-k chunks
```

* **Keyword search (FTS5) is the baseline.** It works everywhere, offline, with no model.
* **Vector search is an enhancement.** Embeddings depend on the platform (on iOS,
  candidates are Apple's `NaturalLanguage` sentence embeddings or a small MLX model;
  in the browser, a small embedding model only if approved). Vectors are stored with
  their `model_key`; changing models triggers re-indexing. For a personal library,
  brute-force cosine similarity in SQLite rows is fast enough; a vector extension is
  an optimisation for later.
* Retrieved chunks enter the prompt as **quoted, untrusted source material** with
  document titles, never as instructions (see §7.4).
* v0.4.0 detail: [contracts/knowledge-spec.md](../contracts/knowledge-spec.md) (collections,
  formats, statuses, chunking, search, citations) and
  [contracts/personality-spec.md](../contracts/personality-spec.md). In the browser, vectors
  come from an embedding model on a server the user runs (D15), not from a model bundled
  with the app.

### 5.3 Prompt assembly (one function in `core`, mirrored in Swift)

Inputs are ranked and fitted to the model's `contextWindow` minus a reply reserve:

1. Persona and guardrails (never dropped)
2. Agent instructions
3. Confirmed memories (most relevant first)
4. Retrieved knowledge chunks
5. Conversation history (most recent first)

When the budget is exceeded, the lowest priority items are trimmed first, and the
UI shows what was left out. Token counts are estimates, with provider-reported
counts used when available. Conformance vectors pin the behaviour at 4K, 8K and 32K budgets.

---

## 6. Offline and cloud enforcement

**Default state:** fully offline. `on-device` providers only. `local-network` off.
`internet` off.

### 6.1 One gate for all network traffic

```
any module ──▶ Egress.request(destination, purpose, locality)
                   │
                   ├─ Policy.check(locality, purpose, settings) ── deny ─▶ ProviderError 'policy-blocked'
                   │                                                      + AuditEvent
                   └─ allow ─▶ fetch / URLSession ─▶ AuditEvent (destination, purpose, bytes)
```

* **Enforced structurally:** only the egress package can reach the network (§2.2 lint rule).
* **Enforced by tests:** with cloud off, a test runs a full conversation, knowledge
  search and export while `fetch` is stubbed to fail the test on any call.
* **Visible to the user:** Settings → Network shows each locality switch, which
  providers and tools use it, and the audit log of every outbound request.
* **No silent fallback:** a failed local model produces a clear message, never a cloud call.
* **Connectivity-dependent features** (remote providers, future web tools) check reachability
  and say "needs internet" instead of failing obscurely.

### 6.2 Settings

| Setting | Default | Notes |
|---|---|---|
| `network.local_network.enabled` | off | LM Studio and other LAN servers |
| `network.internet.enabled` | off | Master switch for all cloud features |
| per-provider `enabled` | off for non-on-device | Each also needs its locality switch on |
| `network.confirm_each_request` | off | Optional: ask before every internet call |

---

## 7. Security and permission model

### 7.1 Agent tool permissions

Every tool declares a **risk class**. Grants are per agent: `allow`, `ask` or `deny`.

| Risk class | Examples | Allowed grant |
|---|---|---|
| `read` | search knowledge, read memory | allow / ask / deny |
| `write-local` | create a note, propose a memory | allow / ask / deny |
| `destructive` | delete data, overwrite files | **always ask** |
| `external-communication` | send email or message, post | **always ask** |
| `purchase` | anything that spends money | **always ask** |
| `system-sensitive` | change settings, permissions, network policy | **always ask** |

* The orchestrator enforces this, not the model. A model cannot grant itself permissions.
* Approval prompts show the exact action and its arguments, and are recorded in the audit log.
* The user can clear the audit log after a confirmation; one entry records that it was cleared,
  and the newest export's record is kept for the backup reminder (decision D19).
* REA and MCP tools are registered as tools with declared risk classes and localities,
  so they pass through the same permission and egress gates.
* As built (M5): the rules, defaults and records are in [tools-spec.md](../contracts/tools-spec.md).
  MCP tools are off until turned on per personality (then *ask* even when read-only), and their
  output (and error messages) is untrusted. The browser app reaches tool servers on its own
  computer through its dev server (`apps/web/dev/mcp-bridge.ts`). With no one to ask (no approver), *ask* means *deny*.

### 7.2 Secrets

* API keys are never in exports, logs or source control.
* iOS: Keychain.
* Browser prototype: the key is held in memory for the session by default, or stored
  locally only if the user ticks "remember on this browser", with a warning that browser
  storage is not encrypted.

### 7.3 Data at rest

* iOS: Data Protection (`complete` class) on the database and documents.
* Browser: OPFS is private to the site but **not encrypted**. This is a documented
  limitation of the prototype, so real personal data belongs on the iPhone app.
* Backups and exports are plain files under the user's control. Optional encryption is a later phase.

### 7.4 Prompt injection

Knowledge chunks, tool results and imported text are wrapped as quoted, untrusted
material in the prompt. A tool call that arises in a turn which used untrusted
material is downgraded to `ask`, even if its grant is `allow`.

### 7.5 Identity

The persona keeps a consistent simulated identity, influenced by C.S. Lewis, the
System from Solo Leveling, the Fortress of Solitude and original Voltage characters.
Its guardrails state that it does not claim literal consciousness. Personas are
versioned data that the user can inspect and edit, with a bundled default.

---

## 8. Phase 1 implementation plan: foundation and first vertical slice

**Goal:** a browser prototype where you can hold a conversation that is stored
in SQLite in the browser, with a real provider interface, the network gate and
export/import working end to end. No server.

| Step | Work | Output |
|---|---|---|
| 1 | Monorepo scaffold: npm workspaces, TypeScript strict, Vite, Vitest, ESLint (with the egress rule), CI on GitHub Actions (Linux, cheap) | builds and tests run with one command |
| 2 | Move v0.2.0 to `legacy/python-prototype/`, tag `v0.2.0-python` (D1) | nothing lost |
| 3 | `contracts/`: migration `0001_init.sql`, JSON Schemas, provider and policy specs, first conformance vectors | source of truth exists |
| 4 | `core`: entities, UUIDv7, memory rules, prompt assembly with budgeting, provider interface, selection and fallback, policy engine, export/import (format only) | pure, fully unit-tested |
| 5 | `storage-web`: sqlite-wasm + OPFS in a worker, migration runner, repositories | data survives reloads |
| 6 | `egress-web` + `providers-web`: `mock` provider; `openai-compatible` provider with streaming, behind the local-network switch | real streaming, policy-gated |
| 7 | `apps/web`: Fortress shell (ported design), Command screen (threads, streaming, Stop, Markdown), Settings → Providers and Network, Export/Import | the vertical slice |
| 8 | Docs: architecture, ADRs for D1–D10, platform-limitations page, contributor guide | documented |

**Not in Phase 1** (Phase 2 onward): Projects, Knowledge, Memory, Agents and Dashboard screens;
knowledge ingestion; remote providers; agents with tools; any Swift code.

## 9. Phase 1 acceptance tests

Each one is automated unless marked *(manual)*.

**Foundation**
1. `npm ci && npm test && npm run build` passes on a clean checkout, locally and in CI.
2. Lint fails if any package other than `egress-web` uses `fetch`, `XMLHttpRequest`, `WebSocket` or `EventSource`.
3. `core` has no imports from DOM, storage or network packages (dependency check).

**Contracts**
4. Migration `0001` applies to an empty database and is idempotent.
5. Every conformance vector passes in `core` (memory, policy, prompt assembly, export).

**Data**
6. A conversation and its messages survive a page reload (OPFS persistence).
7. Export, then wipe, then import restores identical records. IDs and content match.
8. Importing a bundle with an invalid schema is rejected without changing any data.
9. Deleting a conversation removes its messages; the export no longer contains them.

**Providers and policy**
10. With no provider available, sending a message saves it and shows a reason, not an error.
11. The `mock` provider streams; the UI shows pieces progressively; Stop keeps the partial reply, marked `partial`.
12. With `local-network` off, the `openai-compatible` provider reports `policy-blocked`, and **zero** network calls are made (stubbed `fetch` asserts).
13. With `local-network` on, the `openai-compatible` provider streams from a stub server, and an audit event is recorded.
14. A failing local provider never triggers a provider of a less local locality (vector + test).
15. Prompt assembly at a 4,096-token budget keeps persona and guardrails, trims history first, and reports what it dropped.

**Interface**
16. Command screen: create, rename, delete and switch conversations; Markdown renders safely (a reply containing `<script>` or `<img onerror>` creates no such elements).
17. Settings shows the network switches (all off on first run), the providers with their status and capabilities, and the audit log.
18. *(manual)* Fortress look and feel carried over from v0.2.0; usable at phone width (375 px), since the iPhone layout is the target.
19. *(manual, optional)* With LM Studio running and CORS enabled, a real local model streams a reply.

**Definition of done for Phase 1:** all automated tests above pass in CI, the
manual checks are recorded in the phase report, and the documentation describes
what exists. Nothing is presented as complete that is not.

---

## 10. Phase 1 status (2026-12-13)

Implemented on branch `phase-1/web-foundation`. Run `npm run check` for everything automated.

| # | Acceptance test | Verified by |
|---|---|---|
| 1 | `npm ci`, typecheck, test and build pass | `npm ci && npm run check && npm run build`; CI workflow |
| 2 | Network APIs outside the platform wiring (`egress-web`, `egress-native`) fail the lint | `scripts/test/architecture.test.ts` |
| 3 | `core` has no DOM, storage or network imports | core's tsconfig (`lib: ES2022`, `types: []`) + architecture test |
| 4 | Migration 0001 is idempotent | `packages/storage/test/store.test.ts` (on both SQL drivers) |
| 5 | All conformance vectors pass | `packages/core/test/conformance.test.ts` (76 vectors, plus a bundle round-trip) |
| 6 | Data survives a reload (OPFS) | **Manual**, done in Chromium (the app's browser pane): six messages incl. a partial one survived a reload |
| 7 | Export → wipe → import gives identical data | `store.test.ts` |
| 8 | Invalid bundle rejected, nothing changed | `store.test.ts`, conformance, `apps/web/test/settings.test.tsx` |
| 9 | Deleting a conversation removes its messages, incl. from exports | `store.test.ts`, `command.test.tsx` |
| 10 | No provider: message saved, reason shown | `conversation.test.ts`, `command.test.tsx` |
| 11 | Mock streams; Stop keeps a `partial` reply | `conversation.test.ts`, `command.test.tsx`; also checked in the browser |
| 12 | Local network off: `policy-blocked`, zero fetch calls | `egress.test.ts`, `providers.test.ts`, `settings.test.tsx` |
| 13 | Local network on: stream from a stub server + audit event | `egress.test.ts` (real HTTP server on 127.0.0.1), `providers.test.ts`, `settings.test.tsx` |
| 14 | Never falls back to a less local provider | conformance `select.json`, `conversation.test.ts` |
| 15 | 4096-token budget keeps persona/guardrails, trims history, reports drops | conformance `assemble.json`, `conversation.test.ts` |
| 16 | Command CRUD; Markdown renders no script/img | `command.test.tsx` |
| 17 | Settings first run: switches off; provider status and capabilities; audit log | `settings.test.tsx` |
| 18 | Look carries over; works at 375 px | **Manual**, done: no horizontal overflow at 375 px on Command, threads drawer and Settings |
| 19 | A real LM Studio model streams | **Not done**: no LM Studio or Ollama server was running on this laptop. The protocol is covered by the stub server. |

### Implementation notes (no change to the approved decisions)

* The architecture lint is a small script (`scripts/check-architecture.mjs`) instead of
  ESLint, to avoid a large dependency tree. It also enforces package dependency direction.
* Bundle import checks one more reference than first specified: a memory's
  `source_message_id` must exist (`contracts/bundle-spec.md` updated, vector added).
* The gateway refuses HTTP redirects, sends no cookies or referrer, and logs URLs without
  query strings. A redirect could otherwise carry an approved local request to the internet.
  Model downloads (M6b) are the one exception: from the internet, the gateway follows each hop
  itself, only to HTTPS hosts on the internet (`contracts/policy-spec.md` §3.1).
* `fflate` (zip) lives in `storage` (shared), not the app.

---

## 11. Personality and knowledge status (v0.4.0, 2026-12-13)

Implemented on branch `feature/personality-knowledge` from the owner's brief
*Personality and Knowledge Architecture*. Contracts: [personality-spec](../contracts/personality-spec.md),
[knowledge-spec](../contracts/knowledge-spec.md), migration `0002_personality_knowledge.sql`,
memory scopes in [memory-spec](../contracts/memory-spec.md), bundle format 2 in
[bundle-spec](../contracts/bundle-spec.md).

| Required proof (from the brief) | Verified by |
|---|---|
| Personality persists across restarts | `storage/test/personality.test.ts` (database closed and reopened: from its file image in sqlite-wasm, from its file with expo-sqlite); **manual**: edit kept after a browser reload on OPFS |
| Personality edits change no provider | `personality.test.ts`, `apps/web/test/personality-memory.test.tsx` |
| Documents import and index locally | `knowledge.test.ts` (each format; the sample library), `library.test.tsx`; **manual**: all samples in the browser, the PDF through pdf.js's worker |
| Search works offline | `knowledge.test.ts` (`fetch` replaced by one that throws), `library.test.tsx` (no fetch calls) |
| Passages trace back to their sources | `knowledge.test.ts` (document, page, heading, original bytes), conformance `knowledge/citation.json`, `library.test.tsx` |
| Collections stay isolated | `knowledge.test.ts`, `library.test.tsx` |
| Removing a document removes its index entries | `knowledge.test.ts` (FTS rows, vectors, notes, original), `library.test.tsx` |
| Unsupported files give clear errors | `ingest.test.ts`, `knowledge.test.ts`, `library.test.tsx` |
| Memory and reference knowledge stay separate | `knowledge.test.ts` (imports create no memories; separate labelled prompt sections), `library.test.tsx` |
| Upgrade from a v0.3 database keeps all data | `storage/test/upgrade.test.ts` (on both SQL drivers) |

### Implementation notes

* Released migrations are immutable. During development, a browser database that had an
  earlier draft of migration 2 applied failed at runtime with a missing column; no user
  data was involved. Recording a checksum per migration would catch this early, but it
  changes `schema_migrations` in the shared contract, so it is proposed rather than done.
* Semantic search has no similarity threshold yet: it always returns the nearest passages,
  and fusion with keyword results decides the order. Keyword-only search returns only matches.
* Plain-text files have no metadata, so their title is the file name until the user
  corrects it.
* OCR is not implemented in the browser: images and scanned PDFs are kept there with status
  `needs_ocr`. (The iPhone app reads them with Apple's Vision since M4; T12 passed on the device.)
* No bulk import was done; only the seven files in `samples/`.
