import { test, expect, chromium, devices } from '@playwright/test';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, extname, normalize } from 'node:path';
import { headersFor } from '../helpers/vercel-headers.js';

// PKG-07d: simulations in the sandbox frame (ADR-0006), served by a small server that sends the headers of vercel.json.
// Not covered: Vercel itself, Firefox, Safari, real phones, screen readers.
const golden = 'test/fixtures/package/golden.olib.zip';
const PAGE = readdirSync('.').find((n) => /^sandbox-.*\.html$/.test(n)).replace(/\.html$/, '');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.md': 'text/markdown' };

let base, server, port = 0, missing = false, seen = [], problems = [];
let far, farServer, farSeen = [];
async function start() {
  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    seen.push(url.pathname + url.search);
    let path = url.pathname === '/' ? '/index.html' : url.pathname;
    if (path === '/' + PAGE) path += '.html';
    const file = join(process.cwd(), normalize(path));
    const ok = existsSync(file) && !(missing && url.pathname === '/' + PAGE);
    res.writeHead(ok ? 200 : 404, { ...(ok ? headersFor(url.pathname) : {}), 'content-type': TYPES[extname(path)] || 'text/plain' });
    res.end(ok ? readFileSync(file) : 'no');
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  port = server.address().port;
  base = 'http://localhost:' + port;
}
const stop = () => new Promise((r) => { if (!server.listening) return r(); server.closeAllConnections(); server.close(r); });

test.beforeEach(async ({ page }) => {
  missing = false; seen = []; problems = []; port = 0; farSeen = [];
  // Recorded: requests and any bytes sent. NOT recorded: a bare connection, which Chromium opens ahead of a
  // navigation before the policy refuses it (see ADR-0006, "Risks that remain").
  farServer = createServer((req, res) => { farSeen.push(req.url); res.end('far'); });
  farServer.on('connection', (socket) => socket.on('data', () => farSeen.push('bytes')));
  await new Promise((r) => farServer.listen(0, '127.0.0.1', r));
  far = 'http://127.0.0.1:' + farServer.address().port;
  await start();
  page.on('pageerror', (e) => problems.push(e.message));
  await page.addInitScript(() => { if (window === window.top) document.addEventListener('securitypolicyviolation', (e) => (window.__csp = window.__csp || []).push(e.violatedDirective + ' ' + e.blockedURI)); });
});
test.afterEach(async () => { await stop(); farServer.closeAllConnections(); farServer.close(); });

const app = (page) => page.locator('#app');
const frames = (page) => page.locator('#simbox iframe');
const inside = (page) => page.frameLocator('#simbox iframe');
const msg = (page) => page.locator('#simmsg');
async function savePackage(page) {
  await page.goto(base + '/#packages');
  await expect(app(page)).toContainText('No packages saved yet');
  await page.setInputFiles('#pkfile', golden);
  await page.getByRole('button', { name: 'Save to this device' }).click();
  await expect(app(page)).toContainText('Saved on this device.');
}
async function openSim(page) {
  await page.getByRole('button', { name: /^Open / }).click();
  await page.locator('[data-a="pkact"]', { hasText: 'Set the lockout' }).click();
  await expect(page.getByRole('button', { name: 'Start the simulation' })).toBeVisible();
}
const start_ = (page) => page.getByRole('button', { name: 'Start the simulation' }).click();
async function setByPointer(page, act) {
  const slider = inside(page).locator('#n');
  await expect(slider).toBeVisible();
  await page.waitForTimeout(400); // a new frame takes a moment before the browser sends it pointer events
  const box = await slider.boundingBox();
  await act(slider, { x: box.width * 0.24, y: box.height / 2 });
  await expect(inside(page).locator('#o')).toHaveText('3');
  await expect(msg(page)).toContainText('goal reached');
}
// put another page text in place of the golden one, as a different package would
const replaceSim = (page, html) => page.evaluate((h) => { V.pkv.acts[V.pkv.i].pkSim = h; }, html);
const clean = async (page) => { expect(await page.evaluate(() => window.__csp || [])).toEqual([]); expect(problems).toEqual([]); };

test('the golden simulation runs by keyboard, in a frame that only has allow-scripts, and leaving removes it', async ({ page }) => {
  await savePackage(page); await openSim(page);
  await expect(frames(page)).toHaveCount(0); // nothing runs before the learner starts it
  await start_(page);
  await expect(frames(page)).toHaveAttribute('sandbox', 'allow-scripts');
  await expect(inside(page).getByRole('heading', { name: 'Account lockout' })).toBeVisible();
  await expect(inside(page).locator('#o')).toHaveText('5'); // the start value sent by the app
  await inside(page).locator('#n').focus();
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
  await expect(msg(page)).toHaveText('The simulation reports: goal reached (1 of 1). Practice only, not saved.');
  await page.waitForTimeout(500);
  await expect(frames(page)).toHaveCount(1); // writing the page into the frame is not taken for leaving it
  await page.getByRole('button', { name: 'Back to the activity list' }).click();
  await expect(page.locator('iframe')).toHaveCount(0);
  await page.locator('[data-a="pkact"]', { hasText: 'Set the lockout' }).click();
  await start_(page); // leaving also forgot the old frame, so a new one can be started
  await expect(inside(page).getByRole('heading', { name: 'Account lockout' })).toBeVisible();
  await clean(page);
});

