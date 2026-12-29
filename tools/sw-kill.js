/* Kill switch for the offline service worker (docs/SERVICE-WORKER-ROLLBACK.md).
   To use it, copy this file over sw.js and deploy. It removes this app's saved files and unregisters the worker.
   It has no fetch handler, so every request goes to the network. It never touches IndexedDB or localStorage:
   courses and progress stay. It must not reload open pages: the app registers /sw.js on each load, so reloading
   here would loop. */
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.filter(k => k.startsWith('olib-shell-')).map(k => caches.delete(k)));
    } finally {
      await self.registration.unregister(); // even if the saved files could not be removed
    }
  })());
});
