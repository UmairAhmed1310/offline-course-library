import { test, expect } from '@playwright/test';
import { reveal } from './header.js';

// PKG-15: programme status and review state where courses appear.
const setup = async (page, status) => {
  await page.goto('/');
  await expect(page.locator('#sq')).toBeVisible();
  await page.evaluate(async (st) => {
    const secs = [{ id: 'm1', kind: 'module', title: 'Module 1', md: 'x' }, { id: 'm2', kind: 'module', title: 'Module 2', md: 'y' }];
    S.courses.push({ id: 'a', title: 'Alpha', cat: 'x', src: '', qs: [], secs, owner: S.active, vis: 'public', prov: { ai_generated: 'yes', review_status: 'not-reviewed' } },
      { id: 'b', title: 'Beta', cat: 'x', src: '', qs: [], secs, owner: S.active, vis: 'public' });
    S.roads.push({ id: 'r', title: 'Path', meta: st === null ? {} : { programme_status: st }, levels: [{ name: 'L', steps: [{ course: 'a', req: true, covers: 'all', note: '' }, { course: 'b', req: true, covers: 'all', note: '' }] }] });
    await save(); render();
  }, status);
};
const road = (page) => page.locator('#app details.card', { hasText: 'Path' });

test.describe('provenance everywhere (PKG-15)', () => {
  test('a roadmap shows its stated status while closed, and each step its review state', async ({ page }) => {
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await setup(page, 'Proposed - not approved <img src=x>');
    await expect(road(page).locator('summary')).toContainText('Programme status, as the roadmap file states it: Proposed - not approved <img src=x>');
    await expect(road(page).locator('img')).toHaveCount(0);
    await road(page).locator('summary').click();
    await expect(road(page).locator('li', { hasText: 'Alpha' })).toContainText('AI-generated, Not reviewed');
    await expect(road(page).locator('li', { hasText: 'Beta' })).toContainText('Source not stated');
    expect(errors).toEqual([]);
  });

  test('says when no status is stated', async ({ page }) => {
    await setup(page, null);
    await expect(road(page).locator('summary')).toContainText('Programme status not stated');
  });

  test('the home screen resume card shows the review state', async ({ page }) => {
    await setup(page, 'x');
    await page.evaluate(() => { V.n = 'course'; V.cid = 'a'; V.tab = 'read'; V.sid = 'm1'; render(); });
    await page.locator('[data-a="sec"][data-id="m1"]').first().click();
    await page.getByRole('button', { name: 'My learning', exact: true }).click();
    await expect(page.locator('.hero', { hasText: 'Continue where you left off' })).toContainText('AI-generated, Not reviewed');
  });

  test('the Next up line shows the review state', async ({ page }) => {
    await setup(page, 'x');
    await page.evaluate(async () => { const p = CP('a'); p.done.m1 = 1; p.dt.m1 = Date.now(); await save(); render(); });
    await expect(page.locator('p', { hasText: 'Next up:' })).toContainText('AI-generated, Not reviewed');
  });
});
