// RT-09: startup budgets on a processor slowed 4 times and a slow connection (Chromium only). docs/BUDGETS.md.
import { test, expect } from '@playwright/test';
import { seedOld, readStored } from './helpers/storage.js';
import { reveal } from './header.js';

test.use({ viewport: { width: 360, height: 740 } });
const LIMIT = { pageBytes: 130_000, firstMs: 5000, repeatMs: 3000, largeMs: 8000, heapMB: 25 };

test('startup, download size and memory stay within budget', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'uses the Chromium protocol');
  test.setTimeout(90_000);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Performance.enable');
  let bytes = 0;
  cdp.on('Network.loadingFinished', e => { bytes += e.encodedDataLength; });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const network = slow => cdp.send('Network.emulateNetworkConditions',
    { offline: false, latency: slow ? 150 : 0, downloadThroughput: slow ? 200_000 : -1, uploadThroughput: slow ? 90_000 : -1 });
  const start = async go => { const t = Date.now(); await go(); await page.waitForSelector('#sq'); return Date.now() - t; };

  await network(true);
  expect(await start(() => page.goto('/')), 'first visit').toBeLessThan(LIMIT.firstMs);
  expect(bytes, 'bytes received for the first view').toBeGreaterThan(10_000);
  expect(bytes, 'bytes received for the first view').toBeLessThan(LIMIT.pageBytes);
  await page.evaluate(() => navigator.serviceWorker.ready);
  expect(await start(() => page.reload()), 'repeat visit').toBeLessThan(LIMIT.repeatMs);
  await network(false);

  await reveal(page, 'imp'); await page.locator('[data-a="nav"][data-id="imp"]').click();
  await page.locator('#file').setInputFiles('examples/sample-course.md');
  await page.locator('[data-a="commit"]').click();
  await expect(page.locator('[data-a="open"]').first()).toBeVisible();
  // 500 synthetic copies of the sample course, written once the app has saved its own.
  // Since T1.12b-3 they go in through the old database: the first reload moves them, the next one is measured.
  await expect.poll(async () => (await readStored(page))?.courses.length || 0).toBeGreaterThan(0);
  const saved = await readStored(page);
  saved.courses = Array.from({ length: 500 }, (_, i) => ({ ...saved.courses[0], id: 'c' + i, title: 'Course ' + i }));
  await seedOld(page, saved);
  await page.reload();
  await expect.poll(async () => (await readStored(page))?.courses.length || 0, { timeout: 30_000 }).toBe(500);
  expect(await start(() => page.reload()), '500 courses').toBeLessThan(LIMIT.largeMs);
  await cdp.send('HeapProfiler.collectGarbage');
  const used = (await cdp.send('Performance.getMetrics')).metrics.find(m => m.name === 'JSHeapUsedSize').value;
  expect(used / 1e6, 'script memory, MB').toBeLessThan(LIMIT.heapMB);
});
