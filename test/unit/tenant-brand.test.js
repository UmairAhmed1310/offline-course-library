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
const { start } = sandbox.olibTenantBrand;

const HOST = 'learn.example.org';
const KEY = 'olib-brand:' + HOST;
const brand = (over = {}) => ({ schema: 'olib-brand/1', host: HOST, name: 'Example Centre', color: '#14532d', ...over });
function env({ status = 200, body = brand(), fail = false, saved, hostname = HOST } = {}) {
  const el = () => ({ textContent: 'Library', content: '#ffffff', setAttribute(k, v) { this[k] = v; } });
  const names = [el(), el()], metas = [el(), el()], store = new Map(saved ? [[KEY, saved]] : []), asked = [];
  return {
    names, metas, store, asked, hostname,
    document: { title: 'Library', querySelectorAll: q => (q === '[data-brand-name]' ? names : q === 'meta[name="theme-color"]' ? metas : []) },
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
    assert.ok(e.store.has(KEY));
  });
  it('never builds a path from an odd host name', async () => {
    for (const hostname of ['localhost', '127.0.0.1', '[::1]', '../x.example.org', 'a/b.org', '']) {
      const e = env({ hostname });
      assert.equal(await start(e), 'none', hostname);
      assert.deepEqual(e.asked, []);
    }
  });
  const bad = [brand({ host: 'other.example.org' }), brand({ schema: 'olib-brand/2' }), brand({ name: ' ' }), brand({ name: 'x'.repeat(81) }), brand({ name: 5 }),
    brand({ color: 'red' }), brand({ color: '#14532d;x' }), brand({ extra: 1 }), null, 'bad'];
  it('ignores a bad file and forgets the saved copy', async () => {
    for (const body of bad) {
      const e = env({ body });
      assert.equal(await start(e), 'none', JSON.stringify(body));
      assert.equal(e.document.title, 'Library');
      const old = env({ body, saved: JSON.stringify(brand()) });
      await start(old);
      assert.equal(old.store.has(KEY), false);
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
  it('accepts what the brand command prints', async () => {
    const run = spawnSync(process.execPath, ['tools/hosted-tenant.mjs', 'brand', 'config/hosting/tenants.example.json', 'example-centre'], { cwd: root, encoding: 'utf8' });
    assert.equal(run.status, 0);
    const body = JSON.parse(run.stdout);
    assert.deepEqual(Object.keys(body).sort(), ['color', 'host', 'name', 'schema']);
    assert.equal(await start(env({ body, hostname: body.host })), 'fresh');
  });
});
