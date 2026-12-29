// T1.13c: in a real browser, deploying tools/sw-kill.js as sw.js removes the worker and keeps the courses.
import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.md': 'text/markdown' };

test('the kill switch removes the saved app and the worker, keeps courses, and does not loop', async ({ page }) => {
  let killed = false;
  // our own server, so the test can "deploy" a different sw.js at the same address
  const server = createServer(async (req, res) => {
    let path = new URL(req.url, 'http://x').pathname;
    if (path === '/') path = '/index.html';
    if (path === '/sw.js' && killed) path = '/tools/sw-kill.js';
    try {
      const body = await readFile(join(root, normalize(path)));
      res.writeHead(200, { 'Content-Type': TYPES[extname(path)] || 'application/octet-stream', 'Cache-Control': 'max-age=0, must-revalidate' });
      res.end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const state = () => page.evaluate(async () => ({
    workers: (await navigator.serviceWorker.getRegistrations()).length,
    saved: (await caches.keys()).filter(k => k.startsWith('olib-shell-')).length,
    other: await caches.has('x-other'),
  }));
  try {
    await page.goto(`http://localhost:${server.address().port}/`);
    await page.getByRole('button', { name: 'Try the sample course' }).click();
    await expect(page.locator('button.card')).toHaveCount(1);
    await page.evaluate(async () => { await navigator.serviceWorker.ready; await caches.open('x-other'); });
    await expect.poll(state).toEqual({ workers: 1, saved: 1, other: true });

    killed = true;
    let loads = 0;
    page.on('load', () => loads++);
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    await expect.poll(state).toEqual({ workers: 0, saved: 0, other: true });
    await page.waitForTimeout(1000);
    expect(loads).toBe(0);

    await page.reload();
    await expect(page.locator('button.card')).toHaveCount(1);
    await expect.poll(state).toEqual({ workers: 0, saved: 0, other: true });
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
