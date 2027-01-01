// T2.3c: delete a profile. Its courses move; its progress and study history go; other profiles are untouched.
import { test, expect } from '@playwright/test';
import { reveal } from './header.js';

const panel = page => page.locator('#m-prof');
const del = page => page.locator('#bar [data-a="delp"]');
const yes = page => page.locator('#bar [data-a="delyes"]');

async function add(page, name) { await reveal(page, 'np'); await page.locator('#np').fill(name); await page.locator('[data-a="addp"]').click(); await expect(page.locator('#pf option:checked')).toHaveText(name); }
const state = page => page.evaluate(async () => ({
  profiles: S.profiles.map(p => p.name), active: S.active, prog: Object.keys(S.prog).sort(), unl: Object.keys(S.unl).sort(),
  owners: S.courses.map(c => c.owner), history: (await evStore(indexedDB).profiles()).profiles.sort(),
}));

// "Me" owns the sample course, hidden, and has progress and history; "Other" has its own progress and history.
async function setup(page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Try the sample course' }).click();
  await expect(page.locator('button.card')).toHaveCount(1);
  await add(page, 'Other');
  const ids = await page.evaluate(async () => {
    const [me, other] = S.profiles.map(p => p.id), c = S.courses[0];
    c.vis = 'private';
    for (const id of [me, other]) {
      S.prog[id] = { [c.id]: { done: { m1: true }, att: [] } }; S.unl[id] = [c.id];
      await evStore(indexedDB).append(id, { type: 'activity_completed', course: c.id }, { id: crypto.randomUUID(), now: Date.now(), device: 'd', account: '' });
    }
    await save(); render();
    return { me, other };
  });
  await reveal(page, 'pf');
  await page.locator('#pf').selectOption(ids.me);
  await expect(page.locator('#pf option:checked')).toHaveText('Me');
  await reveal(page, 'pf');
  return ids;
}

test('the last profile has no delete button', async ({ page }) => {
  await page.goto('/');
  await reveal(page, 'pf');
  await expect(del(page)).toHaveCount(0);
});

test('asks first; Keep it changes nothing', async ({ page }) => {
  await setup(page);
  const before = await state(page);
  await del(page).click();
  await expect(panel(page)).toContainText('deleted for good');
  await expect(panel(page)).toContainText('1 course is hidden');
  await expect(page.locator('#bar [data-a="delno"]')).toBeFocused();
  await page.locator('#bar [data-a="delno"]').click();
  await expect(yes(page)).toHaveCount(0);
  await expect(del(page)).toBeFocused();
  expect(await state(page)).toEqual(before);
});

test('a backup can be downloaded from the confirmation and holds the profile', async ({ page }) => {
  await setup(page);
  await del(page).click();
  const wait = page.waitForEvent('download');
  await page.locator('#bar [data-a="delbk"]').click();
  const file = await (await wait).createReadStream();
  let text = ''; for await (const part of file) text += part;
  expect(text).toContain('"Me"');
  await expect(panel(page)).toContainText('Backup file');
  await expect(yes(page)).toBeVisible();
});

test('deletes only that profile, moves its courses, and stays so after a reload', async ({ page }) => {
  const { me, other } = await setup(page);
  await del(page).click();
  await yes(page).click();
  await expect(panel(page)).toContainText('Profile Me deleted. Now using Other.');
  await expect(page.locator('#live')).toContainText('Profile Me deleted.');
  const want = { profiles: ['Other'], active: other, prog: [other], unl: [other], owners: [other], history: [other] };
  expect(await state(page)).toEqual(want);
  await page.reload();
  await expect(page.locator('#sq')).toBeVisible();
  expect(await state(page)).toEqual(want);
  expect(me).not.toBe(other);
});

test('the courses go to the profile that is picked', async ({ page }) => {
  await setup(page);
  await add(page, 'Third');
  const id = name => page.evaluate(n => S.profiles.find(p => p.name === n).id, name);
  await reveal(page, 'pf');
  await page.locator('#pf').selectOption(await id('Me'));
  await expect(page.locator('#pf option:checked')).toHaveText('Me');
  await reveal(page, 'pf');
  await del(page).click();
  await page.locator('#delto').selectOption(await id('Third'));
  await yes(page).click();
  await expect(panel(page)).toContainText('Now using Third.');
  expect((await state(page)).owners).toEqual([await id('Third')]);
});

test('if the change cannot be saved, nothing is deleted', async ({ page }) => {
  await setup(page);
  const before = await state(page);
  await del(page).click();
  await page.evaluate(() => { W.save = async () => false; });
  await yes(page).click();
  await expect(panel(page)).toContainText('The profile was not deleted');
  expect(await state(page)).toEqual(before);
});

test('during a test it asks first, and saying no keeps everything', async ({ page }) => {
  await setup(page);
  await page.locator('button.card').click();
  await page.locator('nav button.nav:has-text("Module 1")').click();
  await page.locator('[data-a="recap"]').click();
  await page.locator('#app fieldset input[type="radio"], #app fieldset input[type="checkbox"]').first().check();
  const before = await state(page);
  let asked = 0;
  page.on('dialog', d => { asked++; d.dismiss(); });
  await reveal(page, 'pf');
  await del(page).click();
  await yes(page).click();
  await expect.poll(() => asked).toBe(1);
  expect(await state(page)).toEqual(before);
});

test('if the history cannot be removed, it says where to finish', async ({ page }) => {
  await setup(page);
  await del(page).click();
  await page.evaluate(() => { evS().remove = async () => ({ ok: false, code: 'BLOCKED' }); });
  await yes(page).click();
  await expect(panel(page)).toContainText('could not be deleted: try again on the Backup screen');
  expect((await state(page)).profiles).toEqual(['Other']);
});
