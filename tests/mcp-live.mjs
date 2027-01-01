#!/usr/bin/env node
// Live check of /mcp with the official MCP SDK clients: node tests/mcp-live.mjs [base] [commit]. Exit 1 on any mismatch.
//   npm install --no-save @modelcontextprotocol/client@2 @modelcontextprotocol/sdk@1
// v2 speaks 2026-07-28, v1 speaks 2025-11-25. Both must give what /api/value and /api/values give, logged.
// With a commit, first waits (up to 2 min) until /mcp reports it five times in a row: a rollout answers from old and new for a while.
import assert from 'node:assert/strict';
import { room } from './room.mjs';
import * as v2 from '@modelcontextprotocol/client';
import { Client as V1Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport as V1Transport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

// Reading a CI log needs a login; an annotation does not.
process.on('uncaughtException', (e) => {
  console.error(e);
  if (process.env.GITHUB_ACTIONS) console.log(`::error title=mcp-live::${String(e?.message ?? e).slice(0, 1500).replace(/%/g, '%25').replace(/\r?\n/g, '%0A')}`);
  process.exit(1);
});

const base = (process.argv[2] || 'https://openoracle.dawnstudio.app').replace(/\/$/, ''), url = new URL(base + '/mcp'), sha = process.argv[3];
for (let i = 0, streak = 0; sha && streak < 5; i++) {
  const seen = await fetch(url, { method: 'OPTIONS' }).then((r) => r.headers.get('x-openoracle-version'), (e) => e.message);
  streak = seen === sha ? streak + 1 : 0;
  assert.ok(i < 60, `/mcp never settled on ${sha} (last: ${seen})`);
  await new Promise((r) => setTimeout(r, streak ? 200 : 2000));
}
const api = async (path) => (await fetch(base + path, { signal: AbortSignal.timeout(20000) })).json();
const same = ({ fill, ...rest }) => rest;
await room(base, 50);
const ASKS = [[{ id: 'c' }, 'found'], [{ id: 'dawn.canon.premise' }, 'found'], [{ id: 'product.openoracle' }, 'found'], [{ q: 'G' }, 'found'], [{ q: '圓周率' }, 'found'], [{ q: 'speed of light' }, 'ambiguous'], [{ id: 'hubble' }, 'refused'], [{ q: 'newton' }, 'none']];
const want = await Promise.all(ASKS.map(([args]) => api('/api/value?' + new URLSearchParams(args)))), list = await api('/api/values');
const FIX = { id: 'c', claim: 'A live check; not a correction.', source: 'https://example.org/' }, report = await api('/api/correction?' + new URLSearchParams(FIX));
const info = { name: 'openoracle-live-check', version: '1.0.0' };

for (const [label, client, transport] of [
  ['SDK v2, 2026-07-28', new v2.Client(info, { versionNegotiation: { mode: { pin: '2026-07-28' } } }), new v2.StreamableHTTPClientTransport(url)],
  ['SDK v1, 2025-11-25', new V1Client(info), new V1Transport(url)],
]) {
  await client.connect(transport);
  assert.equal(client.getServerVersion()?.name, 'openoracle', label);
  assert.deepEqual((await client.listTools()).tools.map((t) => t.name), ['get_value', 'list_values', 'prepare_correction'], label);
  for (const [i, [args, state]] of ASKS.entries()) {
    const r = await client.callTool({ name: 'get_value', arguments: args }), got = r.structuredContent, name = `${label} ${JSON.stringify(args)}`;
    assert.deepEqual([got.state, r.isError, got.fill.logged], [state, false, true], name);
    assert.deepEqual(same(got), same(want[i]), `${name} equals /api/value`);
    console.log(`ok ${name} -> ${state} ${got.value?.text ?? got.value?.name.en ?? ''} fill ${got.fill.id}`);
  }
  const all = (await client.callTool({ name: 'list_values', arguments: {} })).structuredContent;
  assert.deepEqual(same(all), same(list), `${label} list_values equals /api/values`);
  assert.equal(all.fill.logged, true, label);
  assert.equal((await client.callTool({ name: 'get_value', arguments: {} })).isError, true, `${label}: a call without id or q is an error`);
  const fix = (await client.callTool({ name: 'prepare_correction', arguments: FIX })).structuredContent;
  assert.deepEqual([fix.state, fix.sent, fix.fill.logged], ['ready', false, true], label);
  assert.deepEqual(same(fix), same(report), `${label} prepare_correction equals /api/correction`);
  await client.close();
  console.log(`mcp live ok: ${label}, ${all.values.length} values`);
}
