// T2.6b: check each answer in a recap test.
import { test, expect } from '@playwright/test';

// Fills the answer of question n: the right one, or a wrong one.
async function answer(page, n, right) {
  const q = await page.evaluate(n => V.run.qs.find(x => x.n === n), n);
  if (q.type === 'numeric') { await page.locator(`[name="q${n}"]`).fill(String(right ? q.val : q.val + q.tol + 1000)); return; }
  const letters = right ? q.key : [Object.keys(q.opts).find(l => !q.key.includes(l))];
  for (const l of letters) await page.locator(`[name="q${n}"][value="${l}"]`).check();
}
const numbers = page => page.evaluate(() => V.run.qs.map(q => q.n));
const check = (page, n) => page.locator(`[data-a="check"][data-id="${n}"]`);
const box = (page, n) => page.locator('fieldset').filter({ has: page.locator(`[name="q${n}"]`) });

test.describe('check answers (T2.6b)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Try the sample course' }).click();
    await page.locator('button.card').click();
    await page.locator('[data-a="sec"]').filter({ hasText: 'Module 1' }).first().click();
    await page.locator('[data-a="recap"]').click();
    await expect(page.locator('fieldset').first()).toBeVisible();
  });

  test('a right and a wrong answer are explained and locked, and the score matches', async ({ page }) => {
    const [a, b, ...rest] = await numbers(page);
    await answer(page, a, true);
    await check(page, a).click();
    await expect(box(page, a).locator('.fb')).toContainText('✔ Correct.');
    await expect(box(page, a).locator('.fb')).toContainText('Correct answer:');
    await expect(box(page, a).locator('.fb')).toBeFocused();
    await expect(page.locator(`[name="q${a}"]`).first()).toBeDisabled();
    await answer(page, b, false);
    await check(page, b).click();
    await expect(box(page, b).locator('.fb')).toContainText('✖ Not correct.');
    for (const n of rest) await answer(page, n, true);
    await page.locator('[data-a="submit"]').first().click();
    const total = rest.length + 2;
    await expect(page.locator('#app h2')).toContainText(`Score: ${total - 1} / ${total}`);
  });

  test('checking with no answer reveals nothing', async ({ page }) => {
    const [a] = await numbers(page);
    await check(page, a).click();
    await expect(page.locator('.fb')).toHaveCount(0);
    await expect(page.locator(`[name="q${a}"]`).first()).toBeEnabled();
  });

  test('a checked answer stays locked and explained when the page is drawn again, and counts as seen', async ({ page }) => {
    const [a] = await numbers(page);
    await answer(page, a, false);
    await check(page, a).click();
    await page.evaluate(() => render());
    await expect(box(page, a).locator('.fb')).toContainText('Not correct');
    await expect(page.locator(`[name="q${a}"]`).first()).toBeDisabled();
    await expect(check(page, a)).toHaveCount(0);
    expect(await page.evaluate(n => { const q = V.run.qs.find(x => x.n === n); return CP(C().id).seen.includes(q.uid || q.n); }, a)).toBe(true);
  });

  test('in one-question view the checked answer stays after moving away and back', async ({ page }) => {
    await page.locator('[data-a="one"]').click();
    const [a] = await numbers(page);
    await answer(page, a, true);
    await check(page, a).click();
    await page.locator('[data-a="qstep"][data-id="1"]').click();
    await expect(box(page, a)).toBeHidden();
    await page.locator('[data-a="qstep"][data-id="-1"]').click();
    await expect(box(page, a).locator('.fb')).toContainText('Correct.');
    await expect(page.locator(`[name="q${a}"]`).first()).toBeDisabled();
  });

  test('a practice test has no Check answer button', async ({ page }) => {
    await page.evaluate(() => { V.run = null; V.tab = 'test'; render(); });
    await page.locator('[data-a="start"][data-id="-1"]').click();
    await expect(page.locator('fieldset').first()).toBeVisible();
    await expect(page.locator('[data-a="check"]')).toHaveCount(0);
  });
});
