// T1.12b-2: the storage v2 adapter and the copy migration, against an IndexedDB emulator (fake-indexeddb), not a browser.
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const cut = (a, b) => html.slice(html.indexOf(a) + a.length, html.indexOf(b));
const { makeDbV2, stCanon, stSplit } = new Function(cut('/*CORE*/', '/*ENDCORE*/') + cut('/*STORE2*/', '/*ENDSTORE2*/') + ';return{makeDbV2,stCanon,stSplit}')();

const realPut = IDBObjectStore.prototype.put;
afterEach(() => { IDBObjectStore.prototype.put = realPut; });
// Make chosen puts fail or change. f(value, key, storeName, n) may throw, or return a replacement value.
const onPut = f => { let n = 0; IDBObjectStore.prototype.put = function (v, k) { const r = f(v, k, this.name, ++n); return realPut.call(this, r === undefined ? v : r, k); }; };

const rq = r => new Promise((a, b) => { r.onsuccess = () => a(r.result); r.onerror = () => b(r.error); });
const course = (id, x = {}) => ({ id, title: 'T ' + id, secs: [], qs: [], ...x });
const rec = n => ({ done: { s: n }, att: [] });
const typical = () => ({ profiles: [{ id: 'p1', name: 'Me' }], active: 'p1', courses: [course('a'), course('b')], prog: { p1: { a: rec(1) } }, cats: [], cfg: { lock: true } });
const EMPTY = () => ({ profiles: [{ id: 'p1', name: 'Me' }], active: 'p1', courses: [], prog: {} });
const same = (a, b) => assert.equal(stCanon(a), stCanon(b));

async function seedOld(idb, value) {
  const q = idb.open('olib', 1);
  q.onupgradeneeded = () => q.result.createObjectStore('kv');
  const db = await rq(q);
  const t = db.transaction('kv', 'readwrite');
  t.objectStore('kv').put(value, 's');
  await new Promise(r => { t.oncomplete = r; });
  db.close();
}
async function readOldRaw(idb) {
  const db = await rq(idb.open('olib'));
  const v = await rq(db.transaction('kv').objectStore('kv').get('s'));
  const version = db.version; db.close();
  return { v, version };
}
// Look at, or damage, olib-v2 directly.
async function v2(idb, f) {
  const db = await rq(idb.open('olib-v2'));
  const t = db.transaction(['meta', 'core', 'courses', 'progress'], 'readwrite');
  const done = new Promise(r => { t.oncomplete = r; });
  const out = await f(n => t.objectStore(n));
  await done; db.close(); return out;
}
const counts = idb => v2(idb, async s => Object.fromEntries(await Promise.all(['meta', 'core', 'courses', 'progress'].map(async n => [n, await rq(s(n).count())]))));
const names = async idb => (await idb.databases()).map(d => d.name).sort();
const open = async (idb, initial = EMPTY(), o) => { const a = makeDbV2(idb, o); return [a, await a.boot(initial)]; };
const migrated = async (S = typical()) => { const idb = new IDBFactory(); await seedOld(idb, S); const [a, r] = await open(idb); return { idb, a, r, S: r.state }; };

describe('first start', () => {
  it('a new device gets the initial state and no olib is created', async () => {
    const idb = new IDBFactory();
    const [a, r] = await open(idb);
    assert.equal(r.status, 'fresh'); assert.equal(r.writable, true); same(r.state, EMPTY());
    assert.deepEqual(await names(idb), ['olib-v2']);
    a.close();
    const [, again] = await open(idb, typical());
    assert.equal(again.status, 'loaded'); same(again.state, EMPTY()); assert.equal(again.oldChanged, false);
  });
  it('copies the old data exactly and leaves olib as it was', async () => {
    const S = typical();
    const { idb, r } = await migrated(S);
    assert.equal(r.status, 'migrated'); same(r.state, S);
    const old = await readOldRaw(idb); same(old.v, S); assert.equal(old.version, 1);
    const meta = await v2(idb, s => rq(s('meta').get('meta')));
    assert.equal(meta.schema, 2);
    assert.deepEqual(meta.from.counts, { courses: 2, progress: 1 });
  });
  it('copies hostile and large data', async () => {
    const S = { ...typical(), courses: [course('__proto__'), course(''), course('a'), course('a', { title: 'again' }), null] };
    for (let i = 0; i < 2000; i++) S.courses.push(course('c' + i));
    S.prog = JSON.parse('{"__proto__":{"constructor":{"done":{}}},"p1":{},"p2":null}');
    const { r } = await migrated(S);
    assert.equal(r.status, 'migrated'); same(r.state, S);
  });
  it('an old database without data counts as a new device', async () => {
    for (const v of [null]) {
      const idb = new IDBFactory(); await seedOld(idb, v);
      const [, r] = await open(idb);
      assert.equal(r.status, 'fresh');
    }
  });
});

