import { test, expect } from '@playwright/test';
import { reveal } from './header.js';

// T1.19: focus moves to the new screen's heading, <main> is no longer a live region, and short messages are
// announced through one persistent live region.
// NOTE: written in a sandbox without a browser. The same steps were run against the real page in jsdom (not committed);
// this file has NOT been run in Chromium or WebKit yet. Run `npm run test:e2e` before merging.

async function boot(page) {
  await page.goto('http://localhost:8080/');
  await page.waitForSelector('#app');
  await expect(page.locator('#app')).toContainText('library is empty');
}
async function importSample(page) {
  await reveal(page, 'imp'); await page.click('[data-a="nav"][data-id="imp"]');
  await page.locator('#file').setInputFiles('examples/sample-course.md');
  await expect(page.locator('#app')).toContainText('Check result for sample-course.md');
  await page.click('[data-a="commit"]');
  await expect(page.locator('[data-a="open"]')).toHaveCount(1);
}

test.describe('Focus and live regions (T1.19)', () => {
  test('main is not a live region; one polite status region exists outside it', async ({ page }) => {
    await boot(page);
    await expect(page.locator('main#app')).not.toHaveAttribute('aria-live', /.*/);
    const live = page.locator('#live');
    await expect(live).toHaveAttribute('role', 'status');
    await expect(live).toHaveAttribute('aria-live', 'polite');
    await expect(page.locator('main #live')).toHaveCount(0);
    await expect(page.locator('#st')).toHaveAttribute('role', 'status');
  });

  test('first load does not take focus', async ({ page }) => {
    await boot(page);
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
  });

  test('changing screen focuses the new heading', async ({ page }) => {
    await boot(page);
    for (const [id, name] of [['imp', 'Import'], ['bk', 'Backup and restore'], ['exp', 'Export'], ['help', 'Help'], ['lib', 'Library']]) {
      await reveal(page, id); await page.click(`[data-a="nav"][data-id="${id}"]`);
      await expect(page.getByRole('heading', { name, level: 2, exact: true }).first()).toBeFocused();
    }
  });

  test('opening a course focuses its title; typing in search keeps focus in the search box', async ({ page }) => {
    await boot(page);
    await importSample(page);
    await page.click('[data-a="nav"][data-id="lib"]');
    await page.focus('#sq');
    await page.keyboard.type('bits');
    await expect(page.locator('#sq')).toBeFocused();
    await page.click('[data-a="open"]');
    const title = page.locator('#app [data-vh]');
    await expect(title).toBeFocused();
    await expect(title).toHaveAttribute('role', 'heading');
    await page.click('[data-a="tab"][data-id="hist"]');
    await expect(title).not.toBeFocused();
  });

  test('a backup is announced once in the live region', async ({ page }) => {
    await boot(page);
    await importSample(page);
    await reveal(page, 'bk'); await page.click('[data-a="nav"][data-id="bk"]');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-a="bkmake"]')]);
    expect(dl.suggestedFilename()).toMatch(/^olib-backup-/);
    await expect(page.locator('#live')).toContainText('Backup file olib-backup-');
  });

  test('a file that is not a backup is announced as refused', async ({ page }) => {
    await boot(page);
    await reveal(page, 'bk'); await page.click('[data-a="nav"][data-id="bk"]');
    await page.locator('#bkfile').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
    await expect(page.locator('#live')).toContainText('Nothing was changed on this device');
  });
});
