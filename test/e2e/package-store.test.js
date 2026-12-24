import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

// PKG-04a: the storage adapter against the browser's real IndexedDB. Not wired to any screen, so it is called directly.
const zip = readFileSync('test/fixtures/package/golden.olib.zip').toString('base64');

test.describe('package storage (PKG-04a)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#app')).toContainText('library is empty');
    await page.evaluate(async b64 => {
      window.T = {
        store: pkStore(indexedDB),
        open: () => pkOpen(Uint8Array.from(atob(b64), c => c.charCodeAt(0)), pkSha),
        // the same package as another release: a new version number, one file changed or not
        as: async (ver, change) => {
          const r = await T.open();
          r.manifest = { ...r.manifest, course_version: ver };
          if (change) { const e = r.entries.find(x => x.path === 'course.md'); e.data = new Uint8Array([...e.data, 10]); e.size++; }
          return r;
        },
        raw: (store, mode, fn) => new Promise((ok, no) => {
          const q = indexedDB.open('olib-pkg');
          q.onsuccess = () => { const t = q.result.transaction(store, mode); const x = fn(t.objectStore(store));
            t.oncomplete = () => { q.result.close(); ok(x && x.result); }; t.onabort = () => no(t.error); };
        }),
        count: () => T.raw('files', 'readonly', s => s.count()),
      };
    }, zip);
  });

  test('add, list, read back, add again, survive a reload', async ({ page }) => {
    const out = await page.evaluate(async () => {
      const src = await T.open();
      const first = await T.store.put(src, 'now');
      const again = await T.store.put(await T.open(), 'later');
      const list = await T.store.list();
      const got = await T.store.get(first.cid, first.ver);
      const same = await Promise.all(src.entries.filter(e => !e.dir).map(async e => {
        const b = got.entries.find(x => x.path === e.path); return !!b && await pkSha(b.data) === await pkSha(e.data); }));
      return { first, again, n: list.packages.length, at: list.packages[0].at, ok: got.ok, all: same.every(Boolean), count: same.length };
    });
    expect(out.first).toMatchObject({ ok: true, added: true });
    expect(out.again).toMatchObject({ ok: true, added: false });
    expect(out).toMatchObject({ n: 1, at: 'now', ok: true, all: true });
    expect(out.count).toBeGreaterThan(20);
    await page.reload();
    const n = await page.evaluate(async () => (await pkStore(indexedDB).list()).packages.length);
    expect(n).toBe(1);
  });

  test('the same release with other content is refused and nothing changes', async ({ page }) => {
    const out = await page.evaluate(async () => {
      const a = await T.store.put(await T.open(), 'x');
      const before = await T.count();
      const b = await T.store.put(await T.as(a.ver, true), 'y');
      return { b, before, after: await T.count(), at: (await T.store.list()).packages[0].at };
    });
    expect(out.b).toEqual({ ok: false, code: 'CONFLICT' });
    expect(out.after).toBe(out.before);
    expect(out.at).toBe('x');
  });

  test('two versions share files; removing one keeps what the other needs', async ({ page }) => {
    const out = await page.evaluate(async () => {
      const a = await T.store.put(await T.open(), '');
      const one = await T.count();
      await T.store.put(await T.as('99.0', true), '');
      const two = await T.count();
      const r1 = await T.store.remove(a.cid, a.ver);
      const still = await T.store.get(a.cid, '99.0');
      const gone = await T.store.get(a.cid, a.ver);
      const r2 = await T.store.remove(a.cid, '99.0');
      return { one, two, r1, still: still.ok, gone, r2, one2: one, left: await T.count(), missing: await T.store.remove(a.cid, '99.0') };
    });
    expect(out.two).toBe(out.one + 1);
    expect(out.r1).toEqual({ ok: true, filesRemoved: 1 });
    expect(out.still).toBe(true);
    expect(out.gone).toEqual({ ok: false, code: 'NOT_FOUND' });
    expect(out.r2.filesRemoved).toBe(out.one);
    expect(out.left).toBe(0);
    expect(out.missing).toEqual({ ok: false, code: 'NOT_FOUND' });
  });

  test('a damaged file is noticed and repaired by adding the release again', async ({ page }) => {
    const out = await page.evaluate(async () => {
      const a = await T.store.put(await T.open(), '');
      const h = (await T.store.list()).packages[0].files[0].sha256;
      await T.raw('files', 'readwrite', s => s.put(new Uint8Array([1, 2, 3]), h));
      const bad = await T.store.get(a.cid, a.ver);
      await T.store.put(await T.open(), '');
      return { bad, fixed: (await T.store.get(a.cid, a.ver)).ok };
    });
    expect(out.bad).toEqual({ ok: false, code: 'CORRUPT' });
    expect(out.fixed).toBe(true);
  });

  test('a damaged record: counted, not overwritten, and removing another package deletes no files', async ({ page }) => {
    const out = await page.evaluate(async () => {
      const a = await T.store.put(await T.open(), '');
      await T.raw('packages', 'readwrite', s => s.put({ cid: 'broken', ver: '1.0' }));
      const list = await T.store.list();
      const get = await T.store.get('broken', '1.0');
      const n = await T.count();
      const removed = await T.store.remove(a.cid, a.ver);
      const after = await T.count();
      const clean = await T.store.remove('broken', '1.0');
      return { damaged: list.damaged, listed: list.packages.length, get, removed, kept: after === n, clean };
    });
    expect(out).toMatchObject({ damaged: 1, listed: 1, kept: true, get: { ok: false, code: 'CORRUPT' }, removed: { ok: true, filesRemoved: 0 }, clean: { ok: true, filesRemoved: 0 } });
  });

  test('a failed write stores nothing; unverified input and no storage are reported', async ({ page }) => {
    const out = await page.evaluate(async () => {
      const real = IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add = function () { throw new DOMException('full', 'QuotaExceededError'); };
      const failed = await T.store.put(await T.open(), '');
      IDBObjectStore.prototype.add = real;
      const left = { files: await T.count(), packages: (await T.store.list()).packages.length };
      return { failed: failed.ok, left, unverified: await T.store.put({ ok: true }, ''),
        none: await pkStore({ open() { throw new Error('blocked'); } }).list() };
    });
    expect(out.failed).toBe(false);
    expect(out.left).toEqual({ files: 0, packages: 0 });
    expect(out.unverified).toEqual({ ok: false, code: 'NOT_VERIFIED' });
    expect(out.none).toEqual({ ok: false, code: 'NO_STORAGE' });
  });

  test('a transaction that aborts late reports failure, and a full disk is named', async ({ page }) => {
    const out = await page.evaluate(async () => {
      const real = IDBObjectStore.prototype.add;
      // the add is queued and the code goes on as if it worked; only the transaction fails afterwards
      IDBObjectStore.prototype.add = function (...a) { const q = real.apply(this, a); this.transaction.abort(); return q; };
      const aborted = await T.store.put(await T.open(), '');
      Object.defineProperty(IDBTransaction.prototype, 'error', { configurable: true, get: () => new DOMException('full', 'QuotaExceededError') });
      const full = await T.store.put(await T.open(), '');
      IDBObjectStore.prototype.add = real;
      return { aborted: aborted.ok, full, files: await T.count() };
    });
    expect(out).toEqual({ aborted: false, full: { ok: false, code: 'QUOTA' }, files: 0 });
  });

  test('save a copy, remove the package, restore it; restoring again changes nothing; other content is refused', async ({ page }) => {
    const out = await page.evaluate(async () => {
      const a = await T.store.put(await T.open(), 'then');
      const copy = await T.store.exportCopy(a.cid, a.ver);
      await T.store.remove(a.cid, a.ver);
      const back = await T.store.restoreCopy(copy.text);
      const again = await T.store.restoreCopy(copy.text);
      const list = await T.store.list();
      const got = await T.store.get(a.cid, a.ver);
      await T.store.remove(a.cid, a.ver);
      await T.store.put(await T.as(a.ver, true), 'x');
      return { name: copy.name, want: `olib-package-${a.cid}-${a.ver}.json`, back, again, at: list.packages[0].at, ok: got.ok,
        clash: await T.store.restoreCopy(copy.text), junk: await T.store.restoreCopy('junk'), none: await T.store.exportCopy('nope', '1.0') };
    });
    expect(out.name).toBe(out.want);
    expect(out.back).toMatchObject({ ok: true, added: true });
    expect(out.again).toMatchObject({ ok: true, added: false });
    expect(out).toMatchObject({ at: 'then', ok: true, clash: { ok: false, code: 'CONFLICT' }, junk: { ok: false, code: 'NOT_A_COPY' }, none: { ok: false, code: 'NOT_FOUND' } });
  });

  test('the learner database is not touched', async ({ page }) => {
    const out = await page.evaluate(async () => {
      const read = async () => JSON.stringify(await db.get());
      await save();
      const before = await read();
      const a = await T.store.put(await T.open(), ''); await T.store.remove(a.cid, a.ver);
      return { same: before === await read(), version: (await indexedDB.databases()).find(d => d.name === 'olib').version };
    });
    expect(out).toEqual({ same: true, version: 1 });
  });
});
