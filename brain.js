// JARVIS brain — OpenAI layer with model routing + token accounting + waste alerts.
// Reads OPENAI_API_KEY at runtime (env, or from ~/projects/llm_engineering/.env).
const fs = require('fs'), https = require('https'), path = require('path'), os = require('os');
const HOME = os.homedir();
const CFG_PATH = path.join(__dirname, 'models.config.json');

// $ per 1M tokens (input, output)
const PRICE = {
  'gpt-4o-mini': { in: 0.15, out: 0.60 },
  'gpt-4o':      { in: 2.50, out: 10.0 },
};

let stats = { calls: 0, in: 0, out: 0, cost: 0 };   // session-cumulative

function cfg(){ try { return JSON.parse(fs.readFileSync(CFG_PATH, 'utf8')); } catch(_) { return {}; } }
function modelFor(role){ return cfg()[role] || 'gpt-4o-mini'; }

// Key comes ONLY from JARVIS's own .env (or the process env) — never another project.
function apiKey(){
  if (process.env.OPENAI_API_KEY) return process.env.OPENAI_API_KEY;
  try {
    const t = fs.readFileSync(path.join(__dirname, '.env'), 'utf8');
    const m = t.match(/OPENAI_API_KEY\s*=\s*["']?([^"'\s]+)/);
    return m ? m[1] : null;
  } catch(_) { return null; }
}
const hasKey = () => !!apiKey();

// ---- token budget over a rolling window (persisted per-day) ----
const SPEND = path.join(__dirname, 'spend.json');
const today = () => new Date().toISOString().slice(0, 10);
function loadSpend(){ try { return JSON.parse(fs.readFileSync(SPEND, 'utf8')); } catch(_) { return {}; } }
function addSpend(tokens, cost){
  const o = loadSpend(), d = today();
  o[d] = o[d] || { tokens: 0, cost: 0 };
  o[d].tokens += tokens; o[d].cost += cost;
  const cutoff = Date.now() - 30 * 864e5;                 // prune >30 days old
  for (const k of Object.keys(o)) if (new Date(k).getTime() < cutoff) delete o[k];
  try { fs.writeFileSync(SPEND, JSON.stringify(o)); } catch(_) {}
}
function windowDates(days){ const a = []; for (let i = 0; i < days; i++){ const dt = new Date(); dt.setDate(dt.getDate() - i); a.push(dt.toISOString().slice(0, 10)); } return a; }
function windowSum(days, field){ const o = loadSpend(); return windowDates(days).reduce((s, d) => s + ((o[d] && o[d][field]) || 0), 0); }
const budgetTokens = () => cfg().budgetTokens   || 50000;
const budgetDays   = () => cfg().budgetDays     || 2;
const budgetUSD    = () => cfg().budgetUSD       || 1;
const usdDays      = () => cfg().budgetUSDDays   || 10;
const windowTokens = () => windowSum(budgetDays(), 'tokens');
const windowCost   = () => windowSum(budgetDays(), 'cost');
const usdCost      = () => windowSum(usdDays(),    'cost');   // $ over the 10-day window
const overTokens   = () => windowTokens() >= budgetTokens();
const overCost     = () => usdCost()      >= budgetUSD();
const overBudget   = () => overTokens() || overCost();        // whichever cap hits first

function account(model, u){
  stats.calls++; stats.in += u.prompt_tokens || 0; stats.out += u.completion_tokens || 0;
  const p = PRICE[model] || PRICE['gpt-4o-mini'];
  const c = ((u.prompt_tokens||0) * p.in + (u.completion_tokens||0) * p.out) / 1e6;
  stats.cost += c; addSpend((u.prompt_tokens||0) + (u.completion_tokens||0), c);   // track tokens+cost vs the window budget
}

// one chat completion. opts: {maxTokens, json, temperature}
function call(model, messages, opts = {}){
  const { maxTokens = 220, json = false, temperature = 0.7 } = opts;
  const payload = { model, messages, max_tokens: maxTokens, temperature };
  if (json) payload.response_format = { type: 'json_object' };
  const body = JSON.stringify(payload);
  return new Promise((res, rej) => {
    const k = apiKey();
    if (!k) return rej(new Error('no OPENAI_API_KEY'));
    const req = https.request({
      host: 'api.openai.com', path: '/v1/chat/completions', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${k}`, 'Content-Length': Buffer.byteLength(body) },
    }, r => {
      let d = ''; r.on('data', c => d += c); r.on('end', () => {
        try {
          const j = JSON.parse(d);
          if (j.error) return rej(new Error(j.error.message || 'openai error'));
          const u = j.usage || {}; account(model, u);
          res({ text: (j.choices?.[0]?.message?.content || '').trim(), usage: u, model });
        } catch(e){ rej(e); }
      });
    });
    req.on('error', rej); req.setTimeout(45000, () => req.destroy(new Error('openai timeout')));
    req.write(body); req.end();
  });
}

const snapshot = () => ({ ...stats });
module.exports = { call, modelFor, hasKey, stats: snapshot, cfg, PRICE,
  overBudget, overTokens, overCost, windowTokens, windowCost, usdCost,
  budgetTokens, budgetDays, budgetUSD, usdDays };
