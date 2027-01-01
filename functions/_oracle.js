/* OpenOracle v0 — one read API over Dawn's canonical values.
 *   GET /api/value?id=<id>   exact id: a DawnSci value ("c"), an OpenVehicle reference ("dawn.canon.premise")
 *                            or a product of the Dawn product registry ("product.openoracle")
 *   GET /api/value?q=<text>  exact symbol (case-sensitive) or exact name, English or Chinese
 *   GET /api/values          every DawnSci value and refusal
 *   GET /api/correction?id=&claim=&source=   a report for the owner of a value, ready for its sender to file
 *   POST /mcp                the same answers as MCP tools (functions/_mcp.js)
 * Rules:
 *  - Owns no value. Each request reads the owner: DawnSci for numbers, OpenVehicle for facts from Dawn canon,
 *    the product registry for products.
 *    One question reads one owner, so a fault at one never stops the other.
 *  - No value leaves without its label and source; a source file that breaks that is not served (503).
 *  - Never picks for the caller. An inexact name returns candidates, without their values.
 *  - Every answer is logged as one `oracle_fill` event before it is sent, and says whether that worked
 *    (fill.logged). The log holds what was answered, never the text asked or who asked.
 *  - Applies, stores and sends no correction. It writes the report; the sender files it, under their own account,
 *    in the public queue of the repo that owns the value. Only that owner can change the value.
 */
export const SOURCE_URL = 'https://dawnsci.dawnstudio.app/values.json';
export const FACTS_URL = 'https://openvehicle.dawnstudio.app/refs.json';
/** The Dawn product registry; the same URL OpenCanon's read('registry') reads. */
export const PRODUCTS_URL = 'https://dawnstudio.app/products.json';
export const FORMAT = 'openoracle.fill/v1';
const HOME = 'https://openoracle.dawnstudio.app/';
const attribution = (owner) => `${owner} via OpenOracle, Dawn Studio (${HOME})`;
const GRADE_A = 'Primary or definitional source';
const MAX_Q = 200;
export const CORRECTION_FORMAT = 'openoracle.correction/v1';
const MAX_CLAIM = 1000;
// A signed-out sender passes GitHub's login, which carries the link once more encoded. Measured 2026-12-31: 6129
// characters there still come back to the form, 7629 end in an error, and a longer one loses the report.
const MAX_LINK = 6000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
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

/** Registry ids are "product." + the registry's own slug. DawnSci ids hold no dot, OpenVehicle ids start with "dawn.". */
export const isProduct = (id) => /^product\./.test(id ?? '');

/** Throws unless every product carries the public fields served here and a status the registry defines. */
export function checkProducts(data) {
  if (!Array.isArray(data?.products) || !data.products.length) throw new Error('the registry sent no products');
  const slugs = new Set();
  for (const p of data.products) {
    const good = text(p?.slug) && !slugs.has(p.slug) && text(p.name) && (p.zh === undefined || text(p.zh)) && text(p.descEn) && text(p.descZh) && https(p.url)
      && text(p.status) && Object.hasOwn(data.statuses ?? {}, p.status) && text(data.statuses[p.status]);
    if (!good) throw new Error(`registry product "${p?.slug}" lacks a public field or its status meaning`);
    slugs.add(p.slug);
  }
  return data;
}

