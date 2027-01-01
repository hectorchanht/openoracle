// The Oracle API (functions/_oracle.js): right value, label + source on every fill, every fill logged, no guess.
// Offline: the source and the log are fakes. The live half is tests/oracle-live.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { handle, resolve, checkSource, checkFacts, checkProducts, SOURCE_URL, FACTS_URL, PRODUCTS_URL } from '../functions/_oracle.js';
import RL from '../functions/_ratelimit.js';

const LOG = 'https://us.i.posthog.com/batch/';
const PAGE = 'https://dawnsci.dawnstudio.app/#c-';
const L = (en, zh = en) => ({ en, zh });
const v = (id, symbol, en, zh, value, num, more = {}) => ({ grade: 'A', id, symbol, quantity: L(en, zh), value, num, unit: 'u', exact: true, uncertainty: null,
  basis: L('basis of ' + id, '依據'), source: 'https://www.nist.gov/' + id, computed: false, checked: '2026-12-06', page: PAGE + id, ...more });
const DATA = () => ({ format: 'dawnsci.values/v1', checked: '2026-12-06', values: [
  v('c', 'c', 'Speed of light in vacuum', '真空光速', '299 792 458', 299792458),
  v('g', 'G', 'Newtonian constant of gravitation', '萬有引力常數', '6.674 30(15) × 10⁻¹¹', 6.6743e-11, { exact: false, uncertainty: L('± 0.000 15') }),
  v('gn', 'gₙ', 'Standard acceleration of gravity', '標準重力加速度', '9.806 65', 9.80665),
  v('pi', 'π', 'Pi (circumference ÷ diameter)', '圓周率', '3.141 592…', Math.PI, { source: null, computed: true }),
], refused: [{ id: 'hubble', quantity: L('Hubble constant H₀', '哈勃常數 H₀'), grade: 'R', why: L('Measurements disagree.', '量度互相矛盾。') }] });

const ref = (name, more = {}) => ({ id: 'dawn.canon.' + name, label: 'canon', title: L('Title ' + name, '題'), value: '原文 ' + name, valueLang: 'zh-Hant',
  source: { url: 'https://dawnstudio.app/canon', section: '前提', owner: 'canon' }, resolve: 'https://dawnstudio.app/canon#:~:text=x', taken: '2026-12-06', corrections: [], ...more });
const FACTS = () => ({ updated: '2026-12-06', refs: [ref('premise', { gloss: { en: 'Gloss.', of: 'f' } }), ref('plain'), ref('old', { withdrawn: '2026-12-20' })] });

const product = (slug, more = {}) => ({ slug, name: 'Name ' + slug, status: 'live', url: `https://${slug}.test/`, descEn: 'About ' + slug, descZh: '簡介 ' + slug,
  keys: 'hidden-keys', source: 'hidden-source', ...more });
const PRODUCTS = () => ({ about: 'hidden-about', statuses: { live: 'shipped and usable', building: 'not out yet' }, products: [product('one'), product('two', { zh: '二', status: 'building' })] });

function world({ data = DATA(), source = 200, facts = FACTS(), vehicle = 200, products = PRODUCTS(), registry = 200, log = 200 } = {}) {
  const events = [], reads = [];
  const answer = (status, body) => { if (status === 'down') throw new TypeError('network down'); return new Response(JSON.stringify(body), { status }); };
  const fetchFn = async (url, init) => {
    if (url !== LOG) reads.push(url);
    if (url === SOURCE_URL) return answer(source, data);
    if (url === FACTS_URL) return answer(vehicle, facts);
    if (url === PRODUCTS_URL) return answer(registry, products);
    assert.equal(url, LOG);
    const res = answer(log, { status: 'Ok' });
    if (res.ok) events.push(...JSON.parse(init.body).batch);
    return res;
  };
  const get = async (path, method = 'GET') => {
    const url = 'https://openoracle.dawnstudio.app' + path;
    const res = await handle(new URL(url).pathname.split('/').pop(), new Request(url, { method }), { fetchFn });
    const body = await res.text();
    return { status: res.status, headers: res.headers, body: body && JSON.parse(body) };
  };
  return { get, events, reads };
}
const noValue = (b) => { assert.equal(b.value, undefined); assert.doesNotMatch(JSON.stringify(b), /299 ?792|6\.6743|9\.806/); };

