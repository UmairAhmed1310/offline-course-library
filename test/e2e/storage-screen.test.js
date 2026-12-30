import { test, expect } from '@playwright/test';
import { reveal } from './header.js';

// T1.10: storage section of the Backup screen (usage, "kept by the browser", the ask button) and the 7-day reminder.
// NOTE: written in a sandbox without a browser. The helpers behind it are unit-tested (test/unit/storage.test.js);
// this file has NOT been run in Chromium or WebKit yet: CI is the first run.
// The browser's storage manager is replaced by a fake before the page loads, because a real browser decides
// persistence by its own rules and cannot be made to answer "no" on demand. So this checks the app's behaviour
// for each answer, not what a real browser answers.

async function fakeStorage(page, cfg) {
  await page.addInitScript(c => {
    let p = c.persisted;
    window.__est = c.estimate;
    const st = c.missing ? undefined : {
      persisted: async () => p,
      persist: async () => { if (c.grant) p = true; return !!c.grant; },
      estimate: async () => window.__est
    };
    Object.defineProperty(navigator, 'storage', { configurable: true, value: st });
  }, cfg);
}
async function boot(page) {
  await page.goto('http://localhost:8080/');
  await page.waitForSelector('#app');
  await expect(page.locator('#app')).toContainText('library is empty');
}
const openBackup = async page => { await reveal(page, 'bk'); await page.click('[data-a="nav"][data-id="bk"]'); };
const MB = 1024 * 1024;

test.describe('Storage section (T1.10)', () => {
  test('shows what the browser reports, and offers the request when the data is not kept', async ({ page }) => {
    await fakeStorage(page, { persisted: false, grant: true, estimate: { usage: 12 * MB, quota: 1024 * MB } });
    await boot(page);
    await openBackup(page);
    await expect(page.locator('#app')).toContainText('Kept by the browser: no');
    await expect(page.locator('#app')).toContainText('About 12 MB used of about 1 GB');
    await expect(page.locator('#app')).toContainText('estimates');
    await expect(page.locator('[data-a="bkper"]')).toBeVisible();
  });

  test('the request is only made when the button is pressed', async ({ page }) => {
    await fakeStorage(page, { persisted: false, grant: true, estimate: { usage: MB, quota: 100 * MB } });
    await page.addInitScript(() => { const o = navigator.storage.persist; window.__asked = 0; navigator.storage.persist = async () => { window.__asked++; return o(); }; });
    await boot(page);
    await openBackup(page);
    expect(await page.evaluate(() => window.__asked)).toBe(0);
    await page.click('[data-a="bkper"]');
    await expect(page.locator('#app')).toContainText('agreed to keep');
    expect(await page.evaluate(() => window.__asked)).toBe(1);
  });

  test('granted: says so, says it is not a backup, and the button goes away', async ({ page }) => {
    await fakeStorage(page, { persisted: false, grant: true, estimate: { usage: MB, quota: 100 * MB } });
    await boot(page);
    await openBackup(page);
    await page.click('[data-a="bkper"]');
    await expect(page.locator('#app')).toContainText('not a backup');
    await expect(page.locator('#app')).toContainText('Kept by the browser: yes');
    await expect(page.locator('[data-a="bkper"]')).toHaveCount(0);
  });

  test('denied: says so plainly, keeps the button, and the app keeps working', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await fakeStorage(page, { persisted: false, grant: false, estimate: { usage: MB, quota: 100 * MB } });
    await boot(page);
    await openBackup(page);
    await page.click('[data-a="bkper"]');
    await expect(page.locator('#app')).toContainText('did not agree');
    await expect(page.locator('#app')).toContainText('Kept by the browser: no');
    await expect(page.locator('[data-a="bkper"]')).toBeVisible();
    await expect(page.locator('[data-a="bkmake"]')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('already kept: no button', async ({ page }) => {
    await fakeStorage(page, { persisted: true, grant: true, estimate: { usage: MB, quota: 100 * MB } });
    await boot(page);
    await openBackup(page);
    await expect(page.locator('#app')).toContainText('Kept by the browser: yes');
    await expect(page.locator('[data-a="bkper"]')).toHaveCount(0);
  });

  test('the numbers are read again each time the screen opens', async ({ page }) => {
    await fakeStorage(page, { persisted: true, grant: true, estimate: { usage: 12 * MB, quota: 1024 * MB } });
    await boot(page);
    await openBackup(page);
    await expect(page.locator('#app')).toContainText('About 12 MB used');
    await page.click('[data-a="nav"][data-id="lib"]');
    await page.evaluate(() => { window.__est = { usage: 300 * 1024 * 1024, quota: 1024 * 1024 * 1024 }; });
    await openBackup(page);
    await expect(page.locator('#app')).toContainText('About 300 MB used');
  });

  test('nearly full storage shows a warning', async ({ page }) => {
    await fakeStorage(page, { persisted: true, grant: true, estimate: { usage: 90 * MB, quota: 100 * MB } });
    await boot(page);
    await openBackup(page);
    await expect(page.locator('#app')).toContainText('Storage is nearly full');
  });

  test('no storage API at all: the screen still works and says it does not know', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await fakeStorage(page, { missing: true });
    await boot(page);
    await openBackup(page);
    await expect(page.locator('#app')).toContainText('Kept by the browser: not known');
    await expect(page.locator('#app')).toContainText('does not report how much storage is used');
    await expect(page.locator('[data-a="bkper"]')).toHaveCount(0);
    await expect(page.locator('[data-a="bkmake"]')).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test.describe('Backup reminder and persistence (T1.10)', () => {
  async function importAndAge(page, days) {
    await reveal(page, 'imp'); await page.click('[data-a="nav"][data-id="imp"]');
    await page.locator('#file').setInputFiles('examples/sample-course.md');
    await expect(page.locator('#app')).toContainText('Check result for sample-course.md');
    await page.click('[data-a="commit"]');
    await expect(page.locator('[data-a="open"]')).toHaveCount(1);
    await page.evaluate(async d => {
      const c = S.courses[0], m = c.secs.find(s => s.kind === 'module'), cp = CP(c.id);
      cp.done[m.id] = 1;
      S.cfg.lastBackup = { t: Date.now() - d * 864e5, n: 1 };
      await save();
    }, days);
    await page.click('[data-a="nav"][data-id="lib"]');
  }

  test('8 days old and the browser does not keep the data: the reminder shows', async ({ page }) => {
    await fakeStorage(page, { persisted: false, grant: false, estimate: { usage: MB, quota: 100 * MB } });
    await boot(page);
    await importAndAge(page, 8);
    await expect(page.locator('#app')).toContainText('Your last backup is 8 days old');
  });

  test('8 days old and the browser keeps the data: no reminder yet', async ({ page }) => {
    await fakeStorage(page, { persisted: true, grant: true, estimate: { usage: MB, quota: 100 * MB } });
    await boot(page);
    await importAndAge(page, 8);
    await expect(page.locator('#app')).not.toContainText('days old');
  });

  test('8 days old and persistence unknown: no reminder yet (same as before this task)', async ({ page }) => {
    await fakeStorage(page, { missing: true });
    await boot(page);
    await importAndAge(page, 8);
    await expect(page.locator('#app')).not.toContainText('days old');
  });
});
