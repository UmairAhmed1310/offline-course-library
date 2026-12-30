import { test, expect } from '@playwright/test';
import { reveal } from './header.js';

// PKG-14: many roadmaps: import summary, search and school groups.
const block = (n, school, version = '1.0.0', extra = []) => ['# Roadmap: Path ' + n, '', '| Field | Value |', '|---|---|', `| id | path-${n} |`, `| version | ${version} |`, ...(school ? [`| school | ${school} |`] : []), '',
  '## L', '', '| Step | Course ID | Required | Covers | Note |', '|---|---|---|---|---|', '| 1 | a | yes | all | |', ...extra, ''].join('\n');
const FIVE = [block('one', 'Zed'), block('two', 'Art'), block('three', 'Zed'), block('four', 'Art'), block('five', '<img src=x>')].join('\n');
const preview = async (page, text) => {
  await reveal(page, 'imp'); await page.click('[data-a="nav"][data-id="imp"]');
  await page.locator('#ik').selectOption('road');
  await page.locator('#file').setInputFiles({ name: 'r.md', mimeType: 'text/markdown', buffer: Buffer.from(text) });
};
const start = async (page, text = FIVE) => {
  await page.goto('/');
  await expect(page.locator('#app')).toContainText('library is empty');
  await preview(page, text);
  await page.click('[data-a="commit"]');
  await expect(page.locator('#sq')).toBeVisible();
};
const cards = (page) => page.locator('#app details.card:visible');

test.describe('roadmaps at scale (PKG-14)', () => {
  test('groups by school and searches without closing an open card', async ({ page }) => {
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await start(page);
    await expect(page.locator('[data-rg] > h4')).toHaveText(['<img src=x>', 'Art', 'Zed']);
    await expect(page.locator('[data-rg] img')).toHaveCount(0);
    await page.locator('details.card', { hasText: 'Path two' }).locator('summary').click();
    await page.fill('#rq', 'ART');
    await expect(cards(page)).toHaveCount(2);
    await expect(page.locator('[data-rg] > h4:visible')).toHaveText(['Art']);
    await expect(page.locator('details.card', { hasText: 'Path two' })).toHaveAttribute('open');
    await page.fill('#rq', 'nothing');
    await expect(page.locator('#rnone')).toBeVisible();
    await page.fill('#rq', 'zed');
    await page.evaluate(() => render());
    await expect(cards(page)).toHaveCount(2);
    expect(errors).toEqual([]);
  });

  test('fewer than five roadmaps have no search', async ({ page }) => {
    await start(page, block('one', ''));
    await expect(cards(page)).toHaveCount(1);
    await expect(page.locator('#rq')).toHaveCount(0);
    await expect(page.locator('[data-rg] > h4')).toHaveCount(0);
  });

  test('the preview says what is new, unchanged, updated, older or repeated', async ({ page }) => {
    await start(page, block('one', 'Zed', '2.0.0') + block('two', 'Art'));
    await preview(page, [block('one', 'Zed', '1.0.0', ['| 2 | b | yes | all | |']), block('two', 'Art'), block('six', ''), block('six', '', '1.1.0')].join('\n'));
    const app = page.locator('#app');
    await expect(app).toContainText('1 new, 1 updated, 1 unchanged.');
    await expect(app).toContainText('version 2.0.0 to 1.0.0; 1 steps added, 0 removed');
    await expect(app).toContainText('Path one: this is an older version (1.0.0) than the one you have (2.0.0).');
    await expect(app).toContainText('Path two: 1 levels, 1 steps (unchanged).');
    await expect(app).toContainText('Path six: this file has more than one roadmap with this ID');
    await page.click('[data-a="commit"]');
    expect(await page.evaluate(() => S.roads.map((r) => [r.id, r.version || r.meta.version]))).toEqual([['path-one', '1.0.0'], ['path-two', '1.0.0'], ['path-six', '1.1.0']]);
  });
});