test('an exact id returns the value with its label and source', async () => {
  const { status, headers, body } = await world().get('/api/value?id=c');
  assert.equal(status, 200);
  assert.equal(headers.get('access-control-allow-origin'), '*');
  assert.equal(headers.get('cache-control'), 'no-store', 'a cached answer would be a fill nobody logged');
  assert.deepEqual([body.format, body.state, body.value.number, body.value.text, body.value.unit], ['openoracle.fill/v1', 'found', 299792458, '299 792 458', 'u']);
  assert.deepEqual(body.label, { grade: 'A', meaning: 'Primary or definitional source', basis: L('basis of c', '依據'), checked: '2026-12-06' });
  assert.deepEqual(body.source, { owner: 'DawnSci', url: 'https://www.nist.gov/c', computed: false, page: PAGE + 'c' });
  assert.match(body.attribution, /DawnSci via OpenOracle/);
});

test('exact symbols and names resolve, in either language', () => {
  for (const [q, id] of [['G', 'g'], ['gₙ', 'gn'], ['π', 'pi'], ['pi', 'pi'], ['speed of LIGHT  in vacuum', 'c'], ['真空光速', 'c'], ['圓周率', 'pi']])
    assert.equal(resolve(DATA(), { q }).value?.id, id, q);
});

test('a symbol keeps its case: "g" is not big G', () => {
  assert.equal(resolve(DATA(), { q: 'g' }).state, 'none');
});

test('an inexact name returns candidates and no value, even when only one matches', async () => {
  for (const [q, ids] of [['speed of light', ['c']], ['gravity', ['gn']], ['光速', ['c']], ['引力', ['g']]]) {
    const { status, body } = await world().get('/api/value?q=' + encodeURIComponent(q));
    assert.deepEqual([status, body.state, body.candidates.map((x) => x.id)], [200, 'ambiguous', ids], q);
    noValue(body);
  }
});

test('part of a word is no match: "newton" is not the gravitational constant', async () => {
  for (const q of ['newton', 'light year', '%', 'capital of France']) {
    const { status, body } = await world().get('/api/value?q=' + encodeURIComponent(q));
    assert.deepEqual([status, body.state], [404, 'none'], q);
    noValue(body);
  }
});

test('a refused quantity answers with the reason and no value', async () => {
  for (const ask of ['id=hubble', 'q=hubble', 'q=Hubble%20constant']) {
    const { status, body } = await world().get('/api/value?' + ask);
    assert.deepEqual([status, body.state, body.refused.id, body.why.en], [200, 'refused', 'hubble', 'Measurements disagree.'], ask);
    noValue(body);
  }
});

test('a measured value carries its uncertainty and a cut-off one says so', () => {
  assert.equal(resolve(DATA(), { id: 'g' }).value.uncertainty.en, '± 0.000 15');
  assert.deepEqual(['pi', 'c'].map((id) => resolve(DATA(), { id }).value.truncated), [true, false]);
});

test('/api/values lists every value with label and source, and every refusal', async () => {
  const { status, body } = await world().get('/api/values');
  assert.deepEqual([status, body.state, body.values.length, body.refused.length], [200, 'list', 4, 1]);
  for (const e of body.values) assert.ok(e.label.grade === 'A' && e.label.basis.en && (e.source.url || e.source.computed), e.value.id);
});

