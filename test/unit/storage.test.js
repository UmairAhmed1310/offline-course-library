// T1.10: the pure storage helpers in the CORE block (fmtBytes, storageSummary, readStorage, requestPersist, persistText)
// and the 7-day backup reminder rule when the browser is known not to keep the data.
//
// What this covers: byte formatting, the summary the Backup screen shows, reading and requesting persistence through a
// fake storage manager (supported, unsupported, denied, thrown errors, missing methods), and backupNotice with
// persistent true / false / undefined.
// What it does NOT cover: the screen, a real browser's answer to persist(), or real quota numbers. Those are in
// test/e2e/storage-screen.test.js (Playwright, with the storage API faked in the page; run by CI).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

const repoRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const html = readFileSync(join(repoRoot, 'index.html'), 'utf8');
const a = html.indexOf('/*CORE*/'), b = html.indexOf('/*ENDCORE*/');
assert.ok(a !== -1 && b !== -1, 'CORE markers not found');
const ctx = createContext({});
runInContext(html.slice(a + 8, b) + '\n;globalThis.__C__ = {fmtBytes,storageSummary,readStorage,requestPersist,persistText,backupNotice};', ctx);
const { fmtBytes, storageSummary, readStorage, requestPersist, persistText, backupNotice } = ctx.__C__;
const J = x => JSON.stringify(x);
const DAY = 864e5;

describe('fmtBytes', () => {
  it('formats common sizes', () => {
    assert.equal(fmtBytes(0), '0 B');
    assert.equal(fmtBytes(1023), '1023 B');
    assert.equal(fmtBytes(1024), '1 KB');
    assert.equal(fmtBytes(1536), '1.5 KB');
    assert.equal(fmtBytes(10 * 1024), '10 KB');
    assert.equal(fmtBytes(5.25 * 1024 * 1024), '5.3 MB');
    assert.equal(fmtBytes(3 * 1024 ** 3), '3 GB');
    assert.equal(fmtBytes(2048 * 1024 ** 4), '2048 TB');
  });
  it('returns an empty string for anything that is not a non-negative number', () => {
    for (const v of [-1, NaN, Infinity, undefined, null, '5', {}]) assert.equal(fmtBytes(v), '', String(v));
  });
});

describe('storageSummary', () => {
  it('computes the percentage and the texts', () => {
    const s = storageSummary({ usage: 50 * 1024 * 1024, quota: 1024 ** 3 }, true);
    assert.equal(s.persist, true);
    assert.equal(s.pct, 5);
    assert.equal(s.usageText, '50 MB');
    assert.equal(s.quotaText, '1 GB');
    assert.equal(s.low, false);
  });
  it('is low from 80 percent and caps at 100', () => {
    assert.equal(storageSummary({ usage: 79, quota: 100 }).low, false);
    assert.equal(storageSummary({ usage: 80, quota: 100 }).low, true);
    assert.equal(storageSummary({ usage: 500, quota: 100 }).pct, 100);
  });
  it('maps persistence to true / false / null', () => {
    assert.equal(storageSummary(null, true).persist, true);
    assert.equal(storageSummary(null, false).persist, false);
    for (const v of [undefined, null, 'yes', 1]) assert.equal(storageSummary(null, v).persist, null, String(v));
  });
  it('copes with missing or bad estimates', () => {
    for (const e of [undefined, null, {}, { usage: 'a', quota: 'b' }, { usage: -5, quota: 0 }, { usage: NaN, quota: Infinity }, 7]) {
      const s = storageSummary(e, undefined);
      assert.equal(s.pct, null);
      assert.equal(s.low, false);
    }
    const s = storageSummary({ usage: 1024 }, undefined);
    assert.equal(s.usageText, '1 KB');
    assert.equal(s.quotaText, '');
    assert.equal(s.pct, null);
  });
});

