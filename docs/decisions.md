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
**Status:** approved by the owner on 2026-12-13 ("GitHub hosting is fine for now"). The app itself becomes fully local once it is a sideloaded iPhone app; GitHub holds the code and runs CI and cloud builds. Repository creation and the first push are M1.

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
**Status:** built in M6a (2026-12-14), in both apps. "Last backup" is the last full export the person made; the iPhone's own backups (D17) are outside the app's view.

## D10. Progression (gamification)
**Decision (owner, 2026-12-14):** an optional progression layer for anything the user wants to
improve (fitness, finance, learning, social skills, cooking, …). It treats the user as the
protagonist: a guide, "the System", works with them to assess their skills, set goals as quests,
and track progress as experience and levels. It is off by default and can be switched on.
Owner's choices, the same day:
* **XP needs the user's confirmation.** The System proposes; awards use a fixed formula from the
  quest's difficulty, and nothing counts until the user confirms (as with inferred memories).
* **No penalties.** A missed quest expires and its streak resets; nothing is taken away.
* **Activation:** a Settings switch enables the feature and its screen; the System speaks and uses
  its tools only in conversations where the user starts a System session.
* **No reminders** for now: it appears only when opened.

Design notes (not owner decisions): the design, names and look are original to The Fortress (the
genre is familiar; no characters, names, wording or visuals from any existing work). The System is
a role the model plays; it does not claim consciousness, and on health, money or law it coaches
habits and learning, not professional advice.
**Status:** accepted. Spec: [contracts/progression-spec.md](../contracts/progression-spec.md). Built in M6c.

## D11. React Native + Expo for the iPhone app (supersedes the SwiftUI parts of D2)
**Decision (owner, 2026-12-13):** the application is built with React Native and Expo in TypeScript, with Swift native modules for Apple-specific functionality (Foundation Models, documents, embeddings, later MLX).
**Consequence:** the TypeScript `core` runs on the iPhone; there is one implementation of the business logic, not two. Contracts and conformance vectors stay the source of truth for storage adapters and native module interfaces. React Native renders native views, so the "not a WebView" requirement holds.
**Status:** accepted. Migration phases M1–M6 ([MIGRATION-RN-EXPO.md](MIGRATION-RN-EXPO.md) §13) approved by the owner on 2026-12-13. Target device: iPhone 15 Pro (eligible for Apple Intelligence on iOS 26).

## D12. iOS builds in the cloud (amends D8)
**Decision:** iOS binaries are compiled on cloud macOS (EAS Build or GitHub Actions macOS runners), never on the Windows laptop. Initial personal testing uses a free Apple ID with AltStore, SideStore or Sideloadly; a paid Apple Developer membership is not a prerequisite. Apps signed with a free Apple ID expire after 7 days and must be refreshed.
**Status:** accepted; details to verify at M2.

## D13. The browser app stays as a development harness
**Decision:** `apps/web` remains the browser-accessible development environment and shares all packages with `apps/mobile`. It is not the product and is not shipped to the phone.
**Status:** accepted with the M1–M6 approval (2026-12-13).

## D14. pdf.js for PDF text in the browser (proposed with v0.4.0)
**Decision:** use `pdfjs-dist` (Mozilla, Apache-2.0, no dependencies) to extract PDF text in the web app. It is imported only when a PDF is imported and runs in its own worker; it fetches nothing and renders nothing.
**Why:** PDF is a required format, and writing a reliable PDF parser is not realistic. It is the largest dependency so far (about 37 MB unpacked, about 1.7 MB in the built app, none of it in the initial page load).
**Status:** approved by the owner on 2026-12-13. On the iPhone, PDFKit replaces it through a native module.

## D15. Semantic search through a local embedding server (proposed with v0.4.0)
**Decision:** the library's vectors come from an embedding model on an OpenAI-compatible server the user configures (for example LM Studio), chosen in *Library → Semantic search*. Only servers on this device or the local network may be used for library text, even if *Internet* is switched on, and every request goes through the egress gateway and the audit log. Keyword search never depends on it.
**Why:** no model download, no cloud dependency, and LM Studio remains optional. It is the same path chat already uses.
**Status:** approved by the owner on 2026-12-13. On the iPhone, Apple's on-device embeddings are the planned source.

