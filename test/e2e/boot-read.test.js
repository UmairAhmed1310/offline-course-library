// FIX-BOOTREAD in a real browser, for the storage used since T1.12b-3. Synthetic data only.
import { test, expect } from '@playwright/test';
import { seedOld } from './helpers/storage.js';

const oldName = page => page.evaluate(() => new Promise(r => {
  const q = indexedDB.open('olib', 1);
  q.onsuccess = () => { const g = q.result.transaction('kv').objectStore('kv').get('s'); g.onsuccess = () => r(g.result.profiles[0].name); };
}));

async function seed(page) {
  await page.goto('/');
  await expect(page.locator('#sq')).toBeVisible();
  await seedOld(page, { profiles: [{ id: 'p1', name: 'Synthetic' }], active: 'p1', courses: [], prog: {}, cats: [], roads: [], gone: {}, unl: {}, cfg: { lock: true } });
}

// make the first `n` reads of the old data on the next page load fail
const failReads = (page, n) => page.addInitScript(count => {
  if (sessionStorage.getItem('once')) return;
  sessionStorage.setItem('once', '1');
  const real = IDBObjectStore.prototype.get;
  let seen = 0;
  IDBObjectStore.prototype.get = function (k) {
    if (this.name === 'kv' && seen++ < count) throw new DOMException('synthetic', 'UnknownError');
    return real.call(this, k);
  };
}, n);

test('unreadable data: says so, changes nothing, and Try again brings it back', async ({ page }) => {
  await seed(page);
  await failReads(page, 3);
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('could not be read');
  await expect(page.locator('#sq')).toHaveCount(0);
  expect(await oldName(page)).toBe('Synthetic');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('#pf')).toContainText('Synthetic');
});

test('one failed read is retried without the learner noticing', async ({ page }) => {
  await seed(page);
  await failReads(page, 1);
  await page.reload();
  await expect(page.locator('#pf')).toContainText('Synthetic');
  expect(await oldName(page)).toBe('Synthetic');
});
