/* EvoTranslator edge worker. Static files come from ./www (ASSETS); only /api/* runs this code.
   POST /api/translate  {text, from, to}  ->  { text, from, to, same? }
   POST /api/define     {word, from, to}  ->  { word, pos, translations[], forms[], related[], examples[], from, to }
   POST /api/ping       {}                ->  { ok: true, open }   (checks the access key)
   Private mode: once the Cloudflare secret ACCESS_KEY is set, every call needs the header x-evo-key to equal it.
   While ACCESS_KEY is NOT set the API is open (handy for testing), so set it before sharing the link.
   Everything runs on Cloudflare Workers AI (binding "AI"), so there are no provider API keys. */

const LANGS = {
  id: 'Indonesian', en: 'English', jv: 'Javanese', su: 'Sundanese', zh: 'Chinese', ja: 'Japanese', ko: 'Korean',
  ar: 'Arabic', es: 'Spanish', fr: 'French', de: 'German', pt: 'Portuguese', ru: 'Russian', it: 'Italian',
  nl: 'Dutch', tr: 'Turkish', hi: 'Hindi', th: 'Thai', vi: 'Vietnamese', ms: 'Malay'
};
const MT_MODEL = '@cf/meta/m2m100-1.2b';
const FAST = '@cf/meta/llama-3.1-8b-instruct-fast', BIG = '@cf/meta/llama-3.3-70b-instruct-fp8-fast', TINY = '@cf/meta/llama-3.2-3b-instruct';
const DEFINE_MODELS = [FAST, BIG];   /* fast first, the big model only when the fast one fails or returns broken JSON */
const MAX_TEXT = 3000, MAX_WORD = 60, CHUNK = 350;

const J = (o, s = 200, h = {}) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...h } });

/* ---------- language detection (script + stop words; LLM only when the guess is weak) ---------- */
const SCRIPTS = [[/[\u3040-\u30ff]/, 'ja'], [/[\uac00-\ud7af]/, 'ko'], [/[\u4e00-\u9fff]/, 'zh'], [/[\u0600-\u06ff]/, 'ar'],
  [/[\u0400-\u04ff]/, 'ru'], [/[\u0e00-\u0e7f]/, 'th'], [/[\u0900-\u097f]/, 'hi']];
