import { test, expect } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, extname, normalize } from 'node:path';

// RT-06: the real worker in a real browser, served with the headers of vercel.json (the worker script gets them too,
// which the shared test server and page.route cannot do).
const golden = 'test/fixtures/package/golden.olib.zip';
const vercel = JSON.parse(readFileSync('vercel.json', 'utf8'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
let server, base, worker; // worker: null serves the real file, false a 404, a string replaces it

test.beforeAll(async () => {
  server = createServer((req, res) => {
    let path = new URL(req.url, 'http://x').pathname;
    const headers = {};
    for (const rule of vercel.headers) if (rule.source === '/(.*)' || rule.source === path) for (const h of rule.headers) headers[h.key] = h.value;
    if (path === '/') path = '/index.html';
    const file = join(process.cwd(), normalize(path));
    let body = null;
    if (path === '/pk-worker.js' && worker !== null) body = worker === false ? null : worker;
    else if (existsSync(file)) body = readFileSync(file);
    res.writeHead(body === null ? 404 : 200, { ...headers, 'Content-Type': TYPES[extname(path)] || 'text/plain' });
    res.end(body === null ? '' : body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = 'http://localhost:' + server.address().port;
});
test.afterAll(() => new Promise((r) => { server.closeAllConnections(); server.close(r); }));

let problems;
test.beforeEach(async ({ page }) => {
  worker = null; problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text()); });
});

// count the checks that run on the page; the worker has its own copies, so these stay at 0 when it is used
const spy = (page) => page.evaluate(() => {
  window.__here = 0;
  for (const n of ['pkOpen', 'pkCopyRead']) { const f = window[n]; window[n] = (...a) => { window.__here++; return f(...a); }; }
});
const here = (page) => page.evaluate(() => window.__here);
const app = (page) => page.locator('#app');
const open = async (page) => { await page.goto(base + '/#packages'); await expect(app(page)).toContainText('No packages saved yet'); await spy(page); };
const pick = (page) => page.setInputFiles('#pkfile', golden);
const checked = (page) => expect(app(page)).toContainText('Signature: not checked');

test('checks a package and a saved copy in the worker, under the real security headers', async ({ page }) => {
  await open(page);
  await pick(page); await checked(page);
  expect(await here(page)).toBe(0);
  await page.getByRole('button', { name: 'Save to this device' }).click();
  await expect(app(page)).toContainText('Saved on this device.');
  const wait = page.waitForEvent('download');
  await page.getByRole('button', { name: /^Save a copy/ }).click();
  const path = await (await wait).path();
  await page.getByRole('button', { name: /^Remove / }).click();
  await page.getByRole('button', { name: 'Yes, remove it' }).click();
  await expect(app(page)).toContainText('No packages saved yet');
  await page.setInputFiles('#pkrest', path);
  await expect(app(page)).toContainText('Restored from the copy.');
  expect(await here(page)).toBe(0);
  expect(problems).toEqual([]);
});

for (const [name, serve] of [['is missing', false], ['is from another release', "self.postMessage({ready:'old'});"], ['does not parse', 'this is not javascript {']]) {
  test('the page checks the package itself when the worker file ' + name, async ({ page }) => {
    worker = serve;
    await page.addInitScript(() => { navigator.serviceWorker.register = () => new Promise(() => {}); }); // no saved copy of the worker file
    await open(page);
    await pick(page); await checked(page);
    expect(await here(page)).toBe(1);
  });
}

test('a worker that never answers is stopped, the page stays usable and nothing is stored', async ({ page }) => {
  await page.addInitScript(() => { navigator.serviceWorker.register = () => new Promise(() => {}); });
  const { build } = await import('../../tools/pk-worker.mjs');
  const { version } = build(readFileSync('index.html', 'utf8'));
  worker = `self.onmessage=()=>{for(;;){}};self.postMessage({ready:'${version}'});`;
  await open(page);
  await page.evaluate(() => { PKJ.runMs = 1500; });
  await pick(page);
  await expect(app(page)).toContainText('Working…');
  expect(await page.evaluate(() => 1 + 1)).toBe(2); // the page thread is free while the worker spins
  await expect(app(page)).toContainText('Checking took too long and was stopped.');
  expect(await here(page)).toBe(0);
  await expect(page.locator('#pkfile')).toBeEnabled();
  expect(await page.evaluate(async () => (await pkStore(indexedDB).list()).packages.length)).toBe(0);
});

test('works offline: the saved copy of the worker is used', async ({ page, context }) => {
  await page.goto(base + '/');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; if (!navigator.serviceWorker.controller) await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true })); });
  worker = false; // the server no longer has it, and then there is no network at all
  await context.setOffline(true);
  await page.goto(base + '/');
  await page.evaluate(() => { location.hash = 'packages'; });
  await expect(app(page)).toContainText('No packages saved yet');
  await spy(page);
  await pick(page); await checked(page);
  expect(await here(page)).toBe(0);
});
