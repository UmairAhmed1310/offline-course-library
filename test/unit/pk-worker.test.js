import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { webcrypto } from 'node:crypto';
import { build } from '../../tools/pk-worker.mjs';
import { appSource } from '../helpers/app-source.js';

// RT-06: the generated worker file and pkJob, the page side. A real browser Worker is tested in test/e2e/package-screen.test.js.
const html = appSource();
const worker = readFileSync('pk-worker.js', 'utf8');
const core = html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/'));
const page = createContext({ TextDecoder, DecompressionStream, atob, btoa });
runInContext(core + '\n;globalThis.__P__={pkJob,PKJ_V,PKJ,PKW,pkCopyText,pkOpen,pkSplit};', page);
const { pkJob, PKJ_V, PKJ, PKW, pkCopyText, pkOpen, pkSplit } = page.__P__;
const sha = async (u) => Buffer.from(await webcrypto.subtle.digest('SHA-256', u)).toString('hex');
const zip = new Uint8Array(readFileSync('test/fixtures/package/golden.olib.zip'));

// run the worker file as a worker would be run: only worker globals, no page, no DOM
function load() {
  const sent = [];
  const self = { postMessage: (m, t) => sent.push({ m, t }) };
  runInContext(worker, createContext({ self, TextDecoder, DecompressionStream, crypto: webcrypto, atob, btoa }));
  return { self, sent };
}
const ask = async (w, data) => { w.sent.length = 0; await w.self.onmessage({ data }); return w.sent[0]; };

describe('RT-06 pk-worker.js', () => {
  it('is exactly what the tool builds from index.html, with the same version on both sides', () => {
    const b = build(html);
    assert.equal(worker, b.worker, 'run: node tools/pk-worker.mjs');
    assert.equal(PKJ_V, b.version);
  });
  it('announces its version when it starts', () => {
    assert.deepEqual({ ...load().sent[0].m }, { ready: PKJ_V });
  });
  it('checks the golden package like the page does, and transfers the file bytes back', async () => {
    const r = await ask(load(), { op: 'open', buf: zip.slice().buffer });
    assert.equal(r.m.done.ok, true, JSON.stringify(r.m.done && r.m.done.errors));
    assert.equal(r.m.done.hashesChecked, true);
    const here = await pkOpen(zip.slice(), sha);
    assert.deepEqual(Array.from(r.m.done.entries, (e) => e.path), Array.from(here.entries, (e) => e.path));
    assert.ok(r.t.length > 0);
    assert.equal(new Set(r.t).size, r.t.length, 'a buffer listed twice makes postMessage throw');
    structuredClone(r.m, { transfer: r.t });
  });
  it('rejects a damaged archive with the same codes as the page', async () => {
    const r = await ask(load(), { op: 'open', buf: new Uint8Array(100).buffer });
    assert.equal(r.m.done.ok, false);
    assert.equal(r.m.done.errors[0].code, 'ZIP_NO_EOCD');
  });
  it('checks a saved copy, including two files that share one blob', async () => {
    const s = await pkSplit(await pkOpen(zip.slice(), sha), sha, '2026-12-25');
    const entries = s.record.files.map((f) => ({ path: f.path, data: s.blobs.get(f.sha256) }));
    const r = await ask(load(), { op: 'copy', text: pkCopyText(s.record, entries) });
    assert.equal(r.m.done.ok, true);
    assert.equal(r.m.done.at, '2026-12-25');
    structuredClone(r.m, { transfer: r.t });
    const bad = await ask(load(), { op: 'copy', text: '{}' });
    assert.equal(bad.m.done.code, 'NOT_A_COPY');
  });
  it('answers fail, not silence, for an unknown request', async () => {
    for (const data of [null, {}, { op: 'eval' }]) assert.equal((await ask(load(), data)).m.fail, true);
  });
});

// a fake worker and fake timers
function rig({ postThrows } = {}) {
  const r = { posted: [], terminated: 0, local: 0, timers: new Map(), n: 0 };
  r.w = { postMessage: (m, t) => { if (postThrows) throw new Error('clone'); r.posted.push({ m, t }); }, terminate: () => { r.terminated++; } };
  r.opts = { setTimeout: (f, ms) => { r.timers.set(++r.n, { f, ms }); return r.n; }, clearTimeout: (i) => r.timers.delete(i) };
  r.run = (make = () => r.w, local = () => { r.local++; return 'page'; }) => (r.p = pkJob(make, local, 'MSG', ['T'], r.opts));
  r.say = (data) => r.w.onmessage({ data });
  r.fire = () => { const [id, t] = [...r.timers][0]; r.timers.delete(id); t.f(); return t.ms; };
  return r;
}
const code = (m) => (e) => e.message === m;

