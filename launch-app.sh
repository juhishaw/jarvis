#!/bin/bash
# Opens JARVIS as a standalone Chrome "app" window (no tabs, no address bar).
# Safe to call repeatedly (login, unlock, manual): if a JARVIS window already
# exists it just focuses it instead of opening a duplicate.
URL="http://localhost:4123"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

# wait for the always-on bridge (should already be up via the LaunchAgent)
for i in $(seq 1 20); do curl -s "$URL" --max-time 2 >/dev/null 2>&1 && break; sleep 1; done

# already open? focus it and stop
existing=$(osascript -e 'tell application "Google Chrome"
  set n to 0
  repeat with w in windows
    try
      if (title of w) contains "J.A.R.V.I.S" then set n to n + 1
    end try
  end repeat
  return n
end tell' 2>/dev/null)

if [ "${existing:-0}" -gt 0 ] 2>/dev/null; then
  osascript -e 'tell application "Google Chrome" to activate' 2>/dev/null
elif [ -x "$CHROME" ]; then
  "$CHROME" --app="$URL/" --profile-directory=Default >/dev/null 2>&1 &
else
  open "$URL"
fi
