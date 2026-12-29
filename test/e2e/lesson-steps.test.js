// T2.5a: reading time and Previous/Next in the lesson view.
import { test, expect } from '@playwright/test';

const words = n => Array(n).fill('word').join(' ');
const COURSE = `# Steps\n\n## Module 1: First\n\n${words(450)}\n\n## Module 2: Second\n\nShort text.\n\n## Module 3: Third\n\nEnd.\n`;
const prev = page => page.getByRole('button', { name: /^Previous section:/ });
const next = page => page.getByRole('button', { name: /^Next section:/ });

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#sq')).toBeVisible();
  await page.evaluate(async md => {
    S.courses.push({ ...parseCourse(md).course, cat: 'Test', owner: S.active, vis: 'public', imported: 1 });
    await save(); render();
  }, COURSE);
  await page.locator('button.card').click();
  // the parser puts an introduction section before the first module
  await page.locator('nav button.nav:has-text("Module 1")').click();
  await expect(page.locator('#mdc h2')).toContainText('Module 1');
});

test('the reading time follows the length of the text', async ({ page }) => {
  await expect(page.locator('.rt')).toHaveText('About 3 min read');
  await page.getByRole('button', { name: 'Mark as done' }).click();
  await page.getByRole('button', { name: 'Next module' }).click();
  await expect(page.locator('.rt')).toHaveText('About 1 min read');
});

test('Previous goes back; a locked section is not offered', async ({ page }) => {
  // from Module 1, Previous is the introduction; the locked Module 2 is not offered
  await expect(prev(page)).toHaveCount(1);
  await expect(next(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Mark as done' }).click();
  await page.getByRole('button', { name: 'Next module' }).click();
  await prev(page).click();
  await expect(page.locator('#mdc h2')).toContainText('Module 1');
  await prev(page).click();
  await expect(prev(page)).toHaveCount(0);
  await expect(next(page)).toHaveCount(1);
});

test('with the lock off, a module before a module shows one forward button only', async ({ page }) => {
  await page.evaluate(() => { S.cfg.lock = false; render(); });
  await expect(next(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Next module' })).toHaveCount(1);
});

test('a section that is not followed by a module offers Next', async ({ page }) => {
  await page.evaluate(() => { const c = S.courses[0]; c.secs.find(x => x.title.includes('Second')).kind = 'part'; S.cfg.lock = false; render(); });
  await next(page).click();
  await expect(page.locator('#mdc h2')).toContainText('Second');
  await next(page).click();
  await expect(page.locator('#mdc h2')).toContainText('Third');
  await expect(next(page)).toHaveCount(0);
});

test('no sideways scrolling on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('Next is not offered when the following module is locked', async ({ page }) => {
  await page.evaluate(() => { const c = S.courses[0]; c.secs.find(x => x.title.includes('Second')).kind = 'part'; V.sid = c.secs.find(x => x.title.includes('Second')).id; render(); });
  await expect(page.locator('#mdc h2')).toContainText('Second');
  await expect(prev(page)).toHaveCount(1);
  await expect(next(page)).toHaveCount(0);
});