## D16. REA as a tool, not a component (approved with M5; amended 2026-12-14)
**Context:** REA is "Reverse Engineer Anything" ([morluto/rea](https://github.com/morluto/rea), MIT, npm `rea-agents`). The owner allows downloading it and giving the Fortress its capabilities "within reason".
**Decision:** the Fortress uses REA as an MCP tool server running on the owner's computer; it does not copy REA's code into the app. REA is a Node.js CLI driving desktop tools (Ghidra, JADX, Hopper, IDA), so it cannot run on an iPhone. The Fortress orchestrator (M5) calls it over MCP Streamable HTTP (`rea mcp --http`), which REA binds to the computer itself by default. Every REA tool gets a risk class: inspection tools are `read`; tools that run or debug programs (process capture, gdb, rizin), drive an Android device, or write files are `system-sensitive` or `destructive` and always ask. Analysed content is untrusted quoted material. Only the official repository and npm package are used; REA's own notes warn about look-alike repositories offering zip downloads.
**Limits:** REA's HTTP mode has no authentication or TLS, so the phone will not connect to it across the network until that is solved (for example an authenticating proxy on the computer). Until then REA is reachable from the web harness on the same computer only. REA is installed only at M5.
**Amendment (approved by the owner, 2026-12-14):** REA's `setup` also writes MCP registrations and skills into other AI apps on the computer (Claude Desktop, Claude Code and others), which the Fortress does not need. So it is not run. Instead the npm package alone is installed, pinned and without running any package's install scripts: `npm install -g rea-agents@7.1.0 --ignore-scripts` (about 208 MB unpacked, plus dependencies). That leaves out Frida's binary download (an optional dependency for instrumenting running programs) until the owner asks for it. REA is started for the Fortress with `rea mcp --http --port 3790`, bound to 127.0.0.1. Ghidra, Java and JADX are not installed; each would be asked about first.
**Implementation notes (M5, 2026-12-14; within the approved decision, told to the owner):** the browser app reaches REA through its own dev server on the same computer (`apps/web/dev/mcp-bridge.ts`), since REA's server does not let web pages call it; only the Fortress page's own requests pass. REA 7.1 offers 285 tools, so a tool server's tools are off for every personality until the owner turns them on (contracts/tools-spec.md §2).
**Status:** approved with M5 and amended as above.

## D17. iPhone backups and the database (decided by the owner 2026-12-14: option a)
**Context:** the iPhone app keeps its SQLite database in the app's private storage (expo-sqlite's default directory). iOS includes that storage in the phone's own backups (iCloud Backup, if the owner has it on, or an encrypted backup to a computer). The app itself sends nothing anywhere, but an iCloud backup is a copy that leaves the phone, and the rule is that cloud features are off by default.
**Options:** (a) leave the iOS default: the database is in device backups, which protects against losing the phone; (b) exclude the database from backups by default, with a switch in Settings to include it; the only copies are then the phone and the owner's own exports (export arrives on the iPhone at M4). Excluding needs a few lines of native code (the "exclude from backup" file attribute), which can be added in M3 with the first native module.
**Recommendation:** (b), so that nothing reaches iCloud without the owner switching it on.
**Decision (owner, 2026-12-14):** (a), "Include database in iPhone backups". The app keeps the iOS default and adds no native code for it. The owner's iPhone backup settings decide where copies go (iCloud Backup only if switched on there; to exclude the app, turn it off in iOS's iCloud Backup app list). Settings → Storage on the iPhone says this.
**Status:** decided (a).

## D18. Compile the iPhone app on GitHub's macOS runners (taken 2026-12-14, within M2d)
**Context:** the approved plan (MIGRATION-RN-EXPO.md, M2d) allows either Expo's EAS Build or GitHub Actions macOS to produce the unsigned `.ipa`. The repository is public, so GitHub's standard macOS runners cost nothing.
**Choice:** GitHub Actions (`.github/workflows/ios.yml`): `expo prebuild` and `xcodebuild` with signing off, plus a Simulator run that starts the app and checks its screens and database. No Expo account, no build quota, no credentials stored anywhere; the owner signs on the PC with Sideloadly (docs/IPHONE-INSTALL.md).
**Trade-off:** EAS would manage signing and over-the-air updates, but needs an Expo account and, for signed device builds, a paid Apple account. EAS remains possible later without changing the app.
**Status:** taken as an implementation choice inside the approved M2d; reversible.

## D19. Clearing the audit log (decided by the owner 2026-12-16)
**Context:** the audit log records every network request, export, import, deletion and tool call. It could not be cleared, while the owner's rules say the user can delete their data. Found during the iPhone tests (T14).
**Decision (owner, 2026-12-16):** "Add it." *Settings → Audit log → Clear audit log…*, in both apps, asks first and then deletes every entry except the record of the newest full export (the Dashboard's backup reminder reads it), and adds one entry saying the log was cleared and how many entries were deleted. So the log never loses history silently. *Delete all data* still empties it completely.
**Status:** built.

## D20. Semantic search on the iPhone (decided by the owner 2026-12-16: option a)
**Context:** the approved M4 design uses the sentence embedding built into iOS
(`NLEmbedding.sentenceEmbedding`), so nothing is downloaded. On the owner's iPhone 15 Pro (iOS 26) the
system has none for any language, so the Library can offer semantic search only through an
embedding server on the local network (LM Studio). Keyword search works fully offline either way.
**Options:**
(a) **Apple's contextual embedding** (`NLContextualEmbedding`, NaturalLanguage, iOS 17+), the option
the migration plan already named as a later opt-in. If its files are not on the phone, iOS downloads
them from Apple after the owner confirms, only with the Internet switch on; the app records the
request in the audit log, but iOS makes the download itself, so its addresses are not listed there.
It gives a vector per word; the app averages them into one per passage. It is not trained for
sentence similarity, so results may be modest.
(b) **A small embedding model run with MLX**, downloaded from Hugging Face exactly like Qwen: size
shown first, through the Internet switch, each file request in the audit log, deletable. Better
matching, more work (a new model type in the MLX module).
(c) **No change:** keyword search on the phone; semantic search only with LM Studio on the local network.
**Recommendation:** (a) first, since it is the smallest change and was already planned; (b) if its
results prove too weak.
**Decision (owner, 2026-12-16):** (a). Built: *Library → Semantic search → On this iPhone · English
(Apple contextual)*, with *Download Apple's English embedding…* (asks first, refused while Internet
is off, request and outcome in the audit log), then *Build semantic index*.
**Status:** decided (a); built, device test pending.

