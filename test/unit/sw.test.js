// T1.13a: the service worker (sw.js), run in a sandbox with a fake Cache Storage, a fake network and fake timers.
//
// What this covers: install, activate and fetch rules of sw.js (what is saved, what is served, what is left alone).
// What it does NOT cover: a real browser (real Cache Storage, real offline mode, the browser's own refusal to use a
// redirected response, worker lifetime). See docs/QA-SERVICE-WORKER.md for the manual checks, and the existing
// e2e test "offline mode works after first load" in test/e2e/app.test.js.
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const SRC = readFileSync(join(root, 'sw.js'), 'utf8');
const ORIGIN = 'https://app.test';

const APP = t => '<html><main id="app">' + t + '</main></html>';
function res(body = APP('app'), { status = 200, headers = { 'Content-Type': 'text/html; charset=utf-8' }, type, redirected } = {}) {
  const r = new Response(status === 204 ? null : body, { status, headers });
  if (type) Object.defineProperty(r, 'type', { value: type });
  if (redirected) Object.defineProperty(r, 'redirected', { value: true });
  return r;
}
const key = k => new URL(typeof k === 'string' ? k : k.url, ORIGIN + '/sw.js').href;

function makeEnv() {
  const stores = new Map(), handlers = {}, timers = [], calls = { fetch: [], skipWaiting: 0, claim: 0 };
  const env = { stores, calls, failPut: false, net: () => Promise.reject(new TypeError('offline')) };
  const cacheApi = name => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name);
    return {
      put: async (k, r) => { if (env.failPut) throw new Error('QuotaExceededError'); m.set(key(k), r); },
      match: async k => { const r = m.get(key(k)); return r ? r.clone() : undefined; },
    };
  };
  const self = {
    location: { href: ORIGIN + '/sw.js', origin: ORIGIN },
    addEventListener: (t, f) => { handlers[t] = f; },
    skipWaiting: async () => { calls.skipWaiting++; },
    clients: { claim: async () => { calls.claim++; } },
  };
  const sandbox = {
    self, URL, Request, Response, Headers, Promise, Error, TypeError,
    caches: { open: async n => cacheApi(n), keys: async () => [...stores.keys()], delete: async n => stores.delete(n) },
    fetch: req => { calls.fetch.push(req); return env.net(req); },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: id => { if (timers[id - 1]) timers[id - 1].fn = null; },
  };
  const ctx = createContext(sandbox);
  runInContext(SRC, ctx);
  env.timers = timers;
  env.fireTimers = () => timers.forEach(t => { const f = t.fn; t.fn = null; if (f) f(); });
  env.consts = runInContext('({VERSION,CACHE,PREFIX,SHELL,NAV_TIMEOUT_MS})', ctx);
  env.cache = name => stores.get(name);
  env.seed = (name, path, r) => { if (!stores.has(name)) stores.set(name, new Map()); stores.get(name).set(key(path), r); };
  env.install = async () => { const e = lifecycle(); handlers.install(e); await Promise.all(e.waits); };
  env.activate = async () => { const e = lifecycle(); handlers.activate(e); await Promise.all(e.waits); };
  env.fetch = (url, { method = 'GET', mode = 'cors', headers = {} } = {}) => {
    const e = { request: { url: url.startsWith('http') ? url : ORIGIN + url, method, mode, headers: new Headers(headers) }, waits: [], responded: undefined };
    e.respondWith = p => { e.responded = p; };
    e.waitUntil = p => { e.waits.push(p); };
    handlers.fetch(e);
    return e;
  };
  return env;
  function lifecycle() { const e = { waits: [] }; e.waitUntil = p => e.waits.push(p); return e; }
}
const settle = e => Promise.all(e.waits);
const text = r => r.text();
let env;
beforeEach(() => { env = makeEnv(); });

