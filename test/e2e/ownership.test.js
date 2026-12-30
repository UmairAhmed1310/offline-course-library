import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { reveal } from './header.js';

// T1.6b: course ownership on import. Only the owner can replace or reset a course; another profile importing the same ID gets its
// own course with a derived ID; the library list and the course page show the ID and the owner's name.
// NOTE: written in a sandbox without a browser. The same steps were run against the real page in jsdom (not committed); this file
// has NOT been run in Chromium or WebKit yet: CI is the first run. Helpers are unit-tested in test/unit/ownership.test.js.

const SAMPLE = fs.readFileSync('examples/sample-course.md', 'utf8');
const CHANGED = SAMPLE.replace('| 1 | B | D1 |', '| 1 | C | D1 |');
const file = text => ({ name: 'sample-course.md', mimeType: 'text/markdown', buffer: Buffer.from(text, 'utf8') });

async function boot(page) {
  await page.goto('http://localhost:8080/');
  await page.waitForSelector('#app');
  await expect(page.locator('#app')).toContainText('library is empty');
}
async function importAs(page, text) {
  await reveal(page, 'imp'); await page.click('[data-a="nav"][data-id="imp"]');
  await page.locator('#file').setInputFiles(file(text));
  await expect(page.locator('#app')).toContainText('Check result for sample-course.md');
}
const switchTo = (page, pid) => page.evaluate(id => { S.active = id; V.n = 'lib'; render(); }, pid);
async function twoProfiles(page) {
  await boot(page);
  await page.evaluate(() => { S.profiles.push({ id: 'p2', name: 'Sara' }); });
  await importAs(page, SAMPLE);
  await page.click('[data-a="commit"]');
  await expect(page.locator('[data-a="open"]')).toHaveCount(1);
  return page.evaluate(() => S.courses[0].id);
}

test.describe('Course ownership on import (T1.6b)', () => {
  test('the library card shows the course ID and the owner', async ({ page }) => {
    const id = await twoProfiles(page);
    await expect(page.locator('.cardw')).toContainText('ID: ' + id);
    await expect(page.locator('.cardw')).toContainText('Owner: Me');
  });

  test('another profile importing the same course gets its own course; the owner\'s course is untouched', async ({ page }) => {
    const id = await twoProfiles(page);
    await page.evaluate(async cid => { CP(cid).done.m1 = 1; await save(); }, id);
    const before = await page.evaluate(() => JSON.stringify([S.courses[0], S.prog.p1]));
    await switchTo(page, 'p2');
    await importAs(page, CHANGED);
    await expect(page.locator('#app')).toContainText('already belongs to Me');
    await expect(page.locator('#app')).toContainText(id + '--p2');
    await expect(page.locator('[name="rcc"]')).toHaveCount(0);
    await page.click('[data-a="commit"]');
    await expect(page.locator('[data-a="open"]')).toHaveCount(2);
    await expect(page.locator('#app')).toContainText('Owner: Sara');
    await expect(page.locator('#app')).toContainText('Owner: Me');
    expect(await page.evaluate(() => JSON.stringify([S.courses[0], S.prog.p1]))).toBe(before);
  });

  test('the second owner updating her own copy resets only her copy', async ({ page }) => {
    const id = await twoProfiles(page);
    await page.evaluate(async cid => { CP(cid).done.m1 = 1; await save(); }, id);
    await switchTo(page, 'p2');
    await importAs(page, SAMPLE); await page.click('[data-a="commit"]');
    await page.evaluate(async cid => { CP(cid + '--p2').done.m1 = 1; await save(); }, id);
    await importAs(page, CHANGED);
    await expect(page.locator('#app')).toContainText('You already have your own copy');
    await expect(page.locator('[name="rcc"][value="reset"]')).toBeChecked();
    await page.uncheck('#rcs');
    await page.click('[data-a="commit"]');
    expect(await page.evaluate(cid => S.prog.p2[cid + '--p2'].run, id)).toBe(2);
    expect(await page.evaluate(cid => S.prog.p1[cid].run, id)).toBe(1);
  });

  test('a hidden course: a profile that cannot see it learns nothing about its owner', async ({ page }) => {
    const id = await twoProfiles(page);
    await page.evaluate(async () => { const c = S.courses[0]; c.vis = 'private'; c.salt = 's'; c.ph = hash53('s' + 'secret1'); await save(); });
    await switchTo(page, 'p2');
    await expect(page.locator('[data-a="open"]')).toHaveCount(0);
    await importAs(page, SAMPLE);
    await expect(page.locator('#app')).toContainText('not yours');
    await expect(page.locator('#app')).not.toContainText('belongs to');
    await page.click('[data-a="commit"]');
    expect(await page.evaluate(() => S.courses[0].vis)).toBe('private');
    expect(await page.evaluate(() => S.courses.length)).toBe(2);
  });

  test('the owner of a hidden course resets only her own progress; unlocked profiles are only cleaned', async ({ page }) => {
    const id = await twoProfiles(page);
    await page.evaluate(async cid => {
      const c = S.courses[0]; c.vis = 'private'; c.salt = 's'; c.ph = hash53('s' + 'secret1'); S.unl.p2 = [cid];
      CP(cid).done.m1 = 1; CP(cid).done.m2 = 1;
      S.prog.p2 = { [cid]: { done: { m1: 1, m2: 1 }, rec: { m1: { best: 90 }, m2: { best: 80 } }, rv: {}, dt: {}, seen: [], att: [{ t: 1 }], run: 1, ach: [] } };
      await save();
    }, id);
    await importAs(page, CHANGED);
    await expect(page.locator('#app')).toContainText('your profile only');
    await expect(page.locator('#app')).toContainText('other profile has unlocked it');
    await page.uncheck('#rcs');
    await page.click('[data-a="commit"]');
    expect(await page.evaluate(cid => S.prog.p1[cid].run, id)).toBe(2);
    expect(await page.evaluate(cid => S.prog.p2[cid].run, id)).toBe(1);
    expect(await page.evaluate(cid => Object.keys(S.prog.p2[cid].done), id)).toEqual(['m2']);
  });

  test('the course page header shows the ID and the owner', async ({ page }) => {
    const id = await twoProfiles(page);
    await page.click('[data-a="open"]');
    await expect(page.locator('#app')).toContainText('ID: ' + id);
    await expect(page.locator('#app')).toContainText('Owner: Me');
  });
});
