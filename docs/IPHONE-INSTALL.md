# Installing The Fortress on your iPhone

The iPhone app is compiled on GitHub's macOS build servers (`.github/workflows/ios.yml`), never on
the Windows laptop. Each build produces an **unsigned** app file (`.ipa`). You sign it on your PC
with your own Apple ID, using Sideloadly, and it installs over USB. No paid Apple developer account
and no Expo account are needed.

Facts about Apple's limits and Sideloadly are as of December 2026. Check
[sideloadly.io](https://sideloadly.io) and its FAQ before installing, because Apple changes these rules.

## What a free Apple ID allows

- **The app stops opening after 7 days.** Install it again with the same Apple ID (step 6). Your
  data stays, as long as you install over the old copy and don't delete the app first.
- **Up to 3 sideloaded apps per device** at a time, and a limited number of new app IDs a week. The
  Fortress uses one.
- **Developer Mode** has to be on (iOS 16 and later).
- **Your Apple ID password goes to Sideloadly,** which signs in to Apple for you. Sideloadly is a
  third-party tool, not made by Apple. If you prefer, use a separate Apple ID made just for this.
  The Fortress itself never sees or stores any Apple ID.

## One-time setup on the PC

1. Install **iTunes** with Apple's own installer, not the Microsoft Store version (Sideloadly's FAQ
   asks for this). Apple's iTunes page sends Windows 10 and 11 to the Microsoft Store; the direct link
   https://www.apple.com/itunes/download/win64 still downloads `iTunes64Setup.exe` (about 200 MB) from
   Apple's own server. If the Store version is installed, uninstall it first. Sideloadly's FAQ
   (December 2026) does not ask for a separate iCloud installer; Apple offers iCloud for Windows only
   through the Microsoft Store now. Install that only if Sideloadly says it is missing.
