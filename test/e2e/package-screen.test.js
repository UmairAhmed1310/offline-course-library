import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { reveal } from './header.js';

// PKG-03c: the course packages screen, reached only at #packages.
const golden = 'test/fixtures/package/golden.olib.zip';
const title = JSON.parse(readFileSync('test/fixtures/package/golden/manifest.json', 'utf8')).title;

const open = async (page) => { await page.goto('/#packages'); await expect(page.locator('#app')).toContainText('No packages saved yet'); };
const count = (page) => page.evaluate(async () => (await pkStore(indexedDB).list()).packages.length);
const save = async (page) => { await page.setInputFiles('#pkfile', golden); await page.getByRole('button', { name: 'Save to this device' }).click(); await expect(page.locator('#app')).toContainText('Saved on this device.'); };

test.describe('course packages screen (PKG-03c)', () => {
  test('is not in the menu, and the address opens it on a page already loaded', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#app')).toContainText('library is empty');
    await expect(page.locator('#bar')).not.toContainText(/package/i);
    await page.evaluate(() => { location.hash = 'packages'; });
    await expect(page.getByRole('heading', { name: 'Course packages' })).toBeFocused();
    expect(new URL(page.url()).hash).toBe('');
    await page.getByRole('button', { name: 'My learning' }).click();
    await expect(page.locator('#app')).toContainText('library is empty');
  });

  test('checks first, stores only after confirmation, and keeps it over a reload', async ({ page }) => {
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await open(page);
    await page.setInputFiles('#pkfile', golden);
    const app = page.locator('#app');
    await expect(app).toContainText('Signature: not checked');
    await expect(app).toContainText(title);
    expect(await count(page)).toBe(0);
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(app).not.toContainText('Signature: not checked');
    expect(await count(page)).toBe(0);
    await save(page);
    await page.goto('/#packages');
    await expect(app).toContainText(title);
    await page.setInputFiles('#pkfile', golden);
    await page.getByRole('button', { name: 'Save to this device' }).click();
    await expect(app).toContainText(/already saved/);
    expect(await count(page)).toBe(1);
    expect(errors).toEqual([]);
  });

  test('a file that is not a package is rejected and nothing is stored', async ({ page }) => {
    await open(page);
    await page.setInputFiles('#pkfile', { name: '<img src=x onerror=window.__x=1>.zip', mimeType: 'application/zip', buffer: Buffer.from('not a zip at all, but long enough to be looked at') });
    await expect(page.locator('#app')).toContainText('This package was rejected. Nothing was saved.');
    await expect(page.locator('#app')).toContainText('ZIP_NO_EOCD');
    await expect(page.locator('#app')).toContainText('<img src=x');
    await expect(page.locator('#app img')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save to this device' })).toHaveCount(0);
    expect(await count(page)).toBe(0);
  });

  test('remove asks first', async ({ page }) => {
    await open(page); await save(page);
    await page.getByRole('button', { name: /^Remove / }).click();
    await page.getByRole('button', { name: 'Keep it' }).click();
    expect(await count(page)).toBe(1);
    await page.getByRole('button', { name: /^Remove / }).click();
    await page.getByRole('button', { name: 'Yes, remove it' }).click();
    await expect(page.locator('#app')).toContainText('No packages saved yet');
    expect(await count(page)).toBe(0);
  });

  test('a saved copy restores the package after it was removed; another file does not', async ({ page }) => {
    await open(page); await save(page);
    const wait = page.waitForEvent('download');
    await page.getByRole('button', { name: /^Save a copy/ }).click();
    const path = await (await wait).path();
    await page.getByRole('button', { name: /^Remove / }).click();
    await page.getByRole('button', { name: 'Yes, remove it' }).click();
    await expect(page.locator('#app')).toContainText('No packages saved yet');
    await page.setInputFiles('#pkrest', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"a":1}') });
    await expect(page.locator('#app')).toContainText('not a package copy');
    expect(await count(page)).toBe(0);
    await page.setInputFiles('#pkrest', path);
    await expect(page.locator('#app')).toContainText('Restored from the copy.');
    expect(await count(page)).toBe(1);
  });

  test('without storage the screen says so', async ({ page }) => {
    await page.addInitScript(() => { const o = indexedDB.open.bind(indexedDB); IDBFactory.prototype.open = function (n, v) { if (n === 'olib-pkg') throw new Error('blocked'); return o(n, v); }; });
    await page.goto('/#packages');
    await expect(page.locator('#app')).toContainText('not allowing storage');
    await page.setInputFiles('#pkfile', golden);
    await page.getByRole('button', { name: 'Save to this device' }).click();
    await expect(page.locator('#app')).toContainText('not allowing storage');
    await expect(page.getByRole('button', { name: 'Save to this device' })).toBeEnabled();
  });

  test('fits a narrow phone without sideways scrolling', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await open(page);
    await page.setInputFiles('#pkfile', golden);
    await expect(page.getByRole('button', { name: 'Save to this device' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  });

  test('a file cannot be picked before the saved list has been read', async ({ page }) => {
    await open(page);
    expect(await page.evaluate(() => { V.pkl = null; render(); return document.querySelector('#pkfile').disabled && document.querySelector('#pkrest').disabled; })).toBe(true);
  });
});

test.describe('quiz practice from a saved package (PKG-06a)', () => {
  const openQuiz = async (page) => {
    await open(page); await save(page);
    await page.getByRole('button', { name: /^Open / }).click();
    await page.getByRole('button', { name: /Layers of protection quiz/ }).click();
  };
  const q = (page, n) => page.getByRole('group', { name: 'Question ' + n, exact: true });

  test('answer, check, try again; nothing is added to progress', async ({ page }) => {
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await openQuiz(page);
    const before = await page.evaluate(() => JSON.stringify(S));
    await q(page, 1).getByLabel('Policy').check();
    await q(page, 2).getByLabel('Several controls back each other up').check();
    await q(page, 2).getByLabel('A failure in one layer is not the end').check();
    await q(page, 3).getByLabel('True').check();
    await q(page, 4).getByRole('textbox').fill('20');
    await q(page, 5).getByRole('textbox').fill('Only what you need.');
    await q(page, 6).getByRole('textbox').fill('login');
    await page.getByRole('button', { name: 'Check answers' }).click();
    await expect(page.locator('#qzsum')).toBeFocused();
    await expect(page.locator('#qzsum')).toContainText('4 of 5 marked answers correct. 1 to check yourself.');
    await expect(q(page, 3)).toContainText('Not correct');
    await expect(q(page, 5)).toContainText('Model answer');
    await expect(q(page, 4).getByRole('textbox')).toHaveValue('20');
    await expect(q(page, 1).getByLabel('Policy')).toBeChecked();
    expect(await page.evaluate(() => JSON.stringify(S))).toBe(before);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(q(page, 4).getByRole('textbox')).toHaveValue('');
    await expect(page.locator('#app')).not.toContainText('Model answer');
    expect(errors).toEqual([]);
  });

  test('match, sort and group are answered from lists', async ({ page }) => {
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await open(page); await save(page);
    await page.getByRole('button', { name: /^Open / }).click();
    const run = async (name, picks, summary) => {
      await page.locator('#app .card', { hasText: name }).click();
      for (const [label, option] of picks) await page.getByLabel(label, { exact: true }).selectOption({ label: option });
      await page.getByRole('button', { name: 'Check answers' }).click();
      await expect(page.locator('#qzsum')).toContainText(summary);
      await expect(page.getByLabel(picks[0][0], { exact: true })).toBeDisabled();
      expect((await page.getByLabel(picks[0][0], { exact: true }).boundingBox()).height).toBeGreaterThanOrEqual(44);
      await page.getByRole('button', { name: 'Back to the activity list' }).click();
    };
    await run('Match the control to its job', [['Match for Policy', 'Sets the rules'], ['Match for Firewall', 'Counts visitors']], '1 of 4 marked answers correct.');
    await run('Put the steps in order', [['Position of Do not click anything', '1'], ['Position of Report it', '2'], ['Position of Tell a colleague', '3'], ['Position of Delete it', '4']], '4 of 4 marked answers correct.');
    await run('Sort the warning signs', [['Group for A message that says act in 5 minutes', 'Looks risky']], '1 of 4 marked answers correct.');
    expect(errors).toEqual([]);
  });

  test('worksheet and chart questions can be answered, and fit a narrow phone', async ({ page }) => {
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width: 360, height: 740 });
    await open(page); await save(page);
    await page.getByRole('button', { name: /^Open / }).click();
    const q = (n) => page.getByRole('group', { name: `Question ${n}`, exact: true });
    const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await page.locator('#app .card', { hasText: 'Password worksheet' }).click();
    await q(1).getByRole('textbox').fill('12');
    await q(2).getByLabel('Make it longer with unrelated words').check();
    await q(3).getByRole('textbox').fill('a password manager');
    await page.getByRole('button', { name: 'Check answers' }).click();
    await expect(page.locator('#qzsum')).toContainText('3 of 3 marked answers correct.');
    await expect(q(2).getByLabel('Make it longer with unrelated words')).toBeChecked();
    await fits();
    await page.getByRole('button', { name: 'Back to the activity list' }).click();
    await page.locator('#app .card', { hasText: 'Read the chart' }).click();
    await expect(page.getByRole('table', { name: /Reported phishing emails/ })).toBeVisible();
    expect((await page.getByRole('table').boundingBox()).width).toBeGreaterThan(250);
    expect((await page.locator('.qz-bar').last().boundingBox()).width).toBeGreaterThan(20);
    await q(1).getByLabel('Apr').check();
    await q(2).getByRole('textbox').fill('12');
    await page.getByRole('button', { name: 'Check answers' }).click();
    await expect(page.locator('#qzsum')).toContainText('2 of 2 marked answers correct.');
    await fits();
    expect(errors).toEqual([]);
  });

  test('label and spreadsheet activities: the picture loads, the template downloads', async ({ page }) => {
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.setViewportSize({ width: 360, height: 740 });
    await open(page); await save(page);
    await page.getByRole('button', { name: /^Open / }).click();
    await page.locator('#app .card', { hasText: 'Label the address bar' }).click();
    const img = page.locator('.qz-pic img');
    await expect.poll(() => img.evaluate((e) => e.naturalWidth)).toBeGreaterThan(0);
    const box = await img.boundingBox(), mark = await page.locator('.qz-mark').nth(1).boundingBox();
    expect(Math.abs(mark.x + mark.width / 2 - (box.x + box.width * 0.45))).toBeLessThan(2);
    for (const [n, name] of [[1, 'Padlock'], [2, 'Web address'], [3, 'Menu']]) await page.getByLabel(`Name for Part ${n}`, { exact: true }).selectOption({ label: name });
    await page.getByRole('button', { name: 'Check answers' }).click();
    await expect(page.locator('#qzsum')).toContainText('3 of 3 marked answers correct.');
    await page.getByRole('button', { name: 'Back to the activity list' }).click();
    await page.locator('#app .card', { hasText: 'Risk sheet' }).click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: /Download the template/ }).click()]);
    expect(download.suggestedFilename()).toBe('risk-template.csv');
    await page.getByRole('textbox', { name: /^Question 1/ }).fill('25000');
    await page.getByRole('button', { name: 'Check answers' }).click();
    await expect(page.locator('#qzsum')).toContainText('1 of 2 marked answers correct.');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    expect(errors).toEqual([]);
  });

  test('flowchart: fill the empty boxes on a narrow phone, then try again', async ({ page }) => {
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width: 360, height: 740 });
    await open(page); await save(page);
    await page.getByRole('button', { name: /^Open / }).click();
    await page.locator('#app .card', { hasText: 'Complete the reporting flow' }).click();
    await expect(page.locator('.qz-flow li')).toHaveCount(5);
    await expect(page.locator('.qz-flow')).not.toContainText('Report it');
    await page.getByLabel('Words for Empty box 3', { exact: true }).selectOption({ label: 'Report it' });
    await page.getByLabel('Words for Empty box 4', { exact: true }).selectOption({ label: 'Forward to everyone' });
    await page.getByRole('button', { name: 'Check answers' }).click();
    await expect(page.locator('#qzsum')).toContainText('1 of 2 marked answers correct.');
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByLabel('Words for Empty box 3', { exact: true })).toHaveValue('');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    expect(errors).toEqual([]);
  });

  test('other types show their text version, and Back returns step by step', async ({ page }) => {
    await open(page); await save(page);
    await page.getByRole('button', { name: /^Open / }).click();
    await expect(page.locator('#app .card')).toHaveCount(18);
    await expect(page.locator('#app .card', { hasText: 'Simulation (practice)' })).toContainText('Set the lockout');
    await expect(page.locator('#app .card', { hasText: 'Text version only' })).toHaveCount(0); // every golden activity has a screen now
    await page.evaluate(() => { V.pkv.acts[0].data = null; render(); });
    await page.locator('#app .card', { hasText: 'Text version only' }).first().click();
    await expect(page.locator('.act-fallback')).toContainText('cannot be shown here yet');
    await page.getByRole('button', { name: 'Back to the activity list' }).click();
    await page.getByRole('button', { name: 'Back to packages' }).click();
    await expect(page.getByRole('heading', { name: 'Course packages' })).toBeFocused();
  });

  test('each choice sits on one line with its button, and the whole line is a 44px target', async ({ page }) => {
    await openQuiz(page);
    const row = await q(page, 1).locator('label').first().boundingBox();
    const radio = await q(page, 1).getByLabel('Policy').boundingBox();
    expect(row.height).toBeGreaterThanOrEqual(44);
    expect(row.height).toBeLessThan(60);
    expect(radio.y).toBeGreaterThan(row.y);
  });

  test('the quiz fits a narrow phone', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await openQuiz(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  });
});