describe('constants', () => {
  it('cache name follows the version and every shell file exists in the repo', () => {
    const { VERSION, CACHE, PREFIX, SHELL } = env.consts;
    assert.ok(Number.isInteger(VERSION) && VERSION >= 2);
    assert.equal(CACHE, PREFIX + 'v' + VERSION);
    const files = { '/': 'index.html', '/index.html': 'index.html', '/manifest.webmanifest': 'manifest.webmanifest', '/tenant-brand.js': 'tenant-brand.js', '/icon.svg': 'icon.svg', '/pk-worker.js': 'pk-worker.js', '/examples/sample-course.md': 'examples/sample-course.md' };
    for (const p of [...SHELL]) assert.ok(files[p] && existsSync(join(root, files[p])), 'shell file missing in repo: ' + p);
  });
  it('index.html still contains the marker the worker looks for (else the app page could never be saved)', () => {
    assert.ok(readFileSync(join(root, 'index.html'), 'utf8').includes('id="app"'));
  });
  it('has no importScripts and no remote addresses', () => {
    assert.ok(!/importScripts|https?:\/\//.test(SRC.replace(/\/\*[\s\S]*?\*\//g, '')));
  });
});

describe('install', () => {
  it('saves every shell file, asks the network for fresh copies, and takes over', async () => {
    env.net = req => Promise.resolve(res(APP('x:' + new URL(req.url).pathname), { headers: { 'Content-Type': 'text/html' } }));
    await env.install();
    const c = env.cache(env.consts.CACHE);
    assert.deepEqual([...c.keys()].sort(), [...env.consts.SHELL].map(key).sort());
    assert.ok(env.calls.fetch.every(r => r.cache === 'reload'), 'must bypass the browser HTTP cache');
    assert.equal(env.calls.skipWaiting, 1);
  });
  it('stores a redirected response as a clean copy', async () => {
    env.net = () => Promise.resolve(res(APP('x'), { redirected: true }));
    await env.install();
    for (const r of env.cache(env.consts.CACHE).values()) { assert.equal(r.redirected, false); assert.equal(await r.text(), APP('x')); }
  });
  it('fails, removes the half-filled cache and does not take over when a shell file is missing', async () => {
    env.net = req => Promise.resolve(new URL(req.url).pathname === '/icon.svg' ? res('nope', { status: 404 }) : res());
    await assert.rejects(env.install(), /shell file not available: \/icon\.svg \(404\)/);
    assert.equal(env.stores.has(env.consts.CACHE), false);
    assert.equal(env.calls.skipWaiting, 0);
  });
  it('does not save an error page, a private page, an opaque response or a Wi-Fi sign-in page as the shell', async () => {
    const bads = [() => res('x', { status: 500 }), () => res('x', { headers: { 'Cache-Control': 'private' } }), () => res('x', { type: 'opaque' }), () => res('x', { headers: { 'Cache-Control': 'no-store' } }), () => res('<html>Sign in to the Wi-Fi</html>')];
    for (const bad of bads) {
      env = makeEnv(); env.net = () => Promise.resolve(bad());
      await assert.rejects(env.install());
    }
  });
});

describe('activate', () => {
  it('deletes old caches of this app only, keeps the current one and caches of other apps', async () => {
    const cur = env.consts.CACHE;
    for (const n of ['olib-shell-v1', 'olib-shell-v0', cur, 'other-app-v1', 'workbox-precache']) env.seed(n, '/', res());
    await env.activate();
    assert.deepEqual([...env.stores.keys()].sort(), [cur, 'other-app-v1', 'workbox-precache'].sort());
    assert.equal(env.calls.claim, 1);
  });
});

describe('page loads (navigate)', () => {
  const nav = (url = '/') => env.fetch(url, { mode: 'navigate' });
  const cur = () => env.consts.CACHE;
  it('online: serves the network page and saves it for next time', async () => {
    env.net = () => Promise.resolve(res(APP('new')));
    const e = nav(); const r = await e.responded; await settle(e);
    assert.equal(e.waits.length, 1, 'saving the page must be kept alive with waitUntil');
    assert.equal(await text(r), APP('new'));
    assert.equal(await env.cache(cur()).get(key('/index.html')).text(), APP('new'));
  });
  it('offline with a saved copy: serves the saved copy', async () => {
    env.seed(cur(), '/index.html', res(APP('saved')));
    const r = await nav().responded; assert.equal(await text(r), APP('saved'));
    const r2 = await nav('/index.html').responded; assert.equal(await text(r2), APP('saved'));
  });
  it('offline with nothing saved: a short offline page, status 503, never a thrown error', async () => {
    const r = await nav().responded;
    assert.equal(r.status, 503); assert.match(r.headers.get('Content-Type'), /text\/html/);
    assert.match(await text(r), /You are offline/);
  });
  it('network answers 5xx: the saved copy is used; with no saved copy the 5xx is shown as it is', async () => {
    env.net = () => Promise.resolve(res('down', { status: 502 }));
    env.seed(cur(), '/index.html', res(APP('saved')));
    assert.equal(await text(await nav().responded), APP('saved'));
    env = makeEnv(); env.net = () => Promise.resolve(res('down', { status: 502 }));
    const r = await nav().responded; assert.equal(r.status, 502);
  });
  it('network answers 404: that answer is shown and nothing is saved', async () => {
    env.net = () => Promise.resolve(res('missing', { status: 404 }));
    env.seed(cur(), '/index.html', res(APP('saved')));
    const e = nav('/nope'); const r = await e.responded; await settle(e);
    assert.equal(r.status, 404);
    assert.equal(await env.cache(cur()).get(key('/index.html')).text(), APP('saved'));
  });
  it('does not save a redirected, non-HTML, Wi-Fi sign-in, no-store or other-path response', async () => {
    env.seed(cur(), '/index.html', res(APP('saved')));
    const cases = [['/', res(APP('r'), { redirected: true })], ['/', res('{}', { headers: { 'Content-Type': 'application/json' } })], ['/', res('<html>Sign in to the Wi-Fi</html>')],
      ['/', res(APP('n'), { headers: { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' } })], ['/other', res(APP('o'))], ['/', res(APP('p'), { type: 'opaque' })]];
    for (const [path, r] of cases) { env.net = () => Promise.resolve(r); const e = nav(path); await e.responded; await settle(e); }
    assert.equal(await env.cache(cur()).get(key('/index.html')).text(), APP('saved'));
  });
  it('slow network: after the time limit the saved copy is served, and the late answer still refreshes the copy', async () => {
    let done; env.net = () => new Promise(r => { done = r; });
    env.seed(cur(), '/index.html', res(APP('saved')));
    const e = nav(); assert.equal(env.timers.at(-1).ms, env.consts.NAV_TIMEOUT_MS);
    await Promise.resolve(); env.fireTimers();
    assert.equal(await text(await e.responded), APP('saved'));
    done(res(APP('late'))); await settle(e);
    await new Promise(r => setImmediate(r)); await Promise.all(e.waits);
    assert.equal(await env.cache(cur()).get(key('/index.html')).text(), APP('late'));
  });
  it('slow network and nothing saved: waits for the network instead of failing', async () => {
    let done; env.net = () => new Promise(r => { done = r; });
    const e = nav(); await Promise.resolve(); env.fireTimers();
    let settled = false; e.responded.then(() => { settled = true; });
    await new Promise(r => setImmediate(r)); assert.equal(settled, false);
    done(res(APP('late'))); assert.equal(await text(await e.responded), APP('late'));
  });
  it('a fast network cancels the timer', async () => {
    env.net = () => Promise.resolve(res());
    const e = nav(); await e.responded; assert.equal(env.timers.at(-1).fn, null);
  });
  it('a full or broken cache never breaks the page', async () => {
    env.net = () => Promise.resolve(res(APP('ok'))); env.failPut = true;
    const e = nav(); const r = await e.responded; await settle(e); assert.equal(await text(r), APP('ok'));
  });
});

describe('shell files (manifest, icon)', () => {
  const cur = () => env.consts.CACHE;
  it('saved copy is served at once and refreshed in the background', async () => {
    env.seed(cur(), '/icon.svg', res('<svg>old</svg>', { headers: { 'Content-Type': 'image/svg+xml' } }));
    env.net = () => Promise.resolve(res('<svg>new</svg>', { headers: { 'Content-Type': 'image/svg+xml' } }));
    const e = env.fetch('/icon.svg'); assert.equal(await text(await e.responded), '<svg>old</svg>');
    assert.equal(e.waits.length, 1, 'the refresh must be kept alive with waitUntil');
    await settle(e); assert.equal(await env.cache(cur()).get(key('/icon.svg')).text(), '<svg>new</svg>');
  });
  it('not saved yet: fetched from the network and saved; offline gives a network error, not a hang', async () => {
    env.net = () => Promise.resolve(res('<svg/>', { headers: { 'Content-Type': 'image/svg+xml' } }));
    let e = env.fetch('/icon.svg'); await e.responded; await settle(e);
    assert.ok(env.cache(cur()).has(key('/icon.svg')));
    env = makeEnv(); const e2 = env.fetch('/icon.svg'); assert.equal((await e2.responded).type, 'error');
  });
  it('caches a valid host-specific manifest only within this origin', async () => {
    const path = '/tenants-public/learn.example.org.webmanifest';
    env.net = () => Promise.resolve(res('{"name":"Example Centre"}', { headers: { 'Content-Type': 'application/manifest+json' } }));
    const e = env.fetch(path); assert.equal(await text(await e.responded), '{"name":"Example Centre"}');
    await settle(e);
    assert.ok(env.cache(cur()).has(key(path)));
    env = makeEnv();
    env.seed(cur(), path, res('{"name":"Example Centre"}', { headers: { 'Content-Type': 'application/manifest+json' } }));
    const offline = env.fetch(path);
    assert.equal(await text(await offline.responded), '{"name":"Example Centre"}');
    assert.equal(env.calls.fetch.length, 1); // background refresh only; cache key is origin-scoped
  });
  it('does not replace the saved copy with an error, a partial or a private answer', async () => {
    env.seed(cur(), '/manifest.webmanifest', res('{"ok":1}'));
    for (const bad of [res('x', { status: 500 }), res('x', { status: 404 }), res('x', { status: 206 }), res('x', { headers: { 'Cache-Control': 'no-store' } })]) {
      env.net = () => Promise.resolve(bad); const e = env.fetch('/manifest.webmanifest'); await e.responded; await settle(e);
    }
    assert.equal(await env.cache(cur()).get(key('/manifest.webmanifest')).text(), '{"ok":1}');
  });
});

describe('requests the worker must leave alone', () => {
  const untouched = (e) => { assert.equal(e.responded, undefined, 'respondWith must not be called'); assert.equal(env.calls.fetch.length, 0); };
  it('other methods', () => { for (const m of ['POST', 'PUT', 'DELETE', 'HEAD']) untouched(env.fetch('/icon.svg', { method: m })); });
  it('other sites', () => { untouched(env.fetch('https://cdn.example/x.js')); untouched(env.fetch('https://cdn.example/', { mode: 'navigate' })); untouched(env.fetch('https://learn.example.org/tenants-public/learn.example.org.webmanifest')); });
  it('/api/ paths, even as a page load', () => { untouched(env.fetch('/api/me')); untouched(env.fetch('/api/', { mode: 'navigate' })); });
  it('requests with Authorization or Range', () => {
    untouched(env.fetch('/icon.svg', { headers: { Authorization: 'Bearer x' } }));
    untouched(env.fetch('/icon.svg', { headers: { Range: 'bytes=0-9' } }));
    untouched(env.fetch('/', { mode: 'navigate', headers: { Authorization: 'Bearer x' } }));
  });
  it('does not intercept invalid tenant manifest paths', () => {
    untouched(env.fetch('/tenants-public/../learn.example.org.webmanifest'));
    untouched(env.fetch('/tenants-public/localhost.webmanifest'));
    untouched(env.fetch('/tenants-public/learn.example.org.webmanifest?v=2'));
  });
  it('files that are not in the shell list, and shell files with a query string', () => {
    untouched(env.fetch('/anything.json')); untouched(env.fetch('/examples/sample-categories.md')); untouched(env.fetch('/icon.svg?v=2')); untouched(env.fetch('/?update-check')); // RT-07
  });
});
