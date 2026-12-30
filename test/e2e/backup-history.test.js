import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { reveal } from './header.js';

// RT-05b on the real Backup screen. Nothing in the app records history yet, so the test adds it through the store.
const app = (page) => page.locator('#app');
const openBackup = async (page) => { await page.goto('/'); await reveal(page, 'bk'); await page.getByRole('button', { name: /Backup/ }).first().click(); await expect(app(page)).toContainText('Back up everything'); };
const make = async (page) => {
  const wait = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Back up everything' }).click();
  const path = await (await wait).path();
  return { path, data: JSON.parse(readFileSync(path, 'utf8')) };
};

test('history goes into the backup and comes back after a replace', async ({ page }) => {
  await openBackup(page);
  expect((await make(page)).data.schema).toBe(1);
  const pid = await page.evaluate(async () => {
    const id = S.active;
    await evStore(indexedDB).append(id, { type: 'activity_completed', course: 'c1' }, { id: crypto.randomUUID(), now: Date.now(), device: 'dev-1', account: '' });
    return id;
  });
  const { path, data } = await make(page);
  expect(data.schema).toBe(2);
  expect(data.history[pid].log.tail).toHaveLength(1);
  await page.evaluate(async () => { await evStore(indexedDB).removeAll(); });
  await page.setInputFiles('#bkfile', path);
  await expect(app(page)).toContainText('Learning history for 1 profile');
  await page.locator('input[name=bkm][value=replace]').check();
  await page.locator('#bkc').check();
  await page.evaluate(async (id) => { await evStore(indexedDB).append(id, { type: 'activity_completed', course: 'c2' }, { id: crypto.randomUUID(), now: Date.now(), device: 'dev-2', account: '' }); }, pid);
  const safety = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Replace everything' }).click();
  const before = JSON.parse(readFileSync(await (await safety).path(), 'utf8'));
  expect(before.history[pid].log.tail.map((e) => e.course_id)).toEqual(['c2']);
  await expect.poll(() => page.evaluate(async (id) => (await evStore(indexedDB).read(id)).log?.tail.map((e) => e.course_id).join() || '', pid)).toBe('c1');
  await expect(app(page)).not.toContainText('could not be restored');
});

test('says when a history could not be read and is not in the file', async ({ page }) => {
  await openBackup(page);
  await page.evaluate(async () => {
    await evStore(indexedDB).append(S.active, { type: 'activity_completed', course: 'c1' }, { id: crypto.randomUUID(), now: Date.now(), device: 'dev-1', account: '' });
    await new Promise((res) => { const q = indexedDB.open('olib-events'); q.onsuccess = () => { const d = q.result, t = d.transaction('logs', 'readwrite'); t.objectStore('logs').put('junk', S.active); t.oncomplete = () => { d.close(); res(); }; }; });
  });
  const { data } = await make(page);
  expect(data.schema).toBe(1);
  await expect(app(page)).toContainText('is NOT in this file');
});
