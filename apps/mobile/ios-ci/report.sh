# Sourced by build.sh and smoke.sh. Copies all output to a log and, if the script fails, turns the
# errors and the last lines of output into an annotation: annotations are readable on the run page
# (and through GitHub's public API) without downloading the log.

__log=$(mktemp)
exec > >(tee "$__log") 2>&1
__annotate() { awk '{ gsub(/%/, "%25"); gsub(/\r/, ""); printf "%s%%0A", substr($0, 1, 300) }'; }
__report() {
  local rc=$?
  set +e
  [ "$rc" = 0 ] && return 0
  sleep 1
  {
    echo "== error lines"; grep -E "error|Error|ERROR|fatal|failed|Failed" "$__log" | grep -v "^::" | tail -n 25
    echo "== last lines"; grep -v "^::" "$__log" | tail -n 20
  } > "$__log.summary"
  echo "::error title=$(basename "$0") failed (exit $rc)::$(__annotate < "$__log.summary")"
  exit $rc
}
# On EXIT rather than ERR: bash 3.2 (macOS) exits on an unset variable without running an ERR trap.
trap __report EXIT
