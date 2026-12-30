import { test, expect } from '@playwright/test';
import { reveal } from './header.js';

// T2.7: nothing a profile has on screen (test, answers, result, cards) follows a switch to another profile.

test.skip(({ browserName }) => browserName !== 'chromium', 'not yet run on this engine');

const $ = (page, a, id) => page.locator(`[data-a="${a}"]` + (id === undefined ? '' : `[data-id="${id}"]`));
const q1 = page => page.locator('input[name="q1"][value="B"]');

let asked, reply;
async function course(page) {
  asked = 0; reply = true;
  page.on('dialog', d => { asked++; return reply ? d.accept() : d.dismiss(); });
  await page.goto('/');
  await reveal(page, 'imp'); await $(page, 'nav', 'imp').click();
  await page.locator('#file').setInputFiles('examples/sample-course.md');
  await $(page, 'commit').click();
  await $(page, 'open').click();
  await page.locator('nav .nav', { hasText: 'Module 1' }).click();
}
const add = async (page, name) => { await reveal(page, 'np'); await page.locator('#np').fill(name); await reveal(page, 'addp'); await $(page, 'addp').click(); };
// The library shows the course card; a course page has tabs and no card. (The Library button is lit on both.)
const inLibrary = async page => {
  await expect($(page, 'open')).toHaveCount(1);
  await expect($(page, 'tab', 'test')).toHaveCount(0);
};
const profiles = page => page.locator('#pf option');

test('adding a profile mid-test asks, and staying changes nothing', async ({ page }) => {
  await course(page);
  await $(page, 'recap').click();
  await q1(page).check();
  reply = false;
  await add(page, 'Other');
  expect(asked).toBe(1);
  await expect(profiles(page)).toHaveCount(1);
  await expect(q1(page)).toBeChecked();
});

test('after adding a profile the test is gone and the library shows', async ({ page }) => {
  await course(page);
  await $(page, 'recap').click();
  await q1(page).check();
  await add(page, 'Other');
  expect(asked).toBe(1);
  await expect(profiles(page)).toHaveCount(2);
  await inLibrary(page);
});

test('choosing another profile mid-test asks, and staying keeps the choice and answers', async ({ page }) => {
  await course(page);
  await add(page, 'Other'); // no test yet, so no question
  expect(asked).toBe(0);
  await $(page, 'open').click();
  await page.locator('nav .nav', { hasText: 'Module 1' }).click();
  await $(page, 'recap').click();
  await q1(page).check();
  const other = await page.locator('#pf').inputValue();
  reply = false;
  await reveal(page, 'pf'); await page.locator('#pf').selectOption({ label: 'Me' });
  await expect.poll(() => asked).toBe(1);
  await expect(page.locator('#pf')).toHaveValue(other);
  await expect(q1(page)).toBeChecked();
  reply = true;
  await reveal(page, 'pf'); await page.locator('#pf').selectOption({ label: 'Me' });
  await inLibrary(page);
});

test('a result and a card session do not follow either', async ({ page }) => {
  await course(page);
  await $(page, 'recap').click();
  await q1(page).check();
  await page.check('input[name="q2"][value="A"]');
  await page.check('input[name="q2"][value="B"]');
  await page.fill('input[name="q3"]', '32');
  await $(page, 'submit').click();
  await expect(page.locator('#app')).toContainText('Passed with');
  await add(page, 'Other');
  await inLibrary(page);
  await $(page, 'open').click();
  await $(page, 'tab', 'test').click();
  await expect(page.locator('#app')).not.toContainText('Passed with');
  await $(page, 'tab', 'read').click();
  await page.locator('nav .nav', { hasText: 'Module 1' }).click();
  await $(page, 'tab', 'rev').click();
  await $(page, 'fcs').filter({ hasText: 'Study' }).first().click();
  await reveal(page, 'pf'); await page.locator('#pf').selectOption({ label: 'Me' });
  await inLibrary(page);
  await $(page, 'open').click();
  await $(page, 'tab', 'rev').click();
  await expect($(page, 'fcshow')).toHaveCount(0);
  expect(asked).toBe(0);
});

test('other screens stay where they are when the profile changes', async ({ page }) => {
  await course(page);
  await reveal(page, 'bk'); await $(page, 'nav', 'bk').click();
  await add(page, 'Other');
  await expect(profiles(page)).toHaveCount(2);
  await expect($(page, 'bkmake')).toBeVisible();
});

test('a course that is private to one profile is not left on screen for the next', async ({ page }) => {
  await course(page);
  await page.evaluate(() => { S.courses[0].vis = 'private'; });
  await add(page, 'Other');
  await expect(page.locator('#mdc')).toHaveCount(0);
  await expect(page.locator('#app')).not.toContainText('binary digit');
});

test('a test left behind on the help screen is dropped with the switch', async ({ page }) => {
  await course(page);
  await $(page, 'recap').click();
  await q1(page).check();
  await $(page, 'info').first().click(); // help keeps the test
  await add(page, 'Other');
  await expect(profiles(page)).toHaveCount(2);
  expect(asked).toBe(1);
  await $(page, 'nav', 'lib').first().click();
  await expect($(page, 'open')).toHaveCount(1);
  expect(asked).toBe(1); // not asked again on behalf of the other profile
});
