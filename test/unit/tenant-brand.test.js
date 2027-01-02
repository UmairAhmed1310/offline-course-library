import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { join } from 'node:path';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(readFileSync(join(root, 'tenant-brand.js'), 'utf8'), sandbox);
const { start, accent } = sandbox.olibTenantBrand;

const HOST = 'learn.example.org';
const KEY = 'olib-brand:' + HOST;
const brand = (over = {}) => ({ schema: 'olib-brand/1', host: HOST, name: 'Example Centre', color: '#14532d', ...over });
function env({ status = 200, body = brand(), fail = false, saved, hostname = HOST } = {}) {
  const el = () => ({ textContent: 'Library', content: '#ffffff', setAttribute(k, v) { this[k] = v; } });
  const names = [el(), el()], metas = [el(), el()], manifests = [Object.assign(el(), { href: '/manifest.webmanifest' })], store = new Map(saved ? [[KEY, saved]] : []), asked = [];
  return {
    names, metas, manifests, store, asked, hostname,
    document: { title: 'Library', querySelectorAll: q => (q === '[data-brand-name]' ? names : q === 'meta[name="theme-color"]' ? metas : q === 'link[rel="manifest"]' ? manifests : []) },
    storage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) },
    fetch: async url => { asked.push(url); if (fail) throw new Error('offline'); return { ok: status === 200, status, json: async () => { if (body === 'bad') throw new Error('x'); return body; } }; },
  };
}

describe('DEP-02b: tenant brand loader', () => {
  it('asks only for its own host and applies name and colour', async () => {
    const e = env({ hostname: 'Learn.Example.ORG.' });
    assert.equal(await start(e), 'fresh');
    assert.deepEqual(e.asked, ['/tenants-public/learn.example.org.json']);
    assert.equal(e.document.title, 'Example Centre');
    assert.ok(e.names.every(n => n.textContent === 'Example Centre'));
    assert.ok(e.metas.every(m => m.content === '#14532d'));
    assert.ok(e.manifests.every(m => m.href === '/tenants-public/learn.example.org.webmanifest'));
    assert.ok(e.store.has(KEY));
  });
  it('never builds a path from an odd host name', async () => {
    for (const hostname of ['localhost', '127.0.0.1', '[::1]', '../x.example.org', 'a/b.org', '']) {
      const e = env({ hostname });
      assert.equal(await start(e), 'none', hostname);
      assert.deepEqual(e.asked, []);
    }
  });
  const bad = [brand({ host: 'other.example.org' }), brand({ schema: 'olib-brand/3' }), brand({ schema: 'olib-brand/2' }), brand({ logo: '' }), brand({ name: ' ' }), brand({ name: 'x'.repeat(81) }), brand({ name: 5 }),
    brand({ color: 'red' }), brand({ color: '#14532d;x' }), brand({ extra: 1 }), null, 'bad'];
  it('ignores a bad file and forgets the saved copy', async () => {
    for (const body of bad) {
      const e = env({ body });
      assert.equal(await start(e), 'none', JSON.stringify(body));
      assert.equal(e.document.title, 'Library');
      assert.equal(e.manifests[0].href, '/manifest.webmanifest');
      const old = env({ body, saved: JSON.stringify(brand()) });
      await start(old);
      assert.equal(old.store.has(KEY), false);
      assert.equal(old.manifests[0].href, '/manifest.webmanifest');
    }
  });
  it('keeps the saved brand when offline or on a server error, and forgets it on 404', async () => {
    for (const o of [{ fail: true }, { status: 503 }]) {
      const e = env({ ...o, saved: JSON.stringify(brand()) });
      assert.equal(await start(e), 'saved');
      assert.equal(e.document.title, 'Example Centre');
      assert.ok(e.store.has(KEY));
      assert.equal(await start(env(o)), 'none');
    }
    const gone = env({ status: 404, saved: JSON.stringify(brand()) });
    assert.equal(await start(gone), 'none');
    assert.equal(gone.store.has(KEY), false);
  });
  it('does not trust the saved copy and survives blocked storage', async () => {
    for (const saved of ['{', JSON.stringify(brand({ host: 'other.example.org' }))]) {
      const e = env({ fail: true, saved });
      assert.equal(await start(e), 'none');
      assert.equal(e.document.title, 'Library');
    }
    const e = env();
    e.storage = null;
    assert.equal(await start(e), 'fresh');
    assert.equal(e.document.title, 'Example Centre');
  });
  it('uses the platform manifest for an unknown host and when an active brand file is removed', async () => {
    const unknown = env({ hostname: 'unknown.example.org', status: 404 });
    assert.equal(await start(unknown), 'none');
    assert.equal(unknown.manifests[0].href, '/manifest.webmanifest');
    const old = env({ status: 404, saved: JSON.stringify(brand()) });
    assert.equal(await start(old), 'none');
    assert.equal(old.manifests[0].href, '/manifest.webmanifest');
  });
  it('accepts what the brand command prints', async () => {
    const run = spawnSync(process.execPath, ['tools/hosted-tenant.mjs', 'brand', 'config/hosting/tenants.example.json', 'example-centre'], { cwd: root, encoding: 'utf8' });
    assert.equal(run.status, 0);
    const body = JSON.parse(run.stdout);
    assert.deepEqual(Object.keys(body).sort(), ['attribution', 'color', 'host', 'logo', 'name', 'schema']);
    assert.equal(await start(env({ body, hostname: body.host })), 'fresh');
  });
});

