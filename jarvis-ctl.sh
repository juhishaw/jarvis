#!/bin/bash
# Manual control for JARVIS (everything is disabled from auto-start).
#   jarvis-ctl.sh start   → start bridge + listener + open the window
#   jarvis-ctl.sh stop    → stop bridge + listener (closes nothing you typed)
#   jarvis-ctl.sh status
#   jarvis-ctl.sh auto-on → restore auto-start at login/unlock (re-enables the LaunchAgents)
DIR="$HOME/projects/jarvis"
LA="$HOME/Library/LaunchAgents"
NODE="$HOME/.nvm/versions/node/v18.18.2/bin/node"
PY="$DIR/listener-venv/bin/python"

case "$1" in
  start)
    curl -s localhost:4123/stats >/dev/null 2>&1 || nohup "$NODE" "$DIR/server.js" >>"$DIR/jarvis.log" 2>&1 &
    pgrep -f jarvis-listen.py >/dev/null || nohup "$PY" "$DIR/jarvis-listen.py" >>"$DIR/listen.log" 2>&1 &
    for i in $(seq 1 8); do curl -s localhost:4123/stats >/dev/null 2>&1 && break; sleep 1; done
    bash "$DIR/launch-app.sh"
    echo "JARVIS started — bridge + listener + window (this session only)."
    ;;
  stop)
    pkill -f jarvis-listen.py 2>/dev/null
    lsof -ti:4123 | xargs kill 2>/dev/null
    echo "JARVIS stopped."
    ;;
  status)
    curl -s localhost:4123/stats >/dev/null 2>&1 && echo "bridge:   UP" || echo "bridge:   down"
    pgrep -f jarvis-listen.py >/dev/null && echo "listener: on" || echo "listener: off"
    ;;
  auto-on)
    for a in com.juhi.jarvis com.juhi.jarvis.ui com.juhi.jarvis.unlock com.juhi.jarvis.listen; do
      [ -f "$LA/$a.plist.off" ] && mv "$LA/$a.plist.off" "$LA/$a.plist"
      launchctl load "$LA/$a.plist" 2>/dev/null
    done
    echo "Auto-start restored (login + unlock + always-on listener)."
    ;;
  *) echo "usage: jarvis-ctl.sh start|stop|status|auto-on" ;;
esac