describe('readStorage', () => {
  it('reads persisted and the estimate without calling persist()', async () => {
    let asked = 0;
    const st = { persisted: async () => true, estimate: async () => ({ usage: 10, quota: 100, extra: 1 }), persist: async () => { asked++; return true; } };
    const r = await readStorage(st);
    assert.equal(r.supported, true);
    assert.equal(r.canPersist, true);
    assert.equal(r.persisted, true);
    assert.equal(J(r.est), J({ usage: 10, quota: 100 }));
    assert.equal(asked, 0, 'reading must never prompt');
  });
  it('no storage manager: unsupported, nothing known', async () => {
    for (const st of [undefined, null]) {
      const r = await readStorage(st);
      assert.equal(r.supported, false);
      assert.equal(r.canPersist, false);
      assert.equal(r.persisted, undefined);
      assert.equal(r.est, null);
    }
  });
  it('missing methods are fine', async () => {
    const r = await readStorage({});
    assert.equal(r.supported, true);
    assert.equal(r.canPersist, false);
    assert.equal(r.persisted, undefined);
    assert.equal(r.est, null);
  });
  it('a method that rejects or throws leaves that value unknown and does not throw', async () => {
    const r = await readStorage({ persisted: async () => { throw new Error('x'); }, estimate: () => { throw new Error('y'); } });
    assert.equal(r.persisted, undefined);
    assert.equal(r.est, null);
  });
  it('a non-boolean persisted() answer is treated as unknown', async () => {
    assert.equal((await readStorage({ persisted: async () => 'yes' })).persisted, undefined);
  });
  it('persisted() false is kept as false', async () => {
    assert.equal((await readStorage({ persisted: async () => false })).persisted, false);
  });
});

describe('requestPersist', () => {
  it('unsupported without persist()', async () => {
    assert.equal(await requestPersist(undefined), 'unsupported');
    assert.equal(await requestPersist({}), 'unsupported');
    assert.equal(await requestPersist({ persisted: async () => false }), 'unsupported');
  });
  it('already, without asking again, when the browser already keeps the data', async () => {
    let asked = 0;
    assert.equal(await requestPersist({ persisted: async () => true, persist: async () => { asked++; return true; } }), 'already');
    assert.equal(asked, 0);
  });
  it('granted and denied', async () => {
    assert.equal(await requestPersist({ persisted: async () => false, persist: async () => true }), 'granted');
    assert.equal(await requestPersist({ persisted: async () => false, persist: async () => false }), 'denied');
  });
  it('works when persisted() does not exist', async () => {
    assert.equal(await requestPersist({ persist: async () => true }), 'granted');
  });
  it('only a real true counts as granted', async () => {
    for (const v of ['true', 1, {}, undefined, null]) assert.equal(await requestPersist({ persist: async () => v }), 'denied', String(v));
  });
  it('errors become "error", never a throw', async () => {
    assert.equal(await requestPersist({ persist: async () => { throw new Error('x'); } }), 'error');
    assert.equal(await requestPersist({ persist: () => { throw new Error('x'); } }), 'error');
    assert.equal(await requestPersist({ persisted: async () => { throw new Error('x'); }, persist: async () => true }), 'error');
  });
});

describe('persistText', () => {
  it('has a distinct sentence for every state, and no state says the data is safe', () => {
    const t = ['granted', 'already', 'denied', 'unsupported', 'error'].map(persistText);
    assert.equal(new Set(t).size, 5);
    for (const x of t) assert.ok(x.length > 20);
    assert.match(persistText('granted'), /not a backup/);
    assert.match(persistText('already'), /not a backup/);
    assert.match(persistText('denied'), /7 days/);
    assert.equal(persistText('whatever'), persistText('error'));
  });
});

describe('backupNotice with persistence known', () => {
  const prog = { p1: { c1: { done: { m1: 1, m2: 1, m3: 1, m4: 1 }, att: [], rec: {} } } };
  const last = { t: 1000000, n: 4 };
  it('a backup 8 days old: reminder only when the browser is known not to keep the data', () => {
    const now = last.t + 8 * DAY;
    assert.equal(backupNotice(last, prog, now, false).show, true);
    assert.equal(backupNotice(last, prog, now, false).reason, 'age');
    assert.equal(backupNotice(last, prog, now, true).show, false);
    assert.equal(backupNotice(last, prog, now, undefined).show, false);
  });
  it('6 days old: no reminder in any case; 14 days old: reminder in every case', () => {
    for (const per of [true, false, undefined]) {
      assert.equal(backupNotice(last, prog, last.t + 6 * DAY, per).show, false);
      assert.equal(backupNotice(last, prog, last.t + 14 * DAY, per).show, true);
    }
  });
});
