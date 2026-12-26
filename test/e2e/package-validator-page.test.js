import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

// PKG-03f: the validator as the page itself runs it (not the CORE block alone, and not the worker).
const zip = [...readFileSync('test/fixtures/package/golden.olib.zip')];

test('the page rejects a broken activity file', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async (bytes) => {
    const opened = await pkOpen(new Uint8Array(bytes), pkSha);
    const before = pkValidate(opened.entries).ok;
    const e = opened.entries.find((x) => x.path === 'activities/act-quiz-layers.json');
    // same byte length, so the only thing wrong is the accessibility field
    e.data = new TextEncoder().encode(new TextDecoder().decode(e.data).replace(/"keyboard_ok":(\s*)true/, '"keyboard_ok":$11234'));
    const after = pkValidate(opened.entries);
    return { before, ok: after.ok, codes: after.errors.map((x) => x.code) };
  }, zip);
  expect(result).toEqual({ before: true, ok: false, codes: ['ACT_A11Y'] });
});
