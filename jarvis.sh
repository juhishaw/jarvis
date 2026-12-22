#!/bin/bash
#
# Opens the JARVIS OS tab. The bridge itself is kept alive by the
# com.juhi.jarvis LaunchAgent, so this just waits for it and opens the tab.
URL="http://localhost:4123"

# wait up to ~30s for the always-on bridge to answer
for i in $(seq 1 15); do
  curl -s "$URL" --max-time 2 >/dev/null 2>&1 && break
  sleep 2
done

# open in Chrome (localhost, so mic permission persists)
if [ -d "/Applications/Google Chrome.app" ]; then
  open -a "Google Chrome" "$URL"
else
  open "$URL"
fi
