// swift-tools-version: 6.0
// The module's core (Core/), built and tested on its own with `swift test` on a Mac with Xcode 26:
// the JSON request, schema conversion, transcript, streaming deltas, error mapping and the runner.
// The app builds the same files through FortressFoundationModels.podspec.
import PackageDescription

let package = Package(
  name: "FortressFMCore",
  platforms: [.macOS(.v15), .iOS(.v16)],
  targets: [
    .target(name: "FortressFMCore", path: "Core"),
    .testTarget(name: "FortressFMCoreTests", dependencies: ["FortressFMCore"], path: "Tests/FortressFMCoreTests"),
  ],
  swiftLanguageModes: [.v5]
)