const v2 = (over = {}) => brand({ schema: 'olib-brand/2', logo: 'assets/brand/logo.png', attribution: true, ...over });
function themed(body) {
  const e = env({ body }), props = {};
  const mark = () => ({ hidden: null, setAttribute(k, v) { this[k] = v; } });
  const logo = mark(), credit = mark(), base = e.document.querySelectorAll;
  e.document.documentElement = { style: { setProperty: (k, v) => { props[k] = v; } } };
  e.document.querySelectorAll = q => (q === '[data-brand-logo]' ? [logo] : q === '[data-brand-attribution]' ? [credit] : base(q));
  return { ...e, props, logo, credit };
}
const lum = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
  .map(v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

describe('CFG-02: brand theme', () => {
  it('sets logo, accent and attribution', async () => {
    const e = themed(v2());
    assert.equal(await start(e), 'fresh');
    assert.equal(e.logo.src, '/assets/brand/logo.png');
    assert.equal(e.logo.alt, 'Example Centre');
    assert.equal(e.logo.hidden, false);
    assert.equal(e.credit.hidden, false);
    assert.equal(e.props['--ac'], accent('#14532d'));
    assert.ok(e.metas.every(m => m.content === '#14532d'));
  });
  it('hides what is switched off, and an older file keeps the attribution', async () => {
    const off = themed(v2({ logo: '', attribution: false }));
    await start(off);
    assert.equal(off.logo.hidden, true);
    assert.equal(off.logo.src, undefined);
    assert.equal(off.credit.hidden, true);
    const old = themed(brand());
    assert.equal(await start(old), 'fresh');
    assert.equal(old.logo.hidden, true);
    assert.equal(old.credit.hidden, false);
  });
  it('refuses a logo from anywhere else, and wrong types', async () => {
    for (const logo of ['https://x.example.org/a.png', '//x.example.org/a.png', '/assets/a.png', 'assets/../a.png', 'assets/a.gif', 'data:image/png;base64,x', 'assets/' + 'a'.repeat(200) + '.png', 5]) {
      assert.equal(await start(themed(v2({ logo }))), 'none', String(logo));
    }
    assert.equal(await start(themed(v2({ attribution: 'false' }))), 'none');
  });
  it('the accent is readable for any tenant colour', () => {
    const steps = ['00', '33', '66', '99', 'cc', 'ff'];
    for (const r of steps) for (const g of steps) for (const b of steps) {
      const c = accent('#' + r + g + b);
      assert.match(c, /^#[0-9a-f]{6}$/);
      assert.ok(ratio(c, '#ffffff') >= 4.5, `white text on ${c}`);
      assert.ok(ratio(c, '#1a2029') >= 3, `${c} on the dark card`);
    }
    assert.equal(accent('#3366cc'), '#3366cc'); // already in range: unchanged
  });
  it('leaves the standard colour to the app, which has its own dark shade', async () => {
    const e = themed(v2({ color: '#1F5FBF' }));
    await start(e);
    assert.deepEqual(e.props, {});
  });
});


describe('DEP-02.N01: hosted brand loader hookup', () => {
  it('loads the same-origin loader and exposes safe name and optional logo targets', () => {
    const html = readFileSync(join(root, 'index.html'), 'utf8');
    assert.match(html, /<script src="\/tenant-brand\.js" defer><\/script>/);
    assert.match(html, /<span data-brand-name>Offline Course Library<\/span>/);
    assert.match(html, /<img data-brand-logo hidden/);
  });
});
