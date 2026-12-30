import { test, expect } from '@playwright/test';
import { reveal } from './header.js';

// T1.3b: self-check questions (not scored by rules) appear in recaps and practice tests, never affect the score.

async function openSample(page) {
  await reveal(page, 'imp'); await page.click('[data-a="nav"][data-id="imp"]');
  await page.locator('#file').setInputFiles('examples/sample-course.md');
  await page.waitForTimeout(300);
  await page.click('[data-a="commit"]');
  await page.waitForTimeout(250);
  await page.click('[data-a="open"]');
  await expect(page.locator('#f')).toBeVisible();
}
// Module 2 stays locked until the Module 1 recap is passed (80%): Q1 B, Q2 A+B, Q3 32.
async function passModule1(page) {
  await recap(page, 'Module 1');
  await page.locator('input[name="q1"][value="B"]').check();
  await page.locator('input[name="q2"][value="A"]').check();
  await page.locator('input[name="q2"][value="B"]').check();
  await page.locator('input[name="q3"]').fill('32');
  await page.click('[data-a="submit"]');
  await expect(page.locator('#app')).toContainText('Score: 3 / 3');
  await page.click('[data-a="tab"][data-id="read"]');
}
async function recap2(page) {
  await passModule1(page);
  await recap(page, 'Module 2');
}
async function recap(page, title) {
  await page.click(`[data-a="sec"]:has-text("${title}")`);
  await page.click('[data-a="recap"]');
  await expect(page.locator('#app fieldset').first()).toBeVisible();
}

test.describe('Self-check items (T1.3b)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('http://localhost:8080/');
    await expect(page.locator('#app')).toContainText('library is empty');
    await openSample(page);
  });

  test('Module 2 recap: scored questions first, Q4 in its own self-check section', async ({ page }) => {
    await recap2(page);
    await expect(page.locator('#app fieldset')).toHaveCount(2);
    await expect(page.locator('#selfh')).toHaveText('Self-check (not scored)');
    await expect(page.locator('#app')).toContainText('1 question is scored by rules. 1 self-check question follows (not scored).');
    const ta = page.locator('textarea[name="q4"]');
    await expect(ta).toBeVisible();
    // the self-check box comes after the heading, the scored ones before
    const order = await page.$$eval('#app fieldset, #selfh', els => els.map(e => e.id === 'selfh' ? 'H' : e.querySelector('textarea') ? 'S' : 'Q').join(''));
    expect(order).toBe('QHS');
  });

  test('Module 1 recap (Q1 to Q3, all scored) has no self-check section', async ({ page }) => {
    await recap(page, 'Module 1');
    await expect(page.locator('#app fieldset')).toHaveCount(3);
    await expect(page.locator('#selfh')).toHaveCount(0);
  });

  test('your answer is shown back escaped next to the model answer; the score ignores it', async ({ page }) => {
    await recap2(page);
    await page.locator('textarea[name="q4"]').fill('Because <b>ink</b> subtracts light');
    // Module 2's only scored question is Q5 (B)
    await page.locator('input[name="q5"][value="B"]').check();
    await page.click('[data-a="submit"]');
    await expect(page.locator('#app')).toContainText('Score: 1 / 1');
    await expect(page.locator('#app')).toContainText('Self-check items (not scored)');
    const d = page.locator('#app details:not(.hits)'); // T2.6 adds a second fold-out for correct answers
    await expect(d).toHaveCount(1);
    await d.locator('summary').click();
    await expect(d).toContainText('Your answer: Because <b>ink</b> subtracts light');   // escaped, shown as text
    expect(await d.locator('b').allTextContents()).toEqual(['Your answer:', 'Model answer or criteria:']);
    await expect(d).toContainText('Printers use CMYK because ink subtracts light.');
    await expect(d).not.toContainText('model answer.');                                    // the generic key label is not shown as the answer
  });

  test('self-check is never in the "unanswered" prompt; a draft survives that redraw; empty shows "none written"', async ({ page }) => {
    await recap2(page);
    await page.click('[data-a="submit"]');
    await expect(page.locator('#conf')).toContainText('1 unanswered');
    await expect(page.locator('#conf')).not.toContainText('Q4');
    await page.click('[data-a="submit"][data-id="force"]');
    await expect(page.locator('#app')).toContainText('Score: 0 / 1');
    await page.locator('#app details summary').click();
    await expect(page.locator('#app details')).toContainText('none written');
  });

  test('a self-check draft is kept when the page redraws for the "unanswered" prompt', async ({ page }) => {
    await recap2(page);
    await page.locator('textarea[name="q4"]').fill('my draft');
    await page.click('[data-a="submit"]');
    await expect(page.locator('#conf')).toBeVisible();
    await expect(page.locator('textarea[name="q4"]')).toHaveValue('my draft');
    await page.click('[data-a="submit"][data-id="force"]');
    await page.locator('#app details summary').click();
    await expect(page.locator('#app details')).toContainText('Your answer: my draft');
  });

  test('self-check does not change the 80% gate', async ({ page }) => {
    await recap2(page);
    await page.locator('input[name="q5"][value="B"]').check();
    await page.click('[data-a="submit"]');
    await expect(page.locator('#app')).toContainText('Module complete');   // 100% of the scored question; Q4 left empty
  });

  test('practice test: 4 scored + 1 self-check, score out of 4', async ({ page }) => {
    await page.click('[data-a="tab"][data-id="test"]');
    await page.click('[data-a="start"][data-id="-1"]');
    await expect(page.locator('#app fieldset')).toHaveCount(5);
    await expect(page.locator('#selfh')).toBeVisible();
    await page.click('[data-a="submit"]');
    await page.click('[data-a="submit"][data-id="force"]');
    await expect(page.locator('#app')).toContainText('Score: 0 / 4');
    await expect(page.locator('#app details')).toHaveCount(1);
  });
});
