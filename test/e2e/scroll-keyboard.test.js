// RT-09 (WCAG 2.1.1 keyboard, 1.4.10 reflow) on a narrow phone screen.
import { test, expect } from '@playwright/test';
import { reveal } from './header.js';

test.use({ viewport: { width: 320, height: 640 } });

const state = page => page.$$eval('#app pre,#app table', els => els.map(e => ({
  overflows: e.scrollWidth > e.clientWidth, stop: e.getAttribute('tabindex'),
})));
const pageOverflow = page => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const nav = async (page, id) => { await reveal(page, id); await page.locator(`[data-a="nav"][data-id="${id}"]`).first().click(); };

test('every block that scrolls is a tab stop, the others are not', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#sq')).toBeVisible();
  await nav(page, 'help');
  await expect(page.locator('#app pre').first()).toBeAttached();
  await page.locator('#app details').evaluateAll(d => d.forEach(x => { x.open = true; }));
  await expect.poll(async () => (await state(page)).some(b => b.overflows)).toBe(true);
  await expect.poll(async () => (await state(page)).every(b => b.stop === (b.overflows ? '0' : null))).toBe(true);
});

test('a block stops being a tab stop when the window gets wide enough', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#sq')).toBeVisible();
  // the app may redraw while it finishes starting, so add the probe again if it has gone
  await expect.poll(() => page.evaluate(() => {
    if (!document.querySelector('#probe')) document.querySelector('#app').insertAdjacentHTML('beforeend', `<pre id="probe">${'x'.repeat(60)}</pre>`);
    return document.querySelector('#probe').getAttribute('tabindex');
  })).toBe('0');
  await page.setViewportSize({ width: 1200, height: 800 });
  await expect(page.locator('#probe')).not.toHaveAttribute('tabindex', '0');
});

test('main screens do not scroll sideways at 320px', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#sq')).toBeVisible();
  await nav(page, 'imp');
  await page.locator('#file').setInputFiles('examples/sample-course.md');
  await page.locator('[data-a="commit"]').click();
  for (const id of ['lib', 'imp', 'help', 'exp', 'bk', 'hist', 'ach', 'lib']) {
    await nav(page, id);
    expect(await pageOverflow(page), id).toBeLessThanOrEqual(0);
  }
  await page.locator('[data-a="open"]', { hasText: 'Bits, Bytes' }).first().click();
  await page.locator('nav .nav', { hasText: 'Module 1' }).click();
  await expect(page.locator('#mdc')).toBeVisible();
  expect(await pageOverflow(page), 'module').toBeLessThanOrEqual(0);
});
