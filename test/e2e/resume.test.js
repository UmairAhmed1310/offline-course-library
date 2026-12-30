import { test, expect } from '@playwright/test';
import { reveal } from './header.js';

// T2.1: resume learning. Choose a section, leave, come back through the "Continue where you left off" card.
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

test.describe('Resume learning (T2.1)', () => {
  test('no card before a course is opened; opening a course makes one; Continue returns to the chosen section', async ({ page }) => {
    await boot(page);
    await importSample(page);
    await page.click('[data-a="nav"][data-id="lib"]');
    await expect(page.locator('[data-a="resume"]')).toHaveCount(0);

    await page.click('[data-a="open"]');
    await page.click('[data-a="sec"][data-id="m1"]');
    await page.click('[data-a="nav"][data-id="lib"]');
    const card = page.locator('[data-a="resume"]');
    await expect(card).toHaveCount(1);
    await expect(page.locator('#app')).toContainText('Continue where you left off');
    await expect(page.locator('#app')).toContainText('just now');

    await card.click();
    await expect(page.locator('#app button.nav.on')).toHaveAttribute('data-id', 'm1');
  });

  test('the position survives a reload', async ({ page }) => {
    await boot(page);
    await importSample(page);
    await page.click('[data-a="open"]');
    await page.click('[data-a="sec"][data-id="m1"]');
    await page.reload();
    await page.waitForSelector('[data-a="resume"]');
    await page.click('[data-a="resume"]');
    await expect(page.locator('#app button.nav.on')).toHaveAttribute('data-id', 'm1');
  });

  test('a locked section is not stored as the position', async ({ page }) => {
    await boot(page);
    await importSample(page);
    await page.click('[data-a="open"]');
    await page.click('[data-a="sec"][data-id="m1"]');
    await page.locator('[data-a="sec"][data-id="m2"]').click({ force: true });
    await page.click('[data-a="nav"][data-id="lib"]');
    await page.click('[data-a="resume"]');
    await expect(page.locator('#app button.nav.on')).toHaveAttribute('data-id', 'm1');
  });
});
