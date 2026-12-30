import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { reveal } from './header.js';

// PKG-03e: a saved package's course can be added to the library through the normal import preview.
const golden = 'test/fixtures/package/golden.olib.zip';
const md = readFileSync('test/fixtures/package/golden/course.md', 'utf8');
const title = JSON.parse(readFileSync('test/fixtures/package/golden/manifest.json', 'utf8')).title;

const save = async (page) => {
  await page.goto('/#packages');
  await expect(page.locator('#app')).toContainText('No packages saved yet');
  await page.setInputFiles('#pkfile', golden);
  await page.getByRole('button', { name: 'Save to this device' }).click();
  await expect(page.locator('#app')).toContainText('Saved on this device.');
};
const add = (page) => page.getByRole('button', { name: /^Add the course from / }).click();
const commit = (page) => page.getByRole('button', { name: 'Add to library' }).click();
const courses = (page) => page.evaluate(() => S.courses.map((c) => ({ title: c.title, src: c.src })));

test.describe('add a saved package to the library (PKG-03e)', () => {
  test('shows the preview first, adds only on confirmation, and the course survives a reload', async ({ page }) => {
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await save(page);
    await add(page);
    const app = page.locator('#app');
    await expect(page.getByRole('heading', { name: /^Check result for / })).toBeFocused();
    await expect(app).toContainText('The publisher signature is not checked');
    expect(await courses(page)).toEqual([]);
    await commit(page);
    await expect(app).toContainText(title);
    await page.reload();
    await expect(app).toContainText(title);
    expect(await courses(page)).toEqual([{ title, src: md }]);
    expect(errors).toEqual([]);
  });

  test('a review claim from a package is shown as not verified, also after a reload', async ({ page }) => {
    await save(page); await add(page); await commit(page);
    await page.evaluate(async () => { S.courses[0].prov = { review_status: 'reviewed', reviewed_by: 'Subject Reviewer', reviewed_on: '2026-11-20' }; await save(); });
    await page.reload();
    await page.getByRole('button', { name: title }).first().click();
    await expect(page.locator('[data-prov]')).toContainText('(not verified)');
  });

  test('leaving the preview adds nothing', async ({ page }) => {
    await save(page);
    await add(page);
    await expect(page.getByRole('heading', { name: /^Check result for / })).toBeVisible();
    await page.getByRole('button', { name: 'My learning', exact: true }).click();
    await expect(page.locator('#app')).toContainText('library is empty');
    await page.reload();
    expect(await courses(page)).toEqual([]);
  });

  test('adding it again warns, keeps one course and keeps progress', async ({ page }) => {
    await save(page); await add(page); await commit(page);
    await page.evaluate(async () => { const c = S.courses[0]; CP(c.id).done[c.secs.find((s) => s.kind === 'module').id] = 1; await save(); });
    await page.goto('/#packages');
    await add(page);
    await expect(page.locator('#app')).toContainText('will replace it');
    await commit(page);
    expect((await courses(page)).length).toBe(1);
    expect(await page.evaluate(() => Object.keys(CP(S.courses[0].id).done).length)).toBe(1);
  });

  test('a damaged stored file adds nothing and says so', async ({ page }) => {
    await save(page);
    await page.evaluate(() => new Promise((done) => {
      const q = indexedDB.open('olib-pkg');
      q.onsuccess = () => {
        const t = q.result.transaction('files', 'readwrite'), f = t.objectStore('files');
        f.getAllKeys().onsuccess = (e) => e.target.result.forEach((k) => f.put(new Uint8Array([1]), k));
        t.oncomplete = () => { q.result.close(); done(); };
      };
    }));
    await add(page);
    await expect(page.locator('#app')).toContainText('The data is damaged.');
    await expect(page.getByRole('heading', { name: 'Course packages' })).toBeVisible();
    expect(await courses(page)).toEqual([]);
  });

  test('a package removed since the list was drawn is reported as gone, not as damaged', async ({ page }) => {
    await save(page);
    await page.evaluate(async () => { const s = pkStore(indexedDB), r = (await s.list()).packages[0]; await s.remove(r.cid, r.ver); });
    await add(page);
    await expect(page.locator('#app')).toContainText('That package is no longer saved on this device.');
    expect(await courses(page)).toEqual([]);
  });

  test('a stored title is shown as text, never as markup', async ({ page }) => {
    await save(page);
    await page.evaluate(() => new Promise((done) => {
      const q = indexedDB.open('olib-pkg');
      q.onsuccess = () => {
        const t = q.result.transaction('packages', 'readwrite'), p = t.objectStore('packages');
        p.getAll().onsuccess = (e) => e.target.result.forEach((r) => p.put({ ...r, title: '<img src=x onerror=window.__x=1>' }));
        t.oncomplete = () => { q.result.close(); done(); };
      };
    }));
    await page.goto('/');
    await page.goto('/#packages');
    await add(page);
    await expect(page.getByRole('heading', { name: /^Check result for / })).toContainText('<img src=x');
    await expect(page.locator('#app img')).toHaveCount(0);
  });
});
