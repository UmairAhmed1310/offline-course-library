import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

// A text file with a zero byte must be refused. The check for it once sat in a branch that could never run.
const zip = Array.from(readFileSync('test/fixtures/package/golden.olib.zip'));

test('a text file with a zero byte is refused', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#app')).not.toBeEmpty();
  const codes = await page.evaluate(async bytes => {
    const opened = await pkOpen(new Uint8Array(bytes), pkSha);
    const e = opened.entries.find(x => x.path === 'assets/risk-template.csv');
    e.data = e.data.slice();
    e.data[e.data.length - 1] = 0; // same length, so the only new fault is the zero byte
    return pkValidate(opened.entries).errors.map(x => x.code);
  }, zip);
  expect(codes).toContain('ASSET_TEXT');
});
