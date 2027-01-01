// POST /mcp (functions/_mcp.js): the same answers as the API, each call logged, both protocol eras.
// Offline: the source and the log are fakes. Real SDK clients against the deployment: tests/mcp-live.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { handle, SOURCE_URL, FACTS_URL, PRODUCTS_URL } from '../functions/_oracle.js';
import { handleMcp, TOOLS } from '../functions/_mcp.js';
import { onRequest } from '../functions/mcp.js';

const URL_ = 'https://openoracle.dawnstudio.app/mcp', V = '2026-07-28', M = 'io.modelcontextprotocol/';
const L = (en, zh = en) => ({ en, zh });
const v = (id, symbol, en, zh, num) => ({ grade: 'A', id, symbol, quantity: L(en, zh), value: String(num), num, unit: 'u', exact: true, uncertainty: null,
  basis: L('basis of ' + id), source: 'https://www.nist.gov/' + id, computed: false, checked: '2026-12-06', page: 'https://dawnsci.dawnstudio.app/#c-' + id });
const DATA = { format: 'dawnsci.values/v1', values: [v('c', 'c', 'Speed of light in vacuum', '真空光速', 299792458), v('g', 'G', 'Newtonian constant of gravitation', '萬有引力常數', 6.6743e-11)],
  refused: [{ id: 'hubble', quantity: L('Hubble constant', '哈勃常數'), why: L('Measurements disagree.') }] };

const FACTS = { refs: [{ id: 'dawn.canon.premise', label: 'canon', title: L('The premise', '前提'), value: '原文', valueLang: 'zh-Hant', source: { url: 'https://dawnstudio.app/canon', section: '前提' },
  resolve: 'https://dawnstudio.app/canon#:~:text=x', taken: '2026-12-06', corrections: [] }] };
const PRODUCTS = { statuses: { live: 'shipped and usable' }, products: [{ slug: 'one', name: 'One', status: 'live', url: 'https://one.test/', descEn: 'About one', descZh: '簡介' }] };

function world({ source = 200, log = 200 } = {}) {
  const events = [];
  const fetchFn = async (url, init) => {
    if (url === SOURCE_URL) return new Response(JSON.stringify(DATA), { status: source });
    if (url === FACTS_URL) return new Response(JSON.stringify(FACTS));
    if (url === PRODUCTS_URL) return new Response(JSON.stringify(PRODUCTS));
    events.push(...JSON.parse(init.body).batch);
    return new Response('{}', { status: log });
  };
  const post = async (body, headers = {}) => {
    const res = await handleMcp(new Request(URL_, { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) }), { fetchFn });
    const txt = await res.text();
    return { status: res.status, headers: res.headers, body: txt && JSON.parse(txt) };
  };
  const legacy = (method, params) => post({ jsonrpc: '2.0', id: 1, method, params });
  const modern = (method, params = {}, headers = {}, meta = {}) => post(
    { jsonrpc: '2.0', id: 'a', method, params: { ...params, _meta: { [M + 'protocolVersion']: V, [M + 'clientCapabilities']: {}, ...meta } } },
    { 'mcp-protocol-version': V, 'mcp-method': method, ...(params.name && { 'mcp-name': params.name }), ...headers });
  const api = async (path) => (await handle(path.split('?')[0], new Request('https://openoracle.dawnstudio.app/api/' + path), { fetchFn })).json();
  return { post, legacy, modern, api, events };
}
const same = ({ fill, ...rest }) => rest;

const ASKS = [['found', { id: 'c' }], ['found', { id: 'dawn.canon.premise' }], ['none', { id: 'dawn.canon.nope' }], ['found', { id: 'product.one' }], ['none', { id: 'product.nope' }], ['found', { q: '真空光速' }], ['refused', { id: 'hubble' }], ['ambiguous', { q: 'light' }], ['none', { q: 'newton' }], ['bad-request', {}], ['bad-request', { id: 'c', q: 'c' }]];

test('get_value gives the body of /api/value, in both eras, and only a bad call is an error', async () => {
  for (const [state, args] of ASKS) for (const era of ['legacy', 'modern']) {
    const w = world(), { status, body } = await w[era]('tools/call', { name: 'get_value', arguments: args });
    const r = body.result, name = `${era} ${JSON.stringify(args)}`;
    assert.deepEqual([status, r.structuredContent.state, r.isError], [200, state, state === 'bad-request'], name);
    assert.deepEqual(same(r.structuredContent), same(await w.api('value?' + new URLSearchParams(args))), name);
    assert.deepEqual(JSON.parse(r.content[0].text), r.structuredContent, name);
    assert.equal(r.resultType, era === 'modern' ? 'complete' : undefined, name);
  }
});

