import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { reveal } from './header.js';

// T1.22c: a roadmap step opens, and counts progress on, the active profile's own copy of a course.
// NOTE: written in a sandbox without a browser. The same steps were run against the real page in jsdom (not committed); this file
// has NOT been run in Chromium or WebKit yet: CI is the first run. Helpers are unit-tested in test/unit/roadmap-own-copy.test.js.
// The roadmap is added through the app's own parser (parseRoads) so the test does not depend on the roadmap import screen.

const SAMPLE = fs.readFileSync('examples/sample-course.md', 'utf8');
const ROAD = fs.readFileSync('examples/sample-roadmap.md', 'utf8');
const file = text => ({ name: 'sample-course.md', mimeType: 'text/markdown', buffer: Buffer.from(text, 'utf8') });

async function importCourse(page) {
  await reveal(page, 'imp'); await page.click('[data-a="nav"][data-id="imp"]');
  await page.locator('#file').setInputFiles(file(SAMPLE));
  await expect(page.locator('#app')).toContainText('Check result for sample-course.md');
  await page.click('[data-a="commit"]');
}
const switchTo = (page, pid) => page.evaluate(id => { S.active = id; V.n = 'lib'; render(); }, pid);

async function setup(page) {
  await page.goto('http://localhost:8080/');
  await page.waitForSelector('#app');
  await expect(page.locator('#app')).toContainText('library is empty');
  await page.evaluate(text => { S.profiles.push({ id: 'p2', name: 'Sara' }); S.roads.push(parseRoads(text).roads[0]); }, ROAD);
  await importCourse(page);
  const id = await page.evaluate(() => S.courses[0].id);
  await switchTo(page, 'p2');
  await importCourse(page);
  expect(await page.evaluate(() => S.courses.length)).toBe(2);
  return id;
}

test.describe('Roadmap steps and own copies (T1.22c)', () => {
  test('the second owner\'s roadmap opens and counts her own copy', async ({ page }) => {
    const id = await setup(page);
    await page.evaluate(async cid => { const m = S.courses[1].secs.filter(s => s.kind === 'module'); CP(cid + '--p2').done[m[0].id] = 1; await save(); }, id);
    await switchTo(page, 'p2');
    const card = page.locator('#app details.card').first();
    await expect(card).toContainText(/[1-9][0-9]*% of required modules done/);
    await expect(card.locator(`button[data-id="${id}--p2"]`).first()).toHaveCount(1);
    await expect(card.locator(`button[data-id="${id}"]`)).toHaveCount(0);
    await expect(card).toContainText('your copy, ID ' + id + '--p2');
  });

  test('the first owner still sees the original, with no "your copy" note', async ({ page }) => {
    const id = await setup(page);
    await switchTo(page, 'p1');
    const card = page.locator('#app details.card').first();
    await expect(card).toContainText('0% of required modules done');
    await expect(card.locator(`button[data-id="${id}"]`).first()).toHaveCount(1);
    await expect(card).not.toContainText('your copy');
  });

  test('a profile with no copy never gets someone else\'s copy', async ({ page }) => {
    const id = await setup(page);
    await page.evaluate(() => { S.profiles.push({ id: 'p3', name: 'Omar' }); });
    await switchTo(page, 'p3');
    const card = page.locator('#app details.card').first();
    await expect(card.locator(`button[data-id="${id}--p2"]`)).toHaveCount(0);
    await expect(card.locator(`button[data-id="${id}"]`).first()).toHaveCount(1);
  });
});
