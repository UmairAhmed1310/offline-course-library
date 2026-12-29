import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createContext, runInContext, Script } from 'node:vm';
import { createHash } from 'node:crypto';
import { appSource } from '../helpers/app-source.js';
import { headersFor } from '../helpers/vercel-headers.js';

// PKG-07d: the sandbox page, its headers and the pure part of running a simulation (ADR-0006).
const html = appSource();
const ctx = createContext({ TextDecoder, TextEncoder, DecompressionStream, btoa });
runInContext("const esc=s=>String(s).replace(/[&<>\"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c]));\n"
  + html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')).replace(/^const esc=.*$/m, '')
  + '\n;globalThis.__S__={qzSim,qzSimParams,qzSimMsg,qzSimBody,pkActivities};', ctx);
const { qzSim, qzSimParams, qzSimMsg, qzSimBody, pkActivities } = ctx.__S__;
const golden = () => JSON.parse(readFileSync('test/fixtures/package/golden/activities/act-sim-lockout.json', 'utf8'));
const page = readFileSync('test/fixtures/package/golden/sims/lockout-sim.html');
const entry = (path, data) => ({ path, data: new Uint8Array(data) });
const ENTRIES = [entry('sims/lockout-sim.html', page)];
const plain = (x) => (x === null ? null : JSON.parse(JSON.stringify(x)));
const withData = (patch) => { const a = golden(); Object.assign(a.data, patch); return a; };

describe('PKG-07d which simulation page is used', () => {
  it('the golden one', () => assert.equal(qzSim(golden(), ENTRIES), page.toString('utf8')));
  it('not for another type, contract, folder, kind of file, a missing file, an empty or oversized one', () => {
    assert.equal(qzSim({ ...golden(), type: 'quiz' }, ENTRIES), '');
    assert.equal(qzSim(withData({ contract: 'olib-sim/2' }), ENTRIES), '');
    for (const file of ['assets/x.html', 'sims/x.js', 'sims/../x.html', 'sims/a\\b.html', 7, null]) {
      assert.equal(qzSim(withData({ file }), [entry(String(file), page)]), '', String(file));
    }
    assert.equal(qzSim(golden(), []), '');
    assert.equal(qzSim(golden(), [entry('sims/lockout-sim.html', [])]), '');
    assert.equal(qzSim(golden(), [entry('sims/lockout-sim.html', new Uint8Array(500001))]), '');
    assert.notEqual(qzSim(golden(), [entry('sims/lockout-sim.html', new Uint8Array(500000).fill(65))]), '');
  });
  it('an activity file cannot supply the page text itself', () => {
    const a = { ...golden(), pkSim: '<script>x</script>', data: {} };
    const [got] = pkActivities([entry('activities/a.json', Buffer.from(JSON.stringify(a)))]);
    assert.equal(got.pkSim, '');
  });
  it('parameters: defaults only, inside their range', () => {
    assert.deepEqual(plain(qzSimParams(golden())), { tries: 5 });
    const a = withData({ params: [{ id: 'a', default: 1, min: 2 }, { id: 'b', default: 9, max: 8 }, { id: 'c', default: '3' }, { id: 'd', default: 0, min: 0, max: 0 }, { id: 'bad id', default: 1 }, null] });
    assert.deepEqual(plain(qzSimParams(a)), { d: 0 });
  });
});