test('every kind of answer is logged once, without the text asked', async () => {
  for (const [path, state, id] of [['value?id=c', 'found', 'c'], ['value?q=hubble', 'refused', 'hubble'], ['value?q=speed+of+light', 'ambiguous', null],
    ['value?q=my+private+words', 'none', null], ['value', 'bad-request', null], ['values', 'list', null],
    ['value?id=dawn.canon.premise', 'found', 'dawn.canon.premise'], ['value?id=dawn.canon.old', 'refused', 'dawn.canon.old'], ['value?id=dawn.canon.private', 'none', null],
    ['value?id=product.one', 'found', 'product.one'], ['value?id=product.private', 'none', null]]) {
    const w = world(), { body } = await w.get('/api/' + path);
    assert.equal(w.events.length, 1, path);
    const [e] = w.events;
    assert.deepEqual([e.event, e.properties.state, e.properties.value_id, e.properties.fill_id, body.fill.logged], ['oracle_fill', state, id, body.fill.id, true], path);
    assert.deepEqual([e.properties.$ip, e.properties.$geoip_disable, e.properties.$process_person_profile], ['0.0.0.0', true, false]);
    assert.doesNotMatch(JSON.stringify(e), /private|speed/);
  }
});

test('a log that is down does not hold back the value, and the answer admits it', async (t) => {
  t.mock.method(console, 'error', () => {});
  for (const log of ['down', 500]) {
    const { status, body } = await world({ log }).get('/api/value?id=c');
    assert.deepEqual([status, body.value.number, body.fill.logged], [200, 299792458, false], String(log));
  }
  assert.equal(console.error.mock.callCount(), 2);
});

test('a source that is down, broken or unlabelled gives 503 and no value', async (t) => {
  t.mock.method(console, 'error', () => {});
  const broken = (fn) => { const d = DATA(); fn(d.values[0], d); return { data: d }; };
  const faults = [{ source: 'down' }, { source: 500 }, { data: { format: 'other' } }, broken((_, d) => { d.values = []; }),
    broken((e) => { e.source = null; }), broken((e) => { e.source = 'http://x.test'; }), broken((e) => { e.grade = 'B'; }), broken((e) => { delete e.basis; }),
    broken((e) => { e.exact = false; }), broken((e) => { e.num = null; }), broken((_, d) => { d.refused[0].num = 70; })];
  for (const [i, f] of faults.entries()) for (const path of ['value?id=c', 'values']) {
    const { status, body } = await world(f).get('/api/' + path);
    assert.deepEqual([status, body.state, body.values], [503, 'unreachable', undefined], `fault ${i} ${path}`);
    noValue(body);
  }
  assert.doesNotThrow(() => checkSource(DATA()));
});

test('an OpenVehicle id returns the fact word for word, with its label and source', async () => {
  const w = world(), { status, body } = await w.get('/api/value?id=dawn.canon.premise');
  assert.deepEqual([status, body.state, body.asked], [200, 'found', { id: 'dawn.canon.premise' }]);
  assert.deepEqual(body.value, { id: 'dawn.canon.premise', name: L('Title premise', '題'), text: '原文 premise', lang: 'zh-Hant', gloss: { en: 'Gloss.' } });
  assert.deepEqual([body.label.grade, body.label.checked], ['canon', '2026-12-06']);
  for (const l of ['en', 'zh']) assert.match(body.label.basis[l], /前提/);
  assert.deepEqual(body.source, { owner: 'OpenVehicle', url: 'https://dawnstudio.app/canon#:~:text=x', computed: false, page: 'https://openvehicle.dawnstudio.app/?ref=dawn.canon.premise' });
  assert.match(body.attribution, /^OpenVehicle via OpenOracle/);
  assert.deepEqual([w.events[0].properties.grade, w.events[0].properties.source], ['canon', body.source.url]);
  assert.deepEqual(w.reads, [FACTS_URL], 'a fact reads its owner only, once per request');
  assert.equal((await w.get('/api/value?id=dawn.canon.plain')).body.value.gloss, null);
});

test('a fact answers to its exact id only', async () => {
  for (const id of ['dawn.canon.prem', 'dawn.canon.Premise', 'dawn.', 'dawn.canon.premise.x']) {
    const { status, body } = await world().get('/api/value?id=' + id);
    assert.deepEqual([status, body.state, body.value], [404, 'none', undefined], id);
    assert.ok(body.next.includes(FACTS_URL), 'says where the ids are');
  }
});

