import { test, expect } from '@playwright/test';

// PKG-12: the library's Category filter with an imported category list.
const setup = async (page, extra = []) => {
  await page.goto('/');
  await expect(page.locator('#sq')).toBeVisible();
  await page.evaluate(async (list) => {
    S.cats = [{ id: 'tech', name: 'Technology', parent: '', desc: '' }, { id: 'cyber', name: 'Cybersecurity', parent: 'tech', desc: '' }, { id: 'arts', name: 'Arts', parent: '', desc: '' }, ...list];
    for (const [i, c] of [['Firewalls', 'cyber'], ['Computers', 'Technology'], ['Baking', 'Cooking']].entries()) S.courses.push({ id: 'c' + i, title: c[0], cat: c[1], secs: [{ id: 'p0', kind: 'page', title: 'About', md: 'x' }], qs: [], src: '', owner: S.active, vis: 'public' });
    await save(); render();
  }, extra);
};
const cards = (page) => page.locator('#list .card > b:first-child');
const pick = (page, value) => page.locator('#fcat').selectOption(value);

test.describe('category tree filter (PKG-12)', () => {
  test('lists every category as a tree with counts, and a category includes its sub-categories', async ({ page }) => {
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await setup(page);
    await expect(page.locator('#fcat option')).toHaveText(['All categories', 'Arts (0)', 'Technology (2)', '— Cybersecurity (1)', 'Not in the category list (1)']);
    await pick(page, 'id:tech');
    await expect(cards(page)).toHaveText(['Computers', 'Firewalls']);
    await pick(page, 'id:cyber');
    await expect(cards(page)).toHaveText(['Firewalls']);
    await pick(page, 'id:arts');
    await expect(page.locator('#list')).toContainText('No course matches your search or filters.');
    await pick(page, '');
    await expect(cards(page)).toHaveCount(3);
    expect(errors).toEqual([]);
  });

  test('courses outside the list are marked and can be filtered', async ({ page }) => {
    await setup(page);
    await expect(page.locator('#list h3', { hasText: 'Cooking' })).toContainText('(not in your category list)');
    await expect(page.locator('#list h3', { hasText: 'Cybersecurity' })).not.toContainText('not in your');
    await pick(page, 'out');
    await expect(cards(page)).toHaveText(['Baking']);
  });

  test('the choice works with search and survives a new render; a removed category drops it', async ({ page }) => {
    await setup(page);
    await pick(page, 'id:tech');
    await page.fill('#sq', 'fire');
    await expect(cards(page)).toHaveText(['Firewalls']);
    await page.fill('#sq', '');
    await page.evaluate(() => render());
    await expect(page.locator('#fcat')).toHaveValue('id:tech');
    await expect(cards(page)).toHaveCount(2);
    await page.evaluate(() => { S.cats = S.cats.filter((c) => c.id !== 'tech'); render(); });
    await expect(page.locator('#fcat')).toHaveValue('');
    await expect(cards(page)).toHaveCount(3);
    // the dropped choice does not come back with the category
    await page.evaluate(() => { S.cats.push({ id: 'tech', name: 'Technology', parent: '', desc: '' }); render(); });
    await expect(page.locator('#fcat')).toHaveValue('');
  });

  test('imported names are text, long ones do not scroll a phone sideways, and without a list the filter is as before', async ({ page }) => {
    await setup(page, [{ id: 'x"><b id=inj>', name: '<img src=x>' + 'word'.repeat(30), parent: '', desc: '' }]);
    await expect(page.locator('#fcat')).toContainText('<img src=x>');
    await expect(page.locator('#fcat img, #inj')).toHaveCount(0);
    await page.setViewportSize({ width: 320, height: 700 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.evaluate(() => { S.cats = []; render(); });
    await expect(page.locator('#fcat option')).toHaveText(['All categories', 'Cooking', 'Technology', 'cyber']);
    await expect(page.locator('#list')).not.toContainText('not in your category list');
    await pick(page, 'Cooking');
    await expect(cards(page)).toHaveText(['Baking']);
  });
});