test('it also works by pointer, can be stopped and started again', async ({ page, isMobile }) => {
  test.skip(isMobile, 'touch has its own test below');
  await savePackage(page); await openSim(page);
  await start_(page);
  await setByPointer(page, (slider, at) => slider.click({ position: at }));
  await page.getByRole('button', { name: 'Stop the simulation' }).click();
  await expect(frames(page)).toHaveCount(0);
  await expect(msg(page)).toHaveText('Stopped.');
  await start_(page);
  await expect(inside(page).locator('#o')).toHaveText('5');
  await clean(page);
});

// Touch on an emulated phone. The headless browser misplaces emulated touches inside a frame that runs in its own
// process, so this one test keeps the frame in the page's process. That changes where it runs, not what it may do
// (the other tests cover that). A real phone is still needed to confirm touch.
test('it works by touch on an emulated phone', async ({}, info) => {
  test.skip(info.project.name !== 'mobile-chrome', 'emulated phone in Chromium only');
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--disable-features=IsolateSandboxedIframes'] });
  try {
    const page = await (await browser.newContext({ ...devices['Pixel 5'] })).newPage();
    await savePackage(page); await openSim(page);
    await page.getByRole('button', { name: 'Start the simulation' }).tap();
    await setByPointer(page, (slider, at) => slider.tap({ position: at }));
    await page.getByRole('button', { name: 'Stop the simulation' }).tap();
    await expect(frames(page)).toHaveCount(0);
  } finally { await browser.close(); }
});

const PROBE = `<!doctype html><body><pre id="out"></pre><script>(async () => {
const r = {};
const t = async (n, f) => { try { r[n] = 'allowed ' + (await f()); } catch (e) { r[n] = 'blocked'; } };
await t('parent', () => parent.document.body.textContent.length);
await t('storage', () => localStorage.length);
await t('idb', () => new Promise((ok, no) => { const q = indexedDB.open('x'); q.onsuccess = () => ok(''); q.onerror = () => no(); }));
await t('cookie', () => document.cookie);
await t('fetchSame', () => fetch('BASE/probe-fetch').then(() => ''));
await t('fetchFar', () => fetch('FAR/x').then(() => ''));
await t('image', () => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(''); i.onerror = () => no(); i.src = 'BASE/icon.svg?probe'; }));
await t('script', () => new Promise((ok, no) => { const s = document.createElement('script'); s.onload = () => ok(''); s.onerror = () => no(); s.src = 'BASE/pk-worker.js?probe'; document.body.append(s); }));
await t('popup', () => { const w = window.open('BASE/?popup'); if (!w) throw 0; return ''; });
await t('worker', () => new Promise((ok, no) => {
  const code = "(async()=>{const r=[];try{await fetch('BASE/probe-worker');r.push('fetch')}catch(e){}try{await new Promise((a,b)=>{const q=indexedDB.open('x');q.onsuccess=a;q.onerror=b});r.push('idb')}catch(e){}postMessage('ran '+r.join())})()";
  const w = new Worker(URL.createObjectURL(new Blob([code]))); w.onmessage = (e) => { w.terminate(); ok(e.data); }; w.onerror = () => no(); }));
r.origin = location.origin === 'null' || self.origin === 'null' ? 'null' : self.origin;
document.getElementById('out').textContent = JSON.stringify(r);
})()<\/script>`;

test('a hostile page in the frame cannot reach the app, its data or the network', async ({ page }) => {
  await savePackage(page); await openSim(page);
  await replaceSim(page, PROBE.replaceAll('BASE', base).replaceAll('FAR', far));
  seen = [];
  await start_(page);
  await expect(inside(page).locator('#out')).not.toBeEmpty();
  const r = JSON.parse(await inside(page).locator('#out').textContent());
  for (const k of ['parent', 'storage', 'idb', 'cookie', 'fetchSame', 'fetchFar', 'image', 'script', 'popup']) expect(r[k], k).toBe('blocked');
  expect(r.worker).toBe('allowed ran '); // a worker runs, with neither fetch nor the database
  expect(r.origin).toBe('null');
  expect(seen.filter((p) => /probe|popup/.test(p))).toEqual([]);
  expect(farSeen).toEqual([]);
});

