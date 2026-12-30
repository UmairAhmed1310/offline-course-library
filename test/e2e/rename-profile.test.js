// T2.3b: rename the current profile.
import { test, expect } from '@playwright/test';
import { reveal } from './header.js';

const open = async page => { await reveal(page, 'pf'); };
const rename = async (page, name) => { await open(page); await page.locator('#rn').fill(name); await page.locator('[data-a="renp"]').click(); };
const hasNames = (page, list) => expect(page.locator('#pf option')).toHaveText(list);

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the sample course' }).click();
  await expect(page.locator('button.card')).toHaveCount(1);
});

test('the new name is kept after a reload, with the same progress', async ({ page }) => {
  await page.evaluate(async () => { const c = S.courses[0]; CP(c.id).done[c.secs.find(s => s.kind === 'module').id] = true; await save(); });
  const before = await page.evaluate(() => JSON.stringify({ id: S.active, prog: S.prog }));
  await rename(page, '  Study two  ');
  await hasNames(page, ['Study two']);
  await expect(page.locator('[data-a="renp"]')).toBeFocused();
  await expect(page.locator('#live')).toContainText('Profile renamed.');
  await page.reload();
  await expect(page.locator('#sq')).toBeVisible();
  await hasNames(page, ['Study two']);
  expect(await page.evaluate(() => JSON.stringify({ id: S.active, prog: S.prog }))).toBe(before);
});

test('an empty name changes nothing', async ({ page }) => {
  await rename(page, '   ');
  await expect(page.locator('#live')).toContainText('Type a name first.');
  await hasNames(page, ['Me']);
  await expect(page.locator('#rn')).toHaveValue('Me');
});

test('markup in a name is shown as text', async ({ page }) => {
  await rename(page, '<b>"x"</b>');
  await hasNames(page, ['<b>"x"</b>']);
  await expect(page.locator('#rn')).toHaveValue('<b>"x"</b>');
  await expect(page.locator('#bar b')).toHaveCount(0);
});

test('renaming during a test keeps the answers', async ({ page }) => {
  await page.locator('button.card').click();
  await page.locator('nav button.nav:has-text("Module 1")').click();
  await page.locator('[data-a="recap"]').click();
  const box = page.locator('#app fieldset input[type="radio"], #app fieldset input[type="checkbox"]').first();
  await box.check();
  await rename(page, 'Mid test');
  await hasNames(page, ['Mid test']);
  await expect(box).toBeChecked();
});
