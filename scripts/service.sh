#!/bin/sh
# Pause and start Command Center without uninstalling it (CC13 spec section 3a).
#
#   sh scripts/service.sh pause    stop its three services; they stay stopped after a restart too
#   sh scripts/service.sh start    start them again
#
# It names only Command Center's own three launchd services. It never looks for a process by name or
# port, so no other program can be affected.
set -u

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
LAUNCH_DIR="$HOME/Library/LaunchAgents"
DOMAIN="gui/$(id -u)"
APP="com.bishop.commandcenter.app"
UPDATER="com.bishop.commandcenter.updater"
TUNNEL="com.bishop.commandcenter.tunnel"

case "${1:-}" in
  pause)
    # An update that is installing or building must finish: stopping it halfway could leave a mix.
    # While it only waits for the other build it does not hold the lock, so it can be stopped.
    holder="$(node "$REPO_DIR/scripts/heavy-lock.mjs" owner 2>/dev/null || true)"
    if [ "$holder" = "Command Center updater" ]; then
      echo "An update is being installed. Try again in a few minutes. Nothing was changed."
      exit 3
    fi
    # The app goes last, because Settings may be what asked for this.
    for label in "$UPDATER" "$TUNNEL" "$APP"; do
      [ -f "$LAUNCH_DIR/$label.plist" ] || continue
      launchctl disable "$DOMAIN/$label"
      launchctl bootout "$DOMAIN/$label" 2>/dev/null || true
    done
    echo "Command Center is paused. To start it again: sh \"$REPO_DIR/scripts/service.sh\" start"
    ;;
  start)
    failed=0
    for label in "$APP" "$UPDATER" "$TUNNEL"; do
      [ -f "$LAUNCH_DIR/$label.plist" ] || continue
      launchctl enable "$DOMAIN/$label"
      # Already running is fine.
      launchctl print "$DOMAIN/$label" >/dev/null 2>&1 && continue
      launchctl bootstrap "$DOMAIN" "$LAUNCH_DIR/$label.plist" || { echo "Could not start $label." >&2; failed=1; }
    done
    [ "$failed" = 0 ] || exit 1
    echo "Command Center is started."
    ;;
  *)
    echo "usage: sh scripts/service.sh pause|start" >&2
    exit 2
    ;;
esac
