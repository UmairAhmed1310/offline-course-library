import { test, expect } from '@playwright/test';
import { reveal } from './header.js';

// T2.7 (first slice): an optional view that shows one question at a time in a recap or practice test.

test.skip(({ browserName }) => browserName !== 'chromium', 'not yet run on this engine');

const $ = (page, a, id) => page.locator(`[data-a="${a}"]` + (id === undefined ? '' : `[data-id="${id}"]`));
const shown = page => page.locator('#app fieldset:visible');
const toggle = page => page.getByRole('button', { name: 'One question at a time' });
const next = page => page.getByRole('button', { name: 'Next', exact: true });
const prev = page => page.getByRole('button', { name: 'Previous' });

async function recap(page) {
  await page.goto('/');
  await reveal(page, 'imp'); await $(page, 'nav', 'imp').click();
  await page.locator('#file').setInputFiles('examples/sample-course.md');
  await $(page, 'commit').click();
  await $(page, 'open').click();
  await page.locator('nav .nav', { hasText: 'Module 1' }).click();
  await $(page, 'recap').click();
}

test('all questions show until the learner asks for one at a time', async ({ page }) => {
  await recap(page);
  await expect(shown(page)).toHaveCount(3);
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'false');
  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(shown(page)).toHaveCount(1);
  await expect(page.locator('#app')).toContainText('Question 1 of 3');
  await expect(prev(page)).toBeDisabled();
  await toggle(page).click();
  await expect(shown(page)).toHaveCount(3);
});

test('answers are kept while moving and are all scored', async ({ page }) => {
  await recap(page);
  await toggle(page).click();
  const seen = [];
  for (let i = 1; i <= 3; i++) {
    await expect(page.locator('#app')).toContainText(`Question ${i} of 3`);
    const f = shown(page);
    seen.push((await f.locator('legend').innerText()).slice(0, 2));
    if (await f.locator('input[name="q1"]').count()) await page.check('input[name="q1"][value="B"]');
    if (await f.locator('input[name="q2"]').count()) { await page.check('input[name="q2"][value="A"]'); await page.check('input[name="q2"][value="B"]'); }
    if (await f.locator('input[name="q3"]').count()) await page.fill('input[name="q3"]', '32');
    if (i < 3) { await next(page).click(); await expect(shown(page)).toBeFocused(); }
  }
  expect(seen.sort()).toEqual(['Q1', 'Q2', 'Q3']);
  await expect(next(page)).toBeDisabled();
  await prev(page).click(); await prev(page).click();
  await expect(shown(page).locator('input:checked, input[value="32"]').first()).toBeAttached();
  await $(page, 'submit').click();
  await expect(page.locator('#app')).toContainText('Passed with 100%');
});

test('"Go back" after submitting shows the first unanswered question', async ({ page }) => {
  await recap(page);
  await toggle(page).click();
  const first = (await shown(page).locator('legend').innerText()).slice(0, 2);
  // Answer only the first question shown, then move to the last one and submit.
  if (first === 'Q1') await page.check('input[name="q1"][value="B"]');
  if (first === 'Q2') { await page.check('input[name="q2"][value="A"]'); await page.check('input[name="q2"][value="B"]'); }
  if (first === 'Q3') await page.fill('input[name="q3"]', '32');
  await next(page).click();
  const second = (await shown(page).locator('legend').innerText()).slice(0, 2); // first unanswered, in the order shown
  await next(page).click();
  await expect(shown(page).locator('legend')).not.toContainText(second);
  await $(page, 'submit').click();
  await $(page, 'sback').click();
  await expect(shown(page)).toHaveCount(1);
  await expect(shown(page).locator('legend')).toContainText(second);
});

test('the choice stays for the next test, which starts at question 1', async ({ page }) => {
  await recap(page);
  await toggle(page).click();
  await next(page).click();
  await $(page, 'tab', 'test').click();
  await $(page, 'start', '-1').click();
  await expect(shown(page)).toHaveCount(1);
  await expect(page.locator('#app')).toContainText('Question 1 of 5');
});
