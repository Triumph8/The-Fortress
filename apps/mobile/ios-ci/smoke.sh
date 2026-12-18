#!/usr/bin/env bash
# Starts the simulator build and checks it really works: it stays running, its screens show what
# they should (read from screenshots), and the database it made on first start has the full schema
# with the FTS5 keyword index. Usage: ios-ci/smoke.sh (after build.sh simulator; run from apps/mobile).
set -euo pipefail
source "$(dirname "$0")/report.sh"
id=app.thefortress.local
app=$(ls -d out/*.app | head -1)
# The newest iOS runtime's iPhone Pro (the owner has an iPhone 15 Pro), else any iPhone.
udid=$(xcrun simctl list devices available -j | jq -r '[.devices | to_entries | sort_by(.key) | reverse | .[] | select(.key | contains("iOS")) | .value[] | select(.name | startswith("iPhone"))] | (map(select(.name | test("Pro$"))) + .) | .[0].udid')
name=$(xcrun simctl list devices -j | jq -r --arg u "$udid" '.devices[][] | select(.udid == $u) | .name')
echo "Simulator: $name ($udid)"
xcrun simctl boot "$udid" || true
xcrun simctl bootstatus "$udid" -b
# Opening fortress:// links from outside the app makes iOS ask "Open in 'The Fortress'?". Approve the
# scheme for the simulator's bridge in advance (the setting is read at boot, so boot once more).
xcrun simctl shutdown "$udid"
defaults write "$HOME/Library/Developer/CoreSimulator/Devices/$udid/data/Library/Preferences/com.apple.launchservices.schemeapproval" \
  "com.apple.CoreSimulator.CoreSimulatorBridge-->fortress" -string "$id"
xcrun simctl boot "$udid"
xcrun simctl bootstatus "$udid" -b
xcrun simctl spawn "$udid" defaults write com.apple.launchservices.schemeapproval \
  "com.apple.CoreSimulator.CoreSimulatorBridge-->fortress" -string "$id" || true
xcrun simctl install "$udid" "$app"
mkdir -p shots
xcrun simctl launch "$udid" "$id"
exe=$(/usr/libexec/PlistBuddy -c "Print CFBundleExecutable" "$app/Info.plist")
started=$(date +%s)
mkdir -p shots && touch shots/.started
# Why the app stopped, if it did: the newest crash report for it (exception, termination reason and
# the crashed thread's frames) and the system's log lines about ending it (a memory kill leaves no
# crash report, only these). As annotations, since the run's log is not public.
diagnose() {
  set +e
  local ips; ips=$(find "$HOME/Library/Logs/DiagnosticReports" -name "$exe*.ips" -newer shots/.started 2>/dev/null | sort | tail -1)
  if [ -n "$ips" ]; then
    python3 - "$ips" > shots/crash.txt <<'PY'
import json, sys
raw = open(sys.argv[1]).read()
head, _, body = raw.partition("\n")
r = json.loads(body)
print("exception:", json.dumps(r.get("exception")))
print("termination:", json.dumps(r.get("termination")))
print("asi:", json.dumps(r.get("asi")))
imgs = r.get("usedImages", [])
t = r["threads"][r.get("faultingThread", 0)]
for f in t.get("frames", [])[:24]:
    img = imgs[f["imageIndex"]].get("name", "?") if f.get("imageIndex") is not None and f["imageIndex"] < len(imgs) else "?"
    print(f"  {img}  {f.get('symbol', hex(f.get('imageOffset', 0)))}")
PY
    echo "::error title=Crash report ($(basename "$ips"))::$(__annotate < shots/crash.txt)"
  else
    echo "::warning title=Crash report::none for $exe (a memory or watchdog kill leaves none)"
  fi
  xcrun simctl spawn "$udid" log show --style compact --start "$(date -r "$started" '+%Y-%m-%d %H:%M:%S')" \
    --predicate "process == \"$exe\" OR eventMessage CONTAINS \"$id\" OR eventMessage CONTAINS \"$exe\"" 2>/dev/null \
    | grep -iE "terminat|jetsam|memory|crash|exception|fatal|abort|watchdog|signal|exit" | grep -v "IOServiceMatching" | tail -n 30 > shots/ending.txt
  echo "::error title=Simulator log about the app ending::$(__annotate < shots/ending.txt)"
}
fail() { echo "::error title=Smoke test::$1"; running || diagnose; exit 1; }
# grep reads all of launchctl's output (no -q): quitting at the first match would stop launchctl with
# a broken pipe, and with pipefail that counts as "not running".
running() { xcrun simctl spawn "$udid" launchctl list | grep -F "UIKitApplication:$id" >/dev/null; }
read_screen() { # name, then text that must appear
  local shot="shots/$1.png"; shift
  xcrun simctl io "$udid" screenshot "$shot" >/dev/null
  local text; text=$(swift ios-ci/ocr.swift "$shot")
  echo "--- $shot"; echo "$text"
  echo "::notice title=Screen text: $(basename "$shot" .png)::$(echo "$text" | head -40 | awk '{ gsub(/%/, "%25"); printf "%s%%0A", $0 }')"
  if grep -qF "Open in" <<<"$text"; then fail "iOS is asking to confirm opening the link (scheme approval did not take)"; fi
  for want in "$@"; do grep -qiF "$want" <<<"$text" || fail "$(basename "$shot") does not show \"$want\""; done
  running || fail "the app stopped on the $(basename "$shot" .png) screen"
}
sleep 25
running || fail "the app is not running 25 s after launch (crashed?)"
read_screen command "Command" "Library" "Dashboard" "Settings"
xcrun simctl openurl "$udid" "fortress://library"
sleep 8
read_screen library "Search the library" "Collections"
xcrun simctl openurl "$udid" "fortress://memory"
sleep 6
read_screen memory "About memory" "Add a memory"
xcrun simctl openurl "$udid" "fortress://personality"
sleep 6
read_screen personality "Active personality" "Personalities"
xcrun simctl openurl "$udid" "fortress://dashboard"
sleep 6
read_screen dashboard "Needs attention" "Models"
xcrun simctl openurl "$udid" "fortress://settings"
sleep 8
read_screen settings "Network" "Local network"
xcrun simctl openurl "$udid" "fortress://settings?show=build"
sleep 8
read_screen build "This build" "Full-text search" "Apple on-device model" "Documents (PDF, OCR)" "Sentence embeddings" "MLX models"
# GitHub's Macs are virtual machines without Apple Intelligence, so the model should be reported
# unavailable here, with a reason, and the app must keep running.
apple=$(swift ios-ci/ocr.swift shots/build.png | grep -iF -A1 "Apple on-device model" | tail -1)
echo "::notice title=Apple on-device model (Simulator)::$apple"
documents=$(swift ios-ci/ocr.swift shots/build.png | grep -iF -A1 "Documents (PDF, OCR)" | tail -1)
echo "::notice title=Documents module (Simulator)::$documents"
grep -qiF "text recognition on this iPhone" <<<"$documents" || fail "the documents module is not working in the app: $documents"
embeddings=$(swift ios-ci/ocr.swift shots/build.png | grep -iF -A1 "Sentence embeddings" | tail -1)
echo "::notice title=Sentence embeddings (Simulator)::$embeddings"
# The module must be in the app and answer. Which embeddings iOS has is up to iOS: the iOS 26.5
# Simulator has none (the Mac running it has English), so "none" is reported, not failed; the
# iPhone's own answer is checked on the device (T12).
if grep -qiE "not in this build|could not check" <<<"$embeddings" || ! grep -qiE "built into iOS|none built into" <<<"$embeddings"; then
  fail "the embeddings module is not working in the app: $embeddings"
fi
# MLX (M6b) is compiled in but cannot run in the Simulator: the module must say so, not be missing.
mlx=$(swift ios-ci/ocr.swift shots/build.png | grep -iF -A1 "MLX models" | tail -1)
echo "::notice title=MLX models (Simulator)::$mlx"
grep -qiF "not available in the Simulator" <<<"$mlx" || fail "the MLX module is not working in the app: $mlx"
# Images (D23): the same, for the image engine. Its row is the last one and may be below the
# screen's edge; when it is visible it must say the Simulator cannot make images.
images=$(swift ios-ci/ocr.swift shots/build.png | grep -iF -A1 "Image generation" | tail -1)
if [ -n "$images" ]; then
  echo "::notice title=Image generation (Simulator)::$images"
  grep -qiF "not available in the Simulator" <<<"$images" || fail "the images module is not working in the app: $images"
else
  echo "::warning title=Image generation (Simulator)::the row was not on screen; check-app.sh still checked the engine is compiled in"
fi
sleep 10 # anything the build screen started (module status checks) has time to end
running || fail "the app stopped after the screens were read"
xcrun simctl terminate "$udid" "$id"
data=$(xcrun simctl get_app_container "$udid" "$id" data)
db=$(find "$data" -name "fortress.sqlite3" | head -1)
[ -n "$db" ] || fail "the app made no database"
migrations=$(sqlite3 "$db" "SELECT group_concat(version) FROM schema_migrations")
fts=$(sqlite3 "$db" "SELECT count(*) FROM sqlite_master WHERE name = 'chunks_fts' AND sql LIKE '%fts5%'")
personas=$(sqlite3 "$db" "SELECT count(*) FROM personalities")
collections=$(sqlite3 "$db" "SELECT count(*) FROM collections")
fk=$(sqlite3 "$db" "PRAGMA foreign_key_check" | wc -l | tr -d ' ')
echo "migrations=$migrations fts=$fts personalities=$personas collections=$collections fk_violations=$fk"
[ "$fts" = 1 ] || fail "no FTS5 keyword index in the database"
[ "$personas" -ge 1 ] || fail "the default personality was not created"
[ "$collections" -ge 10 ] || fail "the library's initial collections were not created"
[ "$fk" = 0 ] || fail "foreign key violations"
case ",$migrations," in *,4,*) ;; *) fail "migration 4 (progression) was not applied: $migrations" ;; esac
progress=$(sqlite3 "$db" "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name LIKE 'progress_%'")
[ "$progress" = 4 ] || fail "the progression tables are missing"
echo "::notice title=Smoke test::Started on $name, stayed running, its screens read correctly (Apple model: $apple); its database has migrations $migrations, the FTS5 index, the default personality and $collections library collections"
