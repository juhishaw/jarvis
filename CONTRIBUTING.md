# Contributing to JARVIS

JARVIS is a personal project, but fixes and small improvements are welcome. This
guide covers getting the bridge running, checking a change, and sending it in.
Planned work lives in [docs/ROADMAP.md](docs/ROADMAP.md).

## What you need

- **macOS.** Device control goes through `open` and AppleScript.
- **Node 18+.** The bridge uses only Node's standard library, so there is nothing
  to `npm install`.
- **An OpenAI API key** for the agent. Without one, `/chat` and `/agent` fall
  back to the Claude Code CLI (`claude`), if you have it installed.
- **Python 3 and PortAudio**, only if you are working on the voice listener.

## Set up

Clone into `~/projects/jarvis`. The shell scripts and `tools/jarvis` hard-code
that path, so they won't work from anywhere else.

```bash
git clone https://github.com/juhishaw/jarvis.git ~/projects/jarvis
cd ~/projects/jarvis
cp -n .env.example .env
```

Then edit `.env`. Delete or fill in every placeholder line: a leftover `...`
counts as a real value, so JARVIS will try to use it as a key.

| Variable | Needed for |
|----------|------------|
| `JARVIS_USER` | The name JARVIS greets you with (defaults to "friend") |
| `OPENAI_API_KEY` | Conversation and the agent loop |
| `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` | Playing a specific track (optional) |
| `JARVIS_EMAIL` | Default recipient for the email agent (optional) |
| `FINPILOT_HOST`, `FINPILOT_API_KEY` | Finance queries (optional) |

`contacts.json` and `MEMORY.md` are optional too; the
[README](README.md#setup) shows how to create them, and how to install the voice
listener.

## Run the bridge

For most changes you only need the bridge, in the foreground:

```bash
node server.js
```

The HUD is at <http://localhost:4123>. Restart the bridge after editing any `.js`
file. `models.config.json`, `jarvis-persona.md` and the HUD template are re-read
as they are used.

`./jarvis-ctl.sh start` runs the bridge, listener and HUD window together, but it
expects Node at `~/.nvm/versions/node/v18.18.2`. Edit `NODE` at the top of the
script if yours is elsewhere.

## Check your change

There is no automated test suite yet, so check by hand.

**Syntax**, for whichever files you touched:

```bash
node --check server.js
bash -n jarvis-ctl.sh
python3 -m py_compile jarvis-listen.py
```

**The reflex router**, with the bridge running. `/cmd` never calls a model, so it
costs nothing:

```bash
curl -s localhost:4123/cmd -H 'Content-Type: application/json' -d '{"text":"deploy"}'
```

On a freshly started bridge this replies "Which project?…" and does nothing else.
Other phrases act on your Mac for real. `"handled":false` means no reflex
matched, and the phrase would go to the agent instead.

**The agent**, if you changed planning, tools or prompts:

```bash
node eval.js
```

This drives the live agent, so it has side effects: it uses API tokens, opens
Spotify, and adds a line to your `MEMORY.md`.

## Where things go

- **A new voice command** that needs no reasoning belongs in `runCommand()` in
  `server.js`, as a reflex. Reflexes are instant and use no tokens.
- **A new agent tool** needs a branch in `executeAction()` and a description in
  the `planTurn()` prompt.
- **Model choices and budget caps** live in `models.config.json`.

Two behaviours to preserve:

- **Push and deploy always wait for a spoken confirmation.** The agent must not
  be able to confirm on its own.
- **JARVIS only claims what happened.** Return a success message only when the
  action succeeded, and say so plainly when it didn't.

## Keep personal data out

Keys and personal details belong in `.env`, `contacts.json` and `MEMORY.md`. Those
are gitignored, as are `spend.json`, `traces.jsonl` and `*.log`, which can contain
your conversations. In code, read personal values from `process.env`, and add any
new variable to `.env.example` with a placeholder.

Read through what you are about to commit:

```bash
git diff --cached
```

If a key ever reaches a commit, revoke it. Removing it in a later commit doesn't
take it out of the history.

## Send it in

1. Fork the repo and branch from `main`.
2. Keep the pull request to one change.
3. Say what changed, why, and how you checked it, including your macOS version if
   it touches device control.

For anything large, open an issue first so we can agree on the approach.
Contributions are released under the project's [MIT License](LICENSE).
