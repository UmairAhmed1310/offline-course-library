import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { reveal } from './header.js';

// T1.6 (finding F-06): re-importing a course that is already in the library.
// NOTE: written in a sandbox without a browser. The same steps were run against the real page in jsdom (not committed);
// this file has NOT been run in Chromium or WebKit yet: CI is the first run. The helpers behind it are unit-tested in
// test/unit/reimport.test.js. The native file chooser and a real phone download are not covered.

const SAMPLE_PATH = 'examples/sample-course.md';
const SAMPLE = fs.readFileSync(SAMPLE_PATH, 'utf8');
const CHANGED = SAMPLE.replace('| 1 | B | D1 |', '| 1 | C | D1 |'); // Q1 answer changed
const TEXT_ONLY = SAMPLE.replace('Hex colour codes are RGB written in base 16.', 'Hex codes are base-16 RGB.');

async function boot(page) {
  await page.goto('http://localhost:8080/');
  await page.waitForSelector('#app');
  await expect(page.locator('#app')).toContainText('library is empty');
}
const file = (text, name = 'sample-course.md') => ({ name, mimeType: 'text/markdown', buffer: Buffer.from(text, 'utf8') });
async function preview(page, text) {
  await reveal(page, 'imp'); await page.click('[data-a="nav"][data-id="imp"]');
  await page.locator('#file').setInputFiles(file(text));
  await expect(page.locator('#app')).toContainText('Check result for sample-course.md');
}
async function firstImportWithProgress(page) {
  await preview(page, SAMPLE);
  await page.click('[data-a="commit"]');
  await expect(page.locator('[data-a="open"]')).toHaveCount(1);
  await page.evaluate(async () => {
    const c = S.courses[0], cp = CP(c.id);
    cp.done.m1 = 1; cp.done.m2 = 1;
    cp.rec.m1 = { best: 90, tries: 2 }; cp.rec.m2 = { best: 85, tries: 1 };
    cp.seen = ['sample-q-1', 'sample-q-4'];
    cp.att.push({ t: 1, got: 2, max: 3, ev: 'recap', run: 1 });
    await save();
  });
}
const record = page => page.evaluate(() => JSON.parse(JSON.stringify(S.prog[S.active][S.courses[0].id])));

test.describe('Re-importing a course (T1.6)', () => {
  test('identical file: says there are no changes and asks nothing', async ({ page }) => {
    await boot(page);
    await firstImportWithProgress(page);
    await preview(page, SAMPLE);
    await expect(page.locator('#app')).toContainText('No changes to the modules or questions');
    await expect(page.locator('[name="rcc"]')).toHaveCount(0);
    await page.click('[data-a="commit"]');
    const r = await record(page);
    expect(r.run).toBe(1);
    expect(Object.keys(r.done).sort()).toEqual(['m1', 'm2']);
  });

  test('changed questions: Reset is the default, a safety copy is offered and downloaded, history is kept', async ({ page }) => {
    await boot(page);
    await firstImportWithProgress(page);
    await preview(page, CHANGED);
    await expect(page.locator('#app')).toContainText('Questions: 0 added, 0 removed, 1 changed');
    await expect(page.locator('[name="rcc"][value="reset"]')).toBeChecked();
    await expect(page.locator('#rcs')).toBeChecked();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-a="commit"]')]);
    expect(dl.suggestedFilename()).toMatch(/^olib-safety-copy-.*\.json$/);
    const r = await record(page);
    expect(r.run).toBe(2);
    expect(Object.keys(r.done)).toEqual([]);
    expect(Object.keys(r.rec)).toEqual([]);
    expect(r.att.length).toBe(1);
    await expect(page.locator('#app')).toContainText('Progress was reset for 1 profile');
    await page.click('[data-a="rndis"]');
    await expect(page.locator('#app')).not.toContainText('was updated');
  });

  test('Keep progress without a safety copy: only the module with changed questions is cleared, nothing is downloaded', async ({ page }) => {
    await boot(page);
    await firstImportWithProgress(page);
    await preview(page, CHANGED);
    await page.check('[name="rcc"][value="keep"]');
    await expect(page.locator('[name="rcc"][value="keep"]')).toBeChecked();
    await page.uncheck('#rcs');
    let downloaded = false;
    page.on('download', () => { downloaded = true; });
    await page.click('[data-a="commit"]');
    await expect(page.locator('#app')).toContainText('Progress was kept');
    const r = await record(page);
    expect(r.run).toBe(1);
    expect(r.done.m1).toBeUndefined();
    expect(r.done.m2).toBe(1);
    expect(r.rec.m2.best).toBe(85);
    expect(r.seen).toEqual(['sample-q-4']);
    expect(downloaded).toBe(false);
  });

  test('a category typed before choosing survives the choice', async ({ page }) => {
    await boot(page);
    await firstImportWithProgress(page);
    await preview(page, CHANGED);
    await page.fill('#cat', 'My Category');
    await page.check('[name="rcc"][value="keep"]');
    await expect(page.locator('#cat')).toHaveValue('My Category');
  });

  test('only the module text edited: kept as it is, no choice', async ({ page }) => {
    await boot(page);
    await firstImportWithProgress(page);
    await preview(page, TEXT_ONLY);
    await expect(page.locator('#app')).toContainText('Progress is kept as it is');
    await expect(page.locator('[name="rcc"]')).toHaveCount(0);
    await page.click('[data-a="commit"]');
    const r = await record(page);
    expect(Object.keys(r.done).sort()).toEqual(['m1', 'm2']);
  });

  test('no progress on this device: no choice is offered', async ({ page }) => {
    await boot(page);
    await preview(page, SAMPLE);
    await page.click('[data-a="commit"]');
    await expect(page.locator('[data-a="open"]')).toHaveCount(1);
    await preview(page, CHANGED);
    await expect(page.locator('#app')).toContainText('no progress in this course on this device');
    await expect(page.locator('[name="rcc"]')).toHaveCount(0);
  });
});
