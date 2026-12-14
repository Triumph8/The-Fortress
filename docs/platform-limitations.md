# Platform limitations

What each platform can and cannot do, as known on 2026-12-14. Facts about Apple
platforms must be re-checked when Phase 6 starts.

## Browser prototype (`apps/web`)

**Storage**
* Data is kept in SQLite (WebAssembly) in a Web Worker, stored in the browser's
  Origin Private File System (OPFS) through SQLite's `opfs-sahpool` driver. It needs no
  special server headers.
* Storage belongs to one browser profile and one site address. `localhost:5173` and a
  deployed address have separate data. Clearing site data deletes it. **Export regularly.**
* Only one tab can hold the database at a time. A second tab opens a temporary in-memory
  copy and says so (checked in Chromium). A browser without OPFS (old browsers, some
  private modes) does the same with a warning that data will be lost when the page closes.
* Browsers may evict storage under disk pressure unless it is marked persistent. Phase 1
  does not yet request persistent storage (`navigator.storage.persist()`).
* Data is not encrypted at rest beyond what the operating system provides.

**Models**
* No model runs inside the browser. Downloading models to this laptop is excluded.
  Chrome's built-in model and WebLLM are noted for later investigation only.
* Replies come from the **test provider** (not AI) or from an OpenAI-compatible server
  such as LM Studio, llama.cpp server or Ollama, with *Local network* switched on.
* **LM Studio needs "Enable CORS"** in its server settings, because the page
  (`localhost:5173`) and the server (`localhost:1234`) are different origins. Ollama
  needs `OLLAMA_ORIGINS` to include the page's address.
* A page served over `https://` cannot call an `http://` server (mixed content). Use the
  local dev server, or a server with HTTPS.
* Context sizes reported for OpenAI-compatible servers are what you enter (default
  4096); the server's real limit is not discovered automatically.

**Verification**
* Persistence across reloads and the 375 px layout were checked by hand in Chromium.
  Firefox and Safari have not been tested. Safari's OPFS support for this driver needs
  checking before relying on it.

## iPhone app (React Native + Expo, decision D14; in progress)

* iOS code is compiled only on GitHub's macOS runners (decisions D8, D18), never on the
  Windows laptop. GitHub's Macs have no Apple Intelligence, so real replies from Apple's
  model are tested only on the iPhone.
* **Apple Foundation Models** (iOS 26+, provider `apple-foundation`, M3) run only on Apple
  Intelligence–capable iPhones with Apple Intelligence on and the model downloaded, in a
  supported language. The context window is small (4,096 tokens documented; iOS 26.4+
  reports the actual size). On older iOS versions the app still runs and says the model
  needs iOS 26. Tool calling (M5) works through FoundationModels' own tool support. Tool
  descriptions take room in that small context, so with many tools (several MCP servers) the
  model has less room for the conversation; and a small model may not call a tool when it
  could. Tools whose arguments it cannot generate (outside the structured-output subset) are
  not offered to it.
* **Tools from MCP servers (M5):** only servers reachable over HTTP (Streamable HTTP); servers
  that run as a command (stdio) cannot be started from the iPhone or the browser. The browser
  app can use a server only if the server allows it (CORS headers, tools-spec §9). REA's HTTP
  mode has no authentication, so it stays bound to its own computer and the phone does not
  connect to it across the network (D16).
* **Tool calling with LM Studio:** off until switched on per server; whether it works depends on
  the loaded model and on the server's support for OpenAI-style tool calls.
* **Library on the iPhone (M4):** PDFs are read with PDFKit (text per page, title, author,
  date); password-protected PDFs are refused, not guessed at. Images (PNG, JPEG, HEIC, TIFF
  frames, GIF, WebP) and PDF pages with no text layer are read by Vision's text recognition on
  the phone. Recognised text can be wrong: each such document says so, with Vision's confidence.
  Scanned pages are recognised one by one while the import runs (roughly a second per page on
  recent iPhones, as an estimate; not yet measured on the device), and an import cannot be
  cancelled part-way. Handwriting and complex layouts (columns, tables) are read less reliably.
  The browser app has no OCR: it keeps images and scans for later.
* **Semantic search on the iPhone (M4):** uses the sentence embedding iOS already has for each
  language (NaturalLanguage `NLEmbedding`); a language iOS has none for is not offered, and the
  app never downloads one. One language is chosen for the whole index; passages in other
  languages are still found by keywords. A new iOS version may change the embedding, after which
  the index is rebuilt (the old vectors are not mixed with the new). Apple's contextual
  embedding (`NLContextualEmbedding`), which needs an asset download, is not used.
  Checked so far: GitHub's Mac (macOS 26.7) has English (512 dimensions, revision 1); the iOS 26.5
  Simulator has none. Which languages the iPhone has is shown in Settings → This build and is
  checked on the device (T12); if none, semantic search needs LM Studio on your network.
* **Files in and out:** import uses the iOS file picker (Files, and iCloud Drive if you use it);
  export uses the share sheet (save to Files, AirDrop, …). Both are your own actions in iOS; the
  app itself reaches no server. Links in replies are shown with their address but not opened by
  the app; copy them if you want to visit them.
* **iPhone backups:** the app's database is in its private storage, which iOS backups (iCloud or
  a computer) include unless you exclude the app in the backup settings. The owner chose to keep
  it that way (decision D17), so a lost phone does not lose the Fortress's data.
* **MLX models (M6b)**: run on the iPhone only, not in the iOS Simulator (MLX needs GPU
  features the Simulator lacks), and need iOS 17 or later. A free Apple ID cannot sign the
  increased-memory entitlement, so iOS gives the app its normal memory budget and only small
  models are offered (0.3 to 0.9 GB to download, roughly that much memory while answering). A
  larger model may be stopped by iOS. Long replies warm the phone and use the battery. Models are
  downloaded only when you tap Download, from Hugging Face, with Internet switched on; they are
  excluded from iPhone backups. MLX adds to the app's size (about 15 to 25 MB, to be measured).
  llama.cpp is not used.
* **Sideloading**: free Apple ID signing expires after 7 days and limits entitlements;
  a paid developer account lasts a year.
* The iPhone app is a native React Native app with Swift modules (D14). It does not wrap
  this web prototype in a WebView.

## Development laptop (Windows)

* Node.js and npm are the only requirements; no build tools, Docker or Python are needed
  for the web prototype. The frozen Python app still needs its own virtual environment.
* Windows PowerShell's default execution policy blocks `npm.ps1`. Use `npm.cmd`, or run
  npm from Command Prompt or Git Bash.
