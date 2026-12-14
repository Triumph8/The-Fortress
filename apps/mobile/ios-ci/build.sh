#!/usr/bin/env bash
# Compile the iPhone app on macOS. Usage: ios-ci/build.sh device|simulator (run from apps/mobile).
set -euo pipefail
target="${1:?device or simulator}"
source "$(dirname "$0")/report.sh"
echo "::notice title=Toolchain ($target)::$(xcodebuild -version | tr "\n" " ")- simulators: $(xcrun simctl list runtimes | grep -o "iOS [0-9.]*" | tr "\n" " ")"
CI=1 npx expo prebuild --platform ios --no-install
(cd ios && pod install)
bash ios-ci/check-entitlements.sh
ws=$(ls -d ios/*.xcworkspace | head -1)
scheme=$(basename "$ws" .xcworkspace)
if [ "$target" = device ]; then
  sdk=iphoneos; dest="generic/platform=iOS"
  # No signing here: the owner signs the .ipa on their PC with a free Apple ID (Sideloadly).
  settings=(CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="")
else
  sdk=iphonesimulator; dest="generic/platform=iOS Simulator"
  # Apple-silicon simulator only: the runner is arm64, and building x86_64 too doubles the time.
  settings=(ARCHS=arm64 ONLY_ACTIVE_ARCH=NO)
fi
xcodebuild -quiet -workspace "$ws" -scheme "$scheme" -configuration Release -sdk "$sdk" -destination "$dest" \
  -derivedDataPath build "${settings[@]}" build
app=$(find "build/Build/Products/Release-$sdk" -maxdepth 1 -name "*.app" | head -1)
bash ios-ci/check-app.sh "$app" "$target"
rm -rf out && mkdir -p out
if [ "$target" = device ]; then
  mkdir -p out/Payload && cp -R "$app" out/Payload/
  (cd out && zip -qry TheFortress-unsigned.ipa Payload && rm -rf Payload)
  ls -l out
  echo "::notice title=Unsigned .ipa::$(du -h out/TheFortress-unsigned.ipa | cut -f1) - download it from this run's artifacts and sign it with Sideloadly (docs/IPHONE-INSTALL.md)"
else
  cp -R "$app" out/
fi
