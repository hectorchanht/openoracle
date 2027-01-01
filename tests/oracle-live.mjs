#!/usr/bin/env node
// Live smoke of the deployed Oracle: node tests/oracle-live.mjs [base] [commit]. Exit 1 on any mismatch.
// With a commit, first waits (up to 10 min) until the deployment reports it.
import assert from 'node:assert/strict';
import { SOURCE_URL, FACTS_URL, resolve, resolveFact } from '../functions/_oracle.js';

const base = (process.argv[2] || 'https://openoracle.dawnstudio.app').replace(/\/$/, ''), sha = process.argv[3];
const get = async (path) => { const res = await fetch(base + path, { signal: AbortSignal.timeout(20000) }); return { res, body: await res.json().catch(() => ({})) }; };

for (let i = 0; sha; i++) {
  const seen = await get('/api/value').then((r) => r.res.headers.get('x-openoracle-version'), (e) => e.message);
  if (seen === sha) break;
  assert.ok(i < 40, `the deployment never reported ${sha} (last: ${seen})`);
  await new Promise((r) => setTimeout(r, 15000));
}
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
console.log(`live ok: ${body.values.length} values, version ${res.headers.get('x-openoracle-version')}`);
