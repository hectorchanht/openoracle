// Default-deny publishing (functions/_middleware.js): a repo-only file must never reach the public.
// Run: node --test tests/*.test.mjs   (Node >= 22.15, no dependencies, no network)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

// Pages' bundler imports JSON without an import attribute; plain Node needs it wrapped as a module.
registerHooks({
  load(url, context, next) {
    if (!url.startsWith('file:') || !url.endsWith('.json')) return next(url, context);
    return { format: 'module', shortCircuit: true, source: 'export default ' + fs.readFileSync(new URL(url), 'utf8') };
  },
});
const { isPublic, onRequest } = await import('../functions/_middleware.js');
const routes = JSON.parse(fs.readFileSync(new URL('../_routes.json', import.meta.url), 'utf8'));

async function ask(path, method = 'GET') {
  const seen = { served: false, assets: [] };
  const res = await onRequest({
    request: new Request('https://openoracle.dawnstudio.app' + path, { method }),
    env: { ASSETS: { fetch: async (u) => { seen.assets.push(new URL(u).pathname); return new Response('NOT FOUND PAGE'); } } },
    next: async () => { seen.served = true; return new Response('ASSET'); },
  });
  return { res, body: await res.text(), ...seen };
}

test('every allowlisted path is served', async () => {
  for (const p of routes.exclude) assert.equal((await ask(p)).served, true, p);
});

test('every allowlisted file exists in the repo', () => {
  for (const p of routes.exclude) {
    const file = p === '/' ? 'index.html' : p === '/404' ? '404.html' : p.slice(1);
    assert.ok(fs.existsSync(new URL('../' + file, import.meta.url)), file);
  }
});

test('spellings Pages redirects to a published page pass through', () => {
  for (const p of ['/index.html', '/index', '/404.html', '/404/']) assert.equal(isPublic(p), true, p);
});

const PRIVATE = ['/README.md', '/README.en.md', '/_routes.json', '/dawn-publish.json', '/functions/_middleware.js',
  '/scripts/dawn-chrome.mjs', '/.smoke/check-site.py', '/.github/workflows/smoke.yml', '/tests/middleware.test.mjs', '/no-such-page'];

test('repo-only paths answer the 404 page and never reach the asset', async () => {
  for (const p of PRIVATE) {
    const r = await ask(p);
    assert.equal(r.served, false, p);
    assert.equal(r.res.status, 404, p);
    assert.equal(r.body, 'NOT FOUND PAGE', p);
    assert.deepEqual(r.assets, ['/404'], p);
  }
});

test('encoded, doubled, suffixed and case variants do not get around the allowlist', async () => {
  for (const p of ['/README%2Emd', '//README.md', '/README.md/', '/README.md.html', '/README.md?x=/og.png',
    '/.github%2Fworkflows%2Fsmoke.yml', '/og.png/../README.md', '/OG.PNG', '/og.png.bak', '/og.png/README.md']) {
    const r = await ask(p);
    assert.equal(r.served, false, p);
    assert.equal(r.res.status, 404, p);
  }
});

test('the 404 answer is uncached HTML with the security headers', async () => {
  const { res } = await ask('/README.md');
  assert.match(res.headers.get('content-type'), /^text\/html/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
});

test('HEAD on a private path is 404 with no body', async () => {
  const r = await ask('/README.md', 'HEAD');
  assert.equal(r.res.status, 404);
  assert.equal(r.res.body, null);
});

// The hand-written PRIVATE list above cannot know files added later; this one reads the repo.
test('no tracked repo-only file is public, and the function sees every path not allowlisted', () => {
  assert.deepEqual(routes.include, ['/*']);
  const root = fileURLToPath(new URL('..', import.meta.url));
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const repoOnly = files.filter((f) => /^[._]|^(functions|scripts|tests|docs)\/|\.md$|^dawn-publish\.json$/.test(f));
  assert.ok(repoOnly.includes('.smoke/check-site.py') && repoOnly.includes('README.md'));
  assert.deepEqual(repoOnly.filter((f) => isPublic('/' + f)), []);
});

test('other methods on a private path are 404 too', async () => {
  for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) {
    const r = await ask('/README.md', method);
    assert.deepEqual([r.served, r.res.status], [false, 404], method);
  }
});
