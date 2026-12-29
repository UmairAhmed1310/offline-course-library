import { test, expect } from '@playwright/test';

// PKG-05c: from a lesson of a course added from a package to its activities, and back.
const golden = 'test/fixtures/package/golden.olib.zip';
const button = (page) => page.getByRole('button', { name: /^Practice activities \(8\)$/ });

const setup = async (page) => {
  await page.goto('/#packages');
  await expect(page.locator('#app')).toContainText('No packages saved yet');
  await page.setInputFiles('#pkfile', golden);
  await page.getByRole('button', { name: 'Save to this device' }).click();
  await expect(page.locator('#app')).toContainText('Saved on this device.');
  await page.getByRole('button', { name: /^Add the course from / }).click();
  await page.getByRole('button', { name: 'Add to library' }).click();
  await expect.poll(() => page.evaluate(() => V.n === 'lib' && V.imp === null && S.courses.length === 1)).toBe(true);
  await page.evaluate(() => { const c = S.courses[0]; V.n = 'course'; V.cid = c.id; V.tab = 'read'; V.sid = c.secs.find((s) => s.kind === 'module').id; render(); });
};
const removePackages = (page) => page.evaluate(async () => { const s = pkStore(indexedDB); for (const r of (await s.list()).packages) await s.remove(r.cid, r.ver); });

test.describe('activities from the lesson (PKG-05c)', () => {
  test('shows a button instead of the id line, opens those activities and returns to the lesson', async ({ page }) => {
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await setup(page);
    const app = page.locator('#app');
    await expect(button(page)).toBeVisible();
    await expect(app).not.toContainText('act-quiz-layers');
    await button(page).click();
    await expect(page.locator('[data-a="pkact"]')).toHaveCount(8);
    await expect(app).not.toContainText('differs from yours');
    await page.locator('[data-a="pkact"]').first().click();
    await page.getByRole('button', { name: 'Back to the activity list' }).click();
    await page.getByRole('button', { name: 'Back to the lesson' }).click();
    await expect(button(page)).toBeVisible();
    expect(await page.evaluate(() => Object.keys(CP(S.courses[0].id).done).length)).toBe(0);
    expect(errors).toEqual([]);
  });

  test('says so when the package is not saved', async ({ page }) => {
    await setup(page);
    await removePackages(page);
    await button(page).click();
    await expect(page.locator('#app')).toContainText('which is not saved on this device');
  });

  test('does not use the package of another course', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => { S.courses[0].alias = 'another-course'; });
    await button(page).click();
    await expect(page.locator('#app')).toContainText('which is not saved on this device');
  });

  test('takes the version that matches the lesson, otherwise the newest one', async ({ page }) => {
    await setup(page);
    // a second, newer version with a different course text
    const saved = await page.evaluate(async (path) => {
      const bytes = new Uint8Array(await (await fetch(path)).arrayBuffer()), r = await pkOpen(bytes, pkSha);
      const md = r.entries.find((e) => e.path === 'course.md');
      md.data = new TextEncoder().encode(new TextDecoder().decode(md.data) + '\nNewer text.\n');
      r.manifest.course_version = '10.0';
      return (await pkStore(indexedDB).put(r, new Date().toISOString())).ok;
    }, golden);
    expect(saved).toBe(true);
    await button(page).click();
    await expect(page.locator('#app h2')).toBeVisible();
    await expect(page.locator('[data-a="pkact"]')).toHaveCount(8);
    await expect(page.locator('#app')).not.toContainText('differs from yours');
    await page.getByRole('button', { name: 'Back to the lesson' }).click();
    await page.evaluate(() => { S.courses[0].src += '\nchanged'; });
    await button(page).click();
    await expect(page.locator('#app')).toContainText('version 10.0 of the package, whose lesson text differs');
  });

  test('warns when the saved package has other lesson text', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => { S.courses[0].src += '\nchanged'; });
    await button(page).click();
    await expect(page.locator('#app')).toContainText('differs from yours');
  });

  test('a copy owned by another ID still finds its package', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => { const c = S.courses[0]; c.id = c.alias + '--someone'; delete c.alias; V.cid = c.id; render(); });
    await button(page).click();
    await expect(page.locator('[data-a="pkact"]')).toHaveCount(8);
  });

  test('the id line is not found by "Find in this course"', async ({ page }) => {
    await setup(page);
    await page.fill('#f', 'act-quiz');
    await expect(page.locator('#fc')).toContainText('0 found');
  });
});

// PKG-08b
test('the resources list opens from a lesson, and Back returns step by step', async ({ page }) => {
  await setup(page);
  await button(page).click();
  await page.getByRole('button', { name: 'Resources to read or watch (3)' }).click();
  await expect(page.locator('#app .res')).toHaveCount(3);
  await page.getByRole('button', { name: 'Back to the activity list' }).click();
  await expect(page.locator('[data-a="pkact"]')).toHaveCount(8);
  await page.getByRole('button', { name: 'Back to the lesson' }).click();
  await expect(button(page)).toBeVisible();
});