describe('RT-06 pkJob', () => {
  it('sends only after the worker is ready, returns its answer and stops it', async () => {
    const r = rig(); r.run();
    assert.equal(r.posted.length, 0);
    r.say({ ready: PKJ_V });
    assert.deepEqual(r.posted, [{ m: 'MSG', t: ['T'] }]);
    r.say({ done: 'answer' });
    assert.equal(await r.p, 'answer');
    assert.equal(r.terminated, 1); assert.equal(r.local, 0); assert.equal(r.timers.size, 0);
  });
  it('checks on the page when there is no worker', async () => {
    assert.equal(await rig().run(() => null), 'page');
    assert.equal(await rig().run(() => { throw new Error('blocked'); }), 'page');
  });
  const before = {
    'a load error': (r) => r.w.onerror({ preventDefault() {} }),
    'an unreadable message': (r) => r.w.onmessageerror({}),
    'a worker from another release': (r) => r.say({ ready: 'other' }),
    'an answer before ready': (r) => r.say({ done: 'x' }),
    'no ready in time': (r) => assert.equal(r.fire(), PKJ.readyMs),
  };
  for (const [name, act] of Object.entries(before)) {
    it('checks on the page after ' + name + ', and sends nothing to the worker', async () => {
      const r = rig(); r.run(); act(r);
      assert.equal(await r.p, 'page');
      assert.equal(r.posted.length, 0); assert.equal(r.terminated, 1); assert.equal(r.local, 1);
    });
  }
  it('checks on the page when the job cannot be sent', async () => {
    const r = rig({ postThrows: true }); r.run(); r.say({ ready: PKJ_V });
    assert.equal(await r.p, 'page'); assert.equal(r.terminated, 1);
  });
  const after = {
    'a crash': [(r) => r.w.onerror({}), 'FAILED'],
    'an unreadable answer': [(r) => r.w.onmessageerror({}), 'FAILED'],
    'a fail answer': [(r) => r.say({ fail: true }), 'FAILED'],
    'too long a run': [(r) => assert.equal(r.fire(), PKJ.runMs), 'TIMEOUT'],
  };
  for (const [name, [act, want]] of Object.entries(after)) {
    it('after sending, ' + name + ' is an error and the page does not retry', async () => {
      const r = rig(); r.run(); r.say({ ready: PKJ_V }); act(r);
      await assert.rejects(r.p, code(want));
      assert.equal(r.local, 0); assert.equal(r.terminated, 1); assert.equal(r.timers.size, 0);
    });
  }
  it('ignores anything that arrives after it has finished', async () => {
    const r = rig(); r.run(); r.say({ ready: 'other' }); r.say({ ready: PKJ_V }); r.w.onerror({});
    assert.equal(await r.p, 'page'); assert.equal(r.local, 1); assert.equal(r.posted.length, 0);
  });
  it('passes on a failure of the page check', async () => {
    await assert.rejects(rig().run(() => null, () => { throw new Error('boom'); }), code('boom'));
  });
  it('has words for the timeout', () => { assert.match(PKW.TIMEOUT, /took too long/); });
});

describe('RT-06 wiring', () => {
  it('the worker file is saved for offline use', () => {
    assert.match(readFileSync('sw.js', 'utf8'), /const SHELL = \[[^\]]*'\/pk-worker\.js'/);
  });
  const src = html.slice(html.indexOf('function pkStore('));
  const store = runInContext(core + '\n' + src.slice(0, src.indexOf('return api}') + 11) + '\n;pkStore', createContext({ TextDecoder, DecompressionStream }))({});
  it('a restored copy is read by the reader that is passed in, and a timeout is said as such', async () => {
    let got;
    const r = await store.restoreCopy('TEXT', async (t) => { got = t; return { ok: false, code: 'CORRUPT' }; });
    assert.equal(got, 'TEXT'); assert.equal(r.code, 'CORRUPT');
    assert.equal((await store.restoreCopy('x', async () => { throw new Error('TIMEOUT'); })).code, 'TIMEOUT');
    assert.equal((await store.restoreCopy('x', async () => { throw new Error('FAILED'); })).code, 'FAILED');
  });
});