/** One exact id against the registry. Names each public field: what the registry adds later stays out until it is listed here. */
export function resolveProduct(data, id) {
  const p = data.products.find((e) => `product.${e.slug}` === id);
  if (!p) return { state: 'none' };
  return {
    state: 'found',
    value: { id, name: { en: p.name, zh: p.zh ?? p.name }, description: { en: p.descEn, zh: p.descZh }, status: p.status, statusMeaning: data.statuses[p.status], url: p.url },
    label: { grade: 'registry', meaning: 'What Dawn states about its own product', checked: null,
      basis: { en: `Entry “${p.slug}” of the Dawn product registry, read from it at most a minute ago`, zh: `Dawn product registry「${p.slug}」一項，讀自 registry，最多遲一分鐘` } },
    source: { owner: 'Dawn product registry', url: PRODUCTS_URL, computed: false, page: null },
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

async function log(fetchFn, fill, endpoint, via, out, event = 'oracle_fill') {
  const properties = {
    game: 'openoracle', product_type: 'site', endpoint, via, state: out.state, fill_id: fill.id,
    value_id: out.value?.id ?? out.refused?.id ?? out.correction?.id ?? null, grade: out.label?.grade ?? null, source: out.source?.url ?? null, count: out.values?.length ?? null,
    $ip: '0.0.0.0', $geoip_disable: true, $process_person_profile: false, $lib: 'openoracle-api',
  };
  try {
    const res = await fetchFn(LOG_URL, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(LOG_TIMEOUT_MS),
      body: JSON.stringify({ api_key: LOG_KEY, batch: [{ event, distinct_id: fill.id, timestamp: fill.at, properties }] }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return true;
  } catch (e) {
    console.error(`${event} ${fill.id} not logged: ${e.message}`);
    return false;
  }
}

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, OPTIONS', 'access-control-allow-headers': 'content-type, accept' };
const STATUS = { found: 200, ready: 200, refused: 200, ambiguous: 200, list: 200, none: 404, 'bad-request': 400, unreachable: 503 };
const NEXT = {
  ambiguous: 'Not an exact name. The Oracle does not pick for you: ask again with the id of a candidate.',
  none: `The Oracle holds no verified value for this, so it gives none. Ids of numbers: ${HOME}api/values. Ids of facts: ${FACTS_URL} . Ids of products: "product." and a slug from ${PRODUCTS_URL}`,
};

/** DawnSci answers every question that is not an id of the other two. repo: where the owner takes corrections. */
const DAWNSCI = { name: 'DawnSci', repo: 'hectorchanht/dawnsci', url: SOURCE_URL, check: checkSource, resolve: (data, id) => resolve(data, { id }) };
/** The owners asked by exact id only. */
const BY_ID = [
  { owns: isFact, name: 'OpenVehicle', repo: 'hectorchanht/openvehicle', url: FACTS_URL, check: checkFacts, resolve: resolveFact },
  { owns: isProduct, name: 'Dawn product registry', repo: 'hectorchanht/dawn-studio', url: PRODUCTS_URL, check: checkProducts, resolve: resolveProduct },
];
const ownerOf = (id) => BY_ID.find((o) => o.owns(id)) ?? DAWNSCI;
const clean = (v) => (typeof v === 'string' ? v.trim() : v == null ? '' : null); // null: not text
const unread = (e) => {
  console.error(`source not served: ${e.message}`);
  return { state: 'unreachable', error: 'The source could not be read or did not pass its checks. No value is given.' };
};
async function stamp(fetchFn, endpoint, via, out, event) {
  const fill = { id: crypto.randomUUID(), at: new Date().toISOString() };
  fill.logged = await log(fetchFn, fill, endpoint, via, out, event);
  return fill;
}

/** One question, answered and logged: the body every surface sends. endpoint: 'value' | 'values'. via: 'api' | 'mcp'. */
export async function answer(endpoint, ask, { fetchFn = (...a) => fetch(...a), via }) {
  const id = clean(ask.id), q = clean(ask.q);
  const owner = endpoint === 'value' ? ownerOf(id) : DAWNSCI;
  let out;
  if (endpoint === 'value' && (id === null || q === null || !id === !q || id.length > MAX_Q || q.length > MAX_Q)) {
    out = { state: 'bad-request', error: `Send either id or q, as text of at most ${MAX_Q} characters.` };
  } else {
    try {
      const data = await readSource(fetchFn, owner.url, owner.check);
      if (owner !== DAWNSCI) out = owner.resolve(data, id);
      else out = endpoint === 'values'
        ? { state: 'list', values: data.values.map((v) => { const { state, ...rest } = found(v); return rest; }), refused: data.refused.map((r) => ({ ...card(r), why: r.why })) }
        : resolve(data, { id, q });
    } catch (e) { out = unread(e); }
  }
  const fill = await stamp(fetchFn, endpoint, via, out);
  const asked = endpoint === 'value' ? { asked: id ? { id } : { q } } : {};
  return { format: FORMAT, ...asked, ...out, ...(NEXT[out.state] && { next: NEXT[out.state] }), attribution: attribution(owner.name), fill };
}

/** What the Oracle serves for an id today, in one line for the owner who reads the report. */
function served({ state, value, why }) {
  const now = state === 'refused' ? `refused: ${why.en}` : value.text ? `${value.text}${value.unit ? ` ${value.unit}` : ''}` : `${value.name.en}, status "${value.status}": ${value.description.en}`;
  const line = now.replace(/\s+/g, ' ');
  return line.length > 200 ? `${line.slice(0, 200)}…` : line;
}

/** A correction, checked and written as a report for the value's owner. Nothing is sent: `send` opens it for the sender to file. */
export async function prepareCorrection(ask, { fetchFn = (...a) => fetch(...a), via }) {
  const id = clean(ask.id), claim = clean(ask.claim), fillId = clean(ask.fill), owner = ownerOf(id);
  let source = null, out;
  try { source = new URL(clean(ask.source)); } catch { /* not a link */ }
  const bad = (error) => ({ state: 'bad-request', error });
  if (!id || id.length > MAX_Q) out = bad(`Send id: the exact id of one value, at most ${MAX_Q} characters.`);
  else if (!claim || claim.length > MAX_CLAIM) out = bad(`Send claim: what is wrong and what is right, at most ${MAX_CLAIM} characters.`);
  else if (!source || !/^https?:$/.test(source.protocol)) out = bad('Send source: a web link, http or https, that shows the claim is right.');
  else if (fillId !== '' && !UUID.test(fillId ?? '')) out = bad('fill is the fill.id of the answer you correct. Leave it out if you do not have it.');
  else {
    try {
      const seen = owner.resolve(await readSource(fetchFn, owner.url, owner.check), id);
      if (seen.state === 'none') out = { state: 'none' };
      else {
        const repo = `https://github.com/${owner.repo}`, name = (seen.value ?? seen.refused).name.en;
        const report = { title: `[correction] ${id}: ${name}`, body: [
          `**Value:** \`${id}\`, ${HOME}api/value?id=${encodeURIComponent(id)}`, `**Served now:** ${served(seen)}`,
          `**What is wrong:**\n${claim.split(/\r?\n/).map((l) => `> ${l}`).join('\n')}`, `**Source:** ${source.href}`,
          ...(fillId ? [`**Answer (fill id):** \`${fillId}\``] : []),
          `Written with OpenOracle (${HOME}). A report, not a change: the owner checks the source first.`].join('\n\n') };
        const send = `${repo}/issues/new?${new URLSearchParams(report)}`;
        out = encodeURIComponent(send).length > MAX_LINK ? bad('The report is too long for one link. Shorten the claim or the source link.') : {
          state: 'ready', sent: false, correction: { id, claim, source: source.href, fill: fillId || null },
          owner: { name: owner.name, queue: `${repo}/issues?${new URLSearchParams({ q: 'is:issue in:title "[correction]"' })}` }, report, send };
      }
    } catch (e) { out = unread(e); }
  }
  const next = out.state === 'ready' ? 'Not sent yet. Open `send`, sign in to GitHub and create the issue. It is public and under your own account. GitHub then shows its number: that page is the proof that the owner has it, and where the owner answers.' : NEXT[out.state];
  return { format: CORRECTION_FORMAT, ...out, ...(next && { next }), fill: await stamp(fetchFn, 'correction', via, out, 'oracle_correction') };
}

/** Shared entry of the three files in functions/api/. */
export async function handle(endpoint, request, { fetchFn, version = null } = {}) {
  const headers = { ...CORS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...(version && { 'x-openoracle-version': version }) };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'GET') return new Response(JSON.stringify({ format: FORMAT, state: 'bad-request', error: 'GET only' }), { status: 405, headers: { ...headers, allow: 'GET, OPTIONS' } });
  const params = new URL(request.url).searchParams;
  const ask = Object.fromEntries(['id', 'q', 'claim', 'source', 'fill'].map((k) => [k, params.get(k)]));
  const body = endpoint === 'correction' ? await prepareCorrection(ask, { fetchFn, via: 'api' }) : await answer(endpoint, ask, { fetchFn, via: 'api' });
  return new Response(JSON.stringify(body), { status: STATUS[body.state], headers });
}
