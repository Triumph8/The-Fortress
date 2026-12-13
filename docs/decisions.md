# Architecture decisions

Each decision was proposed in [ARCHITECTURE.md §0](ARCHITECTURE.md#0-decisions-approved-2026-12-13)
and approved by the owner on 2026-12-13. A change to any of them needs the owner's approval
first: add a new entry that supersedes the old one, never edit history.

## D1. Freeze the Python app as a reference
**Decision:** keep v0.2.0 untouched under `legacy/python-prototype/`, tagged `v0.2.0-python`. Port its schema, memory rules, prompt assembly, Markdown renderer and test cases; do not develop it further.
**Why:** the new target has no Windows server at runtime, but the old app's behaviour and tests are valuable specifications.
**Status:** done. Its 66 tests still pass from the new location, and CI runs them.

## D2. Contracts first, two implementations
**Decision:** language-neutral contracts in `contracts/` (SQL schema, JSON Schemas, provider, policy, memory, prompt and bundle specs, conformance vectors) are the source of truth. TypeScript (prototype) and Swift (product) each implement them and must pass the same vectors.
**Why:** TypeScript cannot run natively in SwiftUI without a JavaScript bridge; Rust or Kotlin Multiplatform would need heavy toolchains.
**Status:** TypeScript side done (`packages/core`, 76 vectors). Swift side starts in Phase 6.

## D3. Phase 1 is the foundation plus one vertical slice
**Decision:** repository, contracts, core and one complete slice (the Command conversation) with persistence, the provider interface, the network gate and export/import. No placeholder screens.
**Status:** done. The app has two sections, Command and Settings, and both work fully.

## D4. A private GitHub repository
**Decision:** host the code in a private GitHub repository, created by the owner or by Claude with approval.
**Status:** **open.** No remote exists yet; the GitHub CLI is not installed. The CI workflow is written and waits for the repository.

## D5. LM Studio is development infrastructure
**Decision:** LM Studio (and any OpenAI-compatible server) counts as `local-network`, is never required, and is off by default. It is not part of the iOS product unless requested later.
**Status:** done as the `openai-compatible` provider.

## D6. Three localities, each with its own switch
**Decision:** `on-device` (always allowed), `local-network` and `internet`, each off until the user switches it on. Nothing falls back across a boundary automatically.
**Status:** done. Enforced twice: provider selection in `core` only considers equally or more local providers, and the network gateway re-checks every request from its own URL.

## D7. UUIDv7 identifiers
**Decision:** time-ordered UUIDv7 text IDs everywhere, so data from two devices or exports merges without collisions.
**Status:** done (`core/src/ids.ts`, monotonic within a millisecond).

## D8. No iOS compilation without macOS
**Decision:** no native iOS build until a macOS build environment exists. GitHub Actions macOS runners may compile and unit-test the Swift core later; that is a separate decision.
**Status:** unchanged; nothing native has been started.

## D9. A Dashboard section in Phase 2
**Decision:** add System Status in Phase 2: provider availability, network state, storage use, index health, last backup.
**Status:** pending (Phase 2).

## D10. Gamification reserved
**Decision:** reserved with no implementation until the owner describes what it should do.
**Status:** pending a specification.
