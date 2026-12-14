# ios-ci

Scripts for `.github/workflows/ios.yml`, which compiles the iPhone app on GitHub's macOS
runners (never on the Windows laptop, decision D8). They run only on macOS.

| Script | What it does |
|---|---|
| `build.sh device` | Generates the Xcode project (`expo prebuild`), checks entitlements, compiles for iPhone with signing off, checks the result and packs `out/TheFortress-unsigned.ipa` for sideloading. |
| `build.sh simulator` | The same project compiled for the iOS Simulator (Release, JavaScript embedded). |
| `check-entitlements.sh` | Fails if the project asks for an entitlement a free Apple ID cannot sign (any at all, for now). |
| `check-app.sh` | Checks a built `.app`: bundle id, local-network permission text, arm64, Hermes bytecode bundle, SQLite with FTS5 compiled in, Apple's model module registered with FoundationModels weak-linked. |
| `smoke.sh` | Installs the simulator build, starts it, takes screenshots of Command and Settings → This build, reads their text (`ocr.swift`, Apple's Vision framework) and checks the database the app created. Results become annotations on the run. |
| `ocr.swift` | Prints the text in a screenshot, top to bottom. |
| `swift-test.sh` | Builds and tests the Swift core of Apple's model module (`modules/fortress-foundation-models/ios/Package.swift`) with `swift test`. |