test('messages of the wrong shape, size or sender change nothing', async ({ page }) => {
  await savePackage(page); await openSim(page);
  await replaceSim(page, `<!doctype html><body><p id="d">sent</p><script>
    const s = (m) => parent.postMessage(m, '*');
    s({ type: 'olib-sim', event: 'result', score: 9, max: 1, passed: true });
    s({ type: 'olib-sim', event: 'result', score: 1, max: 1, passed: true, html: 'x'.repeat(1e6) });
    s({ type: 'other', event: 'result', score: 1, max: 1, passed: true });
    s('olib-sim');
  <\/script>`);
  await start_(page);
  await expect(inside(page).locator('#d')).toBeVisible();
  // the right shape, but from the app's own window and from another frame
  await page.evaluate(() => {
    window.postMessage({ type: 'olib-sim', event: 'result', score: 1, max: 1, passed: true }, '*');
    const f = document.createElement('iframe'); f.sandbox = 'allow-scripts';
    f.srcdoc = 'x'; document.body.append(f);
    dispatchEvent(new MessageEvent('message', { data: { type: 'olib-sim', event: 'result', score: 1, max: 1, passed: true }, origin: 'null', source: f.contentWindow }));
  });
  await page.waitForTimeout(400);
  await expect(msg(page)).toHaveText('');
  await expect(frames(page)).toHaveCount(1);
  expect(problems).toEqual([]);
});

for (const [name, target] of [['another site', 'FAR/leak'], ['the app itself', 'BASE/index.html?leak'], ['the sandbox page again', 'BASE/' + PAGE + '?again']]) {
  test('a page that leaves for ' + name + ' is closed', async ({ page }) => {
    await savePackage(page); await openSim(page);
    await replaceSim(page, `<!doctype html><body>bye<script>setTimeout(() => { location.href = ${JSON.stringify(target.replace('BASE', base).replace('FAR', far))}; }, 300)<\/script>`);
    await start_(page);
    await expect(msg(page)).toContainText('tried to open another page');
    await expect(frames(page)).toHaveCount(0);
    expect(farSeen).toEqual([]);
  });
}

test('without the sandbox page the text version is offered with a plain reason', async ({ page }) => {
  missing = true;
  await savePackage(page); await openSim(page);
  await start_(page);
  await expect(msg(page)).toContainText('could not be started here', { timeout: 8000 });
  await expect(frames(page)).toHaveCount(0);
  await page.locator('summary', { hasText: 'Text version' }).click();
  await expect(app(page)).toContainText('Move the slider until attackers are stopped quickly');
  await expect(page.getByRole('button', { name: 'Start the simulation' })).toBeEnabled();
});

test('after one visit with a network, the simulation starts without one', async ({ page, context }) => {
  await savePackage(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }));
  });
  await expect.poll(() => seen.includes('/' + PAGE)).toBe(true); // fetched at app start, before anyone asked
  await expect(page.locator('iframe')).toHaveCount(0);
  await stop();
  await context.setOffline(true);
  expect(await page.evaluate(() => fetch('/not-saved.txt').then(() => 'reached', () => 'failed'))).toBe('failed');
  await page.goto(base + '/');
  await page.evaluate(() => { location.hash = 'packages'; });
  await openSim(page);
  await start_(page);
  await expect(inside(page).getByRole('heading', { name: 'Account lockout' })).toBeVisible();
});

test('the sandbox page opened on its own does nothing, and another site cannot frame it', async ({ page }) => {
  const res = await page.goto(base + '/' + PAGE);
  expect(res.headers()['content-security-policy']).toContain('sandbox allow-scripts');
  expect(await page.evaluate(() => { try { localStorage.getItem('x'); return 'allowed'; } catch (e) { return 'blocked'; } })).toBe('blocked');
  await page.goto('about:blank');
  await page.setContent(`<iframe src="${base}/${PAGE}"></iframe><script>window.got=[];addEventListener('message',e=>got.push(e.data))</script>`);
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => window.got)).toEqual([]);
});

test('the sandbox page takes a page only from its parent', async ({ page }) => {
  await savePackage(page); await openSim(page);
  await page.evaluate((src) => new Promise((ok) => {
    const f = document.createElement('iframe'); f.id = 'own'; f.setAttribute('sandbox', 'allow-scripts'); f.onload = ok; f.src = src; document.body.append(f);
  }), PAGE);
  const box = await (await page.$('#own')).contentFrame();
  const load = { type: 'olib-sandbox', op: 'load', html: '<p id="x">taken</p>' };
  await box.evaluate((m) => window.postMessage(m, '*'), load); // from itself, not from its parent
  await page.waitForTimeout(300);
  await expect(box.locator('#x')).toHaveCount(0);
  await page.evaluate((m) => document.getElementById('own').contentWindow.postMessage(m, '*'), load);
  await expect(box.locator('#x')).toHaveText('taken');
});
