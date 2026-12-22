#!/bin/bash
#
# Watches the screen lock state. When you UNLOCK (or wake) the Mac, it brings
# JARVIS back to the front — because lock/unlock isn't a login, so the login
# LaunchAgents don't fire on it. Kept alive by com.juhi.jarvis.unlock.
URL="http://localhost:4123"
prev="unlocked"

is_locked() {
  /usr/sbin/ioreg -n Root -d1 -a 2>/dev/null | grep -q 'CGSSessionScreenIsLocked'
}

while true; do
  if is_locked; then cur="locked"; else cur="unlocked"; fi
  if [ "$prev" = "locked" ] && [ "$cur" = "unlocked" ]; then
    # just came back → make sure the bridge is up, then front/open the tab
    curl -s "$URL" --max-time 3 >/dev/null 2>&1
    /bin/bash "$HOME/projects/jarvis/launch-app.sh" >/dev/null 2>&1
  fi
  prev="$cur"
  sleep 2
done
