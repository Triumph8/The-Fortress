# Migration assessment: React Native + Expo

**Status:** assessment for review (2026-12-13). The *architecture* (React Native + Expo,
Swift native modules) was approved by the owner. The *migration phases* in §13 are a
proposal: nothing in §13 is started until the owner approves it.
**Branch:** `migration/react-native-expo`, created from `phase-1/web-foundation` (v0.3.0).
**Rule followed:** nothing has been deleted, rewritten or restarted.

Facts about Expo, EAS and Apple signing are from knowledge as of mid-2026 and are marked
*(verify)* where they must be re-checked against current documentation before relying on them.

---

## 1. Existing project status

| Version | What | Where | State |
|---|---|---|---|
| v0.1.0 | Python/FastAPI + SQLite + vanilla JS: Command, Projects, Knowledge (notes), Memory (stated vs. inferred review queue), Agents, Settings | `main` (318bab3) | complete, frozen |
| v0.2.0 | + streaming over SSE, Markdown, search, backups, JSON export. 66 tests | `phase-2/live-intelligence`, tag `v0.2.0-python` | complete, frozen in `legacy/python-prototype/` |
| — | Architecture v2 (browser prototype + native iOS), decisions D1–D10 | `architecture/v2-proposal` | approved 2026-12-13 |
| v0.3.0 | Browser prototype, Phase 1: contracts, `core`, SQLite in the browser (OPFS), network gateway, providers, Command + Settings | `phase-1/web-foundation` | complete, 149 tests |

**Repository facts**
* Branches form one chain: `main` → Python Phase 2 → architecture → web Phase 1 → this branch. `main` still holds only v0.1.0.
* **No GitHub remote exists yet** (decision D4 open). The CI workflow is written but has never run.
* About 4,100 lines of TypeScript; 76 shared conformance vectors.
* No authentication exists or is needed today: the browser app is local only; the legacy server binds to 127.0.0.1.

## 2. Current architecture

```
                         ┌──────────────────────── contracts/ (source of truth) ───────────────────────┐
                         │ SQL migrations · JSON Schemas · provider/policy/memory/prompt/bundle specs  │
                         │ · 76 conformance vectors                                                    │
                         └─────────────────────────────────────────────────────────────────────────────┘
                                         ▲ implemented by (TS today; Swift planned)
 Browser (any modern browser, no server)
 ┌───────────────────────────────────────────────────────────────────────────────────────┐
 │ apps/web  React DOM UI: Command, Settings          (Vite, CSS from v0.2 design)        │
 │    │                                                                                  │
 │    ▼                                                                                  │
 │ packages/core  pure TS: policy, selection, memory rules, prompt assembly, bundle,     │
 │                conversation service      (no DOM, no network, no storage, no deps)    │
 │    ▲ interfaces implemented by                                                        │
 │ storage-web    SQLite (wasm) in a Web Worker on OPFS, migrations, export/import       │
 │ providers-web  mock (test), openai-compatible        (DOM-free already)               │
 │ egress-web     ONLY network code: policy check per request, audit, no redirects ──────┼──▶ LM Studio /
 └───────────────────────────────────────────────────────────────────────────────────────┘    Ollama (LAN, opt-in)
 Planned (D2): apps/ios — SwiftUI + a Swift re-implementation of core, checked by the same vectors.
 legacy/python-prototype — frozen v0.2.0 reference.
```

## 3. Proposed architecture (React Native + Expo)

```
 iPhone (the product)                                         Browser (development harness)
 ┌──────────────────────────────────────────────────────┐     ┌──────────────────────────────┐
 │ apps/mobile  Expo + React Native UI (Expo Router)     │     │ apps/web  React DOM (kept)   │
 │    │  same Runtime wiring pattern as apps/web         │     │   fast iteration, no Mac,    │
 │    ▼                                                  │     │   no phone, runs anywhere    │
 │ packages/core            ◀────── SHARED, unchanged ───┼─────┼──▶ packages/core            │
 │ packages/ingest (new)    ◀────── SHARED (portable) ───┼─────┼──▶ packages/ingest          │
 │ packages/providers       ◀── SHARED (renamed in M2a) ─┼─────┼──▶ packages/providers       │
 │ packages/storage         ◀── SHARED store + schema ───┼─────┼──▶ packages/storage        │
 │ storage-native (new)  expo-sqlite driver (M2b)        │     │ storage-web  sqlite-wasm/OPFS│
 │ packages/egress          ◀── SHARED policy + audit ───┼─────┼──▶ packages/egress          │
 │ egress-native  (new)  RN fetch into egress            │     │ egress-web  browser fetch    │
 │    │                                                  │     └──────────────────────────────┘
 │    ▼ Expo Modules API (TypeScript interface ⇄ Swift)  │
 │ modules/fortress-foundation-models  Apple FM: availability, generate, stream,         │
 │                                     structured output, tool-call bridge              │
 │ modules/fortress-documents          PDFKit text + pages, Vision OCR                  │
 │ modules/fortress-embeddings         NaturalLanguage sentence/contextual embeddings   │
 │ modules/fortress-mlx (later)        MLX Swift models, explicit download              │
 └──────────────────────────────────────────────────────┘
 Build: GitHub → EAS Build (cloud macOS) or GitHub Actions macOS → .ipa → sideload (free Apple ID)
 Optional, off by default: LM Studio / REA / MCP servers on the LAN · cloud providers on the internet
```