test('prepare_correction gives the body of /api/correction, and only a bad call is an error', async () => {
  const good = { id: 'c', claim: 'It is wrong.', source: 'https://example.org/c' };
  for (const [state, args] of [['ready', good], ['none', { ...good, id: 'nope' }], ['bad-request', { ...good, source: 'a book' }], ['bad-request', { ...good, claim: 7 }], ['bad-request', {}]]) for (const era of ['legacy', 'modern']) {
    const w = world(), { body } = await w[era]('tools/call', { name: 'prepare_correction', arguments: args }), r = body.result, name = `${era} ${JSON.stringify(args)}`;
    assert.deepEqual([r.structuredContent.state, r.isError], [state, state === 'bad-request'], name);
    if (args.claim !== 7) assert.deepEqual(same(r.structuredContent), same(await w.api('correction?' + new URLSearchParams(args))), name);
    assert.deepEqual([w.events[0].event, w.events[0].properties.via], ['oracle_correction', 'mcp'], name);
    const schema = TOOLS.find((t) => t.name === 'prepare_correction').outputSchema;
    for (const k of schema.required) assert.ok(k in r.structuredContent, `${name}: ${k}`);
    assert.equal(r.structuredContent.format, schema.properties.format.const);
  }
});

test('list_values gives the body of /api/values', async () => {
  const w = world(), { body } = await w.legacy('tools/call', { name: 'list_values' });
  assert.equal(body.result.structuredContent.values.length, 2);
  assert.deepEqual(same(body.result.structuredContent), same(await w.api('values')));
});

test('each call is logged once as via mcp, without the text asked; nothing else is logged', async () => {
  for (const [state, args] of ASKS) {
    const w = world(), { body } = await w.modern('tools/call', { name: 'get_value', arguments: args });
    assert.equal(w.events.length, 1);
    const { event, properties: p } = w.events[0];
    assert.deepEqual([event, p.via, p.endpoint, p.state, p.fill_id], ['oracle_fill', 'mcp', 'value', state, body.result.structuredContent.fill.id]);
    assert.doesNotMatch(JSON.stringify(w.events), /真空|light|newton/);
  }
  const w = world();
  await w.legacy('initialize', {}); await w.legacy('tools/list'); await w.modern('server/discover'); await w.modern('tools/call', { name: 'nope' });
  assert.equal(w.events.length, 0);
  await w.api('value?id=c');
  assert.equal(w.events[0].properties.via, 'api');
});

test('a log that is down is admitted; a source that is down is an error without a value', async (t) => {
  t.mock.method(console, 'error', () => {});
  const call = async (f) => (await world(f).legacy('tools/call', { name: 'get_value', arguments: { id: 'c' } })).body.result;
  const unlogged = await call({ log: 500 });
  assert.deepEqual([unlogged.isError, unlogged.structuredContent.value.number, unlogged.structuredContent.fill.logged], [false, 299792458, false]);
  const down = await call({ source: 500 });
  assert.deepEqual([down.isError, down.structuredContent.state, down.structuredContent.value], [true, 'unreachable', undefined]);
});

test('arguments that are not text are a bad request, not a crash', async () => {
  for (const args of [{ id: 5 }, { q: ['c'] }, { id: { a: 1 } }, { id: 'c', q: 5 }, { q: 'x'.repeat(201) }])
    assert.equal((await world().legacy('tools/call', { name: 'get_value', arguments: args })).body.result.structuredContent.state, 'bad-request', JSON.stringify(args));
  for (const params of [{ name: 'get_value', arguments: [] }, { name: 'constructor' }, {}])
    assert.equal((await world().legacy('tools/call', params)).body.error.code, -32602, JSON.stringify(params));
});

test('legacy era: initialize picks the version, ping answers, no session is made', async () => {
  const { legacy } = world();
  for (const [asked, got] of [['2025-11-25', '2025-11-25'], ['2025-06-18', '2025-06-18'], ['2025-03-26', '2025-11-25'], [undefined, '2025-11-25']]) {
    const { headers, body } = await legacy('initialize', { protocolVersion: asked });
    assert.deepEqual([body.result.protocolVersion, body.result.serverInfo.name, headers.get('mcp-session-id')], [got, 'openoracle', null]);
  }
  assert.deepEqual((await legacy('ping')).body.result, {});
  const unknown = await legacy('resources/list');
  assert.deepEqual([unknown.status, unknown.body.error.code], [200, -32601]);
});

test('2026-07-28: discover and tools/list carry the required fields; unknown methods are 404', async () => {
  const { modern } = world();
  const d = (await modern('server/discover')).body.result, t = (await modern('tools/list')).body.result;
  assert.deepEqual(d.supportedVersions, [V, '2025-11-25', '2025-06-18']);
  for (const r of [d, t]) assert.deepEqual([r.resultType, r.cacheScope, r.ttlMs > 0, r._meta[M + 'serverInfo'].name], ['complete', 'public', true, 'openoracle']);
  assert.deepEqual(t.tools.map((x) => [x.name, x.annotations.readOnlyHint]), [['get_value', true], ['list_values', true], ['prepare_correction', true]]);
  for (const m of ['ping', 'initialize', 'resources/list']) {
    const r = await modern(m);
    assert.deepEqual([r.status, r.body.error.code, r.body.id], [404, -32601, 'a'], m);
  }
});