describe('a migration that fails', () => {
  it('at any single write: read-only, old data returned and untouched, nothing half written, and the next start works', async () => {
    const S = typical(), total = stSplit(S).size + 2; // every record, meta and the writer mark
    for (let step = 1; step <= total; step++) {
      const idb = new IDBFactory(); await seedOld(idb, S);
      onPut((v, k, store, n) => { if (n === step) throw new DOMException('full', 'QuotaExceededError'); });
      const [a, r] = await open(idb);
      IDBObjectStore.prototype.put = realPut;
      assert.equal(r.status, 'failed', 'step ' + step); assert.equal(r.writable, false); same(r.state, S);
      assert.equal(await a.set(r.state), false); assert.equal(a.flush(r.state), false);
      same((await readOldRaw(idb)).v, S);
      assert.deepEqual(await counts(idb), { meta: 0, core: 0, courses: 0, progress: 0 }, 'step ' + step);
      a.close();
      assert.equal((await open(idb))[1].status, 'migrated', 'step ' + step);
    }
  });
  it('when the copy differs from the original', async () => {
    const idb = new IDBFactory(); await seedOld(idb, typical());
    onPut((v, k, store) => (store === 'progress' ? rec(99) : undefined));
    const [, r] = await open(idb);
    assert.equal(r.status, 'failed'); assert.match(r.reason, /does not match/);
    assert.equal((await counts(idb)).meta, 0);
  });
  it('when the old data is not something it understands', async () => {
    for (const v of ['text', [1], { d: new Date() }]) {
      const idb = new IDBFactory(); await seedOld(idb, v);
      const [, r] = await open(idb);
      assert.equal(r.status, 'failed'); assert.equal(r.writable, false);
    }
  });
  it('never treats an olib it cannot open as empty', async () => {
    const real = new IDBFactory(); await seedOld(real, typical());
    const idb = { open: (n, v) => { if (n !== 'olib') return real.open(n, v); const q = {}; setImmediate(() => { q.error = new DOMException('broken', 'UnknownError'); q.onerror(); }); return q; } };
    const [, r] = await open(idb);
    assert.equal(r.status, 'failed'); assert.equal(r.state, null); assert.equal(r.writable, false);
  });
  it('an old copy that turns into something unreadable later is not offered for merging', async () => {
    const { idb, a } = await migrated(); a.close();
    await seedOld(idb, 'text');
    const [, r] = await open(idb);
    assert.equal(r.status, 'loaded'); assert.equal(r.oldChanged, false);
  });
  it('when olib-v2 cannot be opened, the old data is still shown', async () => {
    const real = new IDBFactory(); await seedOld(real, typical());
    const idb = { open: (n, v) => { if (n === 'olib') return v === undefined ? real.open(n) : real.open(n, v); throw new DOMException('no', 'QuotaExceededError'); } };
    const [, r] = await open(idb);
    assert.equal(r.status, 'failed'); same(r.state, typical()); assert.equal(r.writable, false);
  });
  it('reports storage that is not there', async () => {
    for (const idb of [undefined, { open() { throw new DOMException('no', 'SecurityError'); } }]) {
      const [a, r] = await open(idb);
      assert.equal(r.status, 'unavailable'); assert.equal(await a.set(EMPTY()), false);
    }
  });
});

