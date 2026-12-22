import { test, expect } from '@playwright/test';
import fs from 'node:fs';

// T1.12a: the course keeps its Markdown source; "Course file (.md)" downloads it unchanged; a backup carries it.
// NOTE: written in a sandbox without a browser. The same logic is covered by unit tests (test/unit/source-retention.test.js);
// this file has NOT been run in Chromium or WebKit yet. Run `npm run test:e2e` before merging.

const SAMPLE = 'examples/sample-course.md';

async function boot(page) {
  await page.goto('http://localhost:8080/');
  await page.waitForSelector('#app');
  await expect(page.locator('#app')).toContainText('library is empty');
}
async function importSample(page) {
  await page.click('[data-a="nav"][data-id="imp"]');
  await page.locator('#file').setInputFiles(SAMPLE);
  await expect(page.locator('#app')).toContainText('Check result for sample-course.md');
  await page.click('[data-a="commit"]');
  await expect(page.locator('[data-a="open"]')).toHaveCount(1);
}

test.describe('Course source (T1.12a)', () => {
  test('an imported course offers its own file, byte for byte', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await boot(page);
    await importSample(page);
    await page.click('[data-a="open"]');
    const btn = page.locator('[data-a="mdx"]');
    await expect(btn).toHaveText('Course file (.md)');
    const [dl] = await Promise.all([page.waitForEvent('download'), btn.click()]);
    expect(dl.suggestedFilename()).toMatch(/\.md$/);
    expect(fs.readFileSync(await dl.path(), 'utf8')).toBe(fs.readFileSync(SAMPLE, 'utf8'));
    expect(errors).toEqual([]);
  });

  test('a full backup carries the source and the parser version', async ({ page }) => {
    await boot(page);
    await importSample(page);
    await page.click('[data-a="nav"][data-id="bk"]');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-a="bkmake"]')]);
    const j = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
    expect(j.state.courses[0].src).toBe(fs.readFileSync(SAMPLE, 'utf8'));
    expect(j.state.courses[0].pv).toBe(1);
  });

  test('a course stored without a source has no source button', async ({ page }) => {
    await boot(page);
    await importSample(page);
    // simulate a course imported before T1.12a: remove src from the stored state, then reload
    await page.evaluate(async () => {
      await new Promise((res, rej) => {
        const q = indexedDB.open('olib', 1);
        q.onsuccess = () => {
          const tx = q.result.transaction('kv', 'readwrite'), st = tx.objectStore('kv'), g = st.get('s');
          g.onsuccess = () => { const s = g.result; delete s.courses[0].src; delete s.courses[0].pv; st.put(s, 's'); };
          tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
        };
        q.onerror = () => rej(q.error);
      });
    });
    await page.reload();
    await page.waitForSelector('#app');
    await page.click('[data-a="open"]');
    await expect(page.locator('[data-a="doc"]')).toHaveCount(1);
    await expect(page.locator('[data-a="mdx"]')).toHaveCount(0);
  });
});
