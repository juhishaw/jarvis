#!/usr/bin/env python3
"""
JARVIS native listener — always-on ears + mouth, independent of window focus.
Hears "Hey Jarvis <command>", sends it to the bridge (/agent), speaks the reply.
Voice toggle: "Hey Jarvis, stop listening" → goes quiet (still hears "start listening").
Run by com.juhi.jarvis.listen. Uses Google's free STT (needs internet).
"""
import re, time, subprocess
import speech_recognition as sr
import requests

BRIDGE = "http://localhost:4123/agent"
VOICE  = "Daniel"
WAKE  = re.compile(r"\b(hey[ ,]*)?(jarvis|jarviss|jervis|jarvi|jarvez|jarvie|travis|charvis|service|java'?s|javis|garvis|harvis|arvis|jervas)\b", re.I)
# listener-specific so they don't collide with real commands (mute / go to sleep / pause music)
STOP  = re.compile(r"\b(stop listening|quit listening|pause listening|stop the listener|stand down|listener off)\b", re.I)
START = re.compile(r"\b(start listening|resume listening|start the listener|listener on|wake up|listen up)\b", re.I)

paused = False

def say(text):
    try: subprocess.run(["say", "-v", VOICE, text], timeout=40)
    except Exception: pass

def ask_bridge(text):
    try:
        r = requests.post(BRIDGE, json={"text": text}, timeout=120)
        return (r.json() or {}).get("spoken", "") or ""
    except Exception:
        return "I couldn't reach my control bridge — is the JARVIS server running?"

def process(cmd):
    """Handle one command's worth of speech. Returns nothing."""
    global paused
    cmd = cmd.strip(" ,.:;-")
    if not cmd:
        return
    # resume works even while paused
    if START.search(cmd):
        if paused:
            paused = False
            say("Back and listening.")
        return
    if STOP.search(cmd):
        if not paused:
            paused = True
            say("Going quiet. Say, Hey Jarvis, start listening, to wake me.")
        return
    if paused:
        return                      # ignore everything else while paused
    print("→ command:", cmd, flush=True)
    reply = ask_bridge(cmd)
    if reply:
        print("JARVIS:", reply, flush=True)
        say(reply)
    time.sleep(0.3)

def main():
    rec = sr.Recognizer()
    rec.dynamic_energy_threshold = True
    mic = sr.Microphone()
    with mic as source:
        rec.adjust_for_ambient_noise(source, duration=1)
    print("JARVIS listener online — say 'Hey Jarvis ...'", flush=True)
    awake_until = 0
    with mic as source:
        while True:
            try:
                audio = rec.listen(source, phrase_time_limit=12)
            except Exception:
                continue
            try:
                text = rec.recognize_google(audio).strip()
            except sr.UnknownValueError:
                continue
            except sr.RequestError:
                time.sleep(1); continue
            except Exception:
                continue
            if not text:
                continue
            print("heard:", text, flush=True)
            now = time.time()
            m = WAKE.search(text)
            if m:
                after = text[m.end():]
                if after.strip(" ,.:;-"):
                    process(after)
                elif not paused:
                    say("Yes?")
                    awake_until = time.time() + 12
            elif now < awake_until:
                awake_until = 0
                process(text)

if __name__ == "__main__":
    main()