describe('data that must not be overwritten', () => {
  it('a newer schema', async () => {
    const { idb, a } = await migrated(); a.close();
    await v2(idb, s => s('meta').put({ schema: 3 }, 'meta'));
    const [b, r] = await open(idb);
    assert.equal(r.status, 'newer'); assert.equal(r.writable, false);
    assert.equal(await b.set(EMPTY()), false);
    assert.equal((await b.retryFromOld()).status, 'newer');
    assert.equal((await counts(idb)).courses, 2);
  });
  it('a newer database version', async () => {
    const idb = new IDBFactory();
    (await rq(idb.open('olib-v2', 2))).close();
    assert.equal((await open(idb))[1].status, 'newer');
  });
  it('corrupt data is kept, and "try the old copy" replaces it only when asked', async () => {
    const damage = {
      'a course is gone': s => s('courses').delete('a'),
      'the description is gone': s => s('meta').delete('meta'),
      'the description is nonsense': s => s('meta').put('x', 'meta'),
    };
    for (const [name, f] of Object.entries(damage)) {
      const { idb, a } = await migrated(); a.close();
      await v2(idb, f);
      const before = await counts(idb);
      const [b, r] = await open(idb);
      assert.equal(r.status, 'corrupt', name); assert.equal(r.state, null); assert.equal(await b.set(EMPTY()), false);
      assert.deepEqual(await counts(idb), before, name);
      const again = await b.retryFromOld();
      assert.equal(again.status, 'migrated', name); same(again.state, typical()); assert.equal(again.writable, true);
    }
  });
  it('"try the old copy" that fails or has no old copy changes nothing', async () => {
    const { idb, a } = await migrated(); a.close();
    await v2(idb, s => s('courses').delete('a'));
    const before = await counts(idb);
    const [b] = await open(idb);
    onPut(() => { throw new Error('full'); });
    assert.equal((await b.retryFromOld()).status, 'corrupt');
    IDBObjectStore.prototype.put = realPut;
    assert.deepEqual(await counts(idb), before);
    await rq(idb.deleteDatabase('olib'));
    assert.match((await b.retryFromOld()).reason, /no old copy/);
    assert.deepEqual(await counts(idb), before);
  });
  it('notices that an older copy of the app changed olib, and does not merge it', async () => {
    const { idb, a } = await migrated(); a.close();
    const changed = typical(); changed.prog.p1.b = rec(5);
    await seedOld(idb, changed);
    const [, r] = await open(idb);
    assert.equal(r.oldChanged, true); same(r.oldState, changed); same(r.state, typical());
  });
});

describe('saving', () => {
  const stored = async idb => { const [a, r] = await open(idb); a.close(); assert.equal(r.status, 'loaded'); return r.state; };
  it('writes only what changed', async () => {
    const { idb, a, S } = await migrated();
    const seen = []; onPut((v, k, store) => { seen.push(store + ':' + [k].flat().join('/')); });
    S.prog.p1.a.done.s = 2;
    assert.equal(await a.set(S), true);
    assert.deepEqual(seen, ['progress:p1/a', 'meta:writer']);
    seen.length = 0;
    assert.equal(await a.set(S), true);
    assert.deepEqual(seen, ['meta:writer']);
    IDBObjectStore.prototype.put = realPut;
    same(await stored(idb), S);
  });
  it('adds, removes and replaces', async () => {
    const { idb, a, S } = await migrated();
    S.courses = [course('n'), course('b', { title: 'new' })]; S.prog = {};
    assert.equal(await a.set(S), true);
    same(await stored(idb), S);
  });
  it('a failed save leaves storage as it was, and the next one carries everything', async () => {
    const { idb, a, S } = await migrated();
    S.courses.push(course('n')); S.prog.p1.n = rec(1);
    onPut((v, k, store) => { if (store === 'progress') throw new DOMException('full', 'QuotaExceededError'); });
    assert.equal(await a.set(S), false);
    IDBObjectStore.prototype.put = realPut;
    same(await stored(idb), typical());
    S.cats = [1];
    assert.equal(await a.set(S), true);
    same(await stored(idb), S);
  });
  it('a value the browser cannot store aborts the whole save', async () => {
    const { idb, a, S } = await migrated();
    S.cats = [1]; S.courses.push(course('bad', { f: () => 1 }));
    assert.equal(await a.set(S), false);
    same(await stored(idb), typical());
  });
  it('the page-hide flush queues the whole state at once', async () => {
    const { idb, a, S } = await migrated();
    S.courses.pop(); S.prog.p1.a.done.s = 3;
    let puts = 0; onPut(() => { puts++; });
    assert.equal(a.flush(S), true);
    assert.equal(puts, stSplit(S).size + 1); // all queued before flush returns: nothing waits for a callback
    a.close(); // the page goes away right after
    same(await stored(idb), S);
  });
  it('a course added by an unfinished save and removed before the flush or the next save does not stay behind', async () => {
    for (const second of ['flush', 'set']) {
      const { idb, a, S } = await migrated();
      S.courses.push(course('n'));
      const first = a.set(S);
      await null;
      const gone = { ...S, courses: S.courses.filter(c => c.id !== 'n') };
      const next = second === 'flush' ? a.flush(gone) : a.set(gone);
      await first; await next;
      same(await stored(idb), gone);
    }
  });
  it('a change undone while the save of it is unfinished is written back', async () => {
    const { idb, a, S } = await migrated();
    const gets = IDBObjectStore.prototype.put;
    S.prog.p1.a.done.s = 2;
    let second;
    IDBObjectStore.prototype.put = function (v, k) {
      const r = gets.call(this, v, k);
      if (!second && this.name === 'progress') second = Promise.resolve().then(() => { S.prog.p1.a.done.s = 1; return a.set(S); });
      return r;
    };
    assert.equal(await a.set(S), true); assert.equal(await second, true);
    same(await stored(idb), S);
  });
});

