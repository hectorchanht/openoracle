/* OpenOracle v0 — one read API over Dawn's canonical values.
 *   GET /api/value?id=<id>   exact id: a DawnSci value ("c") or an OpenVehicle reference ("dawn.canon.premise")
 *   GET /api/value?q=<text>  exact symbol (case-sensitive) or exact name, English or Chinese
 *   GET /api/values          every DawnSci value and refusal
 *   POST /mcp                the same two answers as MCP tools (functions/_mcp.js)
 * Rules:
 *  - Owns no value. Each request reads the owner: DawnSci for numbers, OpenVehicle for facts from Dawn canon.
 *    One question reads one owner, so a fault at one never stops the other.
 *  - No value leaves without its label and source; a source file that breaks that is not served (503).
 *  - Never picks for the caller. An inexact name returns candidates, without their values.
 *  - Every answer is logged as one `oracle_fill` event before it is sent, and says whether that worked
 *    (fill.logged). The log holds what was answered, never the text asked or who asked.
 */
export const SOURCE_URL = 'https://dawnsci.dawnstudio.app/values.json';
export const FACTS_URL = 'https://openvehicle.dawnstudio.app/refs.json';
export const FORMAT = 'openoracle.fill/v1';
const HOME = 'https://openoracle.dawnstudio.app/';
const attribution = (owner) => `${owner} via OpenOracle, Dawn Studio (${HOME})`;
const GRADE_A = 'Primary or definitional source';
const MAX_Q = 200;
const SOURCE_TTL = 60; // seconds the edge may reuse one read of the source
// The Dawn PostHog project: the public client key every Dawn page already carries (write-only).
const LOG_URL = 'https://us.i.posthog.com/batch/';
const LOG_KEY = 'phc_Dn2EebGR8eVrLKfQwArtfwxE4cUKQq2NPhwMRph4LqUf';
const LOG_TIMEOUT_MS = 1500;
const SOURCE_TIMEOUT_MS = 5000;

const text = (v) => typeof v === 'string' && v.trim() !== '';
const both = (v) => !!v && text(v.en) && text(v.zh);

/** Throws unless every value carries label + source and every refusal carries a reason and no value. */
export function checkSource(data) {
  if (data?.format !== 'dawnsci.values/v1' || !data.values?.length || !Array.isArray(data.refused)) throw new Error('source format is not dawnsci.values/v1');
  for (const v of data.values) {
    const good = text(v.id) && text(v.symbol) && both(v.quantity) && text(v.value) && Number.isFinite(v.num)
      && v.grade === 'A' && both(v.basis) && (v.computed === true || /^https:\/\//.test(v.source ?? ''))
      && (v.exact === true || (v.exact === false && both(v.uncertainty))) && text(v.checked) && text(v.page);
    if (!good) throw new Error(`source value "${v.id}" lacks its label or source`);
  }
  for (const r of data.refused) if (!text(r.id) || !both(r.quantity) || !both(r.why) || 'value' in r || 'num' in r) throw new Error(`source refusal "${r.id}" is malformed`);
  return data;
}

/** OpenVehicle ids start with "dawn."; DawnSci ids hold no dot. */
export const isFact = (id) => /^dawn\./.test(id ?? '');
const https = (v) => typeof v === 'string' && v.startsWith('https://');

/** Throws unless every OpenVehicle reference carries its truth label, its source and its citation link. */
export function checkFacts(data) {
  if (!Array.isArray(data?.refs) || !data.refs.length) throw new Error('OpenVehicle sent no references');
  for (const r of data.refs) {
    const good = isFact(r?.id) && r.label === 'canon' && both(r.title) && text(r.value) && text(r.valueLang) && https(r.source?.url) && text(r.source.section)
      && https(r.resolve) && text(r.taken) && (r.gloss === undefined || text(r.gloss?.en)) && (r.withdrawn === undefined || text(r.withdrawn));
    if (!good) throw new Error(`OpenVehicle reference "${r?.id}" lacks its label or source`);
  }
  return data;
}

/** One exact id against the OpenVehicle references. A section that left canon is refused: its old text is no longer a fact. */
export function resolveFact(data, id) {
  const r = data.refs.find((e) => e.id === id);
  if (!r) return { state: 'none' };
  const page = `https://openvehicle.dawnstudio.app/?ref=${encodeURIComponent(id)}`;
  if (r.withdrawn) return { state: 'refused', refused: { id, name: r.title }, why: {
    en: `This section left Dawn canon on ${r.withdrawn}. Its last text and history: ${page}`, zh: `此節已於 ${r.withdrawn} 離開 Dawn canon。最後文字及更正紀錄：${page}` } };
  return {
    state: 'found',
    value: { id, name: r.title, text: r.value, lang: r.valueLang, gloss: r.gloss ? { en: r.gloss.en } : null },
    label: { grade: r.label, meaning: 'Dawn canon, quoted word for word', checked: r.taken,
      basis: { en: `Section “${r.source.section}” of Dawn canon; any gloss is OpenVehicle’s translation`, zh: `Dawn canon「${r.source.section}」一節；gloss 為 OpenVehicle 譯文` } },
    source: { owner: 'OpenVehicle', url: r.resolve, computed: false, page },
  };
}

const fold = (s) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const symbol = (s) => s.normalize('NFKC').trim();
// "Pi (circumference ÷ diameter)" also answers to "Pi".
const names = (e) => [e.quantity.en, e.quantity.zh].flatMap((n) => [n, n.replace(/\s*[(（].*$/, '')]).map(fold);
const words = (s) => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
function partOfName(e, q) {
  const have = new Set(words(e.quantity.en)), zh = fold(e.quantity.zh), ask = words(q);
  return ask.length > 0 && ask.every((w) => (/^[\x00-\x7f]+$/.test(w) ? have.has(w) : zh.includes(w)));
}

const card = (e) => ({ id: e.id, name: e.quantity });
const found = (v) => ({
  state: 'found',
  value: { id: v.id, symbol: v.symbol, name: v.quantity, text: v.value, number: v.num, unit: v.unit, exact: v.exact, truncated: v.value.includes('…'), uncertainty: v.uncertainty },
  label: { grade: v.grade, meaning: GRADE_A, basis: v.basis, checked: v.checked },
  source: { owner: 'DawnSci', url: v.source, computed: v.computed, page: v.page },
});
const refused = (r) => ({ state: 'refused', refused: card(r), why: r.why });

/** One question against the source data. Only an exact match carries a value. */
export function resolve(data, { id, q }) {
  if (id) {
    const v = data.values.find((e) => e.id === id), r = data.refused.find((e) => e.id === id);
    return v ? found(v) : r ? refused(r) : { state: 'none' };
  }
  const exact = data.values.filter((e) => symbol(e.symbol) === symbol(q));
  const hits = exact.length ? exact : data.values.filter((e) => names(e).includes(fold(q)));
  if (hits.length === 1) return found(hits[0]);
  const near = hits.length ? hits : data.values.filter((e) => partOfName(e, q));
  if (near.length) return { state: 'ambiguous', candidates: near.map(card) };
  const r = data.refused.find((e) => names(e).includes(fold(q)) || partOfName(e, q));
  return r ? refused(r) : { state: 'none' };
}

async function readSource(fetchFn, url, check) {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS), cf: { cacheTtlByStatus: { '200-299': SOURCE_TTL, '300-599': 0 }, cacheEverything: true } });
  if (!res.ok) throw new Error(`source answered HTTP ${res.status}`);
  return check(await res.json());
}

