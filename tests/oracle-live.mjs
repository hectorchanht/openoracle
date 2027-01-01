#!/usr/bin/env node
// Live smoke of the deployed Oracle: node tests/oracle-live.mjs [base] [commit]. Exit 1 on any mismatch.
// With a commit, first waits (up to 10 min) until the deployment reports it.
import assert from 'node:assert/strict';
import { SOURCE_URL, FACTS_URL, PRODUCTS_URL, resolve, resolveFact, resolveProduct } from '../functions/_oracle.js';
import { room } from './room.mjs';

const base = (process.argv[2] || 'https://openoracle.dawnstudio.app').replace(/\/$/, ''), sha = process.argv[3];
const get = async (path) => { const res = await fetch(base + path, { signal: AbortSignal.timeout(20000) }); return { res, body: await res.json().catch(() => ({})) }; };

for (let i = 0; sha; i++) {
  const seen = await get('/api/value').then((r) => r.res.headers.get('x-openoracle-version'), (e) => e.message);
  if (seen === sha) break;
  assert.ok(i < 40, `the deployment never reported ${sha} (last: ${seen})`);
  await new Promise((r) => setTimeout(r, 15000));
}
await room(base, 25);
const source = await (await fetch(SOURCE_URL)).json();
const { res, body } = await get('/api/values');
assert.equal(res.status, 200);
assert.deepEqual(body.values.map((e) => [e.value.id, e.value.number]), source.values.map((e) => [e.id, e.num]), 'the Oracle lists exactly what DawnSci holds');
assert.equal(body.fill.logged, true, 'the listing was logged');
for (const [query, status, ask] of [['id=c', 200, { id: 'c' }], ['q=G', 200, { q: 'G' }], ['q=%E5%9C%93%E5%91%A8%E7%8E%87', 200, { q: '圓周率' }], ['q=speed+of+light', 200, { q: 'speed of light' }], ['id=hubble', 200, { id: 'hubble' }], ['q=newton', 404, { q: 'newton' }]]) {
  const r = await get('/api/value?' + query), want = resolve(source, ask);
  assert.equal(r.res.status, status, query);
  for (const k of Object.keys(want)) assert.deepEqual(r.body[k], want[k], `${query}: ${k}`);
  assert.equal(r.body.fill.logged, true, `${query} was logged`);
  console.log(`ok ${query} -> ${r.body.state} ${r.body.value?.text ?? ''} fill ${r.body.fill.id}`);
}
const facts = await (await fetch(FACTS_URL)).json(), live = facts.refs.filter((r) => !r.withdrawn);
assert.ok(live.length > 0, 'OpenVehicle holds at least one fact');
for (const id of [live[0].id, live.at(-1).id, 'dawn.canon.no-such-fact']) {
  const r = await get('/api/value?id=' + encodeURIComponent(id)), want = resolveFact(facts, id);
  assert.equal(r.res.status, want.state === 'none' ? 404 : 200, id);
  for (const k of Object.keys(want)) assert.deepEqual(r.body[k], want[k], `${id}: ${k}`);
  assert.equal(r.body.fill.logged, true, `${id} was logged`);
  console.log(`ok ${id} -> ${r.body.state} ${r.body.label?.grade ?? ''} ${r.body.source?.url ?? ''} fill ${r.body.fill.id}`);
}
// Products: equal to the registry file, and to what OpenCanon's published client reads from it.
const registry = await (await fetch(PRODUCTS_URL)).json();
const client = await (await fetch('https://opencanon.dawnstudio.app/v1/canon.js')).text();
new Function(client)(); // a classic script: it sets globalThis.OpenCanon
const canon = await globalThis.OpenCanon.read('registry');
assert.ok(canon.ok, `OpenCanon reads the registry: ${canon.error ?? ''}`);
for (const id of ['product.openoracle', `product.${registry.products.find((p) => p.zh)?.slug ?? registry.products[0].slug}`, 'product.no-such-product']) {
  const r = await get('/api/value?id=' + id), want = resolveProduct(registry, id), c = canon.value.products.find((p) => `product.${p.slug}` === id);
  assert.equal(r.res.status, want.state === 'none' ? 404 : 200, id);
  for (const k of Object.keys(want)) assert.deepEqual(r.body[k], want[k], `${id}: ${k}`);
  const got = r.body.value;
  assert.deepEqual(got && [got.name.en, got.status, got.statusMeaning, got.url, got.description.en, got.description.zh], c && [c.name, c.status, canon.value.statuses[c.status], c.url, c.descEn, c.descZh], `${id} equals OpenCanon's read`);
  assert.equal(r.body.fill.logged, true, `${id} was logged`);
  console.log(`ok ${id} -> ${r.body.state} ${r.body.label?.grade ?? ''} ${got?.name.en ?? ''} fill ${r.body.fill.id}`);
}
// Corrections: each owner's queue is open to read, and GitHub carries the longest report through its login.
for (const [id, repo] of [['c', 'dawnsci'], [live[0].id, 'openvehicle'], ['product.openoracle', 'dawn-studio']]) {
  let r;
  for (let n = 400; n > 0; n -= 50) { // the longest claim that is taken
    r = await get('/api/correction?' + new URLSearchParams({ id, claim: '光'.repeat(n), source: 'https://example.org/' }));
    if (r.res.status === 200) break;
  }
  assert.deepEqual([r.res.status, r.body.state, r.body.fill.logged], [200, 'ready', true], id);
  const [form, queue] = await Promise.all([r.body.send, r.body.owner.queue].map((u) => fetch(u, { signal: AbortSignal.timeout(20000) })));
  const back = new URL(new URL(form.url).searchParams.get('return_to') ?? form.url);
  assert.deepEqual([form.status, back.pathname, back.searchParams.get('body')], [200, `/hectorchanht/${repo}/issues/new`, r.body.report.body], `${id}: the login comes back to the whole report`);
  assert.deepEqual([queue.status, new URL(queue.url).pathname], [200, `/hectorchanht/${repo}/issues`], `${id}: the queue is public`);
  console.log(`ok correction ${id} -> ${repo}, link of ${r.body.send.length} characters, fill ${r.body.fill.id}`);
}
// The id forms of the three owners must stay apart.
for (const id of [...source.values, ...source.refused].map((e) => e.id)) assert.ok(!id.includes('.'), `DawnSci id "${id}" holds a dot`);
for (const r of facts.refs) assert.match(r.id, /^dawn\./);
console.log(`live ok: ${body.values.length} values, version ${res.headers.get('x-openoracle-version')}`);
