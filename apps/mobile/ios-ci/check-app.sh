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
if ! { strings -a "$exe"; find "$app/Frameworks" -type f -perm -u+x -exec strings -a {} \; 2>/dev/null; } | grep -q "fts5: "; then
  fail "SQLite in this build has no FTS5"
fi
echo "::notice title=App check ($target)::$(get CFBundleIdentifier) $(get CFBundleShortVersionString), iOS $(get MinimumOSVersion)+, $archs, Hermes bytecode $(du -h "$bundle" | cut -f1), SQLite with FTS5, $(du -sh "$app" | cut -f1) in all"
