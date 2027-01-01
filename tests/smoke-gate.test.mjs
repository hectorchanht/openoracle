// .smoke/check-site.py is the only daily monitor of the live site: each fault it promises to catch must turn it red.
// Runs the real script on a temp copy of the site, and its live mode against a local server. No Chrome, no outside network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const ORIGIN = 'https://openoracle.dawnstudio.app';
const FILES = ['index.html', 'og.png', 'icon-192.png', 'favicon.svg', 'favicon.ico', 'favicon-32.png', 'apple-touch-icon.png', 'site.webmanifest', '.smoke/check-site.py'];

function copySite(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-gate-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const f of FILES) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.copyFileSync(path.join(root, f), path.join(dir, f));
  }
  return dir;
}
const edit = (dir, from, to) => {
  const f = path.join(dir, 'index.html'), before = fs.readFileSync(f, 'utf8'), after = before.replaceAll(from, to);
  assert.notEqual(after, before, `the fault was not planted: ${from}`);
  fs.writeFileSync(f, after);
};
async function check(dir, ...args) {
  const child = spawn('python3', [path.join(dir, '.smoke/check-site.py'), '--json', ...args], { env: { ...process.env, CHECK_SITE_CHROME: 'none', no_proxy: '*' } });
  let out = '', err = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { err += d; });
  const code = await new Promise((done, fail) => { child.on('error', fail); child.on('close', done); });
  assert.ok(out, err);
  const report = JSON.parse(out);
  return { code, report, failed: report.targets.flatMap((x) => x.checks.filter((c) => !c.pass).map((c) => c.check)) };
}

test('repo mode is green on the site as it is, and finds the repo from .smoke/', async (t) => {
  const r = await check(copySite(t), '--no-live');
  assert.deepEqual(r.failed, []);
  assert.equal(r.code, 0);
  assert.deepEqual(r.report.targets[0].checks.map((c) => c.check), ['load', 'text', 'goal', 'roadmap', 'lang', 'og', 'assets']);
});

const FAULTS = {
  'END GOAL section gone': ['goal', (d) => edit(d, 'END GOAL', 'X')],
  'ROADMAP section gone': ['roadmap', (d) => edit(d, /ROADMAP|Roadmap/g, 'X')],
  '繁中 button gone': ['lang', (d) => edit(d, '>繁中</button>', '>X</button>')],
  'share image missing': ['og', (d) => fs.rmSync(path.join(d, 'og.png'))],
  'share image of the wrong size': ['og', (d) => fs.copyFileSync(path.join(d, 'icon-192.png'), path.join(d, 'og.png'))],
  'share image tag gone': ['og', (d) => edit(d, 'property="og:image"', 'property="x"')],
  'icon missing': ['assets', (d) => fs.rmSync(path.join(d, 'icon-192.png'))],
};
for (const [name, [expected, plant]] of Object.entries(FAULTS)) {
  test(`repo mode goes red: ${name}`, async (t) => {
    const dir = copySite(t);
    plant(dir);
    const r = await check(dir, '--no-live');
    assert.deepEqual(r.failed, [expected]);
    assert.equal(r.code, 1);
  });
}

test('repo mode goes red: nearly empty page', async (t) => {
  const dir = copySite(t);
  edit(dir, /<div id="sections">[\s\S]*?<\/section>\s*<\/div>/g, '<div id="sections"></div>');
  const r = await check(dir, '--no-live');
  assert.ok(r.failed.includes('text'));
  assert.equal(r.code, 1);
});

test('repo mode without a homepage exits 2', async (t) => {
  const dir = copySite(t);
  fs.rmSync(path.join(dir, 'index.html'));
  assert.equal((await check(dir, '--no-live')).code, 2);
});

// The page is served with its own origin rewritten to the local server, so nothing is asked of the real site.
async function live(t, broken = {}) {
  const dir = copySite(t);
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    const f = path.join(dir, p === '/' ? 'index.html' : p.slice(1));
    const status = broken[p] ?? (fs.existsSync(f) ? 200 : 404);
    res.writeHead(status);
    if (status !== 200) return res.end();
    res.end(p === '/' ? fs.readFileSync(f, 'utf8').replaceAll(ORIGIN, base) : fs.readFileSync(f));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  return check(dir, '--live', base + '/');
}

test('live mode is green on a healthy site', async (t) => {
  const r = await live(t);
  assert.deepEqual(r.failed, []);
  assert.equal(r.code, 0);
});

test('live mode goes red when the homepage, the share image or an asset is down', async (t) => {
  for (const [broken, failed, code] of [
    [{ '/': 503 }, ['load'], 2],
    [{ '/og.png': 404 }, ['og'], 1],
    [{ '/favicon.svg': 404 }, ['assets'], 1],
  ]) {
    const r = await live(t, broken);
    assert.deepEqual(r.failed, failed);
    assert.equal(r.code, code);
  }
});
