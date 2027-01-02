/* Offline shell for the hosted copy: the page itself is cached, the data is
   already local (IndexedDB), so the app opens and works with no network.

   T1.13a rules (each one has a test in test/unit/sw.test.js):
   - Only a plain 200 response from our own origin is ever saved, and never one marked no-store or private.
   - The page is saved only if it looks like this app (it contains the app container), so a captive-portal or
     error page that answers 200 cannot replace the saved app.
   - A redirected response is never served to a page load (browsers refuse it); it is stored as a clean copy.
   - Page loads: network first; if the network fails, is slow, or answers 5xx, the saved copy is used.
     If nothing is saved yet, a short offline page is shown instead of a browser error.
   - The shell files (platform manifest, icon): the saved copy is served at once and refreshed in the background; host manifests are cached per origin on first fetch.
   - Everything else (other files, /api/, requests with Authorization or Range, other methods, other sites)
     is not touched by this worker.
   - Old caches of this app are deleted on activate; caches that belong to anything else are left alone.
   - Bump VERSION when the shell list or a rule above changes. */
const VERSION = 6;
const PREFIX = 'olib-shell-';
const CACHE = PREFIX + 'v' + VERSION;
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/tenant-brand.js', '/icon.svg', '/pk-worker.js', '/examples/sample-course.md'];
// Tenant manifests are public, host-specific files. This worker is origin-scoped, so each tenant's cache stays on its own origin.
const TENANT_MANIFEST = /^\/tenants-public\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?\.webmanifest$/;
const NAV_TIMEOUT_MS = 4000;
const OFFLINE_HTML = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline</title>' +
  '<body style="font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem"><h1>You are offline</h1>' +
  '<p>This page has not been saved on this device yet. Open the app once while you are online and it will then work without a network.</p>' +
  '<p><a href="/">Try again</a></p></body></html>';

// A redirected response cannot be used for a page load; copy it into a normal one.
const clean = r => r.redirected ? new Response(r.body, { status: r.status, statusText: r.statusText, headers: r.headers }) : r;
// Worth keeping: a plain 200 from our own origin that is not marked private.
function keepable(r) {
  if (!r || r.status !== 200 || (r.type !== 'basic' && r.type !== 'default')) return false;
  return !/no-store|private/i.test(r.headers.get('Cache-Control') || '');
}
// The app page always contains its container element; a portal or error page does not.
const looksLikeApp = async r => { try { return (await r.clone().text()).includes('id="app"'); } catch (e) { return false; } };
const isHtml = r => /text\/html/i.test(r.headers.get('Content-Type') || '');
// Saving must never break the page (full storage, closed cache): swallow the error.
async function put(key, response) {
  try { const c = await caches.open(CACHE); await c.put(key, response); } catch (e) { /* ignore */ }
}
const offlineResponse = () => new Response(OFFLINE_HTML, { status: 503, statusText: 'Offline', headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE);
      for (const path of SHELL) {
        const res = await fetch(new Request(new URL(path, self.location.href), { cache: 'reload' }));
        if (!keepable(res)) throw new Error('shell file not available: ' + path + ' (' + res.status + ')');
        if ((path === '/' || path === '/index.html') && !(await looksLikeApp(res))) throw new Error('shell page is not the app: ' + path);
        await cache.put(path, clean(res));
      }
    } catch (e) {
      await caches.delete(CACHE); // a half-filled cache is never used; the old worker stays in charge
      throw e;
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || request.headers.has('Authorization') || request.headers.has('Range')) return;
  if (request.mode === 'navigate') { event.respondWith(navigate(event)); return; }
  if ((SHELL.includes(url.pathname) || TENANT_MANIFEST.test(url.pathname)) && !url.search) event.respondWith(shellAsset(event));
});

// Pages: network first so a new deploy is picked up; the saved copy when the network fails, is slow or answers 5xx.
async function navigate(event) {
  const url = new URL(event.request.url);
  const saved = async () => { const c = await caches.open(CACHE); return (await c.match('/index.html')) || (await c.match('/')); };
  const net = fetch(event.request).then(res => {
    if (keepable(res) && isHtml(res) && !res.redirected && (url.pathname === '/' || url.pathname === '/index.html')) {
      const copy = res.clone();
      event.waitUntil((async () => { if (await looksLikeApp(copy)) await put('/index.html', copy.clone()); })());
    }
    return res;
  });
  let timer;
  const slow = new Promise(resolve => { timer = setTimeout(() => resolve(null), NAV_TIMEOUT_MS); });
  const first = await Promise.race([net.catch(() => null), slow]);
  clearTimeout(timer);
  if (first && first.status < 500) return first;
  const hit = await saved();
  if (hit) return hit;
  const late = await net.catch(() => null); // nothing saved: wait for the network if it was only slow
  return late || offlineResponse();
}

// Shell files: serve the saved copy now, refresh it in the background.
async function shellAsset(event) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(event.request);
  const refresh = fetch(event.request).then(async res => { if (keepable(res)) await put(event.request, res.clone()); return res; }).catch(() => null);
  if (hit) { event.waitUntil(refresh); return hit; }
  return (await refresh) || Response.error();
}