test.describe('read-and-do activities (PKG-07a)', () => {
  test('task, template, media and reflection open with their content and no marking button', async ({ page }) => {
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await open(page);
    await save(page);
    await page.getByRole('button', { name: /^Open / }).click();
    const app = page.locator('#app');
    for (const [name, text] of [['Write a short incident report', 'How to judge your work'], ['Incident checklist template', 'Ticks are not saved.'], ['Video: how phishing works', 'Open on example.org'], ['My safe habits', 'Which safe habit']]) {
      await page.getByRole('button', { name: new RegExp(name) }).click();
      await expect(app).toContainText(text);
      await expect(app).not.toContainText('cannot be shown here yet');
      await expect(page.getByRole('button', { name: 'Check answers' })).toHaveCount(0);
      await page.setViewportSize({ width: 320, height: 700 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), name).toBeLessThanOrEqual(0);
      await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' });
      const bad = await page.evaluate(async () => (await window.axe.run('#app')).violations.map((v) => v.id));
      expect(bad, name).toEqual([]);
      if (name.startsWith('Incident')) {
        const box = page.getByRole('checkbox', { name: 'Stop and do not click' });
        await box.focus(); await page.keyboard.press('Space'); await expect(box).toBeChecked();
        const dl = page.waitForEvent('download');
        await page.getByRole('link', { name: /Download the template/ }).click();
        expect((await dl).suggestedFilename()).toBe('incident-checklist.md');
      }
      await page.getByRole('button', { name: 'Back to the activity list' }).click();
    }
    expect(errors).toEqual([]);
  });
});

