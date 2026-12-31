// What the public pages point at: a file a page needs but the allowlist lacks answers 404 on the live site.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (f) => fs.readFileSync(new URL('../' + f, import.meta.url));
const json = (f) => JSON.parse(read(f));
const html = read('index.html').toString(), notFound = read('404.html').toString();
const manifest = json('site.webmanifest'), origin = 'https://' + json('dawn-publish.json').host;
const allowed = json('_routes.json').exclude, functions = json('dawn-publish.json').functions;
const published = (p) => allowed.includes(p) || functions.some((f) => (f.endsWith('*') ? p.startsWith(f.slice(0, -1)) : p === f));

const attr = (tag, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
const tags = (doc, name) => doc.match(new RegExp(`<${name}\\b[^>]*>`, 'g')) ?? [];
const meta = (key) => tags(html, 'meta').filter((m) => (attr(m, 'property') ?? attr(m, 'name')) === key).map((m) => attr(m, 'content'));
const rel = (name) => tags(html, 'link').filter((l) => attr(l, 'rel') === name);
const pngSize = (f) => { const b = read(f); assert.equal(b.toString('latin1', 1, 4), 'PNG', f); return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`; };

test('every same-site address the pages and the manifest use is published', () => {
  const pages = [html, notFound].flatMap((d) => [...d.split('<script>')[0].matchAll(/\s(?:href|src|content)="((?:\/|https:)[^"]*)"/g)].map((m) => m[1]));
  const refs = [...pages, manifest.start_url, ...manifest.icons.map((i) => i.src)]
    .map((r) => new URL(r, origin)).filter((u) => u.origin === origin).map((u) => u.pathname);
  for (const p of ['/', '/og.png', '/icon-192.png', '/site.webmanifest']) assert.ok(refs.includes(p), `not collected: ${p}`);
  for (const p of refs) assert.ok(published(p), `${p} is used but neither on the allowlist nor a function`);
  for (const p of ['/README.md', '/api', '/mcp/x']) assert.equal(published(p), false, p);
});

test('icons and the share image have the size they declare', () => {
  for (const i of manifest.icons) assert.equal(pngSize(i.src.slice(1)), i.sizes, i.src);
  for (const l of rel('icon').filter((x) => attr(x, 'type') === 'image/png')) assert.equal(pngSize(attr(l, 'href').slice(1)), attr(l, 'sizes'));
  assert.equal(pngSize('og.png'), `${meta('og:image:width')}x${meta('og:image:height')}`);
});

test('search and share metadata agree with each other and with the host', () => {
  const title = /<title>([^<]+)<\/title>/.exec(html)[1], [description] = meta('description');
  assert.ok(description);
  assert.deepEqual(rel('canonical').map((l) => attr(l, 'href')), [origin + '/']);
  for (const [key, want] of Object.entries({
    'og:url': origin + '/', 'og:title': title, 'twitter:title': title, 'og:description': description, 'twitter:description': description,
    'og:image': origin + '/og.png', 'twitter:image': origin + '/og.png', 'twitter:card': 'summary_large_image',
  })) assert.deepEqual(meta(key), [want], key);
  assert.deepEqual(meta('robots'), [], 'the homepage must stay indexable');
});

test('the 404 page works without its shared script: not indexed, bilingual, with a way home', () => {
  const body = notFound.replace(/<script[\s\S]*?<\/script>/g, '');
  assert.match(body, /<meta name="robots" content="noindex">/);
  assert.match(body, /not here/);
  assert.match(body, /找不到/);
  assert.match(body, /<a href="\/">/);
  assert.match(notFound, /<script src="https:\/\/dawnstudio\.app\/lib\/dawn-404\/v1\/dawn-404\.js" data-product="openoracle"/);
});
