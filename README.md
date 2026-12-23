# 🤖 JARVIS

<p align="center"><img src="docs/hero.svg" width="860" alt="JARVIS — a personal voice-driven macOS assistant"></p>

A personal, Iron-Man-style voice assistant for macOS. It boots at login into a
full-screen HUD, listens from anywhere for **"Hey Jarvis"**, holds real
conversations, and runs your Mac + your projects by voice — open/close apps,
control Spotify & WhatsApp, system controls, memory, retrieval over your notes,
and integrations you wire up yourself.

> Built as a personal project. It controls a Mac, so it runs **locally** — a
> cloud URL can't open your apps or dim your screen.

---

## Architecture

```
"Hey Jarvis…"  →  native listener (Python, always-on)  ┐
   or the HUD (browser app window)                       ├─→  bridge (server.js, :4123)
                                                          ┘        ├── macOS: open / AppleScript
                                                                   ├── OpenAI: plan → act → observe → summarise
                                                                   └── tools: device · memory · notes(RAG) · email · finance · spotify
```

| File | Role |
|------|------|
| `server.js` | Local bridge: reflex router (0-token) + agent loop + integrations |
| `brain.js` | OpenAI layer: model routing, token accounting, dual budget cap |
| `jarvis-os.template.html` | The HUD (served with live weather) |
| `jarvis-listen.py` | Native always-on voice listener (hears you from any app) |
| `spotify.js` | Spotify search (client-credentials) → play via desktop app |
| `tools/jarvis` | Tool-belt: `do` (device) · `remember` · `recall` · `notes` (RAG) |
| `jarvis-ctl.sh` / `jarvis-auto.sh` | Start/stop + auto-launch control |

**The brain:** OpenAI, direct API. Model routing in `models.config.json`
(`chat`/`planner` = gpt-4o-mini, `summarizer` = gpt-4o). A **dual budget cap**
(tokens/N-days + $/N-days) falls back to a free local model when crossed.

**Honesty:** the agent only claims success when the tool result confirms it — it
won't fabricate that it did something it didn't.

---

## Setup

**1. Config**
```bash
cp .env.example .env            # add your OpenAI key (+ optional Spotify/FinPilot)
cp contacts.example.json contacts.json   # optional: WhatsApp contacts
cp MEMORY.example.md MEMORY.md            # optional: long-term memory
```

**2. Dependencies**
```bash
npm install                     # bridge deps (if any)
# native voice listener:
brew install portaudio
python3 -m venv listener-venv
./listener-venv/bin/pip install SpeechRecognition pyaudio requests
```

**3. Run**
```bash
./jarvis-ctl.sh start           # bridge + listener + opens the HUD
./jarvis-ctl.sh status
./jarvis-ctl.sh stop
./jarvis-ctl.sh auto-on         # install LaunchAgents to auto-start at login
```
Open the HUD at `http://localhost:4123` (or the bundled app window). First run
will ask macOS for **Microphone / Automation / Accessibility** permission.

---

## What it can do

- **Talk** — conversational, with personality (`jarvis-persona.md`).
- **Mac** — open/close apps & tabs, volume, brightness, dark mode, lock, screenshot.
- **Media** — Spotify (play/pause/next, play a track), YouTube, WhatsApp messages.
- **Memory & RAG** — remembers durable facts; retrieves from an Obsidian vault + projects.
- **Integrations** — draft-only Gmail agent, read-only personal-finance queries, etc.

---

## Notes / caveats

- **Privacy:** voice uses Google's free speech-to-text (sent over the internet).
  The always-on listener is an always-on mic.
- **Secrets:** all keys/personal data live in `.env`, `contacts.json`, `MEMORY.md`
  — all **gitignored**. Never commit them.
- Brightness/lock use System Events → need macOS **Accessibility** permission.
- Requires the **WhatsApp desktop app** and (for finance) your own FinPilot-style API.

---

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, checks and how to send a change.

---

## License

Released under the [MIT License](LICENSE) © 2026 Juhi Shaw.

---

*Personal project — not affiliated with Marvel or any "JARVIS" trademark.*
