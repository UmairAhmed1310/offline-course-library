// T2.4: calmer course cards, filter and sort.
import { test, expect } from '@playwright/test';

const md = (title, cat) => `# ${title}\n\n## Module 1: ${title} one\n\nText.\n\n## Module 2: ${title} two\n\nMore.\n`;
const card = (page, title) => page.locator('.cardw').filter({ hasText: title });
const titles = page => page.locator('button.card > b').allTextContents();

async function seed(page, names) {
  await page.goto('/');
  await expect(page.locator('#sq')).toBeVisible();
  await page.evaluate(async list => {
    for (const [t, c, text] of list) S.courses.push({ ...parseCourse(text).course, cat: c, owner: S.active, vis: 'public', imported: 1 });
    await save(); render();
  }, names.map(([t, c]) => [t, c, md(t, c)]));
}

test.describe('course cards (T2.4)', () => {
  test('a new card shows Start and the next module; the rest is under Details', async ({ page }) => {
    await seed(page, [['Alpha', 'Maths']]);
    const c = card(page, 'Alpha');
    await expect(c.locator('.go')).toHaveText('Start');
    await expect(c.locator('.nx')).toContainText('Alpha one');
    await expect(c.getByText('ID:')).toBeHidden();
    await c.locator('summary').press('Enter');
    await expect(c.getByText('ID:')).toBeVisible();
    await expect(c.locator('details')).toContainText('2 modules');
    await expect(page.locator('#fst')).toHaveCount(0);
  });

  test('Continue opens the section the learner was in; a finished course says Review', async ({ page }) => {
    await seed(page, [['Alpha', 'Maths']]);
    await page.evaluate(() => { const c = S.courses[0], m = c.secs.filter(s => s.kind === 'module'); CP(c.id).lastPos = { sid: m[0].id, t: 1 }; CP(c.id).done[m[0].id] = true; CP(c.id).lastPos = { sid: m[1].id, t: 2 }; render(); });
    const c = card(page, 'Alpha');
    await expect(c.locator('.go')).toHaveText('Continue');
    await expect(c.locator('.nx')).toContainText('Alpha two');
    await c.locator('button.card').click();
    await expect(page.locator('#mdc h2')).toContainText('Alpha two');
    await page.evaluate(() => { const c = S.courses[0]; for (const s of c.secs) if (s.kind === 'module') CP(c.id).done[s.id] = true; V.n = 'lib'; render(); });
    await expect(c.locator('.go')).toHaveText('Review');
    await expect(c.locator('.nx')).toHaveCount(0);
  });

  test('filter by progress and category, and sort', async ({ page }) => {
    await seed(page, [['Gamma', 'Maths'], ['Alpha', 'Science'], ['Beta', 'Maths']]);
    await page.evaluate(() => { const c = S.courses.find(x => x.title === 'Beta'), m = c.secs.filter(s => s.kind === 'module'); CP(c.id).lastPos = { sid: m[0].id, t: 5 }; render(); });
    await page.locator('#fst').selectOption('going');
    expect(await titles(page)).toEqual(['Beta']);
    await page.locator('#fst').selectOption('done');
    await expect(page.locator('#list')).toContainText('No course matches your search or filters');
    await page.locator('#fst').selectOption('');
    await page.locator('#fcat').selectOption({ label: 'Science' });
    expect(await titles(page)).toEqual(['Alpha']);
    await page.locator('#fcat').selectOption('');
    await page.locator('#fso').selectOption('title');
    expect(await titles(page)).toEqual(['Alpha', 'Beta', 'Gamma']);
    await page.locator('#fso').selectOption('recent');
    expect((await titles(page))[0]).toBe('Beta');
    await page.locator('#sq').fill('gam');
    expect(await titles(page)).toEqual(['Gamma']);
  });

  test('when one course is left, an old filter hides nothing', async ({ page }) => {
    await seed(page, [['Alpha', 'Maths'], ['Beta', 'Maths']]);
    await page.locator('#fst').selectOption('done');
    await page.evaluate(() => { S.courses.pop(); render(); });
    expect(await titles(page)).toEqual(['Alpha']);
  });

  test('no sideways scrolling on a narrow screen', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await seed(page, [['A course with a fairly long title to wrap around', 'Maths'], ['Beta', 'Science']]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
});
