// FIX-BOOTREAD: a failed read of saved data must never be treated as "nothing saved".
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const from = html.indexOf('const db={'), to = html.indexOf('\nlet S=', from);
const src = html.slice(from, to);

// plan: one entry per read, 'ok' | 'error' (request fails) | 'throw' (transaction cannot start)
function make(plan, stored = { v: 'stored' }) {
  const writes = [];
  let reads = 0;
  const handle = {
    transaction: (_, mode) => {
      if (mode === 'readwrite') {
        const t = { objectStore: () => ({ put: v => { writes.push(v); queueMicrotask(() => t.oncomplete && t.oncomplete()); } }) };
        return t;
      }
      const how = plan[reads++] || 'ok';
      if (how === 'throw') throw new Error('synthetic');
      return { objectStore: () => ({ get: () => {
        const q = {};
        queueMicrotask(() => { if (how === 'error') { q.error = new Error('synthetic'); q.onerror(); } else { q.result = stored; q.onsuccess(); } });
        return q;
      } }) };
    },
  };
  const ctx = createContext({ S: { v: 'empty' }, setTimeout: f => f() });
  runInContext(src + '\n;globalThis.db=db', ctx);
  ctx.db.d = handle;
  return { db: ctx.db, writes, reads: () => reads };
}

describe('FIX-BOOTREAD: the storage adapter', () => {
  it('reads saved data, and writes afterwards', async () => {
    const x = make([]);
    assert.equal((await x.db.get()).v, 'stored');
    assert.equal(await x.db.set({ v: 'new' }), true);
    assert.equal(x.writes.length, 1);
  });

  for (const how of ['error', 'throw']) {
    it(`recovers when a read fails twice (${how})`, async () => {
      const x = make([how, how]);
      assert.equal((await x.db.get()).v, 'stored');
      assert.equal(x.reads(), 3);
      assert.equal(await x.db.set({}), true);
    });

    it(`rejects after three failures and then writes nothing (${how})`, async () => {
      const x = make([how, how, how]);
      await assert.rejects(x.db.get());
      assert.equal(x.reads(), 3);
      assert.equal(await x.db.set({ v: 'empty' }), false);
      assert.equal(x.db.flush(), false);
      assert.equal(x.writes.length, 0);
    });
  }

  it('nothing saved yet is still a normal first start', async () => {
    const x = make([], undefined);
    x.db.d = { transaction: () => ({ objectStore: () => ({ get: () => { const q = {}; queueMicrotask(() => q.onsuccess()); return q; } }) }) };
    assert.equal(await x.db.get(), null);
    assert.equal(x.db.ro, false);
  });
});
