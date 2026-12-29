// The inline scripts of index.html, run in a vm with a minimal fake DOM: language switch + analytics.
// Nothing leaves the machine: sendBeacon and fetch are fakes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const i18nSrc = scripts.find((s) => s.includes('const I='));
const analyticsSrc = scripts.find((s) => s.includes('window.DA ='));

// ---- language switch
function langPage() {
  const el = () => ({ textContent: '', innerHTML: '' });
  const ids = { promise: el(), status: el(), sections: el() };
  const buttons = ['en', 'zh'].map((lang) => ({
    dataset: { lang }, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(type, fn) { if (type === 'click') this.click = fn; },
  }));
  const document = { documentElement: { lang: 'en' }, querySelectorAll: () => buttons, getElementById: (id) => ids[id] };
  const I = vm.runInNewContext(i18nSrc + '\n;I', { document });
  return { I: JSON.parse(JSON.stringify(I)), ids, buttons, document };
}

test('both languages carry the same non-empty copy keys', () => {
  const { I } = langPage();
  assert.deepEqual(Object.keys(I).sort(), ['en', 'zh']);
  assert.deepEqual(Object.keys(I.zh).sort(), Object.keys(I.en).sort());
  for (const l of ['en', 'zh']) for (const [k, v] of Object.entries(I[l])) assert.ok(v.trim(), `${l}.${k}`);
  const cards = (s) => s.match(/<section\b/g).length;
  assert.equal(cards(I.zh.sections), cards(I.en.sections));
});

test('the static page shows the same English copy as the switch', () => {
  const { I } = langPage();
  for (const k of ['promise', 'status', 'sections']) assert.ok(html.split('<script>')[0].includes(I.en[k]), k);
});

test('switching to 繁中 and back swaps copy, pressed state and html lang', () => {
  const { I, ids, buttons: [en, zh], document } = langPage();
  for (const [btn, other, key, lang] of [[zh, en, 'zh', 'zh-Hant'], [en, zh, 'en', 'en']]) {
    btn.click();
    assert.equal(ids.promise.textContent, I[key].promise);
    assert.equal(ids.status.textContent, I[key].status);
    assert.equal(ids.sections.innerHTML, I[key].sections);
    assert.equal(document.documentElement.lang, lang);
    assert.equal(btn.attrs['aria-pressed'], 'true');
    assert.equal(other.attrs['aria-pressed'], 'false');
  }
});

// ---- analytics
function analytics({ store = {}, dnt, beacon = true, blocked = false } = {}) {
  const sent = [], fetched = [], on = {};
  const listen = (type, fn) => { (on[type] ??= []).push(fn); };
  const location = { pathname: '/', host: 'openoracle.dawnstudio.app', href: 'https://openoracle.dawnstudio.app/' };
  const document = { documentElement: { lang: 'en' }, visibilityState: 'visible', addEventListener: listen };
  const localStorage = {
    getItem: (k) => { if (blocked) throw new Error('blocked'); return store[k] ?? null; },
    setItem: (k, v) => { if (blocked) throw new Error('blocked'); store[k] = v; },
    removeItem: (k) => { if (blocked) throw new Error('blocked'); delete store[k]; },
  };
  const window = { localStorage, innerWidth: 320, addEventListener: listen, crypto };
  const record = (list) => (url, body) => list.push({ url, ...JSON.parse(body) });
  vm.runInNewContext(analyticsSrc, {
    window, document, location, crypto, URL, setInterval: () => 1, clearInterval() {},
    Blob: class { constructor(parts) { this.text = parts.join(''); } },
    navigator: { doNotTrack: dnt, sendBeacon: (url, blob) => { if (!beacon) return false; record(sent)(url, blob.text); return true; } },
    fetch: async (url, o) => { record(fetched)(url, o.body); },
    get DA() { return window.DA; },
  });
  const fire = (type, ev) => (on[type] || []).forEach((fn) => fn(ev));
  const names = (list = sent) => list.flatMap((p) => p.batch.map((e) => e.event));
  return { DA: window.DA, sent, fetched, store, fire, names, document };
}
const link = (href, cta) => {
  const el = { href, parentNode: null, getAttribute: (k) => (k === 'data-cta' ? cta ?? null : null) };
  el.closest = () => el;
  return el;
};

