// T1.13c: the replacement worker removes the saved app and itself, and nothing else.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const SRC = readFileSync(new URL('../../tools/sw-kill.js', import.meta.url), 'utf8');

async function run({ keys = ['olib-shell-v3', 'olib-shell-v4', 'x-other'], failDelete = false } = {}) {
  const handlers = {}, log = { deleted: [], skip: 0, unregistered: 0 };
  const self = {
    addEventListener: (n, f) => { handlers[n] = f; },
    skipWaiting: async () => { log.skip++; },
    registration: { unregister: async () => { log.unregistered++; return true; } },
  };
  const caches = { keys: async () => keys, delete: async k => { if (failDelete) throw new Error('closed'); log.deleted.push(k); return true; } };
  runInContext(SRC, createContext({ self, caches }));
  const fire = async name => { let p; handlers[name]({ waitUntil: x => { p = x; } }); await p; };
  return { handlers, log, fire };
}

describe('T1.13c: service worker kill switch', () => {
  it('takes over without waiting', async () => {
    const w = await run();
    await w.fire('install');
    assert.equal(w.log.skip, 1);
  });
  it('removes this app’s saved files only, then unregisters', async () => {
    const w = await run();
    await w.fire('activate');
    assert.deepEqual(w.log.deleted, ['olib-shell-v3', 'olib-shell-v4']);
    assert.equal(w.log.unregistered, 1);
  });
  it('unregisters even if a saved file cannot be removed', async () => {
    const w = await run({ failDelete: true });
    await assert.rejects(w.fire('activate'));
    assert.equal(w.log.unregistered, 1);
  });
  it('answers no requests and touches no stored data', async () => {
    const w = await run();
    assert.deepEqual(Object.keys(w.handlers).sort(), ['activate', 'install']);
    assert.doesNotMatch(SRC.replace(/\/\*[\s\S]*?\*\//, ''), /indexedDB|localStorage|navigate|claim/);
  });
});
