// swift-tools-version: 6.0
// The module's core (Core/), built and tested on its own with `swift test` on a Mac: PDF text and
// details, password-protected PDFs, page rendering and text recognition with Vision.
// The app builds the same files through FortressDocuments.podspec.
import PackageDescription

let package = Package(
  name: "FortressDocCore",
  platforms: [.macOS(.v13), .iOS(.v16)],
  targets: [
    .target(name: "FortressDocCore", path: "Core"),
    .testTarget(name: "FortressDocCoreTests", dependencies: ["FortressDocCore"], path: "Tests/FortressDocCoreTests"),
  ],
  swiftLanguageModes: [.v5]
)
