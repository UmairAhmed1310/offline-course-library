// T1.13b: the header says when the device is offline.
import { test, expect } from '@playwright/test';
import { reveal } from './header.js';

const TEXT = 'You are offline. Courses saved on this device still work.';

test('the notice appears when offline and goes when the connection is back', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.locator('#sq')).toBeVisible();
  await expect(page.locator('#net')).toBeHidden();
  await context.setOffline(true);
  await expect(page.locator('#net')).toBeVisible();
  await expect(page.locator('#net')).toHaveText(TEXT);
  await expect(page.locator('#live')).toContainText(TEXT);
  // it stays while the learner moves around
  await reveal(page, 'help'); await page.click('[data-a="nav"][data-id="help"]');
  await expect(page.locator('#net')).toBeVisible();
  await context.setOffline(false);
  await expect(page.locator('#net')).toBeHidden();
  await expect(page.locator('#live')).toContainText('You are online again.');
});

test('the notice is there when the app is opened with no connection', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#net')).toHaveText(TEXT);
});

test('nothing is announced on a normal start', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#sq')).toBeVisible();
  await expect(page.locator('#live')).not.toContainText('online');
});
