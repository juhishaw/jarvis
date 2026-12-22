#!/usr/bin/env node
/**
 * JARVIS control bridge  (v0.4)
 * - Serves the JARVIS OS HUD
 * - Runs macOS commands (apps, tabs, WhatsApp, Spotify)
 * - Brain = Claude Code CLI:  /chat for conversation, agentic edits in your repos
 * - Confirms before push / deploy
 */
const http = require('http');
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const brain = require('./brain');   // OpenAI layer + token accounting
const spotifyApi = require('./spotify'); // search via client-credentials, play via AppleScript

const PORT = 4123;
const DIR = __dirname;
const HOME = os.homedir();
const PROJECTS = path.join(HOME, 'projects');

// load JARVIS's own .env (gitignored) into process.env — keeps personal values out of the code
try {
  for (const line of fs.readFileSync(path.join(DIR, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '').trim();
  }
} catch (_) {}

const NAME          = process.env.JARVIS_USER   || 'friend';   // your name        → set JARVIS_USER in .env
const MY_EMAIL      = process.env.JARVIS_EMAIL  || '';          // default recipient → set JARVIS_EMAIL in .env
const FINPILOT_HOST = process.env.FINPILOT_HOST || '';          // your FinPilot host → set FINPILOT_HOST in .env

// make sure node/claude/vercel/git are findable even under a LaunchAgent
const NVM_BIN = path.join(HOME, '.nvm/versions/node/v18.18.2/bin');
process.env.PATH = `${NVM_BIN}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:${process.env.PATH||''}`;
const CLAUDE = fs.existsSync(path.join(NVM_BIN, 'claude')) ? path.join(NVM_BIN, 'claude') : 'claude';

// ---- state ----
let activeProject = null;              // { name, dir }
let pending = null;                    // { kind:'push'|'deploy', dir, name, message }
const history = [];                    // conversation memory (capped)

// ---- contacts ----
let CONTACTS = {};
try { CONTACTS = JSON.parse(fs.readFileSync(path.join(DIR, 'contacts.json'), 'utf8')); } catch (_) {}

// ---- name maps ----
const NATIVE_APPS = {
  whatsapp:'WhatsApp', spotify:'Spotify', music:'Music', mail:'Mail', messages:'Messages',
  notes:'Notes', calendar:'Calendar', reminders:'Reminders', terminal:'Terminal',
  finder:'Finder', safari:'Safari', chrome:'Google Chrome', 'google chrome':'Google Chrome',
  slack:'Slack', vscode:'Visual Studio Code', code:'Visual Studio Code', zoom:'zoom.us',
  obsidian:'Obsidian', photos:'Photos', preview:'Preview', settings:'System Settings',
};
const SITES = {
  hotstar:'https://www.hotstar.com', youtube:'https://www.youtube.com',
  netflix:'https://www.netflix.com', 'prime video':'https://www.primevideo.com',
  gmail:'https://mail.google.com', twitter:'https://x.com', x:'https://x.com',
  instagram:'https://www.instagram.com', reddit:'https://www.reddit.com',
  maps:'https://maps.google.com', github:'https://github.com', vercel:'https://vercel.com/dashboard',
  chatgpt:'https://chat.openai.com', claude:'https://claude.ai',
};
if (FINPILOT_HOST) { SITES.finpilot = SITES['fin pilot'] = 'https://' + FINPILOT_HOST; }

// ---- shell helpers ----
const run = (cmd, args, opts={}) => new Promise((res, rej) =>
  execFile(cmd, args, { maxBuffer: 20*1024*1024, ...opts }, (e, out, err) =>
    e ? rej(Object.assign(e, { stderr: err })) : res((out||'').trim())));
const osa    = s => run('osascript', ['-e', s]);
const openApp = a => run('open', ['-a', a]);
const openURL = u => run('open', [u]);
const esc = s => String(s).replace(/\\/g,'\\\\').replace(/"/g,'\\"');
const titp = s => s.replace(/\b\w/g, c => c.toUpperCase());
const hostNeedle = u => { try { return new URL(u).hostname.replace(/^www\./,''); } catch(_){ return u; } };

async function appRunning(name) {
  try { return (await osa(`tell application "System Events" to (name of processes) contains "${esc(name)}"`)) === 'true'; }
  catch(_) { return false; }
}
async function closeTabs(needle) {
  const script = `
  tell application "Google Chrome"
    set n to 0
    repeat with w in windows
      set toClose to {}
      repeat with t in tabs of w
        if (URL of t contains "${esc(needle)}") then set end of toClose to t
      end repeat
      repeat with t in toClose
        close t
        set n to n + 1
      end repeat
    end repeat
    return n
  end tell`;
  try { return parseInt(await osa(script)) || 0; } catch(_) { return 0; }
}

async function openOrSwitchTab(url, needle) {
  const chrome = `
  tell application "Google Chrome"
    if it is running then
      activate
      set found to false
      repeat with w in windows
        set i to 0
        repeat with t in tabs of w
          set i to i + 1
          if (URL of t contains "${esc(needle)}") then
            set active tab index of w to i
            set index of w to 1
            set found to true
            exit repeat
          end if
        end repeat
        if found then exit repeat
      end repeat
      if not found then open location "${esc(url)}"
      return "ok"
    else
      return "no"
    end if
  end tell`;
  try { if ((await osa(chrome)) === 'ok') return; } catch(_) {}
  await openURL(url);
}

// ---- projects ----
function listProjects() {
  try { return fs.readdirSync(PROJECTS, { withFileTypes:true }).filter(d=>d.isDirectory()).map(d=>d.name); }
  catch(_) { return []; }
}
function resolveProject(name) {
  const needle = name.toLowerCase().replace(/[^a-z0-9]/g,'');
  const dirs = listProjects();
  let hit = dirs.find(d => d.toLowerCase().replace(/[^a-z0-9]/g,'') === needle);
  if (!hit) hit = dirs.find(d => { const n=d.toLowerCase().replace(/[^a-z0-9]/g,''); return n.includes(needle) || needle.includes(n); });
  return hit ? { name: hit, dir: path.join(PROJECTS, hit) } : null;
}

// ---- claude brain ----
function persona() {
  let p;
  try { p = fs.readFileSync(path.join(DIR,'jarvis-persona.md'),'utf8'); }
  catch(_) { p = "You are JARVIS, {{USER}}'s witty British AI assistant. Reply in 1-3 short spoken sentences, no markdown."; }
  return p.replace(/\{\{USER\}\}/g, NAME);   // {{USER}} → your name (from .env)
}
// Use the free Claude CLI when there's no JARVIS OpenAI key OR we've hit today's budget.
function useCLI(){ return !brain.hasKey() || brain.overBudget(); }
function cliComplete(sys, user){
  return run(CLAUDE, ['-p', user, '--append-system-prompt', sys, '--model','haiku','--output-format','text',
    '--disallowedTools','Bash','Edit','Write','Read','Grep','Glob'],
    { timeout: 120000, stdio:['ignore','pipe','pipe'] }).then(s => s.trim());
}

async function claudeChat(text) {
  const longMem = readMem();
  const sys = `${persona()}${longMem ? '\n\nWhat you remember about you:\n'+longMem : ''}`;
  if (useCLI()) {
    const convo = history.slice(-6).map(h => `User: ${h.u}\nJARVIS: ${h.j}`).join('\n');
    return (await cliComplete(sys, `${convo ? convo+'\n' : ''}User: ${text}\nReply as JARVIS in 1-2 short spoken sentences:`).catch(()=>'')) || "I'm here.";
  }
  const msgs = [{ role:'system', content: sys }];
  history.slice(-6).forEach(h => { msgs.push({ role:'user', content:h.u }); msgs.push({ role:'assistant', content:h.j }); });
  msgs.push({ role:'user', content: text });
  try { const r = await brain.call(brain.modelFor('chat'), msgs, { maxTokens:160, temperature:0.8 });
        return r.text || "I'm here."; }
  catch(e){ return "My brain hiccuped — say that again?"; }
}

// Coding is HANDED OFF to an interactive Claude session — you drive the code there.
function claudeCode(task, proj) {
  const dir = proj ? proj.dir : PROJECTS;
  const shDir = dir.replace(/'/g, `'\\''`);
  const shReq = (task || '').replace(/'/g, `'\\''`);
  const shell = `cd '${shDir}' && claude '${shReq}'`;
  const asStr = shell.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return osa(`tell application "Terminal"\nactivate\ndo script "${asStr}"\nend tell`)
    .then(() => `Opening Claude in ${proj ? proj.name : 'your projects'} with that request — the code's yours to drive.`)
    .catch(() => `I couldn't launch a terminal for Claude. Open it in ${proj ? proj.name : 'the project'} yourself.`);
}

// ---- email agent (draft-only Gmail replies in your voice) ----  MY_EMAIL comes from .env (top of file)
const EMAIL_DIR    = path.join(PROJECTS, 'email-agent');
const EMAIL_PY     = path.join(EMAIL_DIR, 'venv', 'bin', 'python');
const EMAIL_SCRIPT = path.join(EMAIL_DIR, 'email_agent.py');

// arg format from the planner: "to=<addr>|subject=<subj>|info=<what to say>|fetch=<yes/no>"
function parseEmailSpec(arg){
  const spec = {};
  if (arg.includes('=')) {
    for (const part of arg.split('|')) {
      const i = part.indexOf('=');
      if (i > 0) spec[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
    }
  } else {
    spec.info = arg;            // bare string → treat as the brief
  }
  return spec;
}

// Draft a Gmail reply via the Python email agent. Never sends — creates a draft.
async function draftEmail(arg){
  if (!fs.existsSync(EMAIL_PY))
    return "The email agent isn't set up yet — its virtualenv is missing in ~/projects/email-agent.";
  const spec = parseEmailSpec(arg || '');
  const to = (spec.to || MY_EMAIL).trim();               // default recipient = your own inbox
  const info = (spec.info || '').trim();
  if (!info) return "I need a line on what to say before I can draft that email.";
  const subject = (spec.subject || 'Re:').trim();
  const cliArgs = [EMAIL_SCRIPT, '--json', '--to', to, '--from', MY_EMAIL,
                   '--subject', subject, '--info', info];
  if (spec.fetch && /^(y|yes|true|1)/i.test(spec.fetch)) cliArgs.push('--fetch');

  try {
    const out = await run(EMAIL_PY, cliArgs, { cwd: EMAIL_DIR, timeout: 120000 });
    const line = out.split('\n').filter(Boolean).pop() || '{}';
    const r = JSON.parse(line);
    if (!r.ok) return `The email drafter hit a snag: ${r.error}`;
    return `Draft's in your Gmail — to ${to}, subject "${subject}". Have a look and send it when you're happy.`;
  } catch (e) {
    const msg = (e.stderr || e.message || '').toString();
    if (/access_denied|credentials\.json|token|invalid_grant|oauth/i.test(msg))
      return "I couldn't reach your Gmail — the Google sign-in still needs finishing. Approve the email agent once, then I've got it.";
    return `The email drafter failed: ${msg.slice(0, 120)}`;
  }
}

// ================= AGENT: plan → act → observe → summarise =================
const MEMFILE = path.join(DIR, 'MEMORY.md');
const TOOL    = path.join(DIR, 'tools', 'jarvis');

function trace(mode, input, output, ms, extra) {
  try { fs.appendFileSync(path.join(DIR, 'traces.jsonl'),
    JSON.stringify({ ts:new Date().toISOString(), mode, ms, input, output, extra:extra||null }) + '\n'); } catch(_) {}
}
function readMem(){ try { return fs.readFileSync(MEMFILE,'utf8'); } catch(_) { return ''; } }
function parsePlan(out){
  let s = (out||'').trim().replace(/^```(json)?/i,'').replace(/```$/,'').trim();
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a>=0 && b>a) s = s.slice(a, b+1);
  try { const p = JSON.parse(s); if (!Array.isArray(p.actions)) p.actions=[]; return p; }
  catch(_) { return { say: (out||'').trim(), actions: [] }; }
}

// ---- FinPilot (read-only finance via x-api-key on the deployed API) ----  FINPILOT_HOST from .env (top of file)
function finpilotKey(){
  if (process.env.FINPILOT_API_KEY) return process.env.FINPILOT_API_KEY;
  try { const t = fs.readFileSync(path.join(DIR, '.env'), 'utf8');
        const m = t.match(/FINPILOT_API_KEY\s*=\s*["']?([^"'\s]+)/); return m ? m[1] : null; } catch(_){ return null; }
}
function finpilotGet(pathname){
  return new Promise(res => {
    const key = finpilotKey();
    if (!key) return res({ error: 'no FINPILOT_API_KEY in ~/projects/jarvis/.env' });
    https.get({ host: FINPILOT_HOST, path: pathname, headers: { 'x-api-key': key } }, r => {
      let d=''; r.on('data',c=>d+=c); r.on('end',()=>{
        if (r.statusCode >= 400) return res({ error: `HTTP ${r.statusCode} (key mismatch? check Vercel env + redeploy)` });
        try { res(JSON.parse(d)); } catch(e){ res({ error: 'bad json' }); }
      });
    }).on('error', e => res({ error: e.message }));
  });
}
// arg = a hint about what she asked; we fetch the relevant read endpoints and let the summariser interpret.
async function financeQuery(arg){
  const a = (arg||'').toLowerCase();
  const eps = [];
  if (/spend|spent|expense|paid|bought|cost|income|month|this month|recent/.test(a)) eps.push('/api/transactions/summary/by-month');
  if (/categor|breakdown|where|what on/.test(a)) eps.push('/api/transactions/summary/by-category');
  if (/transaction|last few|history/.test(a)) eps.push('/api/transactions');
  if (/balance|account|net ?worth|bank|cash|how much|overall/.test(a)) eps.push('/api/accounts');
  if (/goal/.test(a)) eps.push('/api/goals');
  if (/loan|emi/.test(a)) eps.push('/api/loans');
  if (/invest/.test(a)) eps.push('/api/investments');
  if (/credit|card/.test(a)) eps.push('/api/credit');
  if (/insurance/.test(a)) eps.push('/api/insurance');
  if (eps.length === 0) eps.push('/api/transactions/summary/by-month', '/api/accounts');
  const out = {};
  for (const ep of eps) out[ep] = await finpilotGet(ep);
  let s = JSON.stringify(out);
  if (s.length > 3500) s = s.slice(0, 3500) + '…';
  return `FinPilot data (amounts are in paise; 100 paise = 1 rupee): ${s}`;
}

// one structured tool-call, executed through a SAFE typed handler (no raw agent shell)
async function executeAction(a){
  const arg = (a && a.arg || '').trim();
  try {
    if (a.tool==='device') { const r = await runCommand(arg); return r || `(no built-in action for "${arg}")`; }
    if (a.tool==='code')   { return activeProject ? await claudeCode(arg, activeProject) : 'No active project — open one first.'; }
    if (a.tool==='remember') return await run(TOOL, ['remember', arg]);
    if (a.tool==='recall')   return await run(TOOL, ['recall']);
    if (a.tool==='notes')    return await run(TOOL, ['notes', arg]);
    if (a.tool==='email')    return await draftEmail(arg);
    if (a.tool==='finance')  return await financeQuery(arg);
  } catch(e){ return `(${a.tool} failed: ${(e.message||'').slice(0,90)})`; }
  return '';
}

// recent conversation, so the agent keeps context across turns
function recentConvo(n = 8){
  return history.slice(-n).map(h => `User: ${h.u}\nJARVIS: ${h.j}`).join('\n');
}

// #1 tool-calling + #5 structured output: model emits JSON intents
async function planTurn(text){
  const sys =
`You convert your request into a JSON plan for the JARVIS assistant. Output ONLY one minified JSON object and nothing else — no prose, no code fences.
Schema: {"say":"<short spoken reply>","actions":[{"tool":"device|code|remember|recall|notes|email|finance","arg":"<string>"}]}
Tools:
- device: ONE Mac command — open <app/site>, switch tab, spotify play/pause/next/previous, "message <name> <text>", "search <q>", "play <q>".
- code: a coding instruction for the active project (only if one is active).
- remember: save a durable fact about you.
- notes: search her Obsidian vault + projects (arg = query).
- recall: read saved memory (arg "").
- email: draft a Gmail REPLY in your voice (DRAFT ONLY — never sends). Use whenever she asks to reply to / write / draft an email, especially job-application ones. arg format: "to=<recipient email, omit for her own inbox>|subject=<subject>|info=<what to say>|fetch=<yes to pull the original email for context>".
- finance: read your money from FinPilot (balances, spending, transactions, goals, loans, credit, investments, insurance). Use whenever she asks about her balance, spending, expenses, net worth, or any FinPilot data. arg = a short description of what she wants (e.g. "balance", "spending this month", "loans").
Never deploy/push/commit. If it is just conversation, use actions:[].
IMPORTANT: if you state a fact/preference OR logs something about her day (what she ate, a workout, a plan), you SHOULD include a remember action to save it. If the answer to her question is already in the recent conversation below, ANSWER FROM IT (actions can be empty) — do NOT look it up. Only use notes/recall for saved notes or earlier sessions not present in this conversation.
Active project: ${activeProject ? activeProject.name : 'none'}.
Recent conversation:
${recentConvo() || '(none)'}
Memory:
${readMem() || '(none)'}

Examples:
User: remember I prefer TypeScript over JavaScript
{"say":"Locked in.","actions":[{"tool":"remember","arg":"User prefers TypeScript over JavaScript"}]}
User: open spotify and play some lofi
{"say":"On it.","actions":[{"tool":"device","arg":"open spotify"},{"tool":"device","arg":"play lofi beats on spotify"}]}
User: what does my JARVIS note say about the backlog
{"say":"Checking your notes.","actions":[{"tool":"notes","arg":"JARVIS backlog"}]}
User: draft a reply to the recruiter at hire@acme.com accepting the interview, I'm free Thursday 2pm
{"say":"Drafting that now.","actions":[{"tool":"email","arg":"to=hire@acme.com|subject=Re: Interview|info=Accept the interview and confirm Thursday 2pm works|fetch=yes"}]}
User: write a quick email thanking them for the call and reiterating my interest
{"say":"On it.","actions":[{"tool":"email","arg":"subject=Thanks for the call|info=Thank them for the call and reiterate my strong interest in the role"}]}
User: how are you doing
{"say":"Peak performance and mildly bored, so this is the highlight of my day.","actions":[]}`;
  if (useCLI()) return parsePlan(await cliComplete(sys, `User: ${text}`).catch(()=>'{}'));
  const r = await brain.call(brain.modelFor('planner'),
      [{ role:'system', content: sys }, { role:'user', content: `User: ${text}` }],
      { maxTokens: 220, json: true, temperature: 0 });
  return parsePlan(r.text);
}

// #2 observe step: fold results back into a spoken reply
async function summariseTurn(text, obs){
  const sys = `${persona()}
Recent conversation (for context — use it to answer follow-ups):
${recentConvo() || '(none)'}
You attempted actions for the user. Here are the ACTUAL results — report them truthfully:
${obs}
CRITICAL HONESTY RULE: only claim something was done if the result confirms it. If a result says "(no built-in action ...)", "failed", "error", "BLOCKED", "closed 0", or is empty, then it did NOT work — tell you plainly that you couldn't do it (and, if obvious, why), do NOT pretend it succeeded. Never fabricate success.
When it did work, answer from the data in 1-2 short spoken sentences, JARVIS's voice, no mention of tools or that you are an AI.`;
  if (useCLI()) return (await cliComplete(sys, `User asked: ${text}`).catch(()=>'')).trim();
  const r = await brain.call(brain.modelFor('summarizer'),
      [{ role:'system', content: sys }, { role:'user', content: `User asked: ${text}` }],
      { maxTokens: 160, temperature: 0.5 });
  return r.text.trim();
}

async function runAgent(text){
  const t0 = Date.now();
  const before = brain.stats();
  let spoken = '', plan = null;
  try {
    plan = await planTurn(text);
    const acts = (plan.actions||[]).slice(0, 4);
    if (acts.length === 0) {
      spoken = await claudeChat(text);          // persona-rich conversation (JARVIS voice)
    } else {
      const obs = [];
      for (const a of acts) obs.push(`${a.tool}(${a.arg||''}) → ${await executeAction(a)}`);
      spoken = await summariseTurn(text, obs.join('\n')) || plan.say || 'Done.';
    }
  } catch(e){ spoken = "My planner tripped — say that once more?"; }
  const meter = meterFor(before, plan);
  trace('agent', text, spoken, Date.now()-t0, { plan, ...meter });
  return { spoken, ...meter };
}

// #1 alert on wasteful token calls + budget switchover
function meterFor(before, plan){
  const now = brain.stats();
  const turnTokens = (now.in + now.out) - (before.in + before.out);
  const c = brain.cfg();
  let alert = null;
  if (brain.overBudget()) {
    const which = brain.overCost() ? `$${brain.budgetUSD()}/${brain.usdDays()}-day` : `${brain.budgetTokens()}-token/${brain.budgetDays()}-day`;
    alert = `Hit the ${which} cap — switched to the free Claude CLI. Slower, nothing more billed.`;
  }
  else if (turnTokens > (c.heavyTurnTokens || 4000)) alert = `Heavy turn — ${turnTokens} tokens.`;
  else if (plan && (plan.actions||[]).length === 1 && plan.actions[0].tool === 'device')
    alert = `A reflex went through the model — that could be a free command. Consider adding the phrasing to /cmd.`;
  return { tokens: { turn: turnTokens, session: now.in + now.out,
             window: brain.windowTokens(), budget: brain.budgetTokens() },
           costUSD: +now.cost.toFixed(4), onBudget: !brain.overBudget(), alert };
}

// spoken heads-up the first time we cross the budget each day
let budgetAnnounced = '';
function budgetPrefix(){
  const d = new Date().toISOString().slice(0, 10);
  if (brain.overBudget() && budgetAnnounced !== d) { budgetAnnounced = d;
    const why = brain.overCost() ? `the $${brain.budgetUSD()} spend limit` : `the ${brain.budgetTokens()}-token limit`;
    return `Quick heads up — I've hit ${why}, so I'm on the free Claude CLI now, a touch slower. `; }
  return '';
}

// ---- command router ----
const CODE_VERB = /^(add|create|fix|change|update|remove|delete|refactor|implement|build|write|rename|move|install|set up|setup|make|wire|hook up|replace|improve|style|adjust|tweak)\b/i;
const YES = /^(confirm|yes|yep|yeah|do it|go ahead|send it|ship it|please do|sure|affirmative)\b/i;
const NO  = /^(cancel|no|nope|stop|nevermind|never mind|abort|don'?t)\b/i;

async function runCommand(raw) {
  const text = (raw||'').trim();
  const t = text.toLowerCase();
  if (!t) return null;

  // ----- pending confirmation gate -----
  if (pending) {
    if (YES.test(t)) { const p = pending; pending = null; return execPending(p); }
    if (NO.test(t))  { pending = null; return "Cancelled. Nothing shipped."; }
    // otherwise fall through and process as a fresh command
    pending = null;
  }

  // ----- compound command ("open spotify AND play X") → let the agent split it -----
  const VERB = /\b(open|launch|play|search|google|pause|resume|next|previous|message|text|call|dim|brighten|brightness|mute|lock|set|turn|volume|screenshot|deploy|push|remember)\b/i;
  const clauses = t.split(/\s+(?:and then|and|then)\s+/i);
  if (clauses.length >= 2 && clauses.filter(c => VERB.test(c)).length >= 2) return null;   // → /agent planner

  // ----- system controls (free reflexes, 0 tokens) -----
  if (/^(mute|silence|shush)\b/.test(t)) { await osa('set volume with output muted'); return 'Muted.'; }
  if (/^unmute\b/.test(t)) { await osa('set volume without output muted'); return 'Sound back on.'; }
  let sv = t.match(/^set (?:the )?volume to (\d+)/); if (sv) return await setVolume(parseInt(sv[1]));
  if (/(volume up|louder|turn it up|crank it)/.test(t)) return await setVolume(await getVolume()+15);
  if (/(volume down|quieter|turn it down|lower the volume)/.test(t)) return await setVolume(await getVolume()-15);
  if (/(dim\b|darker|lower (the )?brightness|reduce (the )?brightness|brightness down|less light|dim the light|brightness off)/.test(t)) return await brightness('down');
  if (/(brighten|brighter|raise (the )?brightness|increase (the )?brightness|more light|brightness up|max brightness|full brightness|turn (up |the )?brightness|brightness on)/.test(t)) return await brightness('up');
  if (/\bdark mode\b/.test(t)) { await osa('tell application "System Events" to tell appearance preferences to set dark mode to true'); return 'Dark mode on.'; }
  if (/\blight mode\b/.test(t)) { await osa('tell application "System Events" to tell appearance preferences to set dark mode to false'); return 'Light mode on.'; }
  if (/(lock (the )?screen|lock it)/.test(t)) { await osa('tell application "System Events" to keystroke "q" using {control down, command down}'); return 'Screen locked.'; }
  if (/^(go to sleep|sleep the mac|sleep now)$/.test(t)) { await run('pmset', ['sleepnow']).catch(()=>{}); return 'Going dark. Night.'; }
  if (/(take a )?screenshot/.test(t)) { await run('screencapture', ['-x', `${HOME}/Desktop/jarvis-${Date.now()}.png`]).catch(()=>{}); return 'Screenshot saved to your Desktop.'; }

  // ----- Spotify / music control -----
  if (/^(pause|pause (music|song|it))$/.test(t)) { await spotify('pause'); return "Paused."; }
  if (/^(resume|play music|play it|unpause|continue)$/.test(t) || t==='play') { await spotify('play'); return "Back on."; }
  if (/^(next|next (song|track)|skip)$/.test(t)) { await spotify('next track'); return await nowPlaying("Next up"); }
  if (/^(previous|prev|back a track|last song)$/.test(t)) { await spotify('previous track'); return await nowPlaying("Rewinding to"); }
  if (/^(what('?s| is) (playing|this song)|now playing)$/.test(t)) return await nowPlaying("Currently");

  // ----- WhatsApp message -----
  let m = t.match(/^(?:whatsapp|message|msg|text)\s+(.+?)\s+(?:saying|that)?\s*[:,-]?\s*(.+)$/i)
       || t.match(/^send\s+(.+?)\s+to\s+(.+)$/i);
  if (m) {
    let who, body;
    if (/^send/i.test(t)) { body = m[1]; who = m[2]; } else { who = m[1]; body = m[2]; }
    const num = resolveContact(who);
    if (!num) return `I don't have a number for ${who}. Add them to contacts.json.`;
    await openURL(`whatsapp://send?phone=${num}&text=${encodeURIComponent(body)}`);
    setTimeout(() => osa('tell application "System Events" to keystroke return').catch(()=>{}), 2500);
    return `Messaging ${titp(who)}: "${body}". Sending now.`;
  }

  // ----- WhatsApp call (best-effort auto-click) -----
  m = t.match(/^(?:call|dial|ring)\s+(.+)$/i);
  if (m) {
    const who = m[1]; const num = resolveContact(who);
    if (!num) return `No number saved for ${who}. Add it to contacts.json.`;
    await openApp('WhatsApp'); await openURL(`whatsapp://send?phone=${num}`);
    setTimeout(() => osa(`tell application "System Events" to tell process "WhatsApp"
      try
        set b to (first button of window 1 whose help contains "call" or description contains "call")
        click b
      end try
    end tell`).catch(()=>{}), 3000);
    return `Calling ${titp(who)} on WhatsApp. If it doesn't ring in a moment, tap the call button.`;
  }

  // ----- open a project (sets the active repo) -----
  m = t.match(/^(?:open|load|switch to|work on)\s+(?:the\s+)?(.+?)\s+project$/i)
   || t.match(/^open project\s+(.+)$/i);
  if (m) {
    const proj = resolveProject(m[1]);
    if (!proj) return `I don't see a project like "${m[1]}" in ~/projects. You have: ${listProjects().join(', ')}.`;
    activeProject = proj;
    await openApp('Visual Studio Code'); await run('open', ['-a','Visual Studio Code', proj.dir]).catch(()=>{});
    return `${proj.name} is open and active. Tell me what to change, or say push or deploy.`;
  }

  // ----- deploy (confirm) -----
  if (/^(deploy|ship it|push to prod|go live|deploy to vercel)\b/.test(t)) {
    if (!activeProject) return "Which project? Say 'open the finpilot project' first.";
    pending = { kind:'deploy', dir:activeProject.dir, name:activeProject.name };
    return `Ready to deploy ${activeProject.name} to production on Vercel. Say confirm to launch, or cancel.`;
  }

  // ----- push / commit (confirm) -----
  m = t.match(/^(?:push|commit(?: and push)?|save to github|sync)\b(?:\s+(?:with message|saying|-m)?\s*(.+))?$/i);
  if (m && /^(push|commit|save to github|sync)/.test(t)) {
    if (!activeProject) return "No active project. Say 'open the WCAG project' first.";
    pending = { kind:'push', dir:activeProject.dir, name:activeProject.name, message: (m[1]||'').trim() || 'Update via JARVIS' };
    return `Ready to commit and push ${activeProject.name} to GitHub with message "${pending.message}". Say confirm, or cancel.`;
  }

  // ----- git status -----
  if (/^(status|git status|what('?s| is) changed)\b/.test(t) && activeProject) {
    const s = await run('git', ['-C', activeProject.dir, 'status', '--short']).catch(()=> '');
    return s ? `In ${activeProject.name}: ${s.split('\n').length} changed file(s).` : `${activeProject.name} is clean — nothing to commit.`;
  }

  // ----- agentic coding on the active project -----
  if (activeProject && CODE_VERB.test(t)) {
    return await claudeCode(text, activeProject);
  }

  // ----- play: YouTube only if asked, otherwise Spotify (actually plays the track) -----
  m = t.match(/^play\s+(.+?)\s+on\s+youtube$/i);
  if (m) { await openOrSwitchTab(`https://www.youtube.com/results?search_query=${encodeURIComponent(m[1])}`, 'youtube.com');
           return `Pulling up "${m[1]}" on YouTube.`; }
  m = t.match(/^play\s+(.+?)(?:\s+on\s+spotify)?$/i);
  if (m) return await playOnSpotify(m[1]);

  // ----- search -----
  m = t.match(/^(?:search|google|look up)\s+(.+)$/i);
  if (m) { await openURL(`https://www.google.com/search?q=${encodeURIComponent(m[1])}`); return `Searching for "${m[1]}".`; }

  // ----- close a tab / quit an app -----
  m = t.match(/^(?:close|quit|kill|exit|shut)\s+(?:down\s+)?(.+)$/i);
  if (m) {
    let target = m[1].toLowerCase().replace(/\b(the|this|that|a|an|app|application|window|on chrome|in chrome|please)\b/g,'').replace(/\btabs?\b/g,'').trim();
    if (!target || /^(current|it)$/.test(target)) {
      await osa('tell application "Google Chrome" to close active tab of front window').catch(()=>{});
      return 'Closed the current tab.';
    }
    // browser tab match first (site keyword or bare word)
    const needle = SITES[target] ? hostNeedle(SITES[target]) : target;
    const n = await closeTabs(needle);
    if (n > 0) return `Closed ${n === 1 ? 'the' : n} ${titp(target)} tab${n === 1 ? '' : 's'}.`;
    // else quit a native app — but ONLY if it's actually running (no false success)
    const appName = NATIVE_APPS[target] || titp(target);
    if (await appRunning(appName)) { await osa(`tell application "${esc(appName)}" to quit`).catch(()=>{}); return `Closed ${appName}.`; }
    return `I couldn't find an open ${target} tab or app — nothing to close.`;
  }

  // ----- open app / site -----
  m = t.match(/^(?:open|launch|start|go to|bring up)\s+(.+)$/i);
  if (m) {
    let target = m[1].replace(/\bapp\b/,'').replace(/\bthe\b/,'').trim();
    if (NATIVE_APPS[target]) { await openApp(NATIVE_APPS[target]); return `Opening ${titp(target)}.`; }
    if (SITES[target]) { await openOrSwitchTab(SITES[target], hostNeedle(SITES[target])); return `${titp(target)} — right this way.`; }
    if (/\./.test(target) && !/\s/.test(target)) {
      const url = /^https?:\/\//.test(target) ? target : 'https://'+target;
      await openOrSwitchTab(url, hostNeedle(url)); return `Opening ${target}.`;
    }
    try { await openApp(titp(target)); return `Launching ${titp(target)}.`; }
    catch(_) { return `I couldn't find an app or site called "${target}".`; }
  }

  return null; // not a system command → conversation
}

async function execPending(p) {
  if (p.kind === 'deploy') {
    try {
      const out = await run('vercel', ['--prod','--yes'], { cwd:p.dir, timeout: 600000 });
      const url = (out.match(/https?:\/\/\S+/g)||[]).pop();
      return url ? `${p.name} is live: ${url}` : `${p.name} deployed. Check the Vercel dashboard.`;
    } catch(e) { return `Deploy failed for ${p.name}: ${(e.stderr||e.message||'').slice(0,180)}. First deploy may need 'vercel link' once in the terminal.`; }
  }
  if (p.kind === 'push') {
    try {
      await run('git', ['-C', p.dir, 'add','-A']);
      try { await run('git', ['-C', p.dir, 'commit','-m', p.message]); }
      catch(e) { if (/nothing to commit/.test(e.stderr||e.message||'')) return `Nothing to commit in ${p.name} — already up to date.`; throw e; }
      await run('git', ['-C', p.dir, 'push']);
      return `Pushed ${p.name} to GitHub. "${p.message}" is up.`;
    } catch(e) { return `Push failed for ${p.name}: ${(e.stderr||e.message||'').slice(0,180)}`; }
  }
  return "Done.";
}

// ---- spotify ----
// ---- system control helpers ----
async function getVolume(){ const s = await osa('output volume of (get volume settings)').catch(()=> '50'); return parseInt(s) || 50; }
async function setVolume(v){ v = Math.max(0, Math.min(100, v)); await osa(`set volume output volume ${v}`); return `Volume ${v}.`; }
async function brightness(dir){ const code = dir==='up' ? 144 : 145;
  await osa(`tell application "System Events"\nrepeat 3 times\nkey code ${code}\nend repeat\nend tell`).catch(()=>{});
  return dir==='up' ? 'Brighter.' : 'Dimmed the lights.'; }

const spotify = cmd => osa(`tell application "Spotify" to ${cmd}`);
async function nowPlaying(prefix) {
  try {
    const s = await osa('tell application "Spotify" to (get name of current track) & " by " & (get artist of current track)');
    return `${prefix}: ${s}.`;
  } catch(_) { return "Spotify isn't playing anything right now."; }
}
async function playOnSpotify(q) {
  // configured → search the track and tell the desktop app to play it
  if (spotifyApi.configured()) {
    try {
      const tr = await spotifyApi.searchTrack(q);
      if (tr && tr.uri) {
        await osa(`tell application "Spotify"\nactivate\nplay track "${esc(tr.uri)}"\nend tell`);
        return `Playing ${tr.name}${tr.artist ? ' by ' + tr.artist : ''} on Spotify.`;
      }
      await openOrSwitchTab(`https://open.spotify.com/search/${encodeURIComponent(q)}`, 'open.spotify.com');
      return `I couldn't find "${q}" on Spotify — opened a search instead.`;
    } catch(e) {
      await openOrSwitchTab(`https://open.spotify.com/search/${encodeURIComponent(q)}`, 'open.spotify.com');
      return `Spotify search hiccuped — opened "${q}" for you.`;
    }
  }
  // not configured → open Spotify web search (reliable; no desktop-URI dependency)
  await openOrSwitchTab(`https://open.spotify.com/search/${encodeURIComponent(q)}`, 'open.spotify.com');
  return `Opened Spotify search for "${q}". Add Spotify API keys to jarvis/.env and I'll play tracks directly.`;
}

// ---- contacts ----
function resolveContact(who) {
  const key = who.trim().toLowerCase();
  if (CONTACTS[key]) return String(CONTACTS[key]).replace(/[^\d]/g,'');
  const d = who.replace(/[^\d]/g,'');
  return d.length >= 8 ? d : null;
}

// ---- weather ----
function getWeather() {
  return new Promise(res => {
    https.get('https://wttr.in/?format=%l|%C|%t|%f', r => {
      let d=''; r.on('data',c=>d+=c); r.on('end',()=>{ const p=d.split('|');
        p.length>=4 ? res({ city:p[0].trim(), cond:p[1].trim(), temp:p[2].replace(/[+°C]/g,'').trim(), feels:p[3].replace(/[+°C]/g,'').trim() }) : res(null); });
    }).on('error',()=>res(null));
  });
}
const partOfDay = () => { const h=new Date().getHours(); return h<12?'morning':h<17?'afternoon':'evening'; };

// ---- http ----
const json = (res, obj) => { res.writeHead(200,{'Content-Type':'application/json'}); res.end(JSON.stringify(obj)); };
const body = req => new Promise(r=>{ let b=''; req.on('data',c=>b+=c); req.on('end',()=>{ try{r(JSON.parse(b||'{}'));}catch(_){r({});} }); });

const server = http.createServer(async (req, res) => {
  if (req.method==='POST' && req.url==='/cmd') {
    const { text } = await body(req);
    let spoken=null; try { spoken = await runCommand(text); } catch(e){ spoken = 'That command threw an error on my end.'; }
    return json(res, { spoken, handled: spoken!==null, pending: !!pending, project: activeProject?.name||null });
  }
  if (req.method==='POST' && req.url==='/chat') {
    const { text } = await body(req);
    const before = brain.stats();
    const spoken = await claudeChat(text);
    history.push({ u:text, j:spoken }); if (history.length>20) history.shift();
    return json(res, { spoken, ...meterFor(before, null) });
  }
  if (req.method==='POST' && req.url==='/agent') {
    const { text } = await body(req);
    const out = await runAgent(text);
    out.spoken = budgetPrefix() + out.spoken;
    history.push({ u:text, j:out.spoken }); if (history.length>20) history.shift();
    return json(res, out);
  }
  if (req.url==='/stats') return json(res, { ...brain.stats(), models: brain.cfg(), hasKey: brain.hasKey(),
    tokenCap:`${brain.windowTokens()}/${brain.budgetTokens()} in ${brain.budgetDays()}d`,
    usdCap:`$${brain.usdCost().toFixed(4)}/$${brain.budgetUSD()} in ${brain.usdDays()}d`,
    overBudget:brain.overBudget(), overTokens:brain.overTokens(), overCost:brain.overCost(),
    finpilotKey: !!finpilotKey() });
  if (req.url==='/' || req.url.startsWith('/?')) {
    const wx = await getWeather() || { city:'your area', cond:'clear', temp:'—', feels:'—' };
    let html = fs.readFileSync(path.join(DIR,'jarvis-os.template.html'),'utf8');
    html = html.replace('__CITY__',wx.city).replace('__COND__',wx.cond)
               .replace('__TEMP__',wx.temp).replace('__FEELS__',wx.feels).replace('__PART__',partOfDay())
               .replace('__NAME__', NAME);
    res.writeHead(200,{'Content-Type':'text/html'}); return res.end(html);
  }
  res.writeHead(404); res.end('not found');
});
server.listen(PORT, () => {
  const c = brain.cfg();
  console.log(`JARVIS bridge v0.6 online → http://localhost:${PORT}`);
  console.log(`  brain: OpenAI (key ${brain.hasKey()?'found ✓':'MISSING ✗'}) · chat=${c.chat} planner=${c.planner} summarizer=${c.summarizer} · coding→Claude CLI`);
});
