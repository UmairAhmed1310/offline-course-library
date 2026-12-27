// RT-05b: learner history in backup files and back into olib-events. Synthetic data only.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { IDBFactory } from 'fake-indexeddb';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const core = html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/'));
const store = html.slice(html.indexOf('function evStore('), html.indexOf('/* end evStore */'));
const ctx = createContext({});
runInContext(core + '\n' + store + '\n;globalThis.X={evStore,buildBackup,validateBackup}', ctx);
const X = ctx.X;
const J = (v) => JSON.parse(JSON.stringify(v));
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = Date.UTC(2026, 11, 1);
const state = { profiles: [{ id: 'p1', name: 'One' }, { id: 'p2', name: 'Two' }], active: 'p1', courses: [], prog: {}, cats: [], roads: [], gone: {}, unl: {}, cfg: {} };
const add = (s, p, n, account = '') => s.append(p, { type: 'activity_completed', course: 'c1', share: true }, { id: uuid(n), now: T + n, device: 'dev-' + n, account });
let fresh = 0;
const newId = () => 'new-' + (++fresh);
const make = () => { const idb = new IDBFactory(); return { idb, s: X.evStore(idb) }; };
const count = async (s, p) => (await s.read(p)).log?.tail.length || 0;
const backup = (history) => J(X.buildBackup(state, { now: T, history }).backup);
async function damage(idb, key) {
  const req = (q) => new Promise((res, rej) => { q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  const d = await req(idb.open('olib-events'));
  await req(d.transaction('logs', 'readwrite').objectStore('logs').put('junk', key));
  d.close();
}

describe('RT-05b the backup file', () => {
  it('without history is the same schema 1 file as before', async () => {
    const { s } = make();
    for (const h of [undefined, {}, (await s.dump()).history]) {
      const b = backup(h);
      assert.equal(b.schema, 1); assert.equal('history' in b, false);
    }
  });
  it('with history is schema 2 and reads back, only for profiles in the file', async () => {
    const { s } = make();
    await add(s, 'p1', 1, 'a'); await add(s, 'p9', 2);
    const b = backup((await s.dump()).history);
    assert.equal(b.schema, 2); assert.deepEqual(Object.keys(b.history), ['p1']);
    const v = X.validateBackup(JSON.stringify(b));
    assert.equal(v.ok, true); assert.equal(v.preview.history, 1);
    assert.equal(v.clean.history.p1.account, 'a'); assert.equal(v.clean.history.p1.log.tail.length, 1);
  });
  it('a damaged history is left out with a note and the rest still restores', async () => {
    const { s } = make();
    await add(s, 'p1', 1); await add(s, 'p2', 2);
    const good = backup((await s.dump()).history);
    for (const spoil of [(h) => { h.log.rows = 'x'; }, (h) => { h.log = null; }, (h) => { h.account = 5; }]) {
      const b = J(good); spoil(b.history.p1);
      const v = X.validateBackup(b);
      assert.equal(v.ok, true); assert.deepEqual(J(Object.keys(v.clean.history)), ['p2']);
      assert.ok(v.notes.some((n) => n.includes('One')));
    }
    const b = J(good); b.history.p1.log.tail.push({ broken: true });
    assert.ok(X.validateBackup(b).notes.some((n) => n.startsWith('1 damaged')));
  });
  it('an empty log adds nothing', () => {
    const log = { v: 1, device: 'd', next: 1, folded: {}, rows: [], tail: [], send: {} };
    assert.equal(backup({ p1: { account: '', log } }).schema, 1);
  });
  it('ignores history in a schema 1 file and refuses a schema 3 file', async () => {
    const { s } = make();
    await add(s, 'p1', 1);
    const b = backup((await s.dump()).history);
    assert.deepEqual(J(X.validateBackup({ ...b, schema: 1 }).clean.history), {});
    assert.equal(X.validateBackup({ ...b, schema: 3 }).ok, false);
  });
});

describe('RT-05b dump and load', () => {
  const filled = async () => { const a = make(); await add(a.s, 'p1', 1, 'a'); await add(a.s, 'p1', 2, 'a'); return (await a.s.dump()).history; };
  it('dump reports what it cannot read and leaves empty logs out', async () => {
    const { idb, s } = make();
    await add(s, 'p1', 1); await add(s, 'p2', 2);
    await damage(idb, 'p2');
    const d = await s.dump();
    assert.deepEqual(J(Object.keys(d.history)), ['p1']); assert.deepEqual(J(d.bad), ['p2']);
    assert.deepEqual(J((await X.evStore({ open() { throw new Error('no'); } }).dump()).bad), []);
    const newer = new IDBFactory();
    await new Promise((res) => { const q = newer.open('olib-events', 2); q.onsuccess = () => { q.result.close(); res(); }; });
    assert.deepEqual(J((await X.evStore(newer).dump()).bad), ['*']);
  });
  it('merge adds what is missing, once, and keeps the rest', async () => {
    const h = await filled(), { s } = make();
    await add(s, 'p1', 3, 'a'); await add(s, 'p2', 4);
    for (let i = 0; i < 2; i++) assert.deepEqual(J((await s.load(h, 'merge', newId)).bad), []);
    assert.equal(await count(s, 'p1'), 3); assert.equal(await count(s, 'p2'), 1);
    assert.equal((await s.read('p1')).account, 'a');
  });
  it('replace leaves only the history of the file', async () => {
    const h = await filled(), { s } = make();
    await add(s, 'p1', 3, 'b'); await add(s, 'p2', 4);
    assert.deepEqual(J((await s.load(h, 'replace', newId)).bad), []);
    assert.equal(await count(s, 'p1'), 2); assert.equal((await s.read('p1')).account, 'a'); assert.equal(await count(s, 'p2'), 0);
  });
  it('replace never removes or writes over a record it cannot read', async () => {
    const h = await filled(), { idb, s } = make();
    await add(s, 'p1', 3); await add(s, 'p2', 4);
    await damage(idb, 'p1'); await damage(idb, 'p2');
    assert.deepEqual(J((await s.load(h, 'replace', newId)).bad), ['p1']);
    assert.deepEqual(J((await s.profiles()).profiles).sort(), ['p1', 'p2']);
    assert.equal((await s.read('p1')).code, 'DAMAGED');
  });
  it('merge does not cross accounts', async () => {
    const h = await filled(), { s } = make();
    await add(s, 'p1', 3, 'b');
    assert.deepEqual(J((await s.load(h, 'merge', newId)).bad), ['p1']);
    assert.equal(await count(s, 'p1'), 1);
  });
});
