// F-02: a module with no scored questions keeps the next one locked until it is marked as done.
import { test, expect } from '@playwright/test';

const COURSE = '# Lock check\n\n## Module 1: First\n\nText one.\n\n## Module 2: Second\n\nText two.\n\n## Module 3: Third\n\nText three.\n';
const nav = (page, n) => page.locator(`nav button.nav:has-text("Module ${n}")`);

test('F-02: each module unlocks only after the one before is marked as done', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#sq')).toBeVisible();
  await page.evaluate(async md => {
    S.courses.push({ ...parseCourse(md).course, cat: 'Test', owner: S.active, vis: 'public', imported: 1 });
    await save(); render();
  }, COURSE);
  await page.locator('button.card').click();
  await nav(page, 1).click();
  await expect(nav(page, 2)).toHaveClass(/\blk\b/);
  await expect(nav(page, 3)).toHaveClass(/\blk\b/);

  // the button is aria-disabled: send the click anyway, the app must still not show the text
  await nav(page, 2).dispatchEvent('click');
  await expect(page.locator('#app')).not.toContainText('Text two.');

  await nav(page, 1).click();
  await page.getByRole('button', { name: 'Mark as done' }).click();
  await expect(nav(page, 2)).not.toHaveClass(/\blk\b/);
  await expect(nav(page, 3)).toHaveClass(/\blk\b/);
  await nav(page, 2).click();
  await expect(page.locator('#app')).toContainText('Text two.');

  // undoing it locks the next one again
  await nav(page, 1).click();
  await page.getByRole('button', { name: 'Mark as not done' }).click();
  await expect(nav(page, 2)).toHaveClass(/\blk\b/);
});
