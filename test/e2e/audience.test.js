import { test, expect } from '@playwright/test';

// PKG-10: larger controls and read-aloud for the youngest audiences. Speech is replaced by a recorder: no sound is tested.
const src = (audience, language = 'en') => `# T\n\n### Course metadata\n\n| Field | Value |\n|---|---|\n| language | ${language} |\n| audience | ${audience} |\n`;
const mock = (voices) => {
  const log = { spoken: [], cancelled: 0 }; window.__speech = log;
  window.SpeechSynthesisUtterance = function (t) { this.text = t; };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
    getVoices: () => voices, speak: (u) => { log.spoken.push({ text: u.text, voice: u.voice.name }); log.last = u; }, cancel: () => { log.cancelled++; }, addEventListener: () => {} } });
};
const LOCAL = [{ name: 'net', lang: 'en-US', localService: false }, { name: 'dev', lang: 'en-GB', localService: true }];
const open = async (page, audience, voices = LOCAL, language) => {
  await page.addInitScript(mock, voices);
  await page.goto('/');
  await expect(page.locator('#sq')).toBeVisible();
  await page.evaluate(async (s) => {
    S.courses.push({ id: 'c', title: 'T', cat: 'x', src: s, qs: [], owner: S.active, vis: 'public', secs: [{ id: 'p0', kind: 'page', title: 'First', md: 'The cat sat. It was happy.' }, { id: 'p1', kind: 'page', title: 'Second', md: 'Next page.' }] });
    await save(); V.n = 'course'; V.cid = 'c'; V.sid = 'p0'; V.tab = 'read'; render();
  }, src(audience, language));
};
const button = (page) => page.locator('[data-a="speak"]');
const spoken = (page) => page.evaluate(() => window.__speech.spoken);
const cancelled = (page) => page.evaluate(() => window.__speech.cancelled);
const height = (page) => page.locator('[data-a="nav"]').first().evaluate((e) => e.getBoundingClientRect().height);

test.describe('audience profile (PKG-10)', () => {
  test('young course: larger controls, reads the lesson with the device voice only, and stops', async ({ page }) => {
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await open(page, 'primary-lower');
    expect(await height(page)).toBeGreaterThanOrEqual(56);
    await expect(button(page)).toHaveText('🔊 Read aloud');
    await button(page).click();
    await expect(button(page)).toHaveAttribute('aria-pressed', 'true');
    const list = await spoken(page);
    expect(list.map((u) => u.text).join(' ')).toContain('The cat sat. It was happy.');
    expect(new Set(list.map((u) => u.voice))).toEqual(new Set(['dev']));
    await button(page).click();
    await expect(button(page)).toHaveAttribute('aria-pressed', 'false');
    expect(await cancelled(page)).toBe(1);
    expect(errors).toEqual([]);
  });

  test('stops when the learner moves on, and resets when the reading ends', async ({ page }) => {
    await open(page, 'early-childhood');
    await button(page).click();
    await page.evaluate(() => window.__speech.last.onend());
    await expect(button(page)).toHaveAttribute('aria-pressed', 'false');
    await button(page).click();
    await page.evaluate(() => { V.sid = 'p1'; render(); });
    expect(await cancelled(page)).toBe(1);
    await expect(button(page)).toHaveAttribute('aria-pressed', 'false');
    await page.evaluate(() => { V.n = 'lib'; render(); });
    await expect(page.locator('html')).not.toHaveClass(/young/);
  });

  test('other audiences are unchanged', async ({ page }) => {
    await open(page, 'tertiary-adult');
    await expect(page.locator('#mdc')).toBeVisible();
    await expect(button(page)).toHaveCount(0);
    expect(await height(page)).toBeLessThan(56);
  });

  test('no on-device voice for the language: says so and speaks nothing', async ({ page }) => {
    await open(page, 'primary-lower', LOCAL, 'ur');
    await button(page).click();
    await expect(page.locator('#speakmsg')).toContainText('no built-in voice');
    expect(await spoken(page)).toEqual([]);
  });

  test('a network voice alone is not used', async ({ page }) => {
    await open(page, 'primary-lower', [LOCAL[0]]);
    await button(page).click();
    await expect(page.locator('#speakmsg')).toContainText('no built-in voice');
    expect(await spoken(page)).toEqual([]);
  });
});
