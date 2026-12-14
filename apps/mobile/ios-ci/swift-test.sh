#!/usr/bin/env bash
# Builds and tests the Swift core of Apple's model module on its own (Package.swift in
# modules/fortress-foundation-models/ios) on macOS 26, which has the FoundationModels framework.
# GitHub's Macs have no Apple Intelligence, so replies are tested on the iPhone; everything else,
# and the "unavailable" path, is tested here. Usage: ios-ci/swift-test.sh (from apps/mobile).
set -euo pipefail
source "$(dirname "$0")/report.sh"
cd "$(dirname "$0")/../modules/fortress-foundation-models/ios"
echo "::notice title=Toolchain (Swift tests)::$(xcodebuild -version | tr "\n" " ")- $(swift --version 2>&1 | head -1) - macOS $(sw_vers -productVersion)"
swift test