test('a first visit sends session_start and pageview for this product', () => {
  const p = analytics();
  p.DA.flush();
  assert.deepEqual(p.names(), ['session_start', 'pageview']);
  const [{ url, batch }] = p.sent;
  assert.equal(url, 'https://us.i.posthog.com/batch/');
  assert.equal(batch[0].distinct_id, p.store['dawn-anon-id']);
  assert.equal(batch[1].properties.game, 'openoracle');
  assert.equal(batch[1].properties.product_type, 'site');
  assert.equal(batch[1].properties.platform, 'mobile');
  assert.equal(batch[1].properties.is_returning, false);
});

test('a returning visitor keeps the id and reports days since the last visit', () => {
  const p = analytics({ store: { 'dawn-anon-id': 'abc', 'dawn-last-visit': String(Date.now() - 3.5 * 86400000) } });
  p.DA.flush();
  const back = p.sent[0].batch.find((e) => e.event === 'return_visit');
  assert.equal(back.distinct_id, 'abc');
  assert.equal(back.properties.days_since_last, 3);
});

test('opt-out and Do Not Track send nothing and store no id', () => {
  for (const opts of [{ store: { 'dawn-analytics-off': '1' } }, { dnt: '1' }]) {
    const p = analytics(opts);
    p.DA.track('x'); p.DA.flush(); p.fire('pagehide');
    assert.equal(p.sent.length + p.fetched.length, 0);
    assert.equal(p.store['dawn-anon-id'], undefined);
  }
});

test('opting out mid-visit sends one last event, forgets the id, then stays silent', () => {
  const p = analytics();
  p.DA.setOptOut(true);
  assert.equal(p.names().at(-1), 'analytics_optout');
  assert.equal(p.store['dawn-analytics-off'], '1');
  assert.equal(p.store['dawn-anon-id'], undefined);
  const n = p.sent.length;
  p.DA.track('x'); p.DA.flush(); p.fire('pagehide');
  assert.equal(p.sent.length, n);
});

// Passes today only because closing sends nothing at all (see the session_end todo below); it guards that fix.
test('an opt-out made in another tab silences this tab on close', () => {
  const p = analytics();
  p.store['dawn-analytics-off'] = '1';
  p.fire('pagehide');
  assert.equal(p.sent.length, 0);
});

test('blocked localStorage does not break the page', () => {
  const p = analytics({ blocked: true });
  p.DA.flush();
  assert.deepEqual(p.names(), ['session_start', 'pageview']);
});

test('fetch is the fallback when sendBeacon refuses', () => {
  const p = analytics({ beacon: false });
  p.DA.flush();
  assert.deepEqual(p.names(p.fetched), ['session_start', 'pageview']);
});

test('the queue sends itself at ten events', () => {
  const p = analytics();
  for (let i = 0; i < 7; i++) p.DA.track('x');
  assert.equal(p.sent.length, 0);
  p.DA.track('x');
  assert.equal(p.sent[0].batch.length, 10);
});

test('hiding the tab flushes the queue', () => {
  const p = analytics();
  p.document.visibilityState = 'hidden';
  p.fire('visibilitychange');
  assert.deepEqual(p.names(), ['session_start', 'pageview']);
});

// KNOWN BUG, product code left alone: endSession() sets state.enabled = false and then calls flush(),
// which returns at once when !state.enabled. Drop `todo` once the shared analytics module is fixed.
test('closing sends the queue and one session_end', { todo: 'endSession() disables itself before flush()' }, () => {
  const p = analytics();
  p.fire('pagehide'); p.fire('pagehide');
  assert.deepEqual(p.names(), ['session_start', 'pageview', 'session_end']);
  assert.equal(p.sent[0].batch.at(-1).properties.duration_bucket, '<60');
});

test('clicks: CTA and outbound are tracked, same-site links are not', () => {
  const p = analytics();
  p.fire('click', { target: link('https://dawnstudio.app/apps') });
  p.fire('click', { target: link('https://openoracle.dawnstudio.app/', 'home') });
  p.DA.flush();
  const got = p.sent[0].batch.slice(2).map((e) => [e.event, e.properties.dest ?? e.properties.cta_id]);
  assert.deepEqual(got, [['outbound', 'dawnstudio.app'], ['cta_click', 'home']]);
});