test('a fact that left canon is refused with the date and without its text', async () => {
  const { status, body } = await world().get('/api/value?id=dawn.canon.old');
  assert.deepEqual([status, body.state, body.refused.id, body.value], [200, 'refused', 'dawn.canon.old', undefined]);
  for (const l of ['en', 'zh']) assert.match(body.why[l], /2026-12-20/);
  assert.doesNotMatch(JSON.stringify(body), /原文/);
});

test('OpenVehicle down or unlabelled: no fact, and the numbers still answer; the same the other way', async (t) => {
  t.mock.method(console, 'error', () => {});
  const broken = (more) => ({ facts: { refs: [ref('premise'), ref('bad', more)] } });
  for (const [i, f] of [{ vehicle: 'down' }, { vehicle: 500 }, { facts: { refs: [] } }, { facts: {} }, broken({ label: 'draft' }), broken({ label: undefined }), broken({ value: ' ' }),
    broken({ source: null }), broken({ resolve: 'http://x.test' }), broken({ taken: null }), broken({ gloss: {} }), broken({ id: 'c' })].entries()) {
    const w = world(f), { status, body } = await w.get('/api/value?id=dawn.canon.premise');
    assert.deepEqual([status, body.state, body.value, body.fill.logged], [503, 'unreachable', undefined, true], `fault ${i}`);
    assert.equal((await w.get('/api/value?id=c')).status, 200, `fault ${i}: numbers still answer`);
  }
  assert.equal((await world({ source: 'down' }).get('/api/value?id=dawn.canon.premise')).status, 200);
  assert.doesNotThrow(() => checkFacts(FACTS()));
});

test('a product id returns the registry entry with its label and source, and no other field', async () => {
  const w = world(), { status, body } = await w.get('/api/value?id=product.two');
  assert.deepEqual([status, body.state, body.asked], [200, 'found', { id: 'product.two' }]);
  assert.deepEqual(body.value, { id: 'product.two', name: L('Name two', '二'), description: L('About two', '簡介 two'), status: 'building', statusMeaning: 'not out yet', url: 'https://two.test/' });
  assert.deepEqual([body.label.grade, body.label.checked], ['registry', null], 'the registry gives no date, so none is claimed');
  for (const l of ['en', 'zh']) assert.match(body.label.basis[l], /two/);
  assert.deepEqual(body.source, { owner: 'Dawn product registry', url: PRODUCTS_URL, computed: false, page: null });
  assert.match(body.attribution, /^Dawn product registry via OpenOracle/);
  assert.doesNotMatch(JSON.stringify(body), /hidden/);
  assert.deepEqual([w.events[0].properties.grade, w.events[0].properties.source], ['registry', PRODUCTS_URL]);
  assert.deepEqual(w.reads, [PRODUCTS_URL], 'a product reads its owner only, once per request');
  assert.deepEqual((await w.get('/api/value?id=product.one')).body.value.name, L('Name one'), 'one name serves both languages');
});

test('a product answers to its exact id only', async () => {
  for (const id of ['product.', 'product.tw', 'product.Two', 'product.two.x', 'product', 'two']) {
    const { status, body } = await world().get('/api/value?id=' + id);
    assert.deepEqual([status, body.state, body.value], [404, 'none', undefined], id);
    assert.ok(body.next.includes(PRODUCTS_URL), 'says where the slugs are');
  }
});

