// scripts/dawn-chrome.mjs is the CI gate for the shared header/footer: it must never pass silently.
// The remote component is replaced through a preloaded fetch stub, so no network is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const script = fileURLToPath(new URL('../scripts/dawn-chrome.mjs', import.meta.url));
function run(component, { args = ['check'], status = 200 } = {}) {
  const stub = `globalThis.fetch = async () => new Response(${JSON.stringify(component)}, { status: ${status} });`;
  return spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(stub), script, ...args], { encoding: 'utf8' });
}

test('check passes when the component says OK', () => {
  const r = run("console.log('dawn-chrome: OK (v1)')");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /dawn-chrome: OK/);
});

test('check fails when the component exits 0 without saying OK', () => {
  const r = run('');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /component did not run/);
});

test('drift keeps the component exit code and message', () => {
  const r = run("console.error('drift'); process.exit(3)");
  assert.equal(r.status, 3);
  assert.match(r.stderr, /drift/);
});

test('an unreachable component fails', () => {
  const r = run('', { status: 503 });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /HTTP 503/);
});

test('the command and the repo root reach the component; default is check', () => {
  const echo = "console.log('dawn-chrome: OK ' + JSON.stringify(process.argv.slice(2)))";
  const root = path.resolve(path.dirname(script), '..');
  for (const [args, cmd] of [[['sync'], 'sync'], [[], 'check']]) {
    const r = run(echo, { args });
    assert.deepEqual(JSON.parse(r.stdout.replace('dawn-chrome: OK ', '')), [cmd, root]);
  }
});

test('no network at all fails, also for sync', () => {
  const offline = 'data:text/javascript,' + encodeURIComponent("globalThis.fetch = async () => { throw new TypeError('offline'); };");
  for (const cmd of ['check', 'sync']) {
    const r = spawnSync(process.execPath, ['--import', offline, script, cmd], { encoding: 'utf8' });
    assert.notEqual(r.status, 0, cmd);
    assert.match(r.stderr, /offline/);
  }
});

test('a component killed by a signal fails', () => {
  assert.equal(run("process.kill(process.pid, 'SIGKILL')").status, 1);
});

test('the fetched component is deleted after the run', () => {
  const r = run("console.log('dawn-chrome: OK ' + process.argv[1])");
  const file = r.stdout.trim().replace('dawn-chrome: OK ', '');
  assert.match(file, /dawn-chrome\.mjs$/);
  assert.equal(fs.existsSync(path.dirname(file)), false);
});
