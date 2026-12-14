// swift-tools-version: 6.0
// The module's core (Core/), built and tested on its own with `swift test` on a Mac: which
// sentence embeddings the system has, and the vectors it gives.
// The app builds the same files through FortressEmbeddings.podspec.
import PackageDescription

let package = Package(
  name: "FortressEmbedCore",
  platforms: [.macOS(.v13), .iOS(.v16)],
  targets: [
    .target(name: "FortressEmbedCore", path: "Core"),
    .testTarget(name: "FortressEmbedCoreTests", dependencies: ["FortressEmbedCore"], path: "Tests/FortressEmbedCoreTests"),
  ],
  swiftLanguageModes: [.v5]
)
