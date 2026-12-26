// RT-02a: the stored event log of each profile (database olib-events), on fake-indexeddb. Synthetic data only.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { IDBFactory } from 'fake-indexeddb';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const core = html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/'));
const store = html.slice(html.indexOf('function evStore('), html.indexOf('/* end evStore */'));
const ctx = createContext({});
runInContext(core + '\n' + store + '\n;globalThis.X={evStore,obNew,obResult,obBatch,evProject}', ctx);
const X = ctx.X;
const J = (v) => JSON.parse(JSON.stringify(v));
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = Date.UTC(2026, 11, 1);
const input = (over = {}) => ({ type: 'activity_completed', course: 'c1', item: 'i1', share: true, ...over });
const env = (n, over = {}) => ({ id: uuid(n), now: T + n, device: 'dev-' + n, account: '', ...over });
const fresh = () => { const idb = new IDBFactory(); return { idb, s: X.evStore(idb) }; };
const req = (q) => new Promise((res, rej) => { q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
async function raw(idb, mode, storeName, work) {
  const d = await req(idb.open('olib-events'));
  const out = await req(work(d.transaction(storeName, mode).objectStore(storeName)));
  d.close(); return out;
}
const poke = (idb, key, value) => raw(idb, 'readwrite', 'logs', (s) => s.put(value, key));
const peek = (idb, key) => raw(idb, 'readonly', 'logs', (s) => s.get(key));
const kept = (idb) => raw(idb, 'readonly', 'kept', (s) => s.getAll());

describe('RT-02a storing', () => {
  it('starts empty, then keeps what is added, also for a new adapter', async () => {
    const { idb, s } = fresh();
    assert.deepEqual(J(await s.read('p1')), { ok: true, log: null, box: null, account: '', dropped: 0 });
    const a = await s.append('p1', input(), env(1));
    assert.equal(a.ok, true); assert.equal(a.ev.device_sequence, 1);
    await s.append('p1', input(), env(2));
    const r = await X.evStore(idb).read('p1');
    assert.equal(r.log.tail.length, 2); assert.equal(r.log.device, 'dev-1', 'the first id stays');
    assert.equal(Object.keys(r.log.send).length, 2);
  });
  it('keeps profiles apart, whatever their ids are', async () => {
    const { s } = fresh();
    for (const [i, p] of ['p1', 'p2', '__proto__', 'constructor'].entries()) await s.append(p, input(), env(i + 1));
    assert.equal((await s.read('p2')).log.tail[0].event_id, uuid(2));
    assert.deepEqual(J((await s.profiles()).profiles).sort(), ['__proto__', 'constructor', 'p1', 'p2']);
  });
  it('two adapters adding at once lose nothing and reuse no number', async () => {
    const { idb, s } = fresh(), other = X.evStore(idb);
    await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? s : other).append('p1', input(), env(i + 1))));
    const nums = (await s.read('p1')).log.tail.map((e) => e.device_sequence);
    assert.deepEqual(J(nums).sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1));
  });
  it('refuses a bad event, profile or id and writes nothing', async () => {
    const { s } = fresh();
    for (const [p, i, e] of [['p1', input({ type: 'x' }), env(1)], ['p1', input(), env(1, { id: 'no' })], ['p1', input(), env(1, { device: '' })], ['p1', input(), env(1, { account: 'a'.repeat(201) })], ['p1', input(), undefined]]) {
      assert.equal((await s.append(p, i, e)).code, 'BAD_EVENT');
    }
    for (const p of ['', 5, null]) {
      assert.equal((await s.append(p, input(), env(1))).code, 'BAD_PROFILE');
      assert.equal((await s.read(p)).code, 'BAD_PROFILE');
      assert.equal((await s.remove(p)).code, 'BAD_PROFILE');
    }
    assert.deepEqual(J((await s.profiles()).profiles), []);
  });
  it('never mixes accounts', async () => {
    const { s } = fresh();
    await s.append('p1', input(), env(1));
    await s.append('p1', input(), env(2, { account: 'a' }));
    assert.equal((await s.append('p1', input(), env(3, { account: 'b' }))).code, 'OTHER_ACCOUNT');
    await s.append('p1', input(), env(4));
    const r = await s.read('p1');
    assert.equal(r.account, 'a'); assert.equal(r.log.tail.length, 3);
  });
  it('a change that refuses, returns nothing or throws writes nothing', async () => {
    const { idb, s } = fresh();
    await s.append('p1', input(), env(1));
    const before = JSON.stringify(await peek(idb, 'p1'));
    assert.equal((await s.update('p1', () => ({ code: 'NO' }))).code, 'NO');
    assert.equal((await s.update('p1', () => null)).code, 'FAILED');
    assert.equal((await s.update('p1', () => { throw new Error('x'); })).code, 'FAILED');
    assert.equal(JSON.stringify(await peek(idb, 'p1')), before);
  });
  it('keeps a good outbox with its log and drops a bad one', async () => {
    const { idb, s } = fresh();
    await s.append('p1', input(), env(1, { account: 'a' }));
    await s.update('p1', (c) => ({ log: c.log, account: c.account, box: X.obNew('a') }));
    assert.equal((await s.read('p1')).box.account, 'a');
    const rec = await peek(idb, 'p1');
    for (const box of [{ ...rec.box, account: 'b' }, { ...rec.box, done: null }, { ...rec.box, v: 9 }, { ...rec.box, fails: -1 }, { ...rec.box, until: 'x' }, 'x']) {
      await poke(idb, 'p1', { ...rec, box });
      const r = await s.read('p1');
      assert.equal(r.box, null); assert.equal(r.log.tail.length, 1);
    }
  });
});