const STOP = {
  id: 'yang dan di ke dari ini itu dengan untuk tidak saya kamu aku dia kami kita mereka adalah akan sudah belum bisa ada pada juga atau tapi karena apa siapa bagaimana kenapa mau makan minum rumah sangat lebih sama oleh saja lagi dong deh nih banget gak nggak ga',
  en: 'the and of to in is are was were be been that this with for not you your he she we they it on at by from as have has had will would can could do does did what who how why or but if so very more my his her our their there here an a i me',
  es: 'el la los las de que y en un una es por con para no se lo como más pero su al del está son yo tú usted nosotros porque muy',
  fr: 'le la les de des du et en un une est que qui pour pas dans sur avec ce il elle nous vous ils je tu ne mais très au aux',
  de: 'der die das und ist nicht ein eine zu den dem mit auf für von ich du er sie wir ihr es sich auch aber sehr wie',
  pt: 'o a os as de que e em um uma é por com para não se como mais mas seu ao do da está são eu você nós muito',
  it: 'il lo la i gli le di che e in un una è per con non si come più ma suo al del sono io tu noi molto',
  nl: 'de het een en van is dat niet te in op voor met zijn ik je we ze maar ook heel hoe wat',
  tr: 'bir bu ve için ile değil çok ben sen biz ama da de ne nasıl',
  vi: 'và của là có không một những được trong cho tôi bạn chúng này'
};
const STOPSETS = Object.fromEntries(Object.entries(STOP).map(([k, v]) => [k, new Set(v.split(' '))]));
function guessLang(text) {
  for (const [re, code] of SCRIPTS) if (re.test(text)) return { code, sure: true };
  const toks = text.toLowerCase().match(/[\p{L}']+/gu) || [];
  const score = {};
  for (const t of toks) for (const k in STOPSETS) if (STOPSETS[k].has(t)) score[k] = (score[k] || 0) + 1;
  const top = Object.entries(score).sort((a, b) => b[1] - a[1]);
  if (!top.length) return { code: null, sure: false };
  const [code, n] = top[0];
  return { code, sure: n >= 2 && (!top[1] || n > top[1][1]) };
}
async function detect(env, text) {
  const g = guessLang(text);
  if (g.sure) return g.code;
  try {
    const r = await env.AI.run(TINY, {
      messages: [{ role: 'system', content: 'Reply with only the ISO 639-1 code of the language of the text. Choose from: ' + Object.keys(LANGS).join(', ') + '.' }, { role: 'user', content: text.slice(0, 200) }],
      max_tokens: 5, temperature: 0
    });
    const c = String(r.response || '').trim().toLowerCase().match(/[a-z]{2}/);
    if (c && LANGS[c[0]]) return c[0];
  } catch (e) { /* fall through */ }
  return g.code || 'en';
}

/* ---------- translation ---------- */
function chunkPara(para) {
  const out = [];
  let cur = '';
  for (const s of para.split(/(?<=[.!?。！？؟])\s+/)) {
    if (cur && (cur + ' ' + s).length > CHUNK) { out.push(cur); cur = s; } else cur = cur ? cur + ' ' + s : s;
    while (cur.length > CHUNK * 2) { out.push(cur.slice(0, CHUNK * 2)); cur = cur.slice(CHUNK * 2); }
  }
  if (cur) out.push(cur);
  return out;
}
async function mt(env, text, from, to) {
  try {
    const r = await env.AI.run(MT_MODEL, { text, source_lang: from, target_lang: to });
    const t = r && (r.translated_text || r.response);
    if (t) return String(t).trim();
  } catch (e) { /* use the LLM fallback below */ }
  const r = await env.AI.run(FAST, {
    messages: [{ role: 'system', content: `Translate from ${LANGS[from]} to ${LANGS[to]}. Output only the translation, nothing else.` }, { role: 'user', content: text }],
    max_tokens: 600, temperature: 0.1
  });
  return String(r.response || '').trim();
}
async function translate(env, text, from, to) {
  const paras = text.split('\n').map(p => p.trim() ? chunkPara(p.trim()) : []);
  const jobs = paras.flat(), res = new Array(jobs.length);
  let i = 0;
  const run = async () => { while (i < jobs.length) { const k = i++; res[k] = await mt(env, jobs[k], from, to); } };
  await Promise.all([run(), run(), run(), run()]);
  let k = 0;
  return paras.map(p => p.map(() => res[k++]).join(' ')).join('\n').trim();
}

/* ---------- dictionary entry (word / short phrase), in two small parallel calls ---------- */
const arr = (v, n, f = x => String(x || '').trim()) => (Array.isArray(v) ? v : []).map(f).filter(Boolean).slice(0, n);
function parseJSON(s) {
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('no json');
  return JSON.parse(s.slice(a, b + 1));
}
async function define(env, word, from, to, auto, part) {
  const sys = 'You are a precise bilingual dictionary. Reply with ONLY one valid JSON object, no markdown, no commentary.';
  const head = `Entry: "${word}"\nSource language: ${auto ? 'unknown, detect it' : LANGS[from]}\nTarget language: ${LANGS[to]}\n`;
  const user = part === 'examples'
    ? head + 'Return {"examples":[{"src":"...","tgt":"..."}]}: exactly 3 short natural sentences (max 10 words each) in the source language that use the entry, ideally in different forms, each with an accurate translation in the target language.'
    : head + `Return {"detected":"ISO 639-1 code of the entry's language","pos":"part of speech in Indonesian (kata kerja, kata benda, kata sifat, frasa, ...)","translations":["up to 4 target-language translations, most common first"],"forms":[{"label":"form name in Indonesian","value":"the form"}],"related":["up to 4 source-language synonyms"]}.
"forms": for a verb, its inflections in the source language (English: base, 3rd person singular, past, past participle, -ing; Indonesian: root plus common me-, di-, ber-, ter-, -kan, -i, pe-an forms; other languages: main conjugations). Noun: plural or derived forms. Adjective: comparative, superlative or derived forms. Otherwise []. At most 8.`;
  let lastErr;
  for (const model of DEFINE_MODELS) {
    try {
      const r = await env.AI.run(model, { messages: [{ role: 'system', content: sys }, { role: 'user', content: user }], max_tokens: part === 'examples' ? 320 : 400, temperature: 0.1 });
      const d = parseJSON(String(r.response || ''));
      if (part === 'examples') {
        const examples = arr(d.examples, 3, e => e && e.src && e.tgt ? { src: String(e.src).trim().slice(0, 240), tgt: String(e.tgt).trim().slice(0, 240) } : null);
        if (!examples.length) throw new Error('empty');
        return { word, part, examples };
      }
      const out = {
        word, part, from: auto ? (LANGS[d.detected] ? d.detected : from) : from, to,
        pos: String(d.pos || '').trim().slice(0, 40),
        translations: arr(d.translations, 4),
        forms: arr(d.forms, 8, f => f && f.value ? { label: String(f.label || '').trim().slice(0, 40), value: String(f.value).trim().slice(0, 60) } : null),
        related: arr(d.related, 4)
      };
      if (!out.translations.length) throw new Error('empty');
      return out;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('define failed');
}

/* ---------- http ---------- */
async function cached(req, key, ctx, make, t0) {
  const cache = caches.default, ck = new Request('https://cache.evotranslator/' + key);
  try { const hit = await cache.match(ck); if (hit) return new Response(hit.body, { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-cache': 'hit', 'x-ms': String(Date.now() - t0) } }); } catch (e) { /* no cache here */ }
  const out = await make();
  const body = JSON.stringify(out);
  try { ctx.waitUntil(cache.put(ck, new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=2592000' } }))); } catch (e) { /* ignore */ }
  return new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-ms': String(Date.now() - t0) } });
}
async function sameKey(a, b) {
  const e = new TextEncoder(), [x, y] = await Promise.all([crypto.subtle.digest('SHA-256', e.encode(a)), crypto.subtle.digest('SHA-256', e.encode(b))]);
  const u = new Uint8Array(x), v = new Uint8Array(y);
  let d = 0; for (let i = 0; i < 32; i++) d |= u[i] ^ v[i];
  return d === 0;
}
async function api(req, env, ctx, path) {
  const t0 = Date.now();
  if (req.method !== 'POST') return J({ error: 'method' }, 405);
  const origin = req.headers.get('origin');
  if (origin && new URL(origin).host !== new URL(req.url).host) return J({ error: 'origin' }, 403);
  if (env.ACCESS_KEY && !await sameKey(req.headers.get('x-evo-key') || '', String(env.ACCESS_KEY))) return J({ error: 'auth' }, 401);
  if (path === '/api/ping') return J({ ok: true, open: !env.ACCESS_KEY });
  if (!env.AI) return J({ error: 'not_configured' }, 503);
  let b;
  try { b = await req.json(); } catch (e) { return J({ error: 'json' }, 400); }
  const auto = !b.from || b.from === 'auto';
  const to = String(b.to || '');
  if (!LANGS[to] || (!auto && !LANGS[b.from])) return J({ error: 'lang' }, 400);
  try {
    if (path === '/api/translate') {
      const text = String(b.text || '').replace(/\r/g, '').trim();
      if (!text) return J({ error: 'empty' }, 400);
      if (text.length > MAX_TEXT) return J({ error: 'too_long', max: MAX_TEXT }, 413);
      const from = auto ? await detect(env, text) : b.from;
      if (from === to) return J({ text, from, to, same: true });
      return cached(req, `t/${from}/${to}/${text.toLowerCase()}`, ctx, async () => ({ text: await translate(env, text, from, to), from, to }), t0);
    }
    if (path === '/api/define') {
      const word = String(b.word || '').replace(/\s+/g, ' ').trim();
      if (!word) return J({ error: 'empty' }, 400);
      if (word.length > MAX_WORD) return J({ error: 'too_long', max: MAX_WORD }, 413);
      const from = auto ? null : b.from;
      if (from && from === to) return J({ word, from, to, same: true, translations: [word], forms: [], related: [], examples: [] });
      const part = b.part === 'examples' ? 'examples' : 'main';
      return cached(req, `d2/${part}/${from || 'auto'}/${to}/${word.toLowerCase()}`, ctx, () => define(env, word, from || 'en', to, auto, part), t0);
    }
  } catch (e) {
    return J({ error: 'upstream' }, 502);
  }
  return J({ error: 'not_found' }, 404);
}

export default {
  async fetch(req, env, ctx) {
    const p = new URL(req.url).pathname;
    if (p.startsWith('/api/')) return api(req, env, ctx, p);
    return env.ASSETS.fetch(req);
  }
};
export { guessLang, chunkPara };
