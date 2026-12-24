// RT-07 in a real browser: the notice appears when the published page has newer app code.
import { test, expect } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

const comeBack = page => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

async function open(page, change) {
  let asked = 0;
  await page.route(/\?update-check$/, async route => {
    asked++;
    const real = await route.fetch();
    await route.fulfill({ response: real, body: change(await real.text()) });
  });
  await page.goto('/');
  await expect(page.locator('#sq')).toBeVisible();
  return () => asked;
}

test('newer app code: one notice, and no second request', async ({ page }) => {
  const asked = await open(page, t => t.replace('/*ENDCORE*/', 'const later=1;/*ENDCORE*/'));
  await comeBack(page);
  await expect(page.locator('#upd')).toContainText('new version');
  await comeBack(page);
  expect(asked()).toBe(1);
});

test('same app code: no notice, and it does not ask again straight away', async ({ page }) => {
  const asked = await open(page, t => t);
  const answered = page.waitForResponse(/\?update-check$/);
  await comeBack(page);
  await answered;
  await comeBack(page);
  await page.waitForTimeout(500);
  await expect(page.locator('#upd')).toHaveCount(0);
  expect(asked()).toBe(1);
});
