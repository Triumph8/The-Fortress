# ios-ci

Scripts for `.github/workflows/ios.yml`, which compiles the iPhone app on GitHub's macOS
runners (never on the Windows laptop, decision D8). They run only on macOS.

| Script | What it does |
|---|---|
| `build.sh device` | Generates the Xcode project (`expo prebuild`), checks entitlements, compiles for iPhone with signing off, checks the result and packs `out/TheFortress-unsigned.ipa` for sideloading. |
| `build.sh simulator` | The same project compiled for the iOS Simulator (Release, JavaScript embedded). |
| `check-entitlements.sh` | Fails if the project asks for an entitlement a free Apple ID cannot sign (any at all, for now). |
| `check-app.sh` | Checks a built `.app`: bundle id, local-network permission text, arm64, Hermes bytecode bundle, SQLite with FTS5 compiled in, Apple's model module registered with FoundationModels weak-linked, the documents module with PDFKit and Vision, the embeddings module with NaturalLanguage, the MLX engine, the image engine with Core ML, and the app icon (`assets/icon.png`, drawn by `scripts/make-icon.cjs`). |
| `smoke.sh` | Installs the simulator build, starts it, takes screenshots of Command, Library, Memory, Personality and Settings → This build, reads their text (`ocr.swift`, Apple's Vision framework), checks that This build reports the documents and embeddings modules working, and checks the database the app created (including the library's starting collections). Results become annotations on the run. |
| `ocr.swift` | Prints the text in a screenshot, top to bottom. |
| `swift-test.sh` | Builds and tests the Swift core of each native module (`modules/*/ios/Package.swift`: Apple's model, documents, embeddings) with `swift test`. |
