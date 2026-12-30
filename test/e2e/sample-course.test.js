// T2.8: one tap adds the sample course to an empty library.
import { test, expect } from '@playwright/test';
import { reveal } from './header.js';

const button = page => page.getByRole('button', { name: 'Try the sample course' });
const card = page => page.locator('[data-a="open"]:has-text("Bits, Bytes and Colour")');

test.describe('sample course (T2.8)', () => {
  test.beforeEach(async ({ page }) => { await page.goto('/'); await expect(button(page)).toBeVisible(); });

  test('one tap adds it, it opens, and it is still there after a reload', async ({ page }) => {
    await button(page).click();
    await expect(card(page)).toHaveCount(1);
    await expect(button(page)).toHaveCount(0);
    await page.reload();
    await card(page).click();
    await expect(page.locator('#f')).toBeVisible();
  });

  test('two quick taps load it once and add one course', async ({ browser }) => {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.goto('/');
    let asked = 0;
    await page.route('**/examples/sample-course.md', async r => { asked++; await new Promise(f => setTimeout(f, 500)); await r.continue(); });
    await expect(button(page)).toBeVisible();
    await page.evaluate(() => { const b = document.querySelector('[data-a=sample]'); b.click(); b.click(); });
    await expect(card(page)).toHaveCount(1);
    await page.waitForTimeout(700);
    await expect(card(page)).toHaveCount(1);
    expect(asked).toBe(1);
    await context.close();
  });

  test('a search that matches nothing does not offer the sample', async ({ page }) => {
    await button(page).click();
    await expect(card(page)).toHaveCount(1);
    await page.locator('#sq').fill('zzzz');
    await expect(page.locator('#app')).toContainText('No course matches your search');
    await expect(button(page)).toHaveCount(0);
  });

  for (const [name, reply] of [['the file cannot be reached', null], ['the server says not found', { status: 404, body: '# Looks like a course\n\n## Module 1\n\nText.\n' }], ['another page answers instead', { status: 200, body: '<html><body>Sign in to the network</body></html>' }]]) {
    test(`${name}: says so, adds nothing, and works on the next try`, async ({ browser }) => {
      // no service worker, so the request is ours to answer
      const context = await browser.newContext({ serviceWorkers: 'block' });
      const page = await context.newPage();
      await page.goto('/');
      await page.route('**/examples/sample-course.md', r => reply ? r.fulfill(reply) : r.abort());
      await button(page).click();
      await expect(page.locator('#app')).toContainText('The sample course could not be loaded');
      await expect(page.locator('[data-a="open"]')).toHaveCount(0);
      await page.unroute('**/examples/sample-course.md');
      await button(page).click();
      await expect(card(page)).toHaveCount(1);
      await context.close();
    });
  }

  test('a course imported while the sample is loading is not joined by the sample', async ({ browser }) => {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.goto('/');
    let release;
    const held = new Promise(f => { release = f; });
    await page.route('**/examples/sample-course.md', async r => { await held; await r.continue(); });
    await button(page).click();
    await reveal(page, 'imp'); await page.click('[data-a="nav"][data-id="imp"]');
    await page.locator('#file').setInputFiles({ name: 'own.md', mimeType: 'text/markdown', buffer: Buffer.from('# My own course\n\n## Module 1\n\nText.\n') });
    await page.click('[data-a="commit"]');
    await expect(page.locator('[data-a="open"]')).toHaveCount(1);
    release();
    await page.waitForTimeout(700);
    await expect(page.locator('[data-a="open"]')).toHaveCount(1);
    await expect(card(page)).toHaveCount(0);
    await context.close();
  });

  test('works offline once the app has been saved', async ({ page, context }) => {
    await page.evaluate(() => navigator.serviceWorker.ready);
    await expect.poll(() => page.evaluate(async () => !!(await caches.match('/examples/sample-course.md')))).toBe(true);
    await context.setOffline(true);
    await page.reload();
    await button(page).click();
    await expect(card(page)).toHaveCount(1);
  });
});