**What changes in principle (and why it is good news):** decision D2 planned two
implementations of `core` (TypeScript for the prototype, Swift for the product). With React
Native, the TypeScript `core` **runs on the iPhone itself**. There is one implementation of
the business logic, already tested. Swift shrinks to thin native modules behind TypeScript
interfaces. The contracts and conformance vectors stay: they now pin the behaviour of both
storage adapters (sqlite-wasm and expo-sqlite) and of the native modules' inputs and outputs.

The "genuine native app, not a WebView" requirement is met: React Native renders real UIKit views.

## 4. Functionality preservation matrix

| Component | Today | Classification | Action |
|---|---|---|---|
| `contracts/` (schema, specs, vectors) | used by core + storage-web | **Reusable without modification** | stays the source of truth for both apps |
| `packages/core` (policy, selection, memory rules, prompt, bundle, conversation service, settings, UUIDv7) | pure TS, no deps | **Reusable without modification** | imported by apps/mobile directly. Needs `crypto.getRandomValues` (provide via `expo-crypto`) |
| `packages/providers-web` (mock, openai-compatible) | DOM-free, uses `Egress` | **Reusable without modification** | renamed to `providers` (M2a, done) |
| Conversation functionality (threads, streaming, Stop, partial save) | core + React DOM view | logic **reusable**; view **replaceable with RN equivalent** | port `Command.tsx` to RN components; streaming events unchanged |
| Markdown renderer (`markdown.tsx`) | React DOM elements | **Reusable with modifications** | parser is reusable; emit RN `<Text>` nodes instead of DOM tags |
| Settings (network switches, providers, data, audit) | React DOM | **Replaceable with RN equivalent** | same runtime calls; RN `Switch`, lists, share sheet for export |
| Visual identity (ice-crystal palette, spires, faceted panels) | CSS + one generated SVG | **Reusable with modifications** | port design tokens to a TS theme; clip-path facets → SVG (`react-native-svg`) |
| `storage-web` (sqlite-wasm, OPFS worker) | browser | **Replaceable with Expo equivalent** | new `storage-native` on `expo-sqlite` implementing the same `SqlDriver`; `SqliteStore` (all SQL) reused unchanged. **M2b:** `SqliteStore`, `SqlDriver`, migrations and bundle zip moved unchanged to the shared `packages/storage`; `storage-native` done |
| `egress-web` | browser `fetch` | **Reusable with modifications** | core logic is platform-neutral; RN also has `fetch` but streaming bodies need `expo/fetch` *(verify)*; extend the lint to the new package. **M2a:** logic split into `packages/egress`; lint extended |
| Bundle zip (`fflate`) | storage (shared, M2b) | **Reusable without modification** | pure JS, works in RN; files go through `expo-file-system` + share sheet |
| Memory system (stated/inferred/imported, review queue) | core rules + schema; no screen yet | **Reusable without modification** | screens added in both apps |
| Knowledge system | legacy notes only; v0.3 none | **Requires architectural design** → done in this branch (§10, `packages/ingest`) | PDF/OCR **require native Swift** on iPhone (PDFKit, Vision) |
| Agents / orchestration | legacy agent table only | **Requires architectural redesign** | Fortress-owned orchestrator in core (Phase M5) |
| Model providers: Apple Foundation Models | none | **Requires native Swift implementation** | Expo module (§7) |
| Model providers: MLX Swift | none | **Requires native Swift implementation** | later Expo module, explicit model download |
| LM Studio integration | openai-compatible provider | **Reusable without modification** | stays a dev/optional `local-network` provider (§8) |
| REA and MCP | not implemented (design in §7.1 of ARCHITECTURE) | **Requires architectural design** | MCP client in TS, tools through permission + egress gates (§9) |
| Authentication / security | none needed (local only); audit log; egress gate | **Reusable** + new | add optional Face ID app lock (`expo-local-authentication`); iOS Data Protection; Keychain (`expo-secure-store`) for any future API keys |
| Architecture lint, typecheck, Vitest | repo scripts | **Reusable with modifications** | add RN packages to the lint; app-level RN tests with `jest-expo` |
| CI (GitHub Actions, Linux) | written, never run | **Reusable with modifications** | add an EAS/macOS build job after D4 |
| Legacy Python app v0.2.0 | frozen | **Not currently necessary** | keep frozen; write a converter from its JSON export to a `.fortress` bundle so its data is not stranded |
| apps/web (React DOM) | the running app | **Kept** as the browser development harness | not shipped to the phone; retired only if the Expo app's web target makes it redundant (decided later) |

