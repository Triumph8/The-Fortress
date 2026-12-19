#!/usr/bin/env bash
# Checks a compiled .app. Usage: check-app.sh path/to/App.app device|simulator
set -euo pipefail
app="$1"; target="$2"
plist="$app/Info.plist"
fail() { echo "::error title=App check::$1"; exit 1; }
get() { /usr/libexec/PlistBuddy -c "Print :$1" "$plist" 2>/dev/null || true; }
[ "$(get CFBundleIdentifier)" = "app.thefortress.local" ] || fail "bundle id is $(get CFBundleIdentifier)"
[ "$(get NSAppTransportSecurity:NSAllowsLocalNetworking)" = "true" ] || fail "local-network HTTP is not allowed"
[ -n "$(get NSLocalNetworkUsageDescription)" ] || fail "no local-network permission text"
exe="$app/$(get CFBundleExecutable)"
archs=$(lipo -archs "$exe")
echo "$exe: $archs"
[[ " $archs " == *" arm64 "* ]] || fail "not built for arm64"
bundle="$app/main.jsbundle"
[ -f "$bundle" ] || fail "no embedded JavaScript bundle"
magic=$(xxd -p -l 8 "$bundle")
[ "$magic" = "c61fbc03c103191f" ] || fail "main.jsbundle is not Hermes bytecode ($magic)"
# expo-sqlite compiles its own SQLite; with enableFTS the FTS5 module is in the binary.
if ! { strings -a "$exe"; find "$app/Frameworks" -type f -perm -u+x -exec strings -a {} \; 2>/dev/null; } | grep "fts5: " >/dev/null; then
  fail "SQLite in this build has no FTS5"
fi
# Apple's model module (M3): registered with Expo, and FoundationModels weak-linked so the app still
# starts on iOS before 26 (where the framework does not exist).
binaries() { echo "$exe"; find "$app/Frameworks" -type f -perm -u+x 2>/dev/null || true; }
# (grep without -q: with pipefail, -q stopping early would fail the pipe on SIGPIPE)
strings -a "$exe" | grep "FortressFoundationModelsModule" >/dev/null || fail "the Apple model module is not registered in the app"
weak=no; strong=no
while read -r bin; do
  if otool -l "$bin" | grep -A2 "LC_LOAD_WEAK_DYLIB" | grep "FoundationModels.framework" >/dev/null; then weak=yes; fi
  if otool -l "$bin" | grep -A2 "cmd LC_LOAD_DYLIB" | grep "FoundationModels.framework" >/dev/null; then strong=yes; fi
done < <(binaries)
[ "$strong" = no ] || fail "FoundationModels is linked strongly: the app would not start before iOS 26"
[ "$weak" = yes ] || fail "FoundationModels is not linked: Apple's model would be unavailable"
# The documents module (M4): registered with Expo, and PDFKit and Vision linked.
strings -a "$exe" | grep "FortressDocumentsModule" >/dev/null || fail "the documents module is not registered in the app"
for fw in PDFKit Vision; do
  linked=no
  while read -r bin; do
    if otool -L "$bin" | grep "/$fw.framework/" >/dev/null; then linked=yes; fi
  done < <(binaries)
  [ "$linked" = yes ] || fail "$fw is not linked: PDF text or text recognition would be missing"
done
# The embeddings module (M4): registered with Expo, and NaturalLanguage linked.
strings -a "$exe" | grep "FortressEmbeddingsModule" >/dev/null || fail "the embeddings module is not registered in the app"
linked=no
while read -r bin; do
  if otool -L "$bin" | grep "/NaturalLanguage.framework/" >/dev/null; then linked=yes; fi
done < <(binaries)
[ "$linked" = yes ] || fail "NaturalLanguage is not linked: on-device semantic search would be missing"
# MLX models (M6b): the Expo module registered, and the engine (app target, Swift packages) compiled
# in, with MLX's GPU kernels bundled.
strings -a "$exe" | grep "FortressMLXModule" >/dev/null || fail "the MLX module is not registered in the app"
strings -a "$exe" | grep "FortressMLXEngineImpl" >/dev/null || fail "the MLX engine is not compiled into the app"
# Only MLX's own kernels count (Xcode puts them in mlx-swift_Cmlx.bundle); other libraries, such as
# react-native-svg, bring metallibs of their own.
echo "metallibs in the app:"; find "$app" -name "*.metallib" | sed "s|^$app/|  |"
metallib=$(find "$app" -path "*[Mm][Ll][Xx]*" -name "*.metallib" | head -1)
[ -n "$metallib" ] || fail "MLX's GPU kernels (mlx-swift_Cmlx.bundle/default.metallib) are not in the app: MLX could not run"
# Images (D23): the Expo module registered, and the engine (app target, Apple's Stable Diffusion
# package) compiled in, with Core ML linked.
strings -a "$exe" | grep "FortressImagesModule" >/dev/null || fail "the images module is not registered in the app"
strings -a "$exe" | grep "FortressImagesEngineImpl" >/dev/null || fail "the image engine is not compiled into the app"
coreml=no
while read -r bin; do
  if otool -L "$bin" | grep "/CoreML.framework/" >/dev/null; then coreml=yes; fi
done < <(binaries)
[ "$coreml" = yes ] || fail "Core ML is not linked: images could not be made"
# Starting a picture from a photo (D23) uses Apple's photo picker: the Photos text is there, and the
# camera and microphone are not asked for.
[ -n "$(get NSPhotoLibraryUsageDescription 2>/dev/null)" ] || fail "no Photos usage text in Info.plist"
for key in NSCameraUsageDescription NSMicrophoneUsageDescription; do
  [ -z "$(get "$key" 2>/dev/null)" ] || fail "Info.plist asks for $key, which the app does not use"
done
# The app icon (assets/icon.png): named in Info.plist and compiled into the asset catalog.
[ "$(get CFBundleIcons:CFBundlePrimaryIcon:CFBundleIconName)" = "AppIcon" ] || fail "no app icon named in Info.plist"
icons=$(ls "$app" | grep -c '^AppIcon.*\.png$' || true)
if [ "$icons" -eq 0 ] && ! xcrun assetutil --info "$app/Assets.car" 2>/dev/null | grep '"AppIcon"' >/dev/null; then
  fail "the app icon is not in the app (no AppIcon images)"
fi
echo "::notice title=App check ($target)::$(get CFBundleIdentifier) $(get CFBundleShortVersionString), iOS $(get MinimumOSVersion)+, $archs, Hermes bytecode $(du -h "$bundle" | cut -f1), SQLite with FTS5, Apple model module with FoundationModels weak-linked, documents module with PDFKit and Vision, embeddings module with NaturalLanguage, MLX engine with ${metallib#"$app/"}, image engine with Core ML, app icon ($icons loose AppIcon images), $(du -sh "$app" | cut -f1) in all"
