import { test, expect } from '@playwright/test';
import { reveal } from './header.js';

// RT-03c: the study history can be seen and deleted per profile on the Backup screen.
const app = (page) => page.locator('#app');
const add = (page, profile) => page.evaluate(async (p) => {
  await evStore(indexedDB).append(p, { type: 'activity_completed', course: 'c1' }, { id: crypto.randomUUID(), now: Date.now(), device: 'dev-1', account: '' });
}, profile);
const ids = (page) => page.evaluate(async () => (await evStore(indexedDB).profiles()).profiles.sort());
const goBackup = async (page) => {
  await page.click('[data-a="nav"][data-id="lib"]');
  await reveal(page, 'bk'); await page.getByRole('button', { name: /Backup/ }).first().click();
  await expect(app(page)).toContainText('Study history');
};
async function setup(page) {
  await page.goto('/');
  await expect(app(page)).toContainText('library is empty');
  const mine = await page.evaluate(() => S.active);
  await add(page, mine); await add(page, mine); await add(page, 'gone');
  await goBackup(page);
  return mine;
}

test('asks first, deletes only the chosen profile and leaves progress alone', async ({ page }) => {
  const mine = await setup(page);
  await expect(app(page)).toContainText('2 entries');
  await expect(app(page)).toContainText('A profile no longer on this device: 1 entry');
  const before = await page.evaluate(() => JSON.stringify(S));
  const del = page.getByRole('button', { name: /Delete study history of (?!A profile)/ });
  await del.click();
  await expect(page.getByRole('button', { name: 'Keep it' })).toBeFocused();
  await page.getByRole('button', { name: 'Keep it' }).click();
  expect(await ids(page)).toEqual([mine, 'gone'].sort());
  await del.click();
  await page.getByRole('button', { name: 'Yes, delete' }).click();
  await expect(app(page)).toContainText('deleted.');
  expect(await ids(page)).toEqual(['gone']);
  await expect(app(page)).not.toContainText('2 entries');
  expect(await page.evaluate(() => JSON.stringify(S))).toBe(before);
  const wait = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Back up everything' }).click();
  await wait; // the only history left belongs to a profile that is not in the backup
  await page.getByRole('button', { name: 'Delete study history of A profile no longer on this device' }).click();
  await page.getByRole('button', { name: 'Yes, delete' }).click();
  await expect(app(page)).toContainText('No study history is stored.');
});

test('history that cannot be read can still be deleted', async ({ page }) => {
  await setup(page);
  await page.evaluate(async () => {
    await new Promise((res) => { const q = indexedDB.open('olib-events'); q.onsuccess = () => { const d = q.result, t = d.transaction('logs', 'readwrite'); t.objectStore('logs').put('junk', 'gone'); t.oncomplete = () => { d.close(); res(); }; }; });
  });
  await goBackup(page);
  await expect(app(page)).toContainText('history that cannot be read');
  await page.getByRole('button', { name: 'Delete study history of A profile no longer on this device' }).click();
  await page.getByRole('button', { name: 'Yes, delete' }).click();
  await expect(app(page)).not.toContainText('history that cannot be read');
  expect(await ids(page)).toHaveLength(1);
});

test('loading or changing the history list does not redraw the rest of the screen', async ({ page }) => {
  await setup(page);
  await page.evaluate(() => { window.__file = document.querySelector('#bkfile'); });
  await page.evaluate(async () => { await refreshStudyHist(); });
  await page.getByRole('button', { name: 'Delete study history of A profile no longer on this device' }).click();
  await page.getByRole('button', { name: 'Keep it' }).click();
  expect(await page.evaluate(() => window.__file === document.querySelector('#bkfile'))).toBe(true);
});

test('the course History tab still lists past attempts', async ({ page }) => {
  await page.goto('/');
  await reveal(page, 'imp'); await page.click('[data-a="nav"][data-id="imp"]');
  await page.locator('#file').setInputFiles('examples/sample-course.md');
  await page.click('[data-a="commit"]');
  await page.click('[data-a="open"]');
  await page.click('[data-a="tab"][data-id="hist"]');
  await expect(app(page)).toContainText('No attempts yet for this profile.');
});
