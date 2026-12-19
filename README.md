# The Fortress

A private, local-first AI companion. It runs in the browser today; a native iPhone app
(React Native + Expo, decision D11) with on-device models comes later. Your data stays on your device unless you switch a
connection on, and you can inspect, export and delete all of it.

**Status: v0.4.0.** A browser prototype with conversations (*Command*), a personality
that lives apart from any model, a local knowledge library, scoped memory, and Settings.
See [ARCHITECTURE.md §10–11](docs/ARCHITECTURE.md).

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
  * **coming from v0.1 or v0.2?** Import the old app's JSON export in the same place. It shows what
    converts and what doesn't, and importing it twice adds nothing ([spec](contracts/legacy-import-spec.md)).
* **Prompt assembly:** a fixed token budget. It keeps the persona and its rules
  (including "does not claim to be conscious"), then memories, then library passages,
  then as much recent history as fits, and tells you what was left out.
* **Personality** ([spec](contracts/personality-spec.md)):
  * stored in the database, independent of the model: switching models keeps it, and
    editing it changes no provider
  * sections for identity, operating principles, communication style, influences, a
    system-inspired progression voice, behaviour per domain, your preferences, and
    safety rules; three fixed rules always come first and cannot be edited away
  * every save is a version you can restore; personalities export to, and import from,
    a JSON file
  * **agents** inherit the core identity and add their own role; choose one per conversation
* **Knowledge library** ([spec](contracts/knowledge-spec.md)):
  * ten starting collections, which you can rename, describe, export or delete, plus
    your own
  * import of PDF, Word (.docx), EPUB, HTML, Markdown and plain text, read and indexed
    on this device. The original file is kept.
  * Title and author are detected; you can correct them, and add origin, usage notes
    and the source's own date.
  * Each file gets a status: indexed, partly indexed, needs OCR (images and scans are
    kept for later), or not indexed. Problems are listed, and unsupported files get a
    clear reason. Nothing is dropped silently.
  * keyword search (SQLite FTS5) that works offline, per collection or across all, with
    citations to page or section
  * optional semantic search through an embedding model on a server you run, local
    network only. When it is unavailable, the app says why.
  * re-index, replace with a new version, duplicate detection, notes on a source
    labelled as quotation, summary, interpretation or inference
  * in a conversation, choose *Library: off / all / chosen collections*. The passages
    used appear under the reply as quoted, cited sources, kept apart from the AI's words.
* **Memory:** long-term, preference, project, agent and working (one conversation)
  scopes. Each memory is used only where it applies, and you can add, edit, archive or
  forget any of them. Importing documents never creates memories.

* **On-device models with MLX** (M6, iPhone): open models (Qwen3, Qwen3.5 4B, Llama 3.2) that run on
  the phone with no network. You download one in *Settings → On-device models*, only when you
  ask, with Internet on; every file is checked before use. A model that needs more memory than iOS
  reports free for the app says so first (D21).

* **Web research** ([spec](contracts/web-spec.md), D22): in Command, choose *Search the web* or
  *Web report* for one message. The app searches Wikipedia, or reads the https:// pages your message
  links to, over your own connection (Internet must be on; every request is in the audit log). Your
  chosen model writes the answer from those pages with numbered citations, and the reply keeps the
  list of sources. No AI service is involved.

* **Images** ([spec](contracts/images-spec.md), D23, iPhone): describe a picture and Stable
  Diffusion makes it on the phone, with no network (512 × 512, about half a minute). The model
  (1.07 GB) is downloaded in *Settings → On-device models* only when you ask; then an *Images* tab
  appears. A picture can also start from one of your photos (*Start from a photo…*, with a
  68 MB photo part): you describe the finished picture and choose how much to change; the more it
  changes, the less faces resemble the person. Pictures are kept with how they were made, and can
  be shared or deleted. The model has no filter for unsuitable pictures.

* **Dashboard** (M6): models and whether they are available, the network switches, storage, the
  library's indexes, the last export, and what needs your attention, on one screen.

* **Agents with tools** ([spec](contracts/tools-spec.md), M5): with a model that can call
  tools (Apple's on-device model, the test provider, or a local server where you switch
  *Tool calling* on), the Fortress lets the model use tools: the time, library and memory
  search, proposing a memory for your review, forgetting one, and tools from MCP servers you
  add (*Settings → Tool servers*, for example REA on your computer). The Fortress decides
  every call, never the model: per personality you allow a tool, have it ask first, or block
  it (*Personality → Tools*). A tool server's tools are off until you turn them on there. Deleting, communicating, spending and running programs always
  ask; a message that used library passages or outside tool results asks before every call.
  Each call is shown in the conversation and recorded in the audit log.