2. Install **Sideloadly** from [sideloadly.io](https://sideloadly.io). Download it only from there.
3. Connect the iPhone with a USB cable, unlock it and tap **Trust** when it asks about this computer.

## Each install (and every 7 days)

1. **Get the app file.** On GitHub, open the repository's **Actions** tab, then **iPhone build**.
   Open the newest run on `main` that has a green tick. Under **Artifacts**, download
   **TheFortress-unsigned-ipa**. You need to be signed in to GitHub. Unzip it to get
   `TheFortress-unsigned.ipa`. GitHub keeps each build's file for 30 days.
2. **Open Sideloadly.** Drag the `.ipa` onto it, check that your iPhone is selected, and enter your
   Apple ID's email address.
3. **Click Start.** You type your Apple ID password, and the verification code if Apple asks for one,
   into Sideloadly yourself. It signs the app and installs it. This takes a minute or two.
4. **First time only, on the iPhone:**
   - **Settings → General → VPN & Device Management.** Under Developer App, tap your Apple ID and
     tap **Trust**.
   - **Settings → Privacy & Security → Developer Mode.** Turn it on. The iPhone restarts; confirm
     when it asks. The switch only appears after a developer-signed app has been installed once.
5. **Open The Fortress.**
6. **Within 7 days, do steps 2 and 3 again** with the same file or a newer one. Sideloadly can also
   refresh apps automatically while the PC is on and the iPhone is reachable. See its FAQ.

**Deleting the app from the iPhone deletes its data.** To update, install over the old copy instead.

## First checks

The aim (acceptance test T5 in [MIGRATION-RN-EXPO.md](MIGRATION-RN-EXPO.md)) is that the app installs
and works offline.

1. Turn on **Airplane Mode** and open the app. It should start and show the Command screen.
2. Go to **Settings → This build**. It checks the device each time the app starts:
   - **JavaScript engine:** should say Hermes.
   - **Text decoding:** "built into the engine" or "the app's own decoder". Either works; this tells
     us which one your iOS uses.
   - **SQLite:** the version the app carries.
   - **Full-text search (FTS5):** should say "works". The library's keyword search needs it.
   - **Documents (PDF, OCR):** should say "PDF text and text recognition on this iPhone" with a
     number of recognition languages.
   - **Sentence embeddings:** the languages iOS has built in for semantic search (on iOS 26 often
     none), then whether Apple's contextual embedding is downloaded.
3. Add the **test provider** in Settings and send a message in Command. It replies word by word, with
   no network.
4. Force-quit the app and open it again. The conversation is still there.

## Library, memory and your data (M4)

These work offline too (acceptance test T12 in [MIGRATION-RN-EXPO.md](MIGRATION-RN-EXPO.md)).

1. **Library → Choose files…** and pick a few files from the Files app: a PDF, a Word file, a photo
   of a printed page. Each shows its status as it is read. The photo should say its text was read by
   text recognition (OCR) on this device, with a confidence. A scanned PDF does the same for its
   pages without text.
2. Search the library for a word from one of them; tap a result to inspect the document and its
   passages.
3. **Library → Semantic search.** If iOS has a built-in embedding, choose **On this iPhone · English**,
   then **Build semantic index**. Otherwise choose **On this iPhone · English (Apple contextual)**:
   switch **Internet** on in Settings → Network, tap **Download Apple's English embedding…** and
   confirm (iOS downloads it from Apple, once), then **Build semantic index**. You can switch
   Internet off again afterwards. A search then finds passages with similar meaning too
   ("keyword + semantic").
4. In **Command → Options**, set **Library** to *All collections* and ask about something in your
   files. The passages used appear under the reply as **Sources from your library**.
5. **Settings → Your data → Export everything** opens the share sheet: save the `.fortress` file to
   Files. **Import a file…** with the same file shows what it contains before anything changes.
6. Memory and Personality: add a memory; edit the personality and save a version. **Load a new version
   from file…** in the editor takes a personality file (`.personality.json`) as the next version of
   that personality; earlier versions stay listed under it and can be restored. (Settings → Your data →
   Import a file… is for data exports; given a personality file it says to use this button instead.)

## Apple's on-device model

The app can use Apple Intelligence's own language model, which runs on the iPhone: what you send it
stays on the phone, and it works in Airplane Mode. It needs:

- an iPhone that supports Apple Intelligence (an iPhone 15 Pro does),
- iOS 26 or later,
- Apple Intelligence turned on in **Settings → Apple Intelligence & Siri**, with its model downloaded
  (iOS downloads it after you turn it on; this can take a while on Wi-Fi),
- a language Apple Intelligence supports.

The checks (acceptance test T7 in [MIGRATION-RN-EXPO.md](MIGRATION-RN-EXPO.md)):

1. **Settings → This build → Apple on-device model** shows what iOS reports: "available" with its
   context size, or why not (device not eligible, Apple Intelligence off, still downloading).
2. In **Settings → AI providers**, tap **Add Apple on-device model**. It becomes the default if you
   had none; otherwise tap **Make default**.
3. Turn on **Airplane Mode** and send a message in Command. The reply should appear piece by piece.
4. Send a longer request and tap **Stop** while it is replying. The reply so far is kept, marked as
   stopped.
5. In the provider's card, tap **Test structured output**. It asks the model for a small fixed
   record (name, description, mood, rating, tags, outdoors) and shows it, already checked.
6. If Apple's model is unavailable, the app says so and does not send your message to LM Studio
   or anywhere else instead.

The model is small (Apple documents a context of about 4,096 tokens), so long conversations run out
of room sooner than with LM Studio; the app then says the message is too long.

## Tools and approvals (M5)

Acceptance test T13 in [MIGRATION-RN-EXPO.md](MIGRATION-RN-EXPO.md). Uses Apple's model (above).

1. **Personality → Tools** lists what the core personality may use. *Current time* and the searches
   are allowed; *Propose a memory* asks first; *Delete a memory* offers only *Ask first* or
   *Don't allow*.
2. In Command, write "Please remember that I like winter walks." If Apple's model decides to use the
   tool, a card asks **Allow “Propose a memory”?** with the exact text. Tap **Allow once**: the memory
   waits in **Memory** for your review. Tap **Don't allow** instead and nothing is saved. Whether the
   small model calls a tool at all depends on the request; it may simply answer.
3. Each call shows in the conversation as ⚙ with *ran* or *not allowed*; **Show result** opens what
   came back. **Settings → Audit log** lists each call and each answer you gave.
4. **Stop** while a card is waiting counts as *Don't allow*.

With LM Studio (below), switch **Tool calling** on in the server's card if the loaded model supports
tools (for example Qwen 2.5 or 3, Llama 3.1+); otherwise leave it off.

## On-device models with MLX (M6)

Acceptance test T14 in [MIGRATION-RN-EXPO.md](MIGRATION-RN-EXPO.md). Needs iOS 17 or later; does not
need Apple Intelligence.

1. **Settings → This build → MLX models** should say "available".
2. Turn on **Settings → Network → Internet** (use Wi-Fi). In **On-device models**, tap **Download…**
   under *Qwen3 0.6B (4-bit)*. The app shows the size (about 330 MB) and asks; tap **Download**. The
   progress shows below the model. You can leave Settings; **Stop** ends it, and a later
   **Continue download…** keeps the files already checked.
3. When it says *On this iPhone*, tap **Use for chats**. It appears under **AI providers**; make it
   the default if you like. Turn **Internet** off again.
4. In **Airplane Mode**, send a message in Command. The reply should appear piece by piece; **Stop**
   should end it.
5. **Settings → Audit log** shows each file request (to huggingface.co, then its file server).
6. **Delete…** removes the model; the provider then says it needs downloading again.

If the app closes while answering, iOS stopped it for using too much memory: tell me which model.

**Qwen3.5 4B** (acceptance test T16) is the strongest model here, and the largest: about 3.1 GB to
download, and about 2.7 GB of memory to run. iOS does not say in advance how much memory it lets the
app use, so:

1. Close other apps, open the Fortress, and look at **Settings → This build → MLX models**: it shows
   how many MB of memory are free for the app. If that is less than about 2,700 MB, *On-device
   models* shows a "May not fit" warning under Qwen3.5 4B.
2. Download it on Wi-Fi as above (it takes a while), tap **Use for chats**, and make it the default
   provider. Reopen the app first, so no other model is loaded.
3. Send a message. If the app closes while the model loads, it does not fit: nothing is lost; switch
   back to Qwen3 1.7B, and tell me the MB number from step 1.

## Web research (D22)

Acceptance test T17 in [MIGRATION-RN-EXPO.md](MIGRATION-RN-EXPO.md). Works with any model you have
set up; the bigger the model, the better it uses what it reads.

1. Turn on **Settings → Network → Internet**.
2. In **Command**, above the message box, tap **Search the web**, then ask something, for example
   "When was the Battle of Hastings and who won?". The reply cites numbers like [1], and ends with
   *Sources (web)* listing the Wikipedia pages it read. The choice goes back to **No web** after each
   message.
3. Paste a link instead, for example "Summarize https://en.wikipedia.org/wiki/Fortress_of_Solitude":
   the app reads that page instead of searching (up to three links, https:// only).
4. Tap **Web report** and ask for a report on a topic: the reply is a titled report with sections
   and sources.
5. **Settings → Audit log** lists each request (`web:search`, `web:read`) with its address.
6. Turn **Internet** off and try again: the app says web search needs Internet, and sends nothing.

It searches Wikipedia only (not the whole web), and cannot read pages that need a sign-in or
JavaScript.

## Images (D23)

Acceptance test T18 in [MIGRATION-RN-EXPO.md](MIGRATION-RN-EXPO.md). Needs about 1.1 GB free on the
phone; use Wi-Fi.

1. Turn on **Settings → Network → Internet**. In **Settings → On-device models → Image model**, tap
   **Download…** beside *Stable Diffusion 2.1 base (Core ML)*, check the size, and tap **Download**.
   Wait for *On this iPhone*. Internet can go off again: pictures need no network.
2. An **Images** tab appears. Describe a picture, for example "a fortress of ice crystals at dawn,
   digital painting", and tap **Make picture**. The first time, *Loading the model…* can last a few
   minutes while iOS prepares it for the Neural Engine; then *Step 1 of 20* … counts up, and the
   picture appears under *Your pictures* with its description, steps and seed.
3. Make another with airplane mode on: it works the same.
4. Tap **Stop** while one is being made: *Stopped. No picture was kept.*
5. **Share…** a picture: the share sheet offers *Save Image* (to Photos) and Files. **Delete…** asks
   first, then removes it.
6. **Settings → This build** shows *Image generation: available*.
7. **Start from a photo** (T19). If you downloaded the model before this was added, **Settings →
   On-device models** shows *Photo part (65 MB): not downloaded yet*: tap **Download photo part…**.
   In **Images**, tap **Start from a photo…**, pick a photo and choose the square. Describe the
   *finished* picture, for example "a man in a red cape, comic-book cover art, bold ink lines, vivid
   colours", pick **Medium** under *How much to change*, and tap **Make picture**. Try **Light** and
   **Strong** too: Light keeps the photo close, Strong follows the description more and the face
   drifts. The picture's line says "from a photo, medium change". **Remove photo** goes back to
   describing from scratch. The app never asks for camera access.

If the app closes while the model loads, the phone did not have enough memory free: close other
apps and try again; *Quick* uses the same memory but finishes sooner.

## Progress and System sessions (M6)

Acceptance test T15 in [MIGRATION-RN-EXPO.md](MIGRATION-RN-EXPO.md).

1. There is no **Progress** tab at first. Turn on **Settings → Progress tracking**: the tab appears.
2. In **Progress → Add**, add a track (for example *Fitness*), then choose **Skill** and add
   *Running* with *Your level now* 2. Then choose **Quest**: *Run 3 km*, done when *3 km without
   stopping*, difficulty 2, **Daily**. Tap **Done** on the quest: it says *+25 XP*, shows *done today*,
   and Done disappears until tomorrow.
3. In **Command → Options**, turn on **System session**. Write: "I want to cook more. I can make pasta
   and eggs, nothing else." With Apple's model, a card may ask to allow *Propose an assessment* or
   *Propose a quest*; tap **Allow once**. The proposals wait in **Progress → Waiting for your review**
   and count only after **Confirm**. **Reject** removes them from your totals. (A small model may
   just answer without proposing anything; try asking it to suggest a quest.)
4. Turn **System session** off: the next reply is an ordinary one.
5. **Settings → Your data → Export everything** includes your progress; turning **Progress tracking** off hides
   the tab but keeps the records.

## Using LM Studio on your computer (optional)

LM Studio is optional; the app works without it.

1. In LM Studio, load a model and start the server with **Serve on Local Network** switched on. Note
   the computer's address, for example `http://192.168.1.20:1234/v1`. Don't use `localhost`: on the
   iPhone, that means the phone itself.
2. In the app, turn on **Settings → Network → Local network**, then **Add a model server…** with that
   address.
3. The first time, iOS asks whether The Fortress may find devices on your local network. Tap **Allow**.
   If you tap Don't Allow, change it later in **Settings → Privacy & Security → Local Network**.
4. The iPhone and the computer must be on the same Wi-Fi. Every request appears in the app's audit log.

## If something goes wrong

| What you see | What to do |
|---|---|
| Sideloadly doesn't see the iPhone | Reinstall iTunes from Apple's website; unlock the phone and tap Trust; try another cable. |
| The newest iPhone build has no green tick, and its jobs say "The job was not acquired by Runner of type hosted" | GitHub had no free Mac; the code was not tested. **iPhone build retry** re-runs those jobs on its own, up to 5 attempts, 5 minutes apart, and leaves a job that really failed alone. If all 5 starve, open the run and click **Re-run failed jobs** later. |
| "Untrusted Developer" when opening | Step 4: trust your Apple ID under VPN & Device Management. |
| "Developer Mode required" | Step 4: turn on Developer Mode and let the phone restart. |
| The app won't open after a week | The 7-day signature ran out. Install again (step 6); your data is kept. |
| Maximum number of apps / app IDs | A free Apple ID allows 3 sideloaded apps at a time and a few new app IDs a week. Remove another sideloaded app, or wait a few days. |
| Apple on-device model says "not available" | Check **Settings → Apple Intelligence & Siri**: it must be on and finished downloading. The app needs iOS 26 or later for it. |
| A photo or scan imports as "Needs OCR" | This build's **Documents** row says whether text recognition is in the app. If it is and the import still fails, the document's notes give the reason. |
| Semantic search offers no "On this iPhone" choice | **This build → Sentence embeddings** lists what iOS has, built in and Apple contextual. If neither, use LM Studio on your network instead. |
| The app closes during *Loading the model…* in Images | iOS ran out of memory for the app. Close other apps (and reopen The Fortress so no chat model is loaded), then try again. |
| *Search the web* says "Nothing usable was found" | Wikipedia had no article for the words in the message. Name the subject more plainly ("Battle of Hastings" rather than "that 1066 fight"), or paste a link to the page you mean. |
| A question about a verse gets the wrong passage | Write the reference as book chapter:verse ("John 3:16", "1 Corinthians 13:4"): passages containing exactly that reference come first. Abbreviations ("1 Cor") are not recognised. |
| The Apple contextual download fails | Internet must be on in Settings → Network, and the iPhone online; the audit log shows the outcome. Try again later: iOS fetches it from Apple. |
| The app shows "The database could not be opened" | Note the message, and send it in an issue or a chat. Don't delete the app: its data is still on the phone. |

## How the build is checked before you get it

Each build runs three jobs on GitHub's macOS servers:

- **iPhone job:**
  - Compiles the app for iPhone with signing off.
  - Checks that the project asks for no entitlement a free Apple ID can't sign.
  - Checks that the app has the local-network permission text.
  - Checks that it is built for arm64, with Hermes bytecode and SQLite with FTS5 compiled in.
  - Checks that Apple's model module is in the app and that FoundationModels is linked so the app
    still opens on iOS versions without it.
  - Checks that the documents module (PDFKit, Vision) and the embeddings module (NaturalLanguage)
    are in the app and linked.
  - Checks that the app icon (the ice-blue shield) is in the app.
- **Simulator job:**
  - Starts the same app on an iOS Simulator and checks that it stays running.
  - Takes screenshots of Command, Library, Memory, Personality and Settings → This build, and reads
    their text.
  - Checks the database the app created: all migrations, the FTS5 index, the default personality
    and the library's ten starting collections.
  - Reads This build's Documents and Sentence embeddings rows: both modules must work in the app.
  - Reads what Settings → This build says about Apple's model (GitHub's Macs have no Apple
    Intelligence, so there it is "not available", and the app must keep running).
- **Swift job:** builds the Swift half of each native module on its own and runs its tests:
  - Apple's model: request reading, schema conversion, streaming pieces, errors, Stop, and a full
    request, which on those Macs must end with "unavailable". Real replies can only be checked on
    your iPhone.
  - Documents: PDFs and images made by the tests are read back. That covers a PDF's text and
    details, a password-protected PDF, a rotated page, and text recognition on an image and on a
    scanned page.
  - Embeddings: the built-in English sentence embedding, and that related sentences come out closer
    than unrelated ones. Apple's contextual embedding too: if that Mac has it downloaded, the same
    check; if not, that the app refuses clearly and asks for the download.

The screenshots are kept with the run as the **simulator-screenshots** artifact. A simulator is not
your iPhone: the first install on the device is still the real test.
