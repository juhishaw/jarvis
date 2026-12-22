#!/bin/bash
# Toggle JARVIS auto-open (the window popping up at login and on unlock).
# The bridge/server keeps running either way, so manual open is instant.
#   jarvis-auto.sh off   → no auto-open; you launch JARVIS.app yourself
#   jarvis-auto.sh on    → auto-open at login + unlock again
#   jarvis-auto.sh status
LA="$HOME/Library/LaunchAgents"
AGENTS=(com.juhi.jarvis.ui com.juhi.jarvis.unlock)

case "$1" in
  off)
    for a in "${AGENTS[@]}"; do
      launchctl unload "$LA/$a.plist" 2>/dev/null
      [ -f "$LA/$a.plist" ] && mv "$LA/$a.plist" "$LA/$a.plist.off"
    done
    echo "JARVIS auto-open: OFF. Open it yourself via the JARVIS app (Spotlight/Dock)."
    ;;
  on)
    for a in "${AGENTS[@]}"; do
      [ -f "$LA/$a.plist.off" ] && mv "$LA/$a.plist.off" "$LA/$a.plist"
      launchctl load "$LA/$a.plist" 2>/dev/null
    done
    echo "JARVIS auto-open: ON (login + unlock)."
    ;;
  status|*)
    if [ -f "$LA/com.juhi.jarvis.ui.plist" ]; then echo "JARVIS auto-open: ON"; else echo "JARVIS auto-open: OFF (open manually)"; fi
    ;;
esac