describe('two tabs', () => {
  const two = async () => {
    const idb = new IDBFactory(); await seedOld(idb, typical());
    const [a, ra] = await open(idb); const [b, rb] = await open(idb);
    return { idb, a, b, A: ra.state, B: rb.state };
  };
  const stored = async idb => (await open(idb))[1];
  it('the later save wins as a whole, and the data still loads', async () => {
    const { idb, a, b, A, B } = await two();
    B.courses.push(course('fromB')); B.courses.shift(); B.prog = {};
    assert.equal(await b.set(B), true);
    A.courses[0].title = 'changed in A';
    assert.equal(await a.set(A), true);
    const r = await stored(idb); assert.equal(r.status, 'loaded'); same(r.state, A);
    B.cats = ['again'];
    assert.equal(await b.set(B), true);
    same((await stored(idb)).state, B);
  });
  it('notices a second write by a tab that had already written before this one loaded', async () => {
    const idb = new IDBFactory(); await seedOld(idb, typical());
    const [a, ra] = await open(idb); const A = ra.state;
    A.cats = [1]; await a.set(A);
    const [b, rb] = await open(idb); const B = rb.state;
    A.courses.push(course('later')); A.prog.p1.later = rec(1); await a.set(A);
    B.prog.p1.b = rec(2); assert.equal(await b.set(B), true);
    const r = await stored(idb); assert.equal(r.status, 'loaded'); same(r.state, B);
  });
  it('after a full rewrite, the tab goes back to writing only changes', async () => {
    const { a, b, A, B } = await two();
    await b.set(B); await a.set(A);
    const seen = []; onPut((v, k, store) => { seen.push(store); });
    A.cats = [2]; await a.set(A);
    assert.deepEqual(seen, ['core', 'meta']);
  });
  it('two tabs starting together migrate once and both load', async () => {
    const idb = new IDBFactory(); await seedOld(idb, typical());
    const [x, y] = await Promise.all([open(idb), open(idb)]);
    assert.deepEqual([x[1].status, y[1].status].sort().filter(s => s !== 'migrated' && s !== 'loaded'), []);
    same(x[1].state, typical()); same(y[1].state, typical());
  });
  it('a slow second tab does not copy old data over newer saves', async () => {
    const idb = new IDBFactory(); await seedOld(idb, typical());
    let release; const gate = new Promise(r => { release = r; });
    // The slow tab has seen an empty olib-v2, then waits while opening olib.
    const slow = { open: (n, v) => { if (n !== 'olib') return idb.open(n, v); const q = {}; gate.then(() => { const real = idb.open(n); real.onsuccess = () => { q.result = real.result; q.onsuccess(); }; }); return q; } };
    const pb = open(slow);
    await new Promise(r => setTimeout(r, 30));
    const [a, ra] = await open(idb); ra.state.cats = ['newer']; await a.set(ra.state);
    release();
    const [, rb] = await pb;
    assert.equal(rb.status, 'loaded'); same(rb.state, ra.state);
  });
  it('stops writing when another tab upgrades the database', async () => {
    const { idb, a, b, A } = await two();
    b.close();
    (await rq(idb.open('olib-v2', 2))).close();
    assert.equal(a.writable, false); assert.equal(await a.set(A), false);
  });
  it('does not write over a schema that changed under it', async () => {
    const { idb, a, A } = await two();
    await v2(idb, s => s('meta').put({ schema: 3 }, 'meta'));
    A.courses = [];
    assert.equal(await a.set(A), false); assert.equal(a.writable, false);
    assert.equal((await counts(idb)).courses, 2);
  });
});