test('2026-07-28: headers must match the body', async () => {
  const { modern, post } = world(), call = { name: 'get_value', arguments: { id: 'c' } };
  assert.equal((await modern('tools/call', call, { 'mcp-name': '=?base64?Z2V0X3ZhbHVl?=' })).status, 200);
  for (const [headers, meta, code] of [[{ 'mcp-method': 'tools/list' }, {}, -32020], [{ 'mcp-name': 'list_values' }, {}, -32020], [{ 'mcp-name': '=?base64?%?=' }, {}, -32020],
    [{ 'mcp-protocol-version': '2025-11-25' }, {}, -32020], [{ 'mcp-protocol-version': '1900-01-01' }, { [M + 'protocolVersion']: '1900-01-01' }, -32022], [{}, { [M + 'clientCapabilities']: undefined }, -32602]]) {
    const r = await modern('tools/call', call, headers, meta);
    assert.deepEqual([r.status, r.body.error.code, r.body.result], [400, code, undefined], JSON.stringify([headers, meta]));
  }
  const bare = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
  assert.equal((await post(bare, { 'mcp-protocol-version': V })).body.error.code, -32602);
  const old = await post(bare, { 'mcp-protocol-version': '2024-11-05' });
  assert.deepEqual([old.status, old.body.error.code, old.body.error.data.requested], [400, -32022, '2024-11-05']);
  assert.equal((await post(bare, { 'mcp-protocol-version': '2025-06-18' })).status, 200);
});

test('transport: notifications, bad JSON, batches, other methods, CORS', async () => {
  const { post } = world();
  const note = await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.deepEqual([note.status, note.body], [202, '']);
  for (const [body, code] of [['{oops', -32700], [[{ jsonrpc: '2.0', id: 1, method: 'ping' }], -32600], ['null', -32600], [{ id: 1, method: 'ping' }, -32600], [{ jsonrpc: '2.0', id: null, method: 'ping' }, -32600], [{ jsonrpc: '2.0', id: 1, method: 'ping', params: [] }, -32602]]) {
    const r = await post(body);
    assert.deepEqual([r.status, r.body.error.code], [400, code], JSON.stringify(body));
  }
  for (const method of ['GET', 'DELETE']) {
    const r = await handleMcp(new Request(URL_, { method }));
    assert.deepEqual([r.status, r.headers.get('allow')], [405, 'POST, OPTIONS'], method);
  }
  const pre = await handleMcp(new Request(URL_, { method: 'OPTIONS' }), { version: 'abc' });
  assert.deepEqual([pre.status, pre.headers.get('access-control-allow-origin'), pre.headers.get('x-openoracle-version')], [204, '*', 'abc']);
  for (const h of ['mcp-protocol-version', 'mcp-method', 'mcp-name']) assert.ok(pre.headers.get('access-control-allow-headers').includes(h), h);
});

test('the deployed function limits first: request 61 is a JSON-RPC 429', async () => {
  const [limit, serve] = onRequest;
  assert.equal(onRequest.length, 2);
  const request = () => new Request(URL_, { method: 'POST', headers: { 'cf-connecting-ip': '1.1.1.1' }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' });
  const hit = () => { const r = request(); return limit({ request: r, next: () => serve({ request: r, env: {} }) }); };
  for (let i = 0; i < 60; i++) assert.equal((await hit()).status, 200);
  const res = await hit(), body = await res.json();
  assert.deepEqual([res.status, body.jsonrpc, body.error.code], [429, '2.0', -32029]);
});

test('the page, llms.txt, READMEs and publish config match the MCP server', () => {
  const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  const html = read('index.html'), I = JSON.parse(/const I=(\{.*\});\n/.exec(html)[1]);
  assert.ok(JSON.parse(read('dawn-publish.json')).functions.includes('/mcp'));
  for (const [name, s] of [['static page', html.split('<script>')[0]], ['en', I.en.sections], ['zh', I.zh.sections], ['llms.txt', read('llms.txt')], ['README.md', read('README.md')], ['README.en.md', read('README.en.md')]]) {
    assert.ok(s.includes('https://openoracle.dawnstudio.app/mcp'), `${name} gives the endpoint`);
    for (const t of TOOLS) assert.ok(s.includes(t.name), `${name} names ${t.name}`);
  }
  assert.match(I.en.status, /MCP/); assert.match(I.zh.status, /MCP/);
  assert.doesNotMatch(html, /Next: an MCP server|下一步：以同一批答案提供 MCP/);
});
