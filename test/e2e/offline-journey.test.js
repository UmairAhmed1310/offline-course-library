import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

// BASE-05 (T0.6): a learner studies with no network, on the real page and the real service worker.
// Each test runs its own small server so the network can really be taken away (the server is stopped, and the
// browser context is set offline as well). The server sends the headers of vercel.json, so this also runs the
// offline journey under the Content-Security-Policy.
// Not covered: the Vercel deployment itself, installed-app launch, a full browser restart, real phones,
// and WebKit/Safari: these tests are skipped there because they have never been run on it.

// Serve whatever sw.js lists as the saved app, so a file added to that list is served here too.
const SHELL = [...readFileSync('sw.js', 'utf8').match(/const SHELL = \[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)]
  .map(m => m[1].replace(/^\.?\//, '/')).map(p => p.startsWith('/') ? p : '/' + p);
const KIND = { html: 'text/html; charset=utf-8', js: 'text/javascript', webmanifest: 'application/manifest+json', svg: 'image/svg+xml', png: 'image/png' };
const TYPES = Object.fromEntries([...SHELL, '/index.html', '/sw.js'].filter(p => p !== '/')
  .map(p => [p, KIND[p.split('.').pop()] || 'application/octet-stream']));
const vercel = JSON.parse(readFileSync('vercel.json', 'utf8'));
const headersFor = path => Object.fromEntries(vercel.headers
  .filter(r => r.source === '/(.*)' || r.source === path)
  .flatMap(r => r.headers.map(h => [h.key, h.value])));

async function startServer() {
  const state = { mode: 'ok' }; // 'ok' | '503' | 'slow'
  const server = createServer((req, res) => {
    const raw = new URL(req.url, 'http://x').pathname;
    const path = raw === '/' ? '/index.html' : raw;
    const send = () => {
      if (state.mode === '503') { res.writeHead(503, { 'Content-Type': 'text/html' }); res.end('<p>server broken</p>'); return; }
      if (!TYPES[path]) { res.writeHead(404); res.end('no'); return; }
      res.writeHead(200, { ...headersFor(raw), 'Content-Type': TYPES[path], 'Cache-Control': 'no-cache' });
      res.end(readFileSync('.' + path));
    };
    if (state.mode === 'slow') setTimeout(send, 20000).unref(); else send();
  });
  await new Promise(r => server.listen(0, 'localhost', r));
  const url = 'http://localhost:' + server.address().port + '/';
  const stop = () => new Promise(r => { server.closeAllConnections(); server.close(() => r()); });
  return { url, state, stop };
}

test.skip(({ browserName }) => browserName !== 'chromium', 'not yet run on this engine');

let app, problems;
test.beforeEach(async ({ context }) => {
  app = await startServer();
  problems = [];
  const watch = p => {
    p.on('pageerror', e => problems.push('page error: ' + e.message));
    p.on('console', m => { if (/Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text()); });
  };
  context.on('page', watch);
  context.pages().forEach(watch);
});
test.afterEach(async () => {
  await app.stop();
  expect(problems).toEqual([]);
});

const $ = (page, a, id) => page.locator(`[data-a="${a}"]` + (id === undefined ? '' : `[data-id="${id}"]`));

// First visit, online: wait until the worker controls the page and has saved the app.
async function firstVisit(page) {
  page.on('pageerror', e => problems.push('page error: ' + e.message));
  await page.goto(app.url);
  await expect(page.locator('#app')).toContainText('library is empty');
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller)
      await new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }));
  });
}
async function cutNetwork(page, context) {
  await app.stop();
  await context.setOffline(true);
  // Proof that the network is gone: a request the worker does not handle must fail.
  expect(await page.evaluate(() => fetch('/not-saved.txt').then(() => 'reached', () => 'failed'))).toBe('failed');
}
async function importSample(page) {
  await $(page, 'nav', 'imp').click();
  await page.locator('#file').setInputFiles('examples/sample-course.md');
  await expect(page.locator('#app')).toContainText('2 modules, 5 questions');
  await $(page, 'commit').click();
  await expect($(page, 'open')).toHaveCount(1);
}
async function passModule1(page) {
  await page.locator('nav .nav', { hasText: 'Module 1' }).click();
  await expect(page.locator('#mdc')).toContainText('bit is one binary digit');
  await expect(page.locator('nav .nav', { hasText: 'Module 2' })).toHaveClass(/lk/);
  await $(page, 'recap').click();
  await page.check('input[name="q1"][value="B"]');
  await page.check('input[name="q2"][value="A"]');
  await page.check('input[name="q2"][value="B"]');
  await page.fill('input[name="q3"]', '32');
  await $(page, 'submit').click();
  await expect(page.locator('#app')).toContainText('Passed with 100%');
}
async function download(page, click) {
  const [dl] = await Promise.all([page.waitForEvent('download'), click()]);
  return readFileSync(await dl.path(), 'utf8');
}

