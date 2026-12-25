// T1.12b-2: the storage v2 adapter in a real browser's IndexedDB, called directly. The app's own use of it is in storage-wiring.test.js.
import { test, expect } from '@playwright/test';

const state = () => ({ profiles: [{ id: 'p1', name: 'Me' }], active: 'p1', courses: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }], prog: { p1: { a: { done: {} } } }, cfg: { lock: true } });
// Put a known state where today's app keeps it, then start the adapter.
const seed = (page, s) => page.evaluate(async s => { await db.set(s); }, s);

test.beforeEach(async ({ page }) => { await page.goto('/'); await expect(page.locator('#sq')).toBeVisible();
  // The app has its own olib-v2 by now (T1.12b-3): remove it, so each test starts from a device that has not moved yet.
  await page.evaluate(async () => { store.close(); await new Promise(r => { indexedDB.deleteDatabase('olib-v2').onsuccess = r; }); });
});

test.describe('Storage v2 adapter (T1.12b-2)', () => {
  test('copies olib, keeps it, and saves survive a reload', async ({ page }) => {
    await seed(page, state());
    const first = await page.evaluate(async () => {
      const a = makeDbV2(indexedDB), r = await a.boot({});
      r.state.prog.p1.a.done.s = 1;
      return { status: r.status, saved: await a.set(r.state), old: await db.get() };
    });
    expect(first.status).toBe('migrated');
    expect(first.saved).toBe(true);
    expect(first.old).toEqual(state());
    await page.reload();
    const again = await page.evaluate(async () => (await makeDbV2(indexedDB).boot({})));
    expect(again.status).toBe('loaded');
    expect(again.state.prog.p1.a.done.s).toBe(1);
  });

  test('the flush is kept when the page reloads straight away', async ({ page }) => {
    await seed(page, state());
    const reloaded = page.waitForEvent('load'); // listen before the reload starts
    await page.evaluate(async () => {
      const a = makeDbV2(indexedDB), r = await a.boot({});
      r.state.courses.pop();
      a.flush(r.state);
      location.reload();
    }).catch(() => {}); // the reload may cut the call off
    await reloaded;
    const r = await page.evaluate(async () => (await makeDbV2(indexedDB).boot({})));
    expect(r.status).toBe('loaded');
    expect(r.state.courses.map(c => c.id)).toEqual(['a']);
  });

  test('a flush during an unfinished save is kept when the page reloads straight away', async ({ page }) => {
    await seed(page, state());
    const reloaded = page.waitForEvent('load');
    await page.evaluate(async () => {
      const a = makeDbV2(indexedDB), r = await a.boot({});
      r.state.courses.pop();
      a.set(r.state);
      r.state.courses.push({ id: 'c', title: 'C' });
      a.flush(r.state);
      location.reload();
    }).catch(() => {});
    await reloaded;
    const r = await page.evaluate(async () => (await makeDbV2(indexedDB).boot({})));
    expect(r.state.courses.map(c => c.id)).toEqual(['a', 'c']);
  });

  test('a failed copy is read-only and leaves nothing half written', async ({ page }) => {
    await seed(page, state());
    const out = await page.evaluate(async () => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (v, k) { if (this.name === 'progress') throw new DOMException('full', 'QuotaExceededError'); return put.call(this, v, k); };
      const a = makeDbV2(indexedDB), r = await a.boot({});
      IDBObjectStore.prototype.put = put;
      const saved = await a.set(r.state);
      a.close();
      const b = makeDbV2(indexedDB), second = await b.boot({});
      return { first: r.status, writable: r.writable, saved, second: second.status };
    });
    expect(out).toEqual({ first: 'failed', writable: false, saved: false, second: 'migrated' });
  });

  test('a device with no olib does not get one created', async ({ page }) => {
    const out = await page.evaluate(async () => {
      await db.h(); db.d.close(); db.d = undefined;
      await new Promise(r => { indexedDB.deleteDatabase('olib').onsuccess = r; });
      const r = await makeDbV2(indexedDB).boot({ courses: [], prog: {} });
      return { status: r.status, names: (await indexedDB.databases()).map(d => d.name) };
    });
    expect(out.status).toBe('fresh');
    expect(out.names).toEqual(['olib-v2']);
  });
});
