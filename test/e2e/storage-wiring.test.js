// T1.12b-3: the app starts from and saves to olib-v2. Synthetic data only.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { seedOld, readStored, v2 } from './helpers/storage.js';
import { reveal } from './header.js';

const state = name => ({ profiles: [{ id: 'p1', name }], active: 'p1', courses: [], prog: {}, cats: [], roads: [], gone: {}, unl: {}, cfg: { lock: true }, migEmptyPool2: { t: 1, marked: [] } });
const ready = page => expect(page.locator('#sq')).toBeVisible();
const oldName = page => page.evaluate(() => new Promise(r => { const q = indexedDB.open('olib', 1); q.onsuccess = () => { const g = q.result.transaction('kv').objectStore('kv').get('s'); g.onsuccess = () => { q.result.close(); r(g.result.profiles[0].name); }; }; }));
const addProfile = async (page, name) => { await reveal(page, 'np'); await page.fill('#np', name); await reveal(page, 'addp'); await page.click('[data-a="addp"]'); await expect(page.locator('#pf')).toContainText(name); };
const fresh = async page => { await page.goto('/'); await ready(page); };

test('moves existing data, saves to the new database and leaves the old one alone', async ({ page }) => {
  await fresh(page);
  await seedOld(page, state('Before'));
  await page.reload();
  await expect(page.locator('#pf')).toContainText('Before');
  await addProfile(page, 'After');
  await page.reload();
  await expect(page.locator('#pf')).toContainText('After');
  expect((await readStored(page)).profiles.map(p => p.name)).toEqual(['Before', 'After']);
  expect(await oldName(page)).toBe('Before');
  await reveal(page, 'bk'); await page.click('[data-a="nav"][data-id="bk"]');
  await expect(page.locator('#app')).toContainText('from before the storage change is still kept');
  await expect(page.locator('[data-a="oldmerge"]')).toHaveCount(0);
});

test('a failed move is read-only, says so, and works after a reload', async ({ page }) => {
  await fresh(page);
  await seedOld(page, state('Keep'));
  await page.addInitScript(() => {
    if (sessionStorage.getItem('once')) return;
    sessionStorage.setItem('once', '1');
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (v, k) { if (this.name === 'core') throw new DOMException('full', 'QuotaExceededError'); return put.call(this, v, k); };
  });
  await page.reload();
  await expect(page.locator('#pf')).toContainText('Keep');
  await expect(page.locator('#st')).toContainText('cannot save here yet');
  await addProfile(page, 'Lost');
  await expect(page.locator('#st button')).toHaveText('Make a backup');
  expect(await oldName(page)).toBe('Keep');
  await page.reload();
  await expect(page.locator('#st')).toHaveText('');
  await expect(page.locator('#pf')).not.toContainText('Lost');
});

test('offers data written by an older copy, merges only on request, with a safety copy', async ({ page }) => {
  await fresh(page);
  const changed = state('Before'); changed.profiles.push({ id: 'p2', name: 'FromOld' });
  await seedOld(page, state('Before'));
  await page.reload(); await ready(page);
  await seedOld(page, changed, { keepNew: true });
  await page.reload();
  await expect(page.locator('#pf')).not.toContainText('FromOld');
  await reveal(page, 'bk'); await page.click('[data-a="nav"][data-id="bk"]');
  await page.click('[data-a="oldmerge"]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-a="commit"]')]);
  expect(dl.suggestedFilename()).toMatch(/^olib-safety-copy-/);
  expect(JSON.parse(readFileSync(await dl.path(), 'utf8')).state.profiles).toHaveLength(1);
  await expect(page.locator('#pf')).toContainText('FromOld');
  await page.reload(); await ready(page);
  await reveal(page, 'bk'); await page.click('[data-a="nav"][data-id="bk"]');
  await expect(page.locator('[data-a="oldmerge"]')).toHaveCount(0);
});

test('unreadable new data: nothing is deleted; the old copy is used only after confirming', async ({ page }) => {
  await fresh(page);
  await seedOld(page, state('Before'));
  await page.reload(); await ready(page);
  await v2(page, 'meta', s => s.put('nonsense', 'meta'));
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('could not be read');
  await expect(page.locator('#sq')).toHaveCount(0);
  await page.click('#oldc');
  await expect(page.locator('#fixmsg')).toContainText('will be lost');
  await page.click('#fixyes');
  await expect(page.locator('#pf')).toContainText('Before');
});

test('unreadable new data: a backup file can be restored', async ({ page }) => {
  await fresh(page);
  await v2(page, 'meta', s => s.put('nonsense', 'meta'));
  await page.reload();
  const backup = await page.evaluate(s => JSON.stringify(buildBackup(s, { now: 1 }).backup), state('FromFile'));
  await page.setInputFiles('#bkfix', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
  await page.click('#fixyes');
  await expect(page.locator('#pf')).toContainText('FromFile');
});

test('data from a newer version is left alone', async ({ page }) => {
  await fresh(page);
  await v2(page, 'meta', s => s.put({ schema: 3 }, 'meta'));
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('newer version');
  await expect(page.locator('#sq')).toHaveCount(0);
});

test('a moved database that cannot be read says so and shows no stale data', async ({ page }) => {
  await fresh(page);
  await page.addInitScript(() => {
    if (sessionStorage.getItem('once')) return;
    sessionStorage.setItem('once', '1');
    const get = IDBObjectStore.prototype.get;
    let n = 0;
    IDBObjectStore.prototype.get = function (k) { if (this.name === 'meta' && n++ < 3) throw new DOMException('synthetic', 'UnknownError'); return get.call(this, k); };
  });
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('could not be read');
  await expect(page.locator('#sq')).toHaveCount(0);
  await page.getByRole('button', { name: 'Try again' }).click();
  await ready(page);
});

test('a change made just before the page reloads is kept', async ({ page }) => {
  await fresh(page);
  const reloaded = page.waitForEvent('load');
  await page.evaluate(() => {
    S.profiles.push({ id: 'p9', name: 'LastMoment' });
    save(); // not awaited
    location.reload();
  }).catch(() => {}); // the reload may cut the call off
  await reloaded;
  await expect(page.locator('#pf')).toContainText('LastMoment');
});