## 5. Migration risk assessment

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| UI must be rewritten for React Native (DOM components, CSS) | certain | medium | keep views thin; logic stays in core/runtime (already true); port screen by screen; web harness keeps working meanwhile |
| Expo/RN toolchain is heavy for an 8 GB laptop (node_modules several hundred MB; Metro memory) | high | medium | do not install it in the root workspace until M2; run Metro in GitHub Codespaces with `--tunnel` when the laptop struggles; never build iOS locally |
| Free Apple ID signing: apps expire after 7 days; max 3 sideloaded apps; limited app IDs per week; some entitlements unavailable *(verify)* | certain | medium | AltStore/SideStore auto-refresh or weekly manual re-sign; avoid entitlements in early builds; document refresh |
| EAS Build may require a paid Apple account for signed device builds *(verify)* | medium | high | produce an **unsigned** `.ipa` (EAS `withoutCredentials` *(verify)* or GitHub Actions macOS `xcodebuild` with signing disabled) and sign it on the PC with a free Apple ID via AltStore or Sideloadly |
| Apple Foundation Models need an Apple Intelligence iPhone on iOS 26+ | depends on the owner's phone | high for AI features | app works without it (mock, LM Studio over LAN); MLX later; capability detection already in the provider contract |
| Expo Go cannot load custom native modules | certain | low | use an Expo **development build** (`expo-dev-client`) from the start |
| expo-sqlite feature differences (FTS5, extensions) *(verify)* | low | medium | run the existing storage tests against the expo-sqlite adapter; FTS5 is enabled in expo-sqlite's bundled SQLite by default *(verify)* |
| Data loss when moving from browser to phone | low | high | the `.fortress` bundle already round-trips all user data; import it on the phone; IDs are UUIDv7 so merges are safe |
| Legacy v0.2.0 data (integer IDs) stranded | medium | medium | converter from the v0.2.0 JSON export to a `.fortress` bundle (M1) |
| Branch chain never merged; no remote | certain | high (single copy) | D4: create the GitHub repo, push all branches, merge to `main` in order |
| Monorepo + Metro resolution of workspace packages | medium | low | recent Expo SDKs auto-configure Metro for npm workspaces *(verify)*; packages already export TS source |
| Native tool calling across the JS bridge is complex | medium | medium | start with text + structured output; route tool calls to the TS orchestrator through an event + promise bridge (§7) |

