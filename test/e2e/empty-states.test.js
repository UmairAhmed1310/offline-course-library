// T2.8: empty History and Achievements screens offer one way forward.
import { test, expect } from '@playwright/test';
import { reveal } from './header.js';

const app = page => page.locator('#app');
const toLibrary = page => app(page).getByRole('button', { name: 'Go to the library' });

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the sample course' }).click();
  await expect(page.locator('button.card')).toHaveCount(1);
});

for (const [view, text] of [['hist', 'No practice tests yet'], ['ach', 'No completed courses yet']]) {
  test(`${view}: the empty screen leads back to the library, once`, async ({ page }) => {
    await reveal(page, view); await page.click(`[data-a="nav"][data-id="${view}"]`);
    await expect(app(page)).toContainText(text);
    await expect(toLibrary(page)).toHaveCount(1);
    await toLibrary(page).click();
    await expect(page.locator('button.card')).toBeVisible();
  });
}

test('a course History tab with no attempts leads to the practice test', async ({ page }) => {
  await page.locator('button.card').click();
  await page.locator('[data-a="tab"][data-id="hist"]').click();
  await expect(app(page)).toContainText('No attempts yet for this profile.');
  await app(page).getByRole('button', { name: 'Go to the practice test' }).click();
  await expect(app(page).locator('[data-a="start"]').first()).toBeVisible();
});

test('with a course under way, Achievements shows the progress instead of the button', async ({ page }) => {
  await page.evaluate(() => { const c = S.courses[0]; CP(c.id).done[c.secs.find(s => s.kind === 'module').id] = true; });
  await page.click('[data-a="nav"][data-id="ach"]');
  await expect(app(page)).toContainText('Working toward');
  await expect(toLibrary(page)).toHaveCount(0);
});