test('the registry down or malformed: no product, and the other owners still answer', async (t) => {
  t.mock.method(console, 'error', () => {});
  const broken = (more) => ({ products: { ...PRODUCTS(), products: [product('one'), product('bad', more)] } });
  for (const [i, f] of [{ registry: 'down' }, { registry: 500 }, { products: {} }, { products: { ...PRODUCTS(), products: [] } }, { products: { products: [product('one')] } },
    broken({ slug: 'one' }), broken({ name: '' }), broken({ zh: '' }), broken({ descEn: null }), broken({ descZh: undefined }), broken({ url: 'http://x.test' }), broken({ status: 'secret' }), broken({ status: 'toString' })].entries()) {
    const w = world(f), { status, body } = await w.get('/api/value?id=product.one');
    assert.deepEqual([status, body.state, body.value, body.fill.logged], [503, 'unreachable', undefined, true], `fault ${i}`);
    for (const id of ['c', 'dawn.canon.premise']) assert.equal((await w.get('/api/value?id=' + id)).status, 200, `fault ${i}: ${id} still answers`);
  }
  assert.equal((await world({ source: 'down', vehicle: 'down' }).get('/api/value?id=product.one')).status, 200);
  assert.doesNotThrow(() => checkProducts(PRODUCTS()));
});

const ask = (more) => '/api/correction?' + new URLSearchParams({ id: 'c', claim: 'It is 1.', source: 'https://example.org/c', ...more });

test('a correction becomes a report in the queue of the owner of the value, and is not called sent', async () => {
  for (const [id, repo, name, now] of [['c', 'dawnsci', 'DawnSci', '299 792 458 u'], ['hubble', 'dawnsci', 'DawnSci', 'refused: Measurements disagree.'], ['dawn.canon.plain', 'openvehicle', 'OpenVehicle', '原文 plain'],
    ['product.two', 'dawn-studio', 'Dawn product registry', 'Name two, status "building": About two']]) {
    const fill = '002be55e-c999-4258-80a6-92fe5f031e70', w = world(), { status, body } = await w.get(ask({ id, fill, claim: 'Line one & 光\nline #2', source: 'https://example.org/a?b=1&c=光' }));
    assert.deepEqual([status, body.state, body.sent, body.owner.name], [200, 'ready', false, name], id);
    const send = new URL(body.send);
    assert.equal(send.origin + send.pathname, `https://github.com/hectorchanht/${repo}/issues/new`);
    assert.deepEqual(Object.fromEntries(send.searchParams), body.report, 'the link carries the whole report');
    assert.ok(body.report.title.startsWith(`[correction] ${id}: `));
    for (const part of [`\`${id}\``, now, '> Line one & 光\n> line #2', 'https://example.org/a?b=1&c=%E5%85%89', fill]) assert.ok(body.report.body.includes(part), `${id}: ${part}`);
    const queue = new URL(body.owner.queue);
    assert.equal(queue.origin + queue.pathname, `https://github.com/hectorchanht/${repo}/issues`);
    assert.match(queue.searchParams.get('q'), /\[correction\]/);
    assert.match(body.next, /^Not sent yet/);
    assert.equal(w.reads.length, 1, 'reads the owner only');
  }
});

test('a correction is logged by value id, without its claim or source', async () => {
  const w = world(), { body } = await w.get(ask({ claim: 'SECRETCLAIM', source: 'https://secret.example/' }));
  assert.equal(w.events.length, 1);
  assert.deepEqual([w.events[0].event, w.events[0].properties.value_id, w.events[0].properties.state, body.fill.logged], ['oracle_correction', 'c', 'ready', true]);
  assert.doesNotMatch(JSON.stringify(w.events), /secret/i);
});

test('a correction without an id, a claim or a web source gets no link', async (t) => {
  t.mock.method(console, 'error', () => {});
  const none = ({ body }) => assert.deepEqual([body.send, body.report, body.owner], [undefined, undefined, undefined]);
  for (const more of [{ id: '' }, { id: 'x'.repeat(201) }, { claim: ' ' }, { claim: 'x'.repeat(1001) }, { source: '' }, { source: 'a book' }, { source: 'javascript:alert(1)' }, { fill: 'x' }, { claim: '光'.repeat(1000) }]) {
    const r = await world().get(ask(more)); assert.equal(r.status, 400, JSON.stringify(more).slice(0, 60)); none(r);
  }
  for (const id of ['nope', 'dawn.canon.nope', 'product.nope', 'G']) { const r = await world().get(ask({ id })); assert.deepEqual([r.status, r.body.state], [404, 'none'], id); none(r); }
  const down = await world({ source: 'down' }).get(ask()); assert.deepEqual([down.status, down.body.state], [503, 'unreachable']); none(down);
});

