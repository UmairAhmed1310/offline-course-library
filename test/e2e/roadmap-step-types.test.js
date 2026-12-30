import { test, expect } from '@playwright/test';
import { reveal } from './header.js';

// PKG-13: a roadmap with typed steps, imported through the import screen.
const ROAD = ['# Roadmap: Security Path', '', '## Start', '', '| Step | Course ID | Required | Covers | Note | Type |', '|---|---|---|---|---|---|',
  '| 1 | basics | yes | all | | course |', '| 2 | security-cert | yes | all | Pass it <img src=x> | certificate |', '| 3 | portfolio | no | all | | evidence |', ''].join('\n');

test('typed steps are shown, not counted as missing courses, and survive a reload', async ({ page }) => {
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.locator('#app')).toContainText('library is empty');
  await reveal(page, 'imp'); await page.click('[data-a="nav"][data-id="imp"]');
  await page.locator('#ik').selectOption('road');
  await page.locator('#file').setInputFiles({ name: 'r.md', mimeType: 'text/markdown', buffer: Buffer.from(ROAD) });
  await expect(page.locator('#app')).toContainText('course basics is not in the library');
  await expect(page.locator('#app')).not.toContainText('course security-cert');
  await page.click('[data-a="commit"]');
  await page.reload();
  const card = page.locator('#app details.card').first();
  await expect(card.locator('summary')).toContainText('1 required course not in the library');
  await expect(card.locator('summary')).toContainText('1 required other step not tracked');
  await card.locator('summary').click();
  await expect(card).toContainText('0 of 1 course is in your library');
  await expect(card).toContainText('Certificate: security-cert required · not tracked by this app · Pass it <img src=x>');
  await expect(card).toContainText('Evidence: portfolio optional');
  await expect(card.locator('img')).toHaveCount(0);
  expect(errors).toEqual([]);
});
