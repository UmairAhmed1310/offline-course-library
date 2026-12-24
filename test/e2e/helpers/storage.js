// Shared by the browser tests: reach the app's two databases directly.
// seedOld writes the pre-T1.12b state into 'olib' and, unless keepNew, removes 'olib-v2' so the next load moves it again.
export const seedOld = (page, state, { keepNew = false } = {}) => page.evaluate(async ([state, keepNew]) => {
  const rq = q => new Promise((a, b) => { q.onsuccess = () => a(q.result); q.onerror = () => b(q.error); });
  if (!keepNew) { store.close(); await rq(indexedDB.deleteDatabase('olib-v2')); }
  const q = indexedDB.open('olib', 1);
  q.onupgradeneeded = () => q.result.createObjectStore('kv');
  const db = await rq(q), t = db.transaction('kv', 'readwrite');
  t.objectStore('kv').put(state, 's');
  await new Promise(r => { t.oncomplete = r; });
  db.close();
}, [state, keepNew]);
// The state as the app would load it.
export const readStored = page => page.evaluate(async () => { const a = makeDbV2(indexedDB); const r = await a.boot({}); a.close(); return r.state; });
// Run f(objectStore) on one store of 'olib-v2'.
export const v2 = (page, name, f) => page.evaluate(async ([name, f]) => {
  const q = indexedDB.open('olib-v2');
  const db = await new Promise(r => { q.onsuccess = () => r(q.result); });
  const t = db.transaction(name, 'readwrite');
  eval('(' + f + ')')(t.objectStore(name));
  await new Promise(r => { t.oncomplete = r; });
  db.close();
}, [name, f.toString()]);
