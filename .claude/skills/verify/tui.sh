#!/bin/bash
# Drive the built TUI in a detached `screen` (ships with macOS) on a throwaway vault.
#   tui.sh start          new temp vault, prints its folder
#   tui.sh keys 'text' $'\r'   one argument per keypress or run of text
#   tui.sh show           print the current screen
#   tui.sh restart        same vault again, after a quit
#   tui.sh stop           quit and delete the temp vault
# ponytail: one session per checkout, and old `screen` garbles arrows and borders. Use tmux if that matters.
set -euo pipefail
root=$(cd "$(dirname "$0")/../../.." && pwd)
session="wardrune-verify-$(printf %s "$root" | cksum | cut -d' ' -f1)"
tmp="${TMPDIR:-/tmp}"
tmp="${tmp%/}"
state="$tmp/$session"

launch() {
  # Drop personal settings, so a run never touches the real vault, keyfile or backups.
  env -u WARDRUNE_BACKUP_DIR -u WARDRUNE_KEYFILE -u WARDRUNE_IDLE_LOCK_MS \
    WARDRUNE_HOME="$1" LANG=en_US.UTF-8 screen -U -dmS "$session" node "$root/dist/index.js"
  sleep 2
}
# `screen -ls` exits 1 even when it lists sessions.
running() { [[ "$(screen -ls || true)" == *".$session"* ]]; }
vault() { [ -f "$state" ] || { echo "Not started: run tui.sh start" >&2; exit 1; }; cat "$state"; }

case "${1:-}" in
  start)
    [ ! -f "$state" ] && ! running || { echo "Already started: run tui.sh stop first" >&2; exit 1; }
    dir=$(mktemp -d "$tmp/wardrune-verify.XXXXXX")
    echo "$dir" > "$state"
    launch "$dir"
    echo "$dir"
    ;;
  restart)
    dir=$(vault)
    ! running || { echo "Still running: quit it first" >&2; exit 1; }
    launch "$dir"
    ;;
  keys)
    vault > /dev/null
    shift
    for key in "$@"; do
      screen -S "$session" -p 0 -X stuff "$key"
      sleep 0.3
    done
    ;;
  show)
    dir=$(vault)
    running || { echo "Wardrune is not running" >&2; exit 1; }
    sleep 1
    screen -S "$session" -p 0 -X hardcopy "$dir/screen.txt"
    sleep 0.3
    LC_ALL=C sed '/^ *$/d' "$dir/screen.txt"
    ;;
  stop)
    dir=$(vault)
    # Closing `screen` alone leaves the app running, so end the app itself by the pid in its lock file.
    pid=$(grep -oE '[0-9]+' "$dir/wardrune.lock" 2>/dev/null | head -1 || true)
    if [ -n "$pid" ] && running; then
      kill "$pid" 2>/dev/null || true
      for _ in {1..25}; do kill -0 "$pid" 2>/dev/null || break; sleep 0.2; done
      ! kill -0 "$pid" 2>/dev/null || { echo "Wardrune (pid $pid) did not quit; vault left in $dir" >&2; exit 1; }
    fi
    if running; then screen -S "$session" -X quit; fi
    case "$dir" in */wardrune-verify.*) rm -rf "$dir" ;; esac
    rm -f "$state"
    ;;
  *)
    sed -n '2,8p' "$0"
    exit 1
    ;;
esac
