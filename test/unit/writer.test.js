// T1.11: serialized writes. makeWriter (in the /*CORE*/ block of index.html) is a pure queue around an async write function.
// Same harness as core.test.js: run the /*CORE*/ block in a vm context. Timers are replaced by a manual clock, so no test waits.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const indexHtml = readFileSync(join(__dirname, '..', '..', 'index.html'), 'utf8');
const coreStart = indexHtml.indexOf('/*CORE*/');
const coreEnd = indexHtml.indexOf('/*ENDCORE*/');
assert.ok(coreStart !== -1 && coreEnd !== -1, 'CORE markers not found');
const ctx = createContext({});
runInContext(indexHtml.slice(coreStart + 8, coreEnd).trim() + '\n;globalThis.__CORE__ = {makeWriter};', ctx);
const { makeWriter } = ctx.__CORE__;

const tick = () => new Promise(r => setImmediate(r));

// A fake write function that the test settles by hand, and a manual clock for the timeout.
function rig(opts = {}) {
  const state = { v: 0 };
  const writes = [];           // every write started: {saw, settle(v), reject(e)}
  let inflight = 0, maxInflight = 0;
  const write = () => new Promise((res, rej) => {
    inflight++; maxInflight = Math.max(maxInflight, inflight);
    const w = { saw: state.v, done: false };
    w.settle = v => { if (!w.done) { w.done = true; inflight--; res(v); } };
    w.reject = e => { if (!w.done) { w.done = true; inflight--; rej(e); } };
    writes.push(w);
  });
  const timers = [];
  const setTimeout_ = (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; };
  const clearTimeout_ = t => { t.cleared = true; };
  const writer = makeWriter(opts.write || write, { setTimeout: setTimeout_, clearTimeout: clearTimeout_, ...(opts.o || {}) });
  const save = () => { state.v++; return writer.save(); };   // a change, then save, as every call site does
  return { state, writes, writer, save, timers, get maxInflight() { return maxInflight; }, get inflight() { return inflight; } };
}
const track = p => { const t = { done: false, v: undefined }; p.then(v => { t.done = true; t.v = v; }); return t; };

describe('T1.11: one write at a time, coalesced', () => {
  it('the first save starts a write at once, and nothing else starts while it runs', async () => {
    const r = rig();
    r.save(); r.save(); r.save();
    await tick();
    assert.equal(r.writes.length, 1);
    assert.equal(r.inflight, 1);
    assert.equal(r.maxInflight, 1);
  });

  it('ten saves during one write give exactly one follow-up write, and it sees the latest state', async () => {
    const r = rig();
    const ps = [track(r.save())];
    for (let i = 0; i < 9; i++) ps.push(track(r.save()));
    await tick();
    assert.equal(r.writes.length, 1);
    r.writes[0].settle(true); await tick();
    assert.equal(r.writes.length, 2, 'one more write, not nine');
    r.writes[1].settle(true); await tick();
    assert.equal(r.writes.length, 2);
    assert.deepEqual(r.writes.map(w => w.saw), [1, 10], 'the second write ran after all ten changes');
    assert.ok(ps.every(p => p.done && p.v === true));
    assert.equal(r.maxInflight, 1);
  });

  it('a save made while a write runs does not resolve until a write that started after it has finished', async () => {
    const r = rig();
    r.save();
    const late = track(r.save());
    r.writes[0].settle(true); await tick();
    assert.equal(late.done, false, 'the first write started before this change, so it is not enough');
    r.writes[1].settle(true); await tick();
    assert.equal(late.done, true);
    assert.equal(late.v, true);
  });

  it('a save after everything is idle starts a new write', async () => {
    const r = rig();
    const a = track(r.save()); r.writes[0].settle(true); await tick();
    assert.equal(a.v, true); assert.equal(r.writer.busy, false);
    const b = track(r.save()); await tick();
    assert.equal(r.writes.length, 2);
    r.writes[1].settle(true); await tick();
    assert.equal(b.v, true);
  });
});

