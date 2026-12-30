import { test, expect } from '@playwright/test';
import { reveal } from './header.js';

// T2.2: the library's "Today" panel (reviews due, next up, progress line).
// NOTE: written in a sandbox without a browser. The same steps were run against the real page in jsdom (not committed);
// this file has NOT been run in Chromium or WebKit yet. Run `npm run test:e2e` before merging.
// The sample course has three sections: p0 (page), m1 (module), m2 (module, locked until m1 is passed).

async function boot(page) {
  await page.goto('http://localhost:8080/');
  await page.waitForSelector('#app');
  await expect(page.locator('#app')).toContainText('library is empty');
}
async function importSample(page) {
  await reveal(page, 'imp'); await page.click('[data-a="nav"][data-id="imp"]');
  await page.locator('#file').setInputFiles('examples/sample-course.md');
  await expect(page.locator('#app')).toContainText('Check result for sample-course.md');
  await page.click('[data-a="commit"]');
  await expect(page.locator('[data-a="open"]')).toHaveCount(1);
}
const panel = page => page.locator('#app .hero', { has: page.getByRole('heading', { name: 'Today', level: 3 }) });

test.describe('Learner home (T2.2)', () => {
  test('no panel for an empty library', async ({ page }) => {
    await boot(page);
    await expect(page.getByRole('heading', { name: 'Today', level: 3 })).toHaveCount(0);
  });

  test('next up and progress show for a new course; Start opens the first module', async ({ page }) => {
    await boot(page);
    await importSample(page);
    await page.click('[data-a="nav"][data-id="lib"]');
    await expect(panel(page)).toContainText('Next up:');
    await expect(panel(page)).toContainText('You have finished 0 of 2 modules in 1 course.');
    await expect(panel(page)).not.toContainText('due for review');
    await page.click('[data-a="homenext"]');
    await expect(page.locator('#app button.nav.on')).toHaveAttribute('data-id', 'm1');
  });

  test('a finished module that is due shows a review line, and Review now opens the review tab', async ({ page }) => {
    await boot(page);
    await importSample(page);
    await page.evaluate(async () => {
      const c = S.courses[0], cp = CP(c.id);
      cp.done.m1 = 1; cp.rec.m1 = { best: 90, tries: 1 }; cp.dt.m1 = Date.now() - 2 * 864e5;
      await save();
    });
    await page.click('[data-a="nav"][data-id="lib"]');
    await expect(panel(page)).toContainText('1 module due for review in 1 course.');
    await page.click('[data-a="homerev"]');
    await expect(page.locator('#app')).toContainText('1 module due for review');
  });
});
