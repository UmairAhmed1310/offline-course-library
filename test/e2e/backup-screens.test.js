import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { reveal } from './header.js';

// T1.9b: the Backup screen. Back up, then restore into a fresh browser context (a "new device"), by Merge and by Replace.
// NOTE: written in a sandbox without a browser. The same steps were run against the real page in jsdom (not committed);
// this file has NOT been run in Chromium or WebKit yet. Run `npm run test:e2e` before merging.

const SAMPLE = 'examples/sample-course.md';

async function boot(page) {
  await page.goto('http://localhost:8080/');
  await page.waitForSelector('#app');
  await expect(page.locator('#app')).toContainText('library is empty');
}
async function importSample(page) {
  await reveal(page, 'imp'); await page.click('[data-a="nav"][data-id="imp"]');
  await page.locator('#file').setInputFiles(SAMPLE);
  await expect(page.locator('#app')).toContainText('Check result for sample-course.md');
  await page.click('[data-a="commit"]');
  await expect(page.locator('[data-a="open"]')).toHaveCount(1);
}
async function download(page, click) {
  const [dl] = await Promise.all([page.waitForEvent('download'), click()]);
  return { name: dl.suggestedFilename(), text: fs.readFileSync(await dl.path(), 'utf8') };
}
const chooseBackup = (page, name, text) =>
  page.locator('#bkfile').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text, 'utf8') });

test.describe('Backup and restore screens (T1.9b)', () => {
  test('back up, then merge into a fresh device', async ({ page, browser }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await boot(page);
    await importSample(page);

    await reveal(page, 'bk'); await page.click('[data-a="nav"][data-id="bk"]');
    await expect(page.locator('#app')).toContainText('Last backup: never');
    const f = await download(page, () => page.click('[data-a="bkmake"]'));
    expect(f.name).toMatch(/^olib-backup-\d{4}-\d{2}-\d{2}-\d{4}\.json$/);
    const j = JSON.parse(f.text);
    expect(j.format).toBe('olib-backup');
    expect(j.state.courses).toHaveLength(1);
    await expect(page.locator('#app')).toContainText('prepared');
    await expect(page.locator('#app')).not.toContainText('Last backup: never');

    // A new device: empty library
    const ctx = await browser.newContext();
    const p2 = await ctx.newPage();
    p2.on('pageerror', e => errors.push(e.message));
    await boot(p2);
    await reveal(p2, 'bk'); await p2.click('[data-a="nav"][data-id="bk"]');
    await chooseBackup(p2, 'backup.json', f.text);
    await expect(p2.locator('#app')).toContainText('A full backup');
    await expect(p2.locator('[name="bkm"][value="merge"]')).toBeChecked();
    // Nothing changes before the button is pressed
    await p2.click('[data-a="nav"][data-id="lib"]');
    await expect(p2.locator('#app')).toContainText('library is empty');
    await reveal(p2, 'bk'); await p2.click('[data-a="nav"][data-id="bk"]');
    await chooseBackup(p2, 'backup.json', f.text);
    await p2.click('[data-a="commit"]');
    await expect(p2.locator('#app')).toContainText('Restore finished');
    await p2.click('[data-a="nav"][data-id="lib"]');
    await expect(p2.locator('[data-a="open"]')).toHaveCount(1);
    await p2.reload();
    await p2.waitForSelector('[data-a="open"]');
    await ctx.close();
    expect(errors.join(' | ')).toBe('');
  });

  test('replace needs the confirmation and prepares a safety copy first', async ({ page, browser }) => {
    await boot(page);
    await importSample(page);
    await reveal(page, 'bk'); await page.click('[data-a="nav"][data-id="bk"]');
    const f = await download(page, () => page.click('[data-a="bkmake"]'));

    const ctx = await browser.newContext();
    const p2 = await ctx.newPage();
    await boot(p2);
    await reveal(p2, 'np'); await p2.fill('#np', 'Local only');
    await reveal(p2, 'addp'); await p2.click('[data-a="addp"]');
    await reveal(p2, 'bk'); await p2.click('[data-a="nav"][data-id="bk"]');
    await chooseBackup(p2, 'backup.json', f.text);
    await p2.check('[name="bkm"][value="replace"]');
    await expect(p2.locator('#app')).toContainText('Everything on this device is replaced');
    await expect(p2.locator('[data-a="commit"]')).toBeDisabled();
    await p2.check('#bkc');
    await expect(p2.locator('[data-a="commit"]')).toBeEnabled();
    const safety = await download(p2, () => p2.click('[data-a="commit"]'));
    expect(safety.name).toMatch(/^olib-safety-copy-/);
    expect(JSON.parse(safety.text).state.profiles.map(p => p.name)).toContain('Local only');
    await expect(p2.locator('#app')).toContainText('Restore finished');
    await expect(p2.locator('#pf option')).toHaveCount(1);
    await ctx.close();
  });

  test('the storage figures arriving late do not replace the file picker', async ({ page }) => {
    // the figures are read after the screen is drawn; hold them back until the test lets them go
    await page.addInitScript(() => {
      const real = navigator.storage && navigator.storage.estimate && navigator.storage.estimate.bind(navigator.storage);
      if (!real) return;
      navigator.storage.estimate = async () => { if (window.__hold) await window.__hold; return { usage: 1000, quota: 1e9 }; };
    });
    await boot(page);
    await page.evaluate(() => { window.__hold = new Promise((r) => { window.__go = r; }); });
    await reveal(page, 'bk'); await page.click('[data-a="nav"][data-id="bk"]');
    const picker = await page.$('#bkfile');
    await page.evaluate(() => window.__go());
    await expect(page.locator('#app')).toContainText('About 1000 B used');
    expect(await picker.evaluate((e) => e.isConnected)).toBe(true);
    await picker.setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
    await expect(page.locator('#app')).toContainText('not an Offline Course Library backup');
  });

  test('a file that is not a backup is refused and nothing changes', async ({ page }) => {
    await boot(page);
    await reveal(page, 'bk'); await page.click('[data-a="nav"][data-id="bk"]');
    await chooseBackup(page, 'x.json', '{"hello":1}');
    await expect(page.locator('#app')).toContainText('not an Offline Course Library backup');
    await expect(page.locator('#app')).toContainText('Nothing was changed on this device');
    await expect(page.locator('[data-a="commit"]')).toHaveCount(0);
  });

  test('the reminder shows on the Library screen until a backup is made', async ({ page }) => {
    await boot(page);
    await importSample(page);
    // three units of progress: finish a module through the app's own state
    await page.evaluate(async () => {
      const c = S.courses[0], m = c.secs.find(s => s.kind === 'module'), cp = CP(c.id);
      cp.done[m.id] = 1; cp.att.push({ t: Date.now(), got: 1, max: 1, ev: 'rules-0.2', lv: -1, run: 1 }, { t: Date.now(), got: 1, max: 1, ev: 'rules-0.2', lv: -1, run: 1 });
      await save();
    });
    await page.click('[data-a="nav"][data-id="lib"]');
    await expect(page.locator('#app')).toContainText('not made a backup yet');
    await page.click('#app [data-a="nav"][data-id="bk"]');
    await download(page, () => page.click('[data-a="bkmake"]'));
    await page.click('[data-a="nav"][data-id="lib"]');
    await expect(page.locator('#app')).not.toContainText('not made a backup yet');
  });
});
