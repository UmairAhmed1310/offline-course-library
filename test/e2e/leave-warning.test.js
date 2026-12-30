import { test, expect } from '@playwright/test';
import { reveal } from './header.js';

// T2.7: a half-finished recap or practice test is not thrown away without asking.

test.skip(({ browserName }) => browserName !== 'chromium', 'not yet run on this engine');

const $ = (page, a, id) => page.locator(`[data-a="${a}"]` + (id === undefined ? '' : `[data-id="${id}"]`));
const q1 = page => page.locator('input[name="q1"][value="B"]');

let asked, reply;
async function recap(page) {
  asked = []; reply = false;
  page.on('dialog', d => { asked.push(d.type() + ': ' + d.message()); return reply ? d.accept() : d.dismiss(); });
  await page.goto('/');
  await reveal(page, 'imp'); await $(page, 'nav', 'imp').click();
  await page.locator('#file').setInputFiles('examples/sample-course.md');
  await $(page, 'commit').click();
  await $(page, 'open').click();
  await page.locator('nav .nav', { hasText: 'Module 1' }).click();
  await $(page, 'recap').click();
}

test('staying keeps the test and its answers; leaving discards them', async ({ page }) => {
  await recap(page);
  await q1(page).check();
  await $(page, 'nav', 'lib').first().click();
  expect(asked).toEqual(['confirm: Leave this test? The answers you have given will be lost.']);
  await expect(q1(page)).toBeChecked();
  reply = true;
  await $(page, 'nav', 'lib').first().click();
  await expect($(page, 'open')).toHaveCount(1);
  await $(page, 'open').click();
  await $(page, 'tab', 'test').click();
  await expect($(page, 'start', '-1')).toBeVisible();
  expect(asked).toHaveLength(2);
});

test('every course tab keeps the answers, without asking', async ({ page }) => {
  await recap(page);
  await q1(page).check();
  for (const tab of ['read', 'hist', 'diag', 'rev']) {
    const b = $(page, 'tab', tab);
    if (!(await b.count())) continue;
    await b.click();
    await expect(page.locator('input[name="q1"]')).toHaveCount(0);
    await $(page, 'tab', 'test').click();
    await expect(q1(page)).toBeChecked();
  }
  await $(page, 'tab', 'read').click();
  await page.locator('nav .nav', { hasText: 'Module 1' }).click();
  await expect(page.locator('#mdc')).toContainText('binary digit');
  await $(page, 'tab', 'test').click();
  await expect(q1(page)).toBeChecked();
  expect(asked).toEqual([]);
});

test('a test with no answer, and a submitted test, are left without asking', async ({ page }) => {
  await recap(page);
  await $(page, 'nav', 'lib').first().click();
  await $(page, 'open').click();
  await page.locator('nav .nav', { hasText: 'Module 1' }).click();
  await $(page, 'recap').click();
  await q1(page).check();
  await page.check('input[name="q2"][value="A"]');
  await page.check('input[name="q2"][value="B"]');
  await page.fill('input[name="q3"]', '32');
  await $(page, 'submit').click();
  await expect(page.locator('#app')).toContainText('Passed');
  await $(page, 'nav', 'lib').first().click();
  await expect($(page, 'open')).toHaveCount(1);
  expect(asked).toEqual([]);
});

test('a typed number alone counts, and unticking everything does not', async ({ page }) => {
  await recap(page);
  await page.check('input[name="q2"][value="A"]');
  await page.uncheck('input[name="q2"][value="A"]');
  await page.fill('input[name="q3"]', '  ');
  await reveal(page, 'imp'); await $(page, 'nav', 'imp').click();
  expect(asked).toEqual([]);
  await $(page, 'nav', 'lib').first().click();
  await $(page, 'open').click();
  await page.locator('nav .nav', { hasText: 'Module 1' }).click();
  await $(page, 'recap').click();
  await page.fill('input[name="q3"]', '3');
  await reveal(page, 'imp'); await $(page, 'nav', 'imp').click();
  expect(asked).toHaveLength(1);
});

test('the packages link asks too', async ({ page }) => {
  await recap(page);
  await q1(page).check();
  await page.evaluate(() => { location.hash = '#packages'; });
  await expect.poll(() => asked.length).toBe(1);
  await expect(q1(page)).toBeChecked();
});

test('reloading the page asks while a test is half finished', async ({ page }) => {
  await recap(page);
  await q1(page).check();
  reply = true;
  await page.reload();
  expect(asked).toEqual(['beforeunload: ']);
});

test('starting a new recap over a half-finished one asks first', async ({ page }) => {
  await recap(page);
  await q1(page).check();
  await $(page, 'tab', 'read').click();
  await page.locator('nav .nav', { hasText: 'Module 1' }).click();
  await $(page, 'recap').click();
  expect(asked).toHaveLength(1);
  await $(page, 'tab', 'test').click();
  await expect(q1(page)).toBeChecked();
});