* **Progress** ([spec](contracts/progression-spec.md), off until you switch it on in Settings): track
  anything you choose (fitness, money habits, learning, social skills, cooking…) as tracks, skills,
  levels, XP and daily, weekly or one-off quests. Start a *System session* in Command and the
  Fortress acts as your guide: it assesses your skills from what you tell it and proposes quests and
  progress, which count only once you confirm them on the Progress screen. No penalties and no
  reminders; XP comes from fixed rules, not from the model.

Text recognition (OCR) for images and scans works in the iPhone app, not in the
browser. See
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

### Try the library

`samples/library/` holds seven small files, one per format. They were written for this
project, except Psalm 23, which is the public-domain King James Version. One of them is
an image that needs OCR. `samples/unsupported/legacy-notes.doc` shows how a refused
file is reported. In **Library**, choose a collection, then **Choose files…**, and
select them. `node scripts/make-samples.ts` rebuilds them.

## The iPhone app (in progress)

`apps/mobile` is the iPhone app (React Native + Expo SDK 58), using the same packages as the
browser app, in the same ice-crystal look, with its database on the phone (expo-sqlite). Its tabs:
* **Command:** threads, streaming replies with formatting, Stop, and per conversation the agent,
  the library (off / all / chosen collections) and the project; the passages a reply used appear
  under it as cited quotations.
* **Library:** collections, import from the Files app (PDF, Word, EPUB, HTML, Markdown, text,
  images), search with citations, the document inspector with notes, export of a collection.
  PDFs are read with Apple's PDFKit; images and scanned pages are read by text recognition (OCR)
  with Apple's Vision, on the phone, and marked as such with their confidence.
* **Memory** and **Personality**, as in the browser app, including personality import and export.
* **Settings:** network switches, AI providers, export everything / import / delete all data,
  the audit log, and **This build** (what this copy of the app actually has on this iPhone).

Semantic search can run on the phone itself with the sentence embedding built into iOS for a
language you choose (nothing downloaded, nothing sent), or use an embedding model in LM Studio on
your network.

**Apple's on-device model (M3):** on an iPhone with Apple Intelligence and iOS 26+, Settings can add
Apple Intelligence's own language model as a provider. It runs on the phone (nothing you send it
leaves the device), streams replies, stops on Stop, and can fill in structured data (a JSON Schema
subset). If it is unavailable the app says why and uses nothing else instead. It is a native Swift
module (`apps/mobile/modules/fortress-foundation-models`).

**To install it on your iPhone:** GitHub's macOS servers compile it on every change (the "iPhone build"
workflow). You download the unsigned app file from there and sign it on your PC with your own Apple ID
using Sideloadly. A free Apple ID works, but the app then has to be reinstalled every 7 days (your data
is kept). Step by step: [docs/IPHONE-INSTALL.md](docs/IPHONE-INSTALL.md).

For development it is installed separately from the rest:

```
cd apps/mobile
npm ci
npm test
```

## Develop

```
npm run check          # architecture lint, typecheck, 608 tests, build
npm run check:mobile   # the iPhone app: typecheck, 107 tests, iOS bundle (after npm ci in apps/mobile)
```

### REA on this computer (optional)

[REA](https://github.com/morluto/rea) ("Reverse Engineer Anything") can be a tool server for the
browser app ([decision D16](docs/decisions.md)). It is installed without its `setup`, which would
also register it with other AI apps:

```
npm install -g rea-agents@7.1.0 --ignore-scripts
rea.cmd mcp --http --host 127.0.0.1 --port 3790
```

(On Windows, `rea.cmd` works where PowerShell refuses to run `rea`.) Then, in the browser app
started with `npm run dev`: **Settings → Network → Local network** on, **Add a tool server…** with
`http://127.0.0.1:3790/mcp`, **Check tools**, and turn on the tools you want under
**Personality → Tools → From REA**. REA's server does not let web pages call it, so the browser app
reaches it through its own dev server (`apps/web/dev/mcp-bridge.ts`), which accepts only the
Fortress page's own requests. REA's inspection tools read files you name; most are marked as
reaching outside, so each call asks first. Ghidra, Java and JADX are not installed.

See [CONTRIBUTING.md](docs/CONTRIBUTING.md) for layout and rules, and
[decisions.md](docs/decisions.md) for the approved architecture decisions.

The look is a fortress of ice crystal: frosted white panels, glacier-blue accents and crystal
spires behind the screens. The colours are tokens at the top of `apps/web/src/styles.css`; the spires
are original artwork generated by `node scripts/make-spires.cjs apps/web/src/assets/spires.svg apps/mobile/src/art/spires.ts`
(the second file gives the iPhone app the same picture).

## History

Versions 0.1–0.2 were a Python/FastAPI app for Windows. It is frozen under
[legacy/python-prototype](legacy/python-prototype/README.md) (tag `v0.2.0-python`) as
a reference, and its tests still run in CI. Its data imports into the new app (see *Your data*).
