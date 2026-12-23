# JARVIS — Roadmap

A running list of small, genuine improvements. Pick the top unchecked item, ship
it, then check it off. Keep each change real and self-contained.

## Done

- [x] MIT `LICENSE` + README license section (2026-12-23)
- [x] `CONTRIBUTING.md` — setup, running, checking and submitting changes (2026-12-23)

## Queued

- [ ] `package.json` with `start` / `test` / `eval` scripts (no deps required)
- [ ] Tests for `brain.js` budget/model-selection logic + a small `npm test`
- [ ] Tests for the reflex router (intent → tool mapping)
- [ ] `SECURITY.md` — how to report issues; note the secrets-handling model
- [ ] Architecture diagram (`docs/architecture.svg` or a Mermaid block in README)
- [ ] Harden `jarvis-listen.py` — reconnect/backoff on STT stream errors
- [ ] Harden `server.js` — clearer errors + guard rails on a rough edge
- [ ] `.editorconfig` for consistent formatting
- [ ] `CHANGELOG.md` (Keep a Changelog format)
- [ ] GitHub issue + PR templates (`.github/`)
- [ ] Real HUD screenshot for README (needs Screen Recording permission) or
      improve `docs/hero.svg`
- [ ] Document each tool in `tools/` with a short header comment
- [ ] Remove hard-coded paths — derive the repo dir and Node binary in the shell
      scripts and `tools/jarvis` instead of assuming `~/projects/jarvis`
- [ ] Treat unfilled `.env.example` placeholders (`...`) as unset

## Rules

- One genuine improvement per day — never an empty or no-op commit.
- Before every push, scan tracked files for personal data (email, private API
  host, key prefixes, author name) and confirm nothing leaks beyond the author
  name in `LICENSE`/`README.md`.
- Secrets/personal data stay in gitignored `.env`, `contacts.json`, `MEMORY.md`,
  `*.log`, `traces.jsonl`, `spend.json`.