test.describe('games (PKG-07b)', () => {
  test('basket, memory and tap games can be answered and checked, on a narrow screen too', async ({ page }) => {
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await open(page);
    await save(page);
    await page.getByRole('button', { name: /^Open / }).click();
    const app = page.locator('#app');
    await page.setViewportSize({ width: 320, height: 700 });
    await expect(app.locator('button.card').first()).toBeVisible();
    let played = 0;
    const ids = await app.locator('button.card b').allInnerTexts();
    for (const name of ids) {
      await app.locator('button.card', { hasText: name }).click();
      const kind = await app.locator('.act-frame').getAttribute('data-type');
      if (kind === 'game') {
        played++;
        for (const s of await app.locator('fieldset select').all()) await s.selectOption({ index: 1 });
        for (const f of await app.locator('fieldset').all()) if (await f.getByRole('radio').count()) await f.getByRole('radio').first().check();
        await page.getByRole('button', { name: 'Check answers' }).click();
        await expect(page.locator('#qzsum')).toContainText('marked answers correct');
        await expect(app).not.toContainText('Not answered');
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), name).toBeLessThanOrEqual(0);
        await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' });
        expect(await page.evaluate(async () => (await window.axe.run('#app')).violations.map((v) => v.id)), name).toEqual([]);
      }
      await page.getByRole('button', { name: 'Back to the activity list' }).click();
    }
    expect(played).toBe(3);
    expect(errors).toEqual([]);
  });
});