## D21. A larger on-device model: Qwen3.5 4B (decided by the owner 2026-12-18)
**Context:** the owner asked for a better model than the Qwen3 ones. The MLX engine already pinned
(mlx-swift-lm 3.32.3) loads Qwen3.5 and Gemma 4. The catalog had kept to models under 1 GB, because a
free Apple ID cannot sign the increased-memory entitlement and iOS's limit for the app on an
iPhone 15 Pro is not published.
**Options offered:** Qwen3.5 4B (about 3.1 GB download, Apache-2.0), Qwen3.5 2B (1.75 GB), Gemma 4 E2B
(3.6 GB, Gemma terms).
**Decision (owner, 2026-12-18):** Qwen3.5 4B only. Added to the catalog pinned to one commit with
sizes and hashes like the others (`mlx-community/Qwen3.5-4B-4bit`; the download includes an image
encoder of about 0.6 GB that the text loader leaves out). Running it takes about 2.7 GB of memory
(`runMemoryBytes`): *On-device models* warns when iOS reports less free for the app, since if it
does not fit, iOS closes the app while the model loads. The existing models stay.
**Status:** built; device test T16 pending.

## D22. Web research for one message (decided by the owner 2026-12-18)
**Context:** the owner asked for answers from the internet, and reports, using the phone's own
connection rather than an AI service. Any search needs a search service that receives the query.
**Options offered:** (a) Wikipedia plus any page linked in the message: no account, no key;
(b) also Brave Search with the owner's own key (paid per search, with monthly free credit);
(c) also DuckDuckGo's plain results page (unofficial, may break).
**Decision (owner, 2026-12-18):** (a). Specified in `contracts/web-spec.md`: chosen per message in
Command (*Search the web* or *Web report*), only with the Internet switch on, every request through
the gateway and in the audit log; the chosen model reads the passages and cites them, and the reply
keeps a list of its sources. It fits D6 (Internet is off by default) and the owner's rule on cloud
capabilities: nothing is fetched unless the person turns it on for that message, and no inference
leaves the device.
**Status:** built; device test T17 pending.

## D23. Images (decided by the owner 2026-12-18: on-device Stable Diffusion)
**Context:** the owner asked for image generation. Apple's Image Playground now runs on Apple's
servers (Private Cloud Compute), not on the phone. The owner then asked about *Open Generative AI*
(github.com/Anil-matcha/Open-Generative-AI): it is a desktop and browser studio whose models run on
a paid cloud service (MuAPI, with an API key), and whose local mode (stable-diffusion.cpp) is for
desktop computers only, so it cannot run inside the iPhone app.
**Options to decide:** an on-device Stable Diffusion model run with Apple's Core ML (an optional
download of about 1.5 GB, offline, simpler pictures, around half a minute each); Image Playground
(on Apple's servers, behind the Internet switch); or not now.
**Decision:** the owner chose "Add Stable Diffusion": the on-device option.
**Consequences:** Apple's Core ML conversion of Stable Diffusion 2.1 base (palettized, compiled for
the Neural Engine) is an optional download of 1.07 GB, pinned to one commit and hashed like the MLX
models, kept out of backups. Pictures are made on the phone with no network (512 × 512, about half
a minute or more) and kept, with how they were made, in the app's documents (in backups); each can
be shared or deleted. Apple's `ml-stable-diffusion` Swift package is pinned at 1.1.1, the last
version that does not require an old swift-transformers. The model has no safety checker; the app
says so. No cloud service, and the Internet switch is needed only to download the model. Spec:
`contracts/images-spec.md`.
**Addition (owner, 2026-12-19): start from a photo.** Told first that this model redraws a photo to
match a description rather than following edits, and that faces drift as it changes more, the owner
chose to build it. The image encoder (68 MB) is an optional "photo part" of the same model; Apple's
photo picker (expo-image-picker, no Photos permission, no camera) supplies one photo; Light, Medium
or Strong sets how much changes.
