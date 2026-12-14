#!/usr/bin/env bash
# A free Apple ID can sign only plain apps: no push, iCloud, app groups, associated domains and so on.
# The Fortress needs none, so the generated project must ask for no entitlements at all.
set -euo pipefail
found=0
while IFS= read -r f; do
  keys=$(plutil -convert json -o - "$f" | jq -r 'keys[]')
  echo "$f: ${keys:-no entitlements}"
  if [ -n "$keys" ]; then
    echo "::error title=Entitlements::$f asks for $(echo $keys | tr '\n' ' '); a free Apple ID cannot sign these"
    found=1
  fi
done < <(find ios -name "*.entitlements" -not -path "*/Pods/*")
exit $found