**Conflicts with earlier decisions** (resolved by the owner's approval of the new architecture; recorded as D11–D13 in `decisions.md`):
* D2 "two implementations" → one TypeScript implementation; Swift only for native modules.
* D8 "no iOS compilation until macOS is available" → compilation happens on **cloud** macOS (EAS or GitHub Actions); still never on the laptop.
* §1 "Native iOS application: SwiftUI" → React Native UI; SwiftUI may still be used inside native modules if a native screen is ever needed.

## 6. Required dependency changes

**Now (this branch):** `pdfjs-dist` for PDF text in the browser harness only (lazy-loaded). Nothing for the mobile app yet.

**At M2 (only in `apps/mobile`, not the root):**

| Package | Why |
|---|---|
| `expo`, `react-native`, `react` (version pinned by the Expo SDK) | app foundation |
| `expo-router` | navigation (replaces the hash router) |
| `expo-dev-client` | development builds with custom native modules |
| `expo-sqlite` | SQLite with FTS5 → `storage-native` |
| `expo-file-system`, `expo-document-picker`, `expo-sharing` | originals, import, export (M4: `expo-file-system`'s own picker was enough, so `expo-document-picker` was not added; originals stay in SQLite as in the web app) |
| `expo-crypto` | random bytes for UUIDv7 |
| `react-native-svg` | the crystal and faceted panels |
| `expo-local-authentication`, `expo-secure-store` | later: app lock, secrets |
| dev: `jest-expo`, `@testing-library/react-native`, `eas-cli` (via `npx`) | app tests, cloud builds |

**Removed:** nothing. `react-dom`, Vite and sqlite-wasm stay for the web harness.

## 7. Native Swift integration plan

All native code lives in local Expo modules (`apps/mobile/modules/*`, Expo Modules API, Swift).
Each has a TypeScript interface in a package that core-facing code depends on; the Swift side
is an implementation detail. Native modules perform **no network access** except an explicit
model download that TypeScript requests only after the egress policy allows it (and audits it).

**`fortress-foundation-models`** → implements `ModelProvider` (provider-spec unchanged)

| TS method | Swift (FoundationModels, iOS 26+) | Notes |
|---|---|---|
| `availability()` | `SystemLanguageModel.default.availability` | maps `.unavailable(reason)` → `ProviderStatus` reasons: `device-not-eligible`, `apple-intelligence-off`, `model-not-ready` |
| `generate(request)` / stream | `LanguageModelSession.streamResponse(to:)` | streams snapshots; the module emits text deltas as events keyed by request ID |
| cancel | Swift `Task.cancel()` | maps to `finishReason: 'cancelled'` |
| structured output | `DynamicGenerationSchema` built from a JSON Schema subset (provider-spec §5; built and checked in M3) | capability `structuredOutput: 'guided'` |
| tool calling | a native `Tool` whose `call` emits an event to JS and awaits the orchestrator's result (promise map, timeout) | the Fortress orchestrator decides and enforces permissions; the model never runs tools itself |
| errors | `LanguageModelSession.GenerationError` | → `guardrail`, `context-overflow`, `unavailable`, `internal` |

Phasing: (a) availability + streaming text; (b) structured output; (c) tool bridge.
Testing: TS side with a fake module in Jest; Swift side with XCTest in the cloud build; real
behaviour only on an eligible iPhone (cannot be tested on Windows or in a simulator without Apple Intelligence).

**`fortress-documents`**: `PDFKit` (text per page with page numbers), `Vision`
`VNRecognizeTextRequest` (OCR for scanned PDFs and images, with confidence). Returns the same
`ExtractionResult` shape that `packages/ingest` defines (this branch).
*As built (M4):* the module implements ingest's `PdfReader` and a new optional `OcrReader`, so
ingest still builds the extraction for every platform and the web app is unchanged.

**`fortress-embeddings`**: `NaturalLanguage` `NLContextualEmbedding` *(verify availability per language)*
→ implements the `EmbeddingProvider` interface defined in this branch.
*As built (M4), approved by the owner on 2026-12-14:* the module uses `NLEmbedding.sentenceEmbedding`
instead. That is the sentence embedding iOS already has for each language, so nothing is
downloaded. `NLContextualEmbedding` needs its assets downloaded from Apple first
(`requestAssets`), which would have to be an explicit user action through the Internet switch. It
can be added later as an opt-in if the built-in embedding proves too weak.
*Added (D20, owner's choice 2026-12-16):* the iPhone 15 Pro's iOS 26 has no built-in sentence
embedding, so `NLContextualEmbedding` is now offered as that opt-in: the Library downloads its files
only after the owner confirms and with the Internet switch on (iOS makes the download; the audit log
records the request and outcome), and a passage's vector is the mean of its token vectors.

**`fortress-mlx`**: MLX Swift LM; model download is an explicit user action with size
warning, through the internet switch; memory limits documented (3B 4-bit ≈ 2 GB).
*As built (M6b):* see §13 item 9.

## 8. Local AI and LM Studio plan

* The provider contract (`contracts/provider-spec.md`) is unchanged. Providers on the phone:
  `apple-foundation` (on-device), `mlx` (on-device, later), `openai-compatible` (LM Studio /
  Ollama / llama.cpp server on the LAN, `local-network`, off by default), cloud providers
  (`internet`, off by default, keys in Keychain). No silent fallback: selection in core already
  refuses less-local fallback (conformance-tested).
* **LM Studio stays development infrastructure**: prompt and agent testing, model
  experiments, optional LAN model server for the phone. It is never required; the app is
  complete without it. From the iPhone, LM Studio must listen on the LAN (not only localhost),
  and iOS asks the user for Local Network permission (`NSLocalNetworkUsageDescription`).
* **No models are downloaded to the 8 GB laptop.** LM Studio use is at the owner's discretion.
* Embeddings: `EmbeddingProvider` interface (this branch) with implementations:
  openai-compatible `/v1/embeddings` (LM Studio, opt-in), NaturalLanguage (iPhone).
  Without one, search is keyword-only and the app says so.

## 9. REA and MCP plan

* **The Fortress is the orchestrator and the MCP client.** REA and MCP servers are tools it
  can call; neither ever orchestrates the Fortress.
* MCP client in TypeScript (`packages/mcp`, M5), using the **Streamable HTTP** transport over
  `Egress` (iOS cannot launch stdio servers). Each server is classified by locality from its
  URL, like providers, and is off until enabled.

*As built (M5):* the orchestrator is in core (`ConversationService` with `ToolSource`s;
contracts/tools-spec.md): built-in tools (time, library and memory search, propose a memory,
forget a memory), grants per personality, the decision rules, approvals through the app, records
and audit. Tool calling works with the test provider, with OpenAI-compatible servers when the
person switches it on, and with Apple's model through a Swift `Tool` bridge that waits for
JavaScript's answer (FMTools.swift). `packages/mcp` is a minimal client with no SDK
dependency; servers are added in Settings → Tool servers, their tools fetched with "Check tools",
and a tool's risk class can be changed there. `Egress.exchange` was added for MCP, sending only
MCP's own extra headers. A server added as on still offers nothing until its tools are fetched,
and each of its tools stays off for every personality until the person turns it on.
* Every MCP tool is registered with a **risk class** (ARCHITECTURE §7.1): `read`,
  `write-local`, `destructive`, `external-communication`, `purchase`, `system-sensitive`.
  Grants per agent; destructive and external actions always ask; calls are audited; tool
  results enter prompts as untrusted quoted material.
* **REA** is "Reverse Engineer Anything" ([morluto/rea](https://github.com/morluto/rea), MIT,
  npm `rea-agents`): an MCP server and CLI that drives Ghidra, JADX, Hopper and IDA on a
  desktop. It runs on the owner's computer (`rea mcp --http`, loopback by default, no auth),
  never on the phone. Tool classification and limits: [decisions.md D16](decisions.md).

## 10. Database and memory preservation plan

* One SQL schema (`contracts/sqlite/migrations`) for both storage adapters. Existing
  migrations are never edited; new tables come as `0002_…`. `SqliteStore` (all SQL) is shared.
* Moving data: browser → `.fortress` export → iPhone import (already round-trip tested).
  Python v0.2.0 → its JSON export imports directly in Settings ([legacy-import-spec](../contracts/legacy-import-spec.md), done in M1).
* Memory stays separate from reference knowledge (separate tables, separate retrieval; this
  branch). Memory gains a `scope` (working, long-term, project, preference, agent).
* Personality is data (versioned rows), independent of the model provider (this branch).
* Bundle format version 2 adds personality, collections, documents, chunks metadata and
  original files; version 1 bundles still import.
* Device storage: app sandbox with iOS Data Protection; originals in the app's documents
  directory; exports through the share sheet.

## 11. Updated roadmap

| Phase | Content | Needs from the owner |
|---|---|---|
| **M0** (now) | this assessment; personality + knowledge foundation in shared packages and the web harness | review |
| **M1** | GitHub repo (D4), push and merge branches, CI live; v0.2.0 data converter | create repo or approve gh install |
| **M2** | `apps/mobile` Expo skeleton: shell, Command, Settings on `storage-native`; first cloud build; first sideload | Expo account (free); Apple ID; iOS version (device: iPhone 15 Pro) |
| **M3** | Apple Foundation Models module (availability, streaming, structured output) | eligible iPhone to test |
| **M4** | Mobile parity: personality, knowledge library, import (PDFKit, Vision OCR), embeddings, memory screens | — |
| **M5** | Agents: Fortress orchestrator, tool registry, permissions, MCP client, REA (D16) | — |
| **M6** | MLX Swift models; Dashboard (D9); progression (D10, once specified) | spec for D10 |

## 12. Updated acceptance tests (migration)

| # | Test |
|---|---|
| T1 | All existing tests (149 + this branch's) still pass after each migration step |
| T2 | `core`, `ingest` and `providers` are imported by `apps/mobile` with no changes to their source |
| T3 | The storage test suite passes against both `storage-web` and `storage-native` |
| T4 | A `.fortress` export from the browser imports on the iPhone with identical data |
| T5 | The app installs on the owner's iPhone from a cloud build, signed with a free Apple ID, and launches offline (airplane mode) |
| T6 | With every network switch off, no request leaves the phone (proxy-checked on LAN) |
| T7 | Foundation Models: availability reported correctly on an eligible and an ineligible device; streaming and Stop work; no fallback to LM Studio when it fails |
| T8 | LM Studio on the LAN works only after Local network is on, and is audited |
| T9 | An MCP tool marked destructive always asks, and the approval is audited |
| T10 | The architecture lint covers the new packages (network APIs only in egress packages) |
| T11 | Provisioning expiry is documented and the refresh procedure works |
| T12 | Offline on the iPhone: import a PDF, a Word file and a photo of a page (OCR, marked with its confidence); search them; semantic search with the built-in embedding; an export saved through the share sheet imports again after a preview (added at M4) |
| T13 | Tools on the iPhone with Apple's model: a call that writes asks with its exact arguments; Allow runs it, Don't allow and Stop do not; each call is shown and audited; Personality → Tools changes what the agent may do (added at M5) |
| T14 | MLX on the iPhone: with Internet on, download Qwen3 0.6B after confirming its size; the audit log shows each file request; then with Internet off and in Airplane Mode a reply streams and Stop works; deleting the model frees the space (added at M6) |
| T16 | Qwen3.5 4B on the iPhone: the memory figure in *This build* and the "May not fit" warning agree; downloaded on Wi-Fi after confirming its size, it answers with no network, or, if iOS closes the app while loading it, the figure is recorded and the smaller models still work (added with D21) |
| T17 | Web research on the iPhone: with Internet on, *Search the web* answers from Wikipedia with numbered citations and a *Sources (web)* list; a pasted link is read instead of searching; *Web report* gives a titled report; each request is in the audit log; with Internet off nothing is sent (added with D22) |
| T18 | Images on the iPhone: the image model downloads (1.07 GB) and the Images tab appears; a picture is made from a description, also in airplane mode, with step progress; Stop keeps nothing; Share offers Save Image; Delete asks first; *This build* says Image generation is available (added with D23) |
| T19 | Start from a photo: an image model downloaded earlier stays ready and offers only the 68 MB photo part; Apple's photo picker opens with no permission prompt; Light, Medium and Strong change the photo increasingly; the picture is marked "from a photo"; Remove photo goes back to text only (added with the D23 addition) |
| T15 | Progress on the iPhone: off by default (no tab); switched on, a track, a skill with a level and a daily quest; Done adds the quest's XP once a day; in a System session with Apple's model, a proposal waits on the Progress tab and counts only after Confirm; an export includes the records (added at M6) |

**Results on the owner's iPhone 15 Pro** (sideloaded with Sideloadly and a free Apple ID; build of
ad8f0b3, iPhone build run 49567650306):

* 2026-12-16, as the owner reported them: the app installs and runs; Command and chat work; Progress
  works; Qwen3 (MLX) downloaded and answers in Airplane Mode. So T5 passes, and T14's central claim
  holds: an MLX model runs on the device with no network.
* 2026-12-16, later: Stop ends an MLX reply. T13 passes: a memory proposed through the tool, after
  the owner allowed it, was saved under Preferences. T15 passes: in a System session the model
  proposed a quest, and the export completed.
* Found on the device and fixed afterwards: the iPhone's audit log showed each redirected download hop
  (Hugging Face sends every file request on to its file server) as "Failed"; it now reads
  "Redirected … → …". Importing a file that is not a `.fortress` export in *Settings → Your data*
  (for example a PDF meant for the Library) said only "not a Fortress export"; it now says what the
  file is and points to *Library → Import documents*.
* 2026-12-16, build of e2143b5 (iPhone build run 49821486081): T14 passes (the audit log lists each
  model file request with its redirect; deleting the model freed the space). T12 passes except
  semantic search: a PDF, a Word file and a photo of a page were imported in Airplane Mode, the
  photo's text was read by Vision (two passages), search found them, and an export re-imported
  after its preview. Clearing the audit log (D19) works as specified.
* Found on the device: *Settings → This build* reports "Sentence embeddings: none built into this
  iPhone's iOS" on the iPhone 15 Pro, as on the Simulator, so `NLEmbedding.sentenceEmbedding`
  gives nothing on iOS 26 and the Library can offer only "Off" (or a server on the local network).
  Semantic search on the iPhone therefore needs another source: proposed as decision D20.
  Also fixed: *Build semantic index* used the saved choice, so a choice not yet saved built with
  none; it now saves the choice on screen first (both apps).
* T7 passed on the iPhone 15 Pro (owner, 2026-12-16): Apple's on-device model reported available,
  replies streamed in Airplane Mode, Stop kept the partial reply, structured output worked, and with
  Apple Intelligence switched off the app said the model was unavailable and sent nothing elsewhere
  (this stands in for the ineligible-device case).

## 13. Phased migration plan (approved by the owner, 2026-12-13)

1. **M1: repository safety.** Remote on GitHub, branches pushed, CI green, merged to `main`.
2. **M2a: shared-package readiness.** Rename `providers-web` → `providers`; split `egress`
   core logic from the browser `fetch` wiring; extend the lint. Tests prove no behaviour change.
   **Done (2026-12-13):** `packages/egress` holds the gateway and receives a transport;
   `egress-web` is the browser wiring only; the lint now requires a rule for every package and keeps
   shared packages platform-neutral. Open for M2c: whether Hermes provides `TextDecoder` and a
   streaming `fetch` body, or `egress-native` must pass `expo/fetch` and a decoder.
3. **M2b: `storage-native`.** expo-sqlite `SqlDriver`; run the shared storage tests against it
   (in a Jest environment with expo-sqlite's test shim, or on device).
   **Done (2026-12-13):** `SqliteStore`, `SqlDriver`, the migration runner and the bundle zip moved
   unchanged into a shared `packages/storage`; the schema reaches it as a module generated from
   `contracts/sqlite/migrations` (`npm run schema`, checked by a test), because React Native's
   bundler cannot load Vite's `?raw` imports. `storage-native` is given the database that
   `openDatabaseAsync` returns, turns foreign keys on and checks it, and answers one request at a
   time with its own `BEGIN IMMEDIATE` transactions (expo-sqlite's `withTransactionAsync` lets other
   queries in, and `withExclusiveTransactionAsync` uses a second connection without foreign keys).
   The whole storage suite runs twice, as projects "storage (sqlite-wasm)" and "storage (expo-sqlite)".
   *Test method changed from the plan:* instead of Jest with an Expo shim (which would install React
   Native and Expo at the root), the expo-sqlite project runs the driver against a stand-in with
   expo-sqlite's API on Node's built-in SQLite (`node:sqlite`, no new dependency), with the database
   in a file. A type test pins expo-sqlite's published signatures. Still to verify on the iPhone
   (M2c/M2d): the same suite on the real expo-sqlite, and that its SQLite build includes FTS5
   (the library search index); the real type is checked when `apps/mobile` passes it in.
4. **M2c: `apps/mobile` skeleton.** Expo app in its own workspace (no root install impact
   until then), theme ported, Command + Settings in RN, mock + LM Studio providers.
   **Done (2026-12-13):** Expo SDK 58 (React Native 0.88, React 19.3, Expo Router), installed only in
   `apps/mobile` (its own lockfile; the root workspaces are now `packages/*` and `apps/web`).
   Metro and jest map `@fortress/*` to `packages/*/src` and resolve everything else from the app's own
   `node_modules`, so the app builds without the root installed (as on Expo's servers), which was
   checked by moving the root `node_modules` away. Screens: Command (threads, streaming, Stop, delete
   with confirmation; replies as plain text until the Markdown renderer is ported) and Settings
   (network switches, test provider, OpenAI-compatible server, default provider, audit log). The
   ice look is ported: theme tokens, the emblem, the same spires artwork (generated module) and
   faceted panels drawn with `react-native-svg`.
   **`egress-native`** passes `expo/fetch` to the shared gateway: Expo's fetch streams response
   bodies, and its iOS code honours `redirect: "error"` and sends no cookies with
   `credentials: "omit"` (read in `expo/ios/Expo/Fetch`); React Native's global fetch does neither.
   The M2a question about `TextDecoder`: Expo's runtime adds `TextDecoderStream` but relies on the
   engine for `TextDecoder`, which could not be confirmed without a device, so `egress-native`
   installs a WHATWG UTF-8 decoder only if the engine has none (checked against Node's decoder on
   split and invalid input).
   *Tests:* 12 jest-expo tests (screens over the real storage-native driver on `node:sqlite` and the
   real gateway with a scripted transport; start-up; egress-native; artwork in sync), the app's
   typecheck, and `expo export --platform ios` (Metro bundle compiled to Hermes bytecode). CI runs
   all three in a new "iPhone app" job. iOS settings: `NSAllowsLocalNetworking` (plain HTTP to LAN
   servers such as LM Studio) and a local-network usage description; `expo-sqlite` built with FTS5.
   *Not yet verified, needs the device (M2d):* that the app starts on iOS, the storage suite on the
   real expo-sqlite, FTS5 present, whether Hermes has `TextDecoder`, streaming from LM Studio over
   Wi-Fi, and the local-network permission prompt. D17 (device backups): decided 2026-12-14, the database stays in iPhone backups.
5. **M2d: first build and sideload.** EAS (or GitHub Actions macOS) unsigned `.ipa` →
   AltStore/Sideloadly with a free Apple ID → installs and runs offline. Document the 7-day refresh.
   **Built (2026-12-14), install pending:** compiled on GitHub's macOS runners rather than EAS
   (decision D18: no Expo account, no build quota). `.github/workflows/ios.yml` runs two jobs:
   * **device:** `expo prebuild` plus `xcodebuild` with signing off produce an 11–12 MB unsigned
     `.ipa`, kept 30 days as the run's artifact. Checks: no entitlements, which a free Apple ID could
     not sign; bundle id; local-network keys; arm64; Hermes bytecode; FTS5 compiled into SQLite.
   * **simulator:** the same app on an iPhone 17 Pro Simulator (iOS 26.5, Xcode 26.6). It starts and
     stays running. Its screens are read from screenshots with Apple's Vision text recognition.
     Settings → This build reports Hermes, text decoding built into the engine (Hermes ships inside
     the app, so this holds on the device too), SQLite 3.53.3, and FTS5 works. The database the app
     created has migrations 1 and 2, the FTS5 index and the default personality.

   Install steps, the 7-day refresh and the free-Apple-ID limits are in
   [IPHONE-INSTALL.md](IPHONE-INSTALL.md); the owner signs with Sideloadly.
   *Still needs the device (T5):* installing with a free Apple ID, starting in Airplane Mode, and
   LM Studio streaming over Wi-Fi with the local-network prompt.
6. **M3: Apple Foundation Models.** Phases (a) availability and streaming and (b) structured output
   from §7; (c), the tool bridge, belongs with the tool registry in M5.
   **Built (2026-12-14); T7 passed on the iPhone 2026-12-16:**
   * **Native module** `apps/mobile/modules/fortress-foundation-models` (Expo Modules API, Swift):
     `status`, `start`, `cancel` and an `onEvent` stream per request. The request travels as one JSON
     string. Conversation history becomes a FoundationModels `Transcript` (system messages as
     instructions), replies stream as deltas of the model's snapshots (compared by Unicode scalar, so
     accents and emoji arriving in parts are kept), and Stop cancels the Swift task. Structured
     requests use `respond(to:schema:)` with a `DynamicGenerationSchema` built from the subset in
     provider-spec §5, keeping property order. FoundationModels is weak-linked, so the app still
     supports iOS 16.4+ and reports `ios-too-old` there. The module has no network code; the
     architecture lint now forbids network APIs in native modules.
   * **Shared:** `AppleFoundationProvider` in `packages/providers` (platform-neutral, over a bridge
     interface); the provider contract gains `responseSchema` and a `structured` event (spec §5),
     with `checkResponseSchema` and `checkStructuredValue` in core. Mock and OpenAI-compatible
     providers answer structured requests with `unsupported`.
   * **App:** Settings → AI providers → **Add Apple on-device model** (default if none), a **Test
     structured output** button on its card, and an "Apple on-device model" row in This build.
   * **Verified on GitHub's Macs** (Xcode 26.6, Swift 6.3.3, macOS 26.7): the Swift core builds on its
     own and its tests pass (`swift test`): request decoding, transcript turns, deltas, error mapping,
     schema conversion (the generated schema is printed on the run), Stop, and a full request, which
     ends with exactly one `unavailable` error because those Macs are not eligible
     (`device-not-eligible`). The device and Simulator builds compile the module, the app check finds
     it registered with FoundationModels weak-linked, and on the iPhone 17 Pro Simulator (iOS 26.5)
     This build reads "available · context 4,096 tokens" (iOS 26.4+ reports the size). No reply was
     generated there: the Simulator's screens cannot be tapped from the script.
   * **Tests:** 21 provider tests against a scripted native side (availability mapping, streaming,
     Stop, errors, structured output, and T7's rule that LM Studio is not used when Apple's model is
     unavailable or fails, with LM Studio up and Local network on), 25 schema-subset tests, 12 app
     tests (adapter, Settings, Command), 4 lint tests.
   * *Still needs the iPhone (T7):* a streamed reply, Stop, and the structured-output test on an
     iPhone 15 Pro with Apple Intelligence on; the unavailable reasons as they appear on a real device.
7. **M4 onward** as in §11, each step with its own tests and commit.
8. **M6a: Dashboard (D9). Done (2026-12-14):** a Dashboard screen in both apps, from one shared
   `systemStatus()` in core and a counting query in the shared store (`stats()`): models and
   whether they are available, the network switches, tool servers, storage (database and original
   files sizes, counts), library index health (documents by status, keyword and semantic index
   coverage), the last full export, and a short list of what needs attention. It reads only and
   checks providers the way Settings does. The Simulator check opens it.
9. **M6b: MLX on-device models. Built (2026-12-14), needs the iPhone (T14):**
   * *Catalog* (`packages/providers/src/mlx-catalog.ts`): Qwen3 0.6B and 1.7B and Llama 3.2 1B
     Instruct, 4-bit, from mlx-community on Hugging Face, each pinned to a commit, every file with
     its size and SHA-256 (or Git's SHA-1 for small files). Only the files MLX needs (weights,
     config, tokenizer). Qwen3 4B (2.2 GB) is left out until a device test shows it fits.
   * *Download* (`apps/mobile/src/mlx-models.ts`): only when the person taps Download and confirms
     the size, through the gateway (`Egress.download`, Internet switch, audited, redirects checked
     hop by hop: policy-spec §3.1). Each file is checked before it counts; a stopped download
     continues where it left off. Files are kept in the app's documents folder and excluded from
     iPhone backups (they are large and can be downloaded again; D17 covers the database).
   * *Provider* `mlx` (`packages/providers/src/mlx.ts`, provider-spec §3).
   * *Native*: the Expo module `modules/fortress-mlx` (status, start, cancel, exclude from backup)
     finds the engine in the app target by name. The engine
     (`modules/fortress-mlx/app/FortressMLXEngineImpl.swift`) uses mlx-swift-lm 3.32.3, mlx-swift
     0.32.3 and swift-transformers 1.3.0 (tokenizer from the model folder only), added to the
     generated Xcode project by the config plugin `plugins/with-mlx.js`, each pinned exactly. MLX
     is published only as Swift packages, which an Expo module (a pod) cannot depend on (expo
     issue 37813), hence the split. Minimum iOS is now 17.0 (MLX needs it).
   * *Not testable off the iPhone*: MLX cannot run in the iOS Simulator (Metal features), so CI
     checks that it is compiled in, that its GPU kernels are bundled, and that the Simulator
     reports "not available in the Simulator". Replies need the iPhone (T14).
   * *Memory*: a free Apple ID cannot sign the increased-memory entitlement, so only small models
     were offered at first (the largest about 0.9 GB); Qwen3.5 4B was added later with a memory
     warning (M6d, D21).
10. **M6c: progression (D10). Built (2026-12-15), needs the iPhone (T15):**
   * *Spec*: `contracts/progression-spec.md` (records, XP formulas, periods, the System's tools and
     prompt block); conformance vectors in `contracts/conformance/progression/` and two new
     prompt-assembly vectors (part 4a).
   * *Core* (`packages/core/src/progression.ts`, `progression-tools.ts`): `ProgressionService`
     (tracks, skills, quests, assessments, completions, progress; confirm, reject, edit, archive,
     delete), the status view, and five tools offered only in a System session. Every tool write is
     a proposal; tool writes are *write-local* risk, so they ask first by default (tools-spec).
   * *Storage*: migration `0004_progression.sql`; bundle format 4 (bundle-spec).
   * *Switching on*: setting `progression.enabled` (off by default) plus a per-conversation System
     session (Command). Off, nothing of it reaches the model.
   * *Screens*: Progress (web route; iPhone tab shown only while on), the switch in Settings, and
     the System session toggle in Command's options. No reminders, no penalties (owner's choices).
11. **M6d: Qwen3.5 4B (D21). Built (2026-12-18), needs the iPhone (T16):** one more catalog entry
   (`mlx-community/Qwen3.5-4B-4bit`, pinned, hashed, including `chat_template.jinja`, which
   swift-transformers 1.3.0 reads), and `runMemoryBytes` for models over 1 GB, which *On-device
   models* compares with the memory iOS reports free for the app. No engine change: mlx-swift-lm
   3.32.3 already loads `qwen3_5` and drops its image encoder; Qwen3.5 uses Qwen3's
   `enable_thinking` switch and `<think>` tags (family `qwen3`).
12. **M6e: web research (D22). Built (2026-12-18), needs the iPhone (T17):**
   * *Spec*: `contracts/web-spec.md`; vectors in `contracts/conformance/web/`; prompt-spec part 6
     takes the web header.
   * *Core* (`packages/core/src/web.ts`): types, `webUrls`, `searchTerms`, `rankWebPassages`
     (BM25), citations and the sources footer; `ConversationService.send(…, { web })` checks the
     Internet switch, reads, puts passages in the prompt (tainting the turn) and keeps the sources
     with the reply.
   * *Fetching* (`packages/ingest/src/web.ts`): Wikipedia's API, or the linked pages, through
     `Egress` (`json` and `download`, purposes `web:search` and `web:read`), with the library's
     HTML reader and chunker.
   * *Screens*: *Search the web* / *Web report* above the message box (iPhone), a select beside it
     (browser), for one message.
13. **M6f: images (D23). Built (2026-12-18), needs the iPhone (T18):**
   * *Spec*: `contracts/images-spec.md`.
   * *Native*: the `FortressImages` Expo module (events, status, start, cancel) and its engine in the
     app target, calling Apple's `ml-stable-diffusion` 1.1.1 (added by `plugins/with-mlx.js`
     beside MLX). `check-app.sh` checks the module, the engine and Core ML are in the app;
     `smoke.sh` reads the *Image generation* row in the Simulator.
   * *App*: the MLX downloader generalised (`ModelFiles`, nested folders) and reused for the image
     model (`image-models.ts`); `ImageStudio` (`images.ts`) makes, keeps, lists and deletes
     pictures; *Delete all data* includes them.
   * *Screens*: the *Image model* section in *On-device models*, the *Images* tab (listed once the
     model is ready), the *This build* row.
   * *Start from a photo (T19)*: the image encoder as an optional "photo part" (`extra` files in
     `ModelFiles`), expo-image-picker for one photo, the engine's crop, scale and `strength`.
     `check-app.sh` checks Info.plist has the Photos text and no camera or microphone text.

Rollback: every step is a separate commit on a branch; the web harness keeps working throughout.