test('no link is longer than GitHub login carries back', async () => {
  for (let n = 1, last = 200; n <= 1000; n += 9) {
    const { status, body } = await world().get(ask({ claim: '光'.repeat(n) }));
    if (status === 200) { assert.equal(last, 200); assert.ok(encodeURIComponent(body.send).length <= 6000, `${n}`); }
    last = status;
  }
  assert.equal((await world().get(ask({ claim: '光'.repeat(200) }))).status, 200, 'an ordinary Chinese claim fits');
});

test('the form on the page sends what the API takes, in both languages', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8'), I = JSON.parse(/const I=(\{.*\});\n/.exec(html)[1]);
  for (const l of ['en', 'zh']) {
    const form = /<form class="fix" action="\/api\/correction">[\s\S]*?<\/form>/.exec(I[l].sections)[0];
    assert.deepEqual([...form.matchAll(/ name="(\w+)"/g)].map((m) => m[1]), ['id', 'claim', 'source'], l);
    for (const [, id] of form.matchAll(/ id="(fix-\w+)" name/g)) assert.ok(form.includes(`<label for="${id}">`), id);
  }
  assert.ok(fs.existsSync(new URL('../functions/api/correction.js', import.meta.url)));
});

test('bad requests are refused: neither, both, too long, wrong method', async () => {
  const { get } = world();
  for (const p of ['', '?id=', '?id=c&q=c', '?q=' + 'x'.repeat(201)]) assert.equal((await get('/api/value' + p)).status, 400, p);
  assert.equal((await get('/api/value?id=c', 'POST')).status, 405);
  assert.equal((await get('/api/value?id=c', 'OPTIONS')).status, 204);
});

test('the 61st request in a minute answers 429 in JSON', async () => {
  const guard = RL.middleware({ cache: null, now: () => 0 });
  const hit = () => guard({ request: new Request('https://openoracle.dawnstudio.app/api/value?id=c', { headers: { 'cf-connecting-ip': '1.1.1.1' } }), next: async () => new Response('{}') });
  for (let i = 0; i < 60; i++) assert.equal((await hit()).status, 200);
  const res = await hit();
  assert.equal(res.status, 429);
  assert.ok(res.headers.get('retry-after'));
  assert.equal((await res.json()).state, 'rate-limited');
  assert.match(fs.readFileSync(new URL('../functions/api/_middleware.js', import.meta.url), 'utf8'), /export const onRequest = RL\.middleware\(\)/);
});

test('the page, llms.txt and publish config match the API', () => {
  const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  const html = read('index.html'), llms = read('llms.txt');
  const I = JSON.parse(/const I=(\{.*\});\n/.exec(html)[1]);
  for (const [name, s] of [['static page', html.split('<script>')[0]], ['en', I.en.sections], ['zh', I.zh.sections], ['llms.txt', llms]])
    for (const p of ['/api/value?id=', '/api/value?id=dawn.', '/api/value?id=product.', '/api/value?q=', '/api/values', '/api/correction?id=', FACTS_URL, PRODUCTS_URL]) assert.ok(s.includes(p), `${name} documents ${p}`);
  assert.ok(html.split('<script>')[0].includes(I.en.sections) && html.includes(`<strong id="status">${I.en.status}</strong>`), 'static English equals the switch');
  assert.match(I.en.status, /v0/); assert.match(I.zh.status, /v0/);
  assert.doesNotMatch(html, /first release in preparation|首個版本準備中/);
  assert.ok(JSON.parse(read('dawn-publish.json')).functions.includes('/api/*'));
  assert.ok(JSON.parse(read('_routes.json')).exclude.includes('/llms.txt'));
});