describe('T1.11: failure, errors and the timeout', () => {
  it('a write that answers false gives false, keeps the state unconfirmed, and the next save retries', async () => {
    const r = rig();
    const a = track(r.save());
    r.writes[0].settle(false); await tick();
    assert.equal(a.v, false);
    assert.equal(r.writer.dirty, true);
    assert.equal(r.writer.ok, false);
    const b = track(r.save()); await tick();
    r.writes[1].settle(true); await tick();
    assert.equal(b.v, true);
    assert.equal(r.writer.dirty, false);
    assert.equal(r.writer.ok, true);
  });

  it('a write that throws, and one that rejects, count as false and never stall the queue', async () => {
    const r1 = rig({ write: () => { throw new Error('boom'); } });
    assert.equal(await r1.save(), false);
    assert.equal(r1.writer.busy, false);
    assert.equal(await r1.save(), false, 'still usable');
    const r2 = rig();
    const p = track(r2.save());
    r2.writes[0].reject(new Error('no'));
    await tick();
    assert.equal(p.v, false);
    assert.equal(r2.writer.busy, false);
  });

  it('a save made during a failing write still gets its own write, which can succeed', async () => {
    const r = rig();
    r.save();
    const p = track(r.save());
    r.writes[0].settle(false); await tick();
    assert.equal(r.writes.length, 2);
    r.writes[1].settle(true); await tick();
    assert.equal(p.v, true);
    assert.equal(r.writer.dirty, false);
  });

  it('a write that never answers is given up on when the timeout fires, and later saves go through', async () => {
    const r = rig();
    const a = track(r.save());
    await tick();
    assert.equal(r.timers.length, 1);
    assert.equal(r.timers[0].ms, 8000, 'default timeout is 8 seconds');
    r.timers[0].fn(); await tick();
    assert.equal(a.v, false);
    assert.equal(r.writer.busy, false);
    assert.equal(r.writer.dirty, true);
    const b = track(r.save()); await tick();
    assert.equal(r.writes.length, 2);
    r.writes[1].settle(true); await tick();
    assert.equal(b.v, true);
    r.writes[0].settle(true); await tick();   // the hung write answers late: ignored
    assert.equal(r.writer.ok, true);
    assert.equal(r.writer.dirty, false);
  });

  it('the timeout is configurable and is cleared when the write answers', async () => {
    const r = rig({ o: { timeoutMs: 1234 } });
    r.save(); await tick();
    assert.equal(r.timers[0].ms, 1234);
    r.writes[0].settle(true); await tick();
    assert.equal(r.timers[0].cleared, true);
  });
});

describe('T1.11: dirty (what the page-hide flush looks at)', () => {
  it('is false before any save, true after a save, false once a write started after it has succeeded', async () => {
    const r = rig();
    assert.equal(r.writer.dirty, false);
    r.save();
    assert.equal(r.writer.dirty, true);
    await tick();
    r.writes[0].settle(true); await tick();
    assert.equal(r.writer.dirty, false);
  });

  it('stays true when a save arrived during a write, until the follow-up write succeeds', async () => {
    const r = rig();
    r.save(); r.save();
    r.writes[0].settle(true); await tick();
    assert.equal(r.writer.dirty, true, 'the second change is not written yet');
    r.writes[1].settle(true); await tick();
    assert.equal(r.writer.dirty, false);
  });
});

describe('T1.11: many saves with random timing', () => {
  it('300 saves, random answers: never two writes at once, every promise answers, the last write holds the final state', async () => {
    let seed = 12345;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const r = rig();
    const ps = [];
    for (let i = 0; i < 300; i++) {
      ps.push(track(r.save()));
      if (rnd() < 0.4) {
        const w = r.writes.find(x => !x.done);
        if (w) w.settle(rnd() < 0.85);
        await tick();
      }
    }
    for (let guard = 0; guard < 1000; guard++) {          // settle whatever is left, successfully
      const w = r.writes.find(x => !x.done);
      if (!w) break;
      w.settle(true); await tick();
    }
    await tick();
    assert.equal(r.maxInflight, 1);
    assert.ok(ps.every(p => p.done), 'every save() promise answered');
    assert.ok(r.writes.length < 300, 'writes were coalesced: ' + r.writes.length);
    assert.equal(r.writes[r.writes.length - 1].saw, 300, 'the last write saw the final state');
    assert.equal(r.writer.dirty, false);
    assert.equal(r.writer.busy, false);
  });
});

describe('T1.11: how the page uses it (source-level guards)', () => {
  it('all saves go through the writer: store.set is called in one place only, inside makeWriter(...)', () => {
    const calls = indexHtml.match(/store\.set\(/g) || [];
    assert.equal(calls.length, 1);
    assert.match(indexHtml, /makeWriter\(\(\)=>store\.set\(S\)\)/);
  });
  it('the app no longer reads or writes the old storage object (T1.12b-3)', () => {
    assert.equal((indexHtml.match(/\bdb\.(get|set|flush)\(/g) || []).length, 0);
  });
  it('save() waits for the writer', () => {
    assert.match(indexHtml, /const save=async\(\)=>\{const ok=await W\.save\(\)/);
  });
  it('the page flushes on pagehide and when it becomes hidden, only if a change is unconfirmed', () => {
    assert.match(indexHtml, /const flushNow=\(\)=>\{if\(W\.dirty\)store\.flush\(S\)\}/);
    assert.match(indexHtml, /addEventListener\('pagehide',flushNow\)/);
    assert.match(indexHtml, /addEventListener\('visibilitychange',\(\)=>\{if\(document\.visibilityState==='hidden'\)flushNow\(\)\}\)/);
  });
  it('the flush writes the whole state under the same key as db.set, in a read-write transaction, without waiting', () => {
    const m = indexHtml.match(/flush\(\)\{[^\n]*\}\};/);
    assert.ok(m, 'flush() not found');
    assert.match(m[0], /transaction\('kv','readwrite'\)\.objectStore\('kv'\)\.put\(S,'s'\)/);
    assert.ok(!/await|then\(/.test(m[0]), 'flush must be synchronous');
  });
  it('makeWriter is inside the CORE block, so it stays free of the DOM and of storage', () => {
    const core = indexHtml.slice(coreStart, coreEnd);
    assert.ok(core.includes('function makeWriter('));
    const fn = core.slice(core.indexOf('function makeWriter('));   // it is the last function of the block
    assert.ok(!/document\.|window\.|indexedDB|localStorage|\$\(/.test(fn));
  });
});
