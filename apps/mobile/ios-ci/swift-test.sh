#!/usr/bin/env bash
# Builds and tests the Swift core of each of the app's native modules on its own (the Package.swift
# in modules/*/ios) on macOS 26:
# - fortress-foundation-models: Apple's on-device model. GitHub's Macs have no Apple Intelligence,
#   so replies are tested on the iPhone; everything else, and the "unavailable" path, is tested here.
# - fortress-documents: PDF text (PDFKit) and text recognition (Vision), with PDFs and images made
#   by the tests.
# - fortress-embeddings: the sentence embeddings built into the system (NaturalLanguage).
# Usage: ios-ci/swift-test.sh (from apps/mobile).
set -euo pipefail
source "$(dirname "$0")/report.sh"
cd "$(dirname "$0")/../modules"
echo "::notice title=Toolchain (Swift tests)::$(xcodebuild -version | tr "\n" " ")- $(swift --version 2>&1 | head -1) - macOS $(sw_vers -productVersion)"
for pkg in */ios/Package.swift; do
  dir=$(dirname "$pkg")
  echo "=== swift test in $dir"
  (cd "$dir" && swift test)
done
