import { test, expect } from '@playwright/test';

// PKG-09: after the diagnostic of a course added from a package, a list of what to work on.
const golden = 'test/fixtures/package/golden.olib.zip';
const button = (page) => page.getByRole('button', { name: 'What to work on' });

const setup = async (page) => {
  await page.goto('/#packages');
  await expect(page.locator('#app')).toContainText('No packages saved yet');
  await page.setInputFiles('#pkfile', golden);
  await page.getByRole('button', { name: 'Save to this device' }).click();
  await expect(page.locator('#app')).toContainText('Saved on this device.');
  await page.getByRole('button', { name: /^Add the course from / }).click();
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect.poll(() => page.evaluate(() => V.n === 'lib' && V.imp === null && S.courses.length === 1)).toBe(true);
  await page.evaluate(() => { V.n = 'course'; V.cid = S.courses[0].id; V.tab = 'diag'; render(); });
};
// Answers every question rightly except those listed.
const take = async (page, wrong) => {
  await page.getByRole('button', { name: /Start the diagnostic|Take it again|Try again/ }).click();
  await page.evaluate((bad) => {
    for (const d of S.courses[0].diag.items) {
      const v = bad.includes(d.id) ? Object.keys(d.opts).find((k) => !d.key.includes(k)) : d.key[0];
      document.querySelector(`[name=dg${d.id}][value=${v}]`).checked = true;
    }
  }, wrong);
  await page.getByRole('button', { name: 'Submit' }).click();
};

test.describe('what to work on (PKG-09)', () => {
  test('lists the missed skills by module and opens a module', async ({ page }) => {
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await setup(page);
    await take(page, ['P2', 'P1']);
    await button(page).click();
    const app = page.locator('#app');
    await expect(page.getByRole('heading', { name: 'What to work on' })).toBeFocused();
    await expect(app).toContainText('P1, policy vs control. Common mistake: Confuses a policy with a technical control');
    await expect(app).toContainText('Mixes up spraying and stuffing');
    await expect(app).not.toContainText('Thinks two passwords');
    await expect(app).toContainText('Opens after you pass the recap test');
    await expect(page.getByRole('button', { name: 'Open Module 2 · Common Attacks' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Open Module 1 · Foundations of Safety' }).click();
    await expect(page.locator('#mdc h2')).toHaveText('Module 1 · Foundations of Safety');
    expect(errors).toEqual([]);
  });

  test('works from the stored result after a reload, and a new attempt replaces the list', async ({ page }) => {
    await setup(page);
    await take(page, ['P1']);
    await page.reload();
    await expect.poll(() => page.evaluate(() => S.courses.length)).toBe(1);
    await page.evaluate(() => { V.n = 'course'; V.cid = S.courses[0].id; V.tab = 'diag'; render(); });
    await button(page).click();
    await expect(page.locator('#app')).toContainText('policy vs control');
    await take(page, ['P2']);
    await expect(page.getByRole('heading', { name: 'What to work on' })).toHaveCount(0);
    await button(page).click();
    await expect(page.locator('#app')).toContainText('attack names');
    await expect(page.locator('#app')).not.toContainText('policy vs control');
  });

  test('no button without a miss, or for a course with no package activities', async ({ page }) => {
    await setup(page);
    await take(page, []);
    await expect(button(page)).toHaveCount(0);
    await take(page, ['P1']);
    await expect(button(page)).toBeVisible();
    await page.evaluate(() => { for (const s of S.courses[0].secs) s.md = s.md.replace(/^\*Activities:.*$/m, ''); render(); });
    await expect(button(page)).toHaveCount(0);
  });

  test('says when the package is missing, and when the lesson text differs', async ({ page }) => {
    await setup(page);
    await take(page, ['P1']);
    await page.evaluate(() => { S.courses[0].src += '\nchanged'; });
    await button(page).click();
    await expect(page.locator('#app')).toContainText('differs from yours');
    await page.evaluate(async () => { const s = pkStore(indexedDB); for (const r of (await s.list()).packages) await s.remove(r.cid, r.ver); V.dmap = null; render(); });
    await button(page).click();
    await expect(page.locator('#app')).toContainText('which is not saved on this device');
  });

  test('package text is shown as text, never as markup', async ({ page }) => {
    await setup(page);
    await take(page, ['P1']);
    await page.evaluate(() => {
      const real = window.studyMap;
      window.studyMap = (...a) => real(...a).map((g) => ({ ...g, items: g.items.map((i) => ({ ...i, skill: '<img src=x>', misconception: '<b id=inj>x</b>' })) }));
    });
    await button(page).click();
    await expect(page.locator('#app')).toContainText('<b id=inj>');
    await expect(page.locator('#app img, #inj')).toHaveCount(0);
  });
});
