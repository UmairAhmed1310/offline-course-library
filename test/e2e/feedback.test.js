import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { reveal } from './header.js';

// T2.6 (first slice): after a recap or practice test the learner sees each missed question with a button to its
// lesson, and can open the explanations for the answers they got right.

test.skip(({ browserName }) => browserName !== 'chromium', 'not yet run on this engine');

const sample = readFileSync('examples/sample-course.md', 'utf8');
const $ = (page, a, id) => page.locator(`[data-a="${a}"]` + (id === undefined ? '' : `[data-id="${id}"]`));

async function open(page, md = sample) {
  await page.goto('/');
  await reveal(page, 'imp'); await $(page, 'nav', 'imp').click();
  await page.locator('#file').setInputFiles({ name: 'c.md', mimeType: 'text/markdown', buffer: Buffer.from(md) });
  await $(page, 'commit').click();
  await $(page, 'open').click();
}
async function recap(page, numeric) {
  await page.locator('nav .nav', { hasText: 'Module 1' }).click();
  await $(page, 'recap').click();
  await page.check('input[name="q1"][value="B"]');
  await page.check('input[name="q2"][value="A"]');
  await page.check('input[name="q2"][value="B"]');
  await page.fill('input[name="q3"]', numeric);
  await $(page, 'submit').click();
}
const review = page => page.locator('#app button', { hasText: 'Review:' });

test('a missed question shows its text and a button that opens its lesson', async ({ page }) => {
  await open(page);
  await recap(page, '31');
  const missed = page.locator('#app p', { has: page.locator('button', { hasText: 'Review:' }) });
  await expect(missed).toHaveCount(1);
  await expect(missed).toContainText('Q3.');
  await expect(missed).toContainText('A word is 4 bytes');
  await expect(missed).toContainText('your answer: 31');
  await expect(review(page)).toContainText('Module 1');
  await review(page).click();
  await expect(page.locator('#mdc')).toContainText('binary digit');
});

test('explanations for correct answers are folded away until asked for', async ({ page }) => {
  await open(page);
  await recap(page, '32');
  await expect(page.locator('#app')).toContainText('Every scored answer was correct');
  await expect(review(page)).toHaveCount(0);
  const box = page.locator('#app details', { hasText: 'Why your correct answers are right (3)' });
  await expect(box).not.toHaveAttribute('open', /.*/);
  await box.locator('summary').click();
  await expect(box.locator('p')).toHaveCount(3);
  await expect(box).toContainText('Your answer: A, B.');
  await expect(box).toContainText('Your answer: 32.');
});

test('no lesson button for a module that is still locked', async ({ page }) => {
  await open(page);
  await $(page, 'tab', 'test').click();
  await $(page, 'start', '-1').click();
  await $(page, 'submit').click();
  await $(page, 'submit', 'force').click();
  await expect(page.locator('#app')).toContainText('To review');
  await expect(review(page).filter({ hasText: 'Module 1' }).first()).toBeVisible();
  await expect(review(page).filter({ hasText: 'Module 2' })).toHaveCount(0);
});

test('markup in a question or an answer is shown as text', async ({ page }) => {
  await open(page, sample.replace('A word is 4 bytes', 'A <img src=x onerror="window.pwn=1"> word is 4 bytes'));
  await recap(page, '<b id=pwn2>1</b>');
  // an unreadable number first asks for confirmation
  await $(page, 'submit', 'force').click();
  await expect(page.locator('#app')).toContainText('<img src=x');
  await expect(page.locator('#app img, #pwn2')).toHaveCount(0);
  expect(await page.evaluate(() => window.pwn)).toBeUndefined();
});

// A correct numeric answer may carry the key's unit, which comes from the course file, so it is shown back escaped.
test('markup in the unit of a correct number is shown as text', async ({ page }) => {
  await open(page, sample.replace('| 3 | 32 ± 0 |', '| 3 | 32 ± 0 <b id=pwn3>x</b> |'));
  await recap(page, '32 <b id=pwn3>x</b>');
  const box = page.locator('#app details', { hasText: 'Why your correct answers are right (3)' });
  await box.locator('summary').click();
  await expect(box).toContainText('32 <b id=pwn3>x</b>');
  await expect(page.locator('#pwn3')).toHaveCount(0);
});

test('a number with other text after it is not marked correct', async ({ page }) => {
  await open(page);
  await recap(page, '32abc');
  await expect(page.locator('#app')).toContainText('unanswered'); // asked before it is scored
  await $(page, 'submit', 'force').click();
  await expect(page.locator('#app')).toContainText('“32abc” is not a number');
});
