// T2.3a: four things in the header; the rest opens under Profile or Manage.
import { test, expect } from '@playwright/test';

const toggle = (page, m) => page.locator(`[data-a="menu"][data-id="${m}"]`);

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#sq')).toBeVisible();
});

test('the header shows four controls in one row on a 360 px screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 700 });
  const tops = await page.locator('#bar > button:visible').evaluateAll(b => b.map(x => x.getBoundingClientRect().top));
  expect(tops).toHaveLength(4);
  expect(new Set(tops).size).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('a panel opens and closes, one at a time, and Escape returns focus', async ({ page }) => {
  await expect(page.locator('#np')).toBeHidden();
  await toggle(page, 'prof').click();
  await expect(page.locator('#np')).toBeVisible();
  await expect(toggle(page, 'prof')).toHaveAttribute('aria-expanded', 'true');
  await toggle(page, 'man').click();
  await expect(page.locator('#np')).toBeHidden();
  await expect(toggle(page, 'prof')).toHaveAttribute('aria-expanded', 'false');
  await page.locator('[data-a="nav"][data-id="imp"]').focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('#m-man')).toBeHidden();
  await expect(toggle(page, 'man')).toBeFocused();
});

test('choosing a page closes the panel and marks where you are', async ({ page }) => {
  await toggle(page, 'man').click();
  await page.locator('[data-a="nav"][data-id="bk"]').click();
  await expect(page.locator('#m-man')).toBeHidden();
  await expect(toggle(page, 'man')).toHaveClass(/\bhas\b/);
  await expect(toggle(page, 'prof')).not.toHaveClass(/\bhas\b/);
  await page.locator('#bar > [data-id="lib"]').click();
  await expect(toggle(page, 'man')).not.toHaveClass(/\bhas\b/);
  await expect(page.locator('#sq')).toBeVisible();
});

test('opening a panel does not redraw the page', async ({ page }) => {
  await page.locator('#sq').fill('typed');
  await page.evaluate(() => { document.querySelector('#sq').dataset.same = '1'; });
  await toggle(page, 'prof').click();
  await expect(page.locator('#sq')).toHaveAttribute('data-same', '1');
});