describe('what the boot wiring needs (T1.12b-3)', () => {
  it('reports the size of the old copy', async () => {
    const { idb, a, r } = await migrated(); a.close();
    assert.equal(r.oldSize, JSON.stringify(typical()).length);
    assert.equal((await open(idb))[1].oldSize, r.oldSize);
    assert.equal((await open(new IDBFactory()))[1].oldSize, 0);
  });
  it('a moved database that cannot be read shows nothing, not the stale old copy', async () => {
    const { idb, a } = await migrated(); a.close();
    const realGet = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (k) { if (this.name === 'meta') throw new DOMException('no', 'UnknownError'); return realGet.call(this, k); };
    try {
      const [b, r] = await open(idb);
      assert.equal(r.status, 'failed'); assert.equal(r.state, null); assert.equal(await b.set(EMPTY()), false);
      IDBObjectStore.prototype.get = realGet;
      assert.equal((await b.boot(EMPTY())).status, 'loaded'); // the same adapter can try again
    } finally { IDBObjectStore.prototype.get = realGet; }
  });
  it('merging is remembered until the old copy changes again', async () => {
    const { idb, a } = await migrated(); a.close();
    const changed = typical(); changed.cats = ['x']; await seedOld(idb, changed);
    const [b, r] = await open(idb);
    assert.equal(r.oldChanged, true);
    assert.equal(await b.ackOld(r.oldState), true); b.close();
    const [c, again] = await open(idb);
    assert.equal(again.oldChanged, false); c.close();
    changed.cats = ['y']; await seedOld(idb, changed);
    assert.equal((await open(idb))[1].oldChanged, true);
  });
  it('a backup replaces corrupt data, only then, and olib is not touched', async () => {
    const { idb, a } = await migrated();
    assert.equal(await a.replaceCorrupt(EMPTY()), false); a.close();
    await v2(idb, s => s('courses').delete('a'));
    const [b] = await open(idb);
    const backup = { ...EMPTY(), courses: [course('z')] };
    assert.equal(await b.replaceCorrupt(backup), true);
    const [, r] = await open(idb);
    assert.equal(r.status, 'loaded'); same(r.state, backup); assert.equal(r.oldChanged, false);
    same((await readOldRaw(idb)).v, typical());
  });
  it('a replace that fails changes nothing', async () => {
    const { idb, a } = await migrated(); a.close();
    await v2(idb, s => s('courses').delete('a'));
    const before = await counts(idb);
    const [b] = await open(idb);
    onPut(() => { throw new Error('full'); });
    assert.equal(await b.replaceCorrupt(EMPTY()), false);
    IDBObjectStore.prototype.put = realPut;
    assert.deepEqual(await counts(idb), before);
  });
});

describe('page hide while a save is unfinished (T1.12b-3)', () => {
  it('the flush replaces the unfinished save, which then reports the flush result', async () => {
    const { idb, a, S } = await migrated();
    S.cats = ['first'];
    const first = a.set(S);
    let puts = 0; onPut(() => { puts++; });
    S.cats = ['last'];
    assert.equal(a.flush(S), true);
    assert.equal(puts, stSplit(S).size + 1);
    assert.equal(await first, true);
    assert.equal(puts, stSplit(S).size + 1); // the cancelled save wrote nothing afterwards
    IDBObjectStore.prototype.put = realPut;
    a.close();
    same((await open(idb))[1].state, S);
  });
  it('a flush that cannot be written leaves the unfinished save running', async () => {
    const { idb, a, S } = await migrated();
    S.cats = ['first'];
    const first = a.set(S);
    onPut(() => { throw new Error('full'); });
    assert.equal(a.flush(S), false);
    IDBObjectStore.prototype.put = realPut;
    assert.equal(await first, true);
    a.close();
    same((await open(idb))[1].state, S);
  });
});