// PKG-07e
test.describe('Python exercise', () => {
  test('can be read, shows no answer, offers no way to run it, and passes axe at 320 px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await open(page); await save(page);
    await page.getByRole('button', { name: /^Open / }).click();
    await page.locator('[data-a="pkact"]', { hasText: 'Write the loss function' }).click();
    const app = page.locator('#app');
    await expect(app.locator('pre')).toHaveText('def ale(sle, aro):\n    pass\n', { useInnerText: true });
    await expect(app).toContainText('25000 and 2');
    await expect(app).not.toContainText('sle * aro');
    await expect(app.locator('[data-a="pkcheck"], [data-a="pksim"], textarea, iframe')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' });
    expect(await page.evaluate(async () => (await window.axe.run('#app')).violations.map((v) => v.id))).toEqual([]);
  });
});

// PKG-08
test.describe('resources of a saved package', () => {
  test('lists them with safe links, returns to the list, fits 320 px and passes axe', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await open(page); await save(page);
    await page.getByRole('button', { name: /^Open / }).click();
    const card = page.locator('#app [data-a="pkres"]');
    await expect(card).toContainText('(3)');
    await card.click();
    await expect(page.getByRole('heading', { name: /: resources$/ })).toBeFocused();
    await expect(page.locator('#app .res')).toHaveCount(3);
    const link = page.getByRole('link', { name: /How phishing works/ });
    await expect(link).toHaveAttribute('href', 'https://example.org/phishing-video');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' });
    expect(await page.evaluate(async () => (await window.axe.run('#app')).violations.map((v) => v.id))).toEqual([]);
    await page.getByRole('button', { name: 'Back to the activity list' }).click();
    await expect(card).toBeVisible();
    await page.getByRole('button', { name: 'Back to packages' }).click();
    await expect(page.getByRole('heading', { name: 'Course packages' })).toBeFocused();
  });
});