async function log(fetchFn, fill, endpoint, via, out) {
  const properties = {
    game: 'openoracle', product_type: 'site', endpoint, via, state: out.state, fill_id: fill.id,
    value_id: out.value?.id ?? out.refused?.id ?? null, grade: out.label?.grade ?? null, source: out.source?.url ?? null, count: out.values?.length ?? null,
    $ip: '0.0.0.0', $geoip_disable: true, $process_person_profile: false, $lib: 'openoracle-api',
  };
  try {
    const res = await fetchFn(LOG_URL, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(LOG_TIMEOUT_MS),
      body: JSON.stringify({ api_key: LOG_KEY, batch: [{ event: 'oracle_fill', distinct_id: fill.id, timestamp: fill.at, properties }] }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return true;
  } catch (e) {
    console.error(`oracle_fill ${fill.id} not logged: ${e.message}`);
    return false;
  }
}

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, OPTIONS', 'access-control-allow-headers': 'content-type, accept' };
const STATUS = { found: 200, refused: 200, ambiguous: 200, list: 200, none: 404, 'bad-request': 400, unreachable: 503 };
const NEXT = {
  ambiguous: 'Not an exact name. The Oracle does not pick for you: ask again with the id of a candidate.',
  none: `The Oracle holds no verified value for this, so it gives none. Ids of numbers: ${HOME}api/values. Ids of facts: ${FACTS_URL}`,
};

/** One question, answered and logged: the body every surface sends. endpoint: 'value' | 'values'. via: 'api' | 'mcp'. */
export async function answer(endpoint, ask, { fetchFn = (...a) => fetch(...a), via }) {
  const clean = (v) => (typeof v === 'string' ? v.trim() : v == null ? '' : null); // null: not text
  const id = clean(ask.id), q = clean(ask.q);
  const fact = endpoint === 'value' && isFact(id);
  let out;
  if (endpoint === 'value' && (id === null || q === null || !id === !q || id.length > MAX_Q || q.length > MAX_Q)) {
    out = { state: 'bad-request', error: `Send either id or q, as text of at most ${MAX_Q} characters.` };
  } else {
    try {
      const data = fact ? await readSource(fetchFn, FACTS_URL, checkFacts) : await readSource(fetchFn, SOURCE_URL, checkSource);
      if (fact) out = resolveFact(data, id);
      else out = endpoint === 'values'
        ? { state: 'list', values: data.values.map((v) => { const { state, ...rest } = found(v); return rest; }), refused: data.refused.map((r) => ({ ...card(r), why: r.why })) }
        : resolve(data, { id, q });
    } catch (e) {
      console.error(`source not served: ${e.message}`);
      out = { state: 'unreachable', error: 'The source could not be read or did not pass its checks. No value is given.' };
    }
  }
  const fill = { id: crypto.randomUUID(), at: new Date().toISOString() };
  fill.logged = await log(fetchFn, fill, endpoint, via, out);
  const asked = endpoint === 'value' ? { asked: id ? { id } : { q } } : {};
  return { format: FORMAT, ...asked, ...out, ...(NEXT[out.state] && { next: NEXT[out.state] }), attribution: attribution(fact ? 'OpenVehicle' : 'DawnSci'), fill };
}

/** Shared entry of functions/api/value.js and functions/api/values.js. */
export async function handle(endpoint, request, { fetchFn, version = null } = {}) {
  const headers = { ...CORS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...(version && { 'x-openoracle-version': version }) };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'GET') return new Response(JSON.stringify({ format: FORMAT, state: 'bad-request', error: 'GET only' }), { status: 405, headers: { ...headers, allow: 'GET, OPTIONS' } });
  const params = new URL(request.url).searchParams;
  const body = await answer(endpoint, { id: params.get('id'), q: params.get('q') }, { fetchFn, via: 'api' });
  return new Response(JSON.stringify(body), { status: STATUS[body.state], headers });
}