test('the app reopens with no network and a learner can import, study and keep progress', async ({ page, context }) => {
  await firstVisit(page);
  await cutNetwork(page, context);

  const offlinePage = await page.reload();
  expect(offlinePage.fromServiceWorker()).toBe(true);
  expect(offlinePage.headers()['content-security-policy']).toContain("default-src 'none'"); // the policy applies offline too
  await expect(page.locator('#app')).toContainText('library is empty');
  await importSample(page);
  await $(page, 'open').click();
  await passModule1(page);
  await $(page, 'sec').filter({ hasText: 'Next module' }).click();
  await expect(page.locator('#mdc')).toContainText('Colour models');

  // Progress survives a reload with the network still gone: module 2 stays unlocked.
  await page.reload();
  await $(page, 'resume').click();
  await expect(page.locator('#mdc')).toContainText('Colour models');
  await expect(page.locator('nav .nav', { hasText: 'Module 2' })).not.toHaveClass(/lk/);

  // A new tab (the app "opened again") reads the same data.
  await page.close();
  const again = await context.newPage();
  await again.goto(app.url);
  await expect($(again, 'open')).toContainText('Bits, Bytes and Colour');
  await $(again, 'resume').click();
  await expect(again.locator('#mdc')).toContainText('Colour models');
});

test('diagnostic, flashcards and practice test work with no network', async ({ page, context }) => {
  await firstVisit(page);
  await importSample(page);
  await cutNetwork(page, context);
  await page.reload();
  await $(page, 'open').click();

  await $(page, 'tab', 'diag').click();
  await $(page, 'dstart').click();
  await page.check('input[name="dgD1"][value="B"]');
  await page.check('input[name="dgD2"][value="A"]');
  await page.check('input[name="dgD3"][value="A"]');
  await $(page, 'dsub').click();
  await expect(page.locator('#app')).toContainText('Diagnostic:');

  await page.reload(); // back to the library from the result screen, still with no network
  await $(page, 'open').click();
  await page.locator('nav .nav', { hasText: 'Module 1' }).click();
  await $(page, 'tab', 'rev').click();
  await $(page, 'fcs').filter({ hasText: 'Study' }).first().click();
  await expect(page.locator('#app')).toContainText('How many bits are in a byte');
  await $(page, 'fcshow').click();
  await $(page, 'fcr', 'got').click();

  await page.reload();
  await $(page, 'open').click();
  await $(page, 'tab', 'test').click();
  await $(page, 'start', '-1').click();
  await expect(page.locator('#app fieldset')).toHaveCount(5);
});

test('a full backup made with no network holds the progress and passes the restore check', async ({ page, context }) => {
  await firstVisit(page);
  await importSample(page);
  await $(page, 'open').click();
  await cutNetwork(page, context);
  await passModule1(page);

  await $(page, 'nav', 'bk').click();
  const text = await download(page, () => $(page, 'bkmake').click());
  const backup = JSON.parse(text);
  expect(backup.format).toBe('olib-backup');
  expect(backup.state.courses).toHaveLength(1);
  // The recap passed offline (score 100 on module 1) is in the file.
  expect(JSON.stringify(backup.state)).toMatch(/"m1":\{[^}]*"(best|score|pct)":100/);

  await page.locator('#bkfile').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(text) });
  await expect(page.locator('#app')).toContainText('A full backup');
  await $(page, 'commit').click();
  await expect(page.locator('#app')).toContainText('Restore finished');
});

for (const mode of ['503', 'slow']) {
  test(`with a ${mode === '503' ? 'server that answers 503' : 'very slow server'} the saved app and data are used`, async ({ page }) => {
    await firstVisit(page);
    await importSample(page);
    app.state.mode = mode;
    const started = Date.now();
    await page.reload();
    await expect($(page, 'open')).toContainText('Bits, Bytes and Colour');
    expect(Date.now() - started).toBeLessThan(15000); // the slow server only answers after 20 s
  });
}