describe('RT-02a damaged and newer data', () => {
  it('is reported and never written over', async () => {
    const { idb, s } = fresh();
    await s.append('p1', input(), env(1));
    const good = await peek(idb, 'p1');
    for (const [value, code] of [['junk', 'DAMAGED'], [{ ...good, v: 2 }, 'NEWER'], [{ ...good, v: 0 }, 'DAMAGED'], [{ ...good, log: { ...good.log, v: 2 } }, 'NEWER'], [{ ...good, log: { ...good.log, rows: 'x' } }, 'DAMAGED']]) {
      await poke(idb, 'p1', value);
      assert.equal((await s.read('p1')).code, code);
      assert.equal((await s.append('p1', input(), env(2))).code, code);
      assert.deepEqual(J(await peek(idb, 'p1')), J(value));
    }
  });
  it('keeps the old record before writing past an event it cannot read', async () => {
    const { idb, s } = fresh();
    await s.append('p1', input(), env(1));
    const rec = await peek(idb, 'p1');
    rec.log.tail.push({ broken: true });
    await poke(idb, 'p1', rec);
    assert.equal((await s.read('p1')).dropped, 1);
    assert.equal((await kept(idb)).length, 0, 'reading changes nothing');
    assert.equal((await s.append('p1', input(), env(2))).dropped, 1);
    const k = await kept(idb);
    assert.equal(k.length, 1); assert.equal(k[0].record.log.tail.length, 2);
    await s.append('p1', input(), env(3));
    assert.equal((await kept(idb)).length, 1, 'only once');
  });
  it('says so for a database made by a newer version, or no storage', async () => {
    const idb = new IDBFactory();
    (await req(idb.open('olib-events', 2))).close();
    assert.equal((await X.evStore(idb).read('p1')).code, 'NEWER');
    assert.equal((await X.evStore({ open() { throw new Error('no'); } }).read('p1')).code, 'NO_STORAGE');
  });
});

describe('RT-02a size and removal', () => {
  it('folds old local-only events and forgets their outbox entries, keeping the totals', async () => {
    const { s } = fresh();
    await s.append('p1', input({ share: false }), env(1, { account: 'a' }));
    await s.update('p1', (c) => {
      const log = J(c.log), one = log.tail[0];
      for (let i = 2; i <= 2000; i++) log.tail.push({ ...one, event_id: uuid(i), device_sequence: i });
      log.next = 2001;
      return { log, account: 'a', box: { ...X.obNew('a'), done: { [uuid(1)]: 'ok' } } };
    });
    await s.append('p1', input(), env(3000, { account: 'a' }));
    const r = await s.read('p1');
    assert.equal(r.log.tail.length, 2000); assert.equal(r.log.folded['dev-1'], 1);
    assert.equal(X.evProject(r.log).reduce((n, x) => n + x.n, 0), 2001);
    assert.deepEqual(J(r.box.done), {});
  });
  it('does not fold events that are still waiting to be sent', async () => {
    const { s } = fresh();
    await s.append('p1', input(), env(1));
    await s.update('p1', (c) => {
      const log = J(c.log), one = log.tail[0];
      for (let i = 2; i <= 2000; i++) { log.tail.push({ ...one, event_id: uuid(i), device_sequence: i }); log.send[uuid(i)] = 1; }
      log.next = 2001; return { log, account: '', box: null };
    });
    await s.append('p1', input(), env(3000));
    assert.equal((await s.read('p1')).log.tail.length, 2001);
  });
  it('removes one profile, or everything, including kept copies', async () => {
    const { idb, s } = fresh();
    for (const [i, p] of ['p1', 'p2'].entries()) {
      await s.append(p, input(), env(i + 1));
      const rec = await peek(idb, p); rec.log.tail.push({ broken: true }); await poke(idb, p, rec);
      await s.append(p, input(), env(i + 10));
    }
    assert.equal((await s.remove('p1')).ok, true);
    assert.deepEqual(J((await s.profiles()).profiles), ['p2']);
    assert.deepEqual(J((await kept(idb)).map((k) => k.profile)), ['p2']);
    assert.equal((await s.removeAll()).ok, true);
    assert.deepEqual(J((await s.profiles()).profiles), []);
    assert.equal((await kept(idb)).length, 0);
  });
});