describe('PKG-07d messages from a simulation', () => {
  const m = (x) => plain(qzSimMsg({ type: 'olib-sim', ...x }));
  it('accepts the three events of the contract', () => {
    assert.deepEqual(m({ event: 'ready' }), { event: 'ready' });
    assert.deepEqual(m({ event: 'progress', value: 0.3 }), { event: 'progress', value: 0.3 });
    assert.deepEqual(m({ event: 'result', score: 1, max: 1, passed: true }), { event: 'result', score: 1, max: 1, passed: true });
  });
  it('refuses a wrong shape, type or size', () => {
    for (const x of [null, 5, 'olib-sim', [], {}, { type: 'other', event: 'ready' }]) assert.equal(qzSimMsg(x), null, JSON.stringify(x));
    for (const x of [{ event: 'load' }, { event: 'ready', extra: 'x'.repeat(10) }, { event: 'progress' }, { event: 'progress', value: 2 }, { event: 'progress', value: -1 },
      { event: 'progress', value: NaN }, { event: 'progress', value: '1' }, { event: 'result', score: 1, max: 1 }, { event: 'result', score: 2, max: 1, passed: true },
      { event: 'result', score: 0, max: 0, passed: true }, { event: 'result', score: 1, max: Infinity, passed: true }, { event: 'result', score: 1, max: 1, passed: 'yes' },
      { event: 'result', score: 1, max: 1, passed: true, html: '<b>' }]) assert.equal(m(x), null, JSON.stringify(x));
  });
});

describe('PKG-07d what the learner sees first', () => {
  it('says it runs code and is not saved, offers a start button and the text version, and shows no answer', () => {
    const h = qzSimBody(golden());
    for (const s of ['code written by whoever made the package', 'Do not type personal information', 'nothing is saved', 'data-a="pksim"', 'Text version']) assert.ok(h.includes(s), s);
    assert.ok(!h.includes('Three tries'), 'the text alternative gives the answer away');
    assert.ok(qzSimBody({ ...golden(), fallback_text: '<img src=x>' }).includes('&lt;img'));
  });
});

describe('PKG-07d the sandbox page and its headers', () => {
  const names = readdirSync('.').filter((n) => /^sandbox-.*\.html$/.test(n));
  const name = names[0] || '';
  const source = name ? readFileSync(name, 'utf8') : '';
  const clean = '/' + name.replace(/\.html$/, '');
  const app = headersFor('/')['content-security-policy'];
  const box = headersFor(clean)['content-security-policy'] || '';

  it('there is one, named after its content, and the app asks for that name', () => {
    assert.equal(names.length, 1);
    assert.equal(name, 'sandbox-' + createHash('sha256').update(source).digest('hex').slice(0, 12) + '.html');
    assert.ok(html.includes(`SIM_PAGE='${name.replace(/\.html$/, '')}'`));
  });
  it('its script is valid and loads nothing from anywhere', () => {
    const [, code] = source.match(/<script>([\s\S]*?)<\/script>/);
    new Script(code);
    assert.doesNotMatch(source, /https?:|<link|src=/);
  });
  it('gets exactly the approved policy, and only one', () => {
    assert.equal(box, "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'");
    assert.equal(headersFor(clean)['x-frame-options'], undefined, 'the app deny pair must not reach the frame');
    assert.equal(headersFor(clean)['x-content-type-options'], 'nosniff');
    assert.equal(headersFor(clean)['referrer-policy'], 'no-referrer');
    assert.match(headersFor(clean)['cache-control'], /immutable/);
  });
  it('carries the same limits in the page itself, as a second line', () => {
    const [, meta] = source.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/);
    assert.deepEqual(meta.split('; '), box.split('; ').filter((d) => !/^(sandbox|frame-ancestors)/.test(d)));
  });
  it('the app never gives a frame more than allow-scripts, and keeps its own policy strict', () => {
    assert.doesNotMatch(html, /allow-same-origin['"]|setAttribute\('sandbox','(?!allow-scripts'\))/);
    assert.equal((html.match(/createElement\('iframe'\)/g) || []).length, (html.match(/setAttribute\('sandbox','allow-scripts'\)/g) || []).length);
    assert.match(app, /frame-src 'self';/);
    assert.match(app, /frame-ancestors 'none'/);
    assert.doesNotMatch(app, /unsafe-eval|script-src[^;]*unsafe-inline/);
  });
  it('only the sandbox path loses the app headers', () => {
    for (const p of ['/', '/index.html', '/sw.js', '/pk-worker.js', '/examples/sample-course.md', '/sandbox', '/a/sandbox-x']) {
      assert.equal(headersFor(p)['x-frame-options'], 'DENY', p);
    }
  });
});
