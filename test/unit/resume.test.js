// T2.1: resume learning. Pure helpers (resumePick, agoText) and the backup handling of the saved position (lastPos).
//
// What this covers: choosing the newest valid position; the "ago" text; buildBackup / validateBackup / restoreBackup keeping,
// cleaning and merging lastPos.
// What it does NOT cover: the Continue card, the click handlers, saving, or the page. Those are in test/e2e/resume.test.js
// (Playwright; not run where it was written) and were checked against the real page in a simulated browser.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const a = html.indexOf('/*CORE*/'), b = html.indexOf('/*ENDCORE*/');
const ctx = createContext({});
runInContext(html.slice(a + 8, b) + '\n;globalThis.__C__ = {resumePick,agoText,buildBackup,validateBackup,restoreBackup,BK};', ctx);
const { resumePick, agoText, buildBackup, validateBackup, restoreBackup, BK } = ctx.__C__;
const P = x => JSON.parse(JSON.stringify(x));
const NOW = 1.8e12;
const poolOf = () => [];

const course = (id, secs = ['m1', 'm2']) => ({ id, title: 'Course ' + id, hours: 1, secs: secs.map(s => ({ kind: 'module', id: s, title: 'Section ' + s, md: 'text', dom: '' })), qs: [], diag: null, cat: '', imported: 1, owner: 'p1', vis: 'public' });
const rec = (extra = {}) => ({ done: {}, att: [], rec: {}, seen: [], rv: {}, dt: {}, run: 1, ach: [], ...extra });
const state = (prog, courses = [course('c1'), course('c2')]) => ({ profiles: [{ id: 'p1', name: 'A' }], active: 'p1', courses, prog, cats: [], roads: [], gone: {}, unl: {}, cfg: { lock: true } });
const make = st => { const r = buildBackup(st, { now: NOW }); assert.ok(r.ok, r.err); return P(r.backup); };
const check = obj => { const r = validateBackup(typeof obj === 'string' ? obj : JSON.stringify(obj)); assert.ok(r.ok, r.err); return P(r.clean); };
const allow = () => true;

describe('resumePick', () => {
  const prog = { c1: rec({ lastPos: { sid: 'm1', t: 100 } }), c2: rec({ lastPos: { sid: 'm2', t: 200 } }) };
  it('returns the newest position', () => {
    const r = resumePick([course('c1'), course('c2')], prog, allow);
    assert.equal(r.c.id, 'c2'); assert.equal(r.s.id, 'm2'); assert.equal(r.t, 200);
  });
  it('nothing when there is no saved position, no progress, or no courses', () => {
    assert.equal(resumePick([course('c1')], { c1: rec() }, allow), null);
    assert.equal(resumePick([course('c1')], {}, allow), null);
    assert.equal(resumePick([course('c1')], undefined, allow), null);
    assert.equal(resumePick([], prog, allow), null);
    assert.equal(resumePick(undefined, prog, allow), null);
  });
  it('skips a position whose section no longer exists, and picks the next newest', () => {
    const p = { c1: rec({ lastPos: { sid: 'm1', t: 100 } }), c2: rec({ lastPos: { sid: 'gone', t: 200 } }) };
    assert.equal(resumePick([course('c1'), course('c2')], p, allow).c.id, 'c1');
  });
  it('skips what the learner may not open now (hidden course, locked section)', () => {
    const r = resumePick([course('c1'), course('c2')], prog, (c, s) => !(c.id === 'c2'));
    assert.equal(r.c.id, 'c1');
    assert.equal(resumePick([course('c1'), course('c2')], prog, () => false), null);
  });
  it('a course that was removed from the library is not offered', () => {
    assert.equal(resumePick([course('c1')], prog, allow).c.id, 'c1');
  });
  it('ignores odd records without throwing', () => {
    const bad = { c1: rec({ lastPos: 'x' }), c2: rec({ lastPos: { sid: 5, t: 1 } }), c3: rec({ lastPos: { sid: 'm1', t: 'now' } }), c4: null };
    assert.equal(resumePick([course('c1'), course('c2'), course('c3'), course('c4'), null, 'x'], bad, allow), null);
  });
  it('a tie goes to the first course', () => {
    const p = { c1: rec({ lastPos: { sid: 'm1', t: 5 } }), c2: rec({ lastPos: { sid: 'm1', t: 5 } }) };
    assert.equal(resumePick([course('c1'), course('c2')], p, allow).c.id, 'c1');
  });
});

describe('agoText', () => {
  const T = 1e12, min = 60000, hour = 3600000, day = 86400000;
  it('steps', () => {
    assert.equal(agoText(T, T + 30000), 'just now');
    assert.equal(agoText(T, T + min), '1 minute ago');
    assert.equal(agoText(T, T + 59 * min), '59 minutes ago');
    assert.equal(agoText(T, T + hour), '1 hour ago');
    assert.equal(agoText(T, T + 23 * hour), '23 hours ago');
    assert.equal(agoText(T, T + day), 'yesterday');
    assert.equal(agoText(T, T + 2 * day), '2 days ago');
    assert.equal(agoText(T, T + 60 * day), '60 days ago');
    assert.equal(agoText(T, T + 61 * day), 'a while ago');
  });
  it('empty for a bad or future time', () => {
    assert.equal(agoText(undefined, T), ''); assert.equal(agoText('x', T), ''); assert.equal(agoText(T + 5, T), '');
  });
});

describe('backup keeps lastPos', () => {
  it('round trip: build, validate, replace-restore', () => {
    const st = state({ p1: { c1: rec({ lastPos: { sid: 'm2', t: 123456 } }) } });
    const clean = check(make(st));
    assert.deepEqual(clean.state.prog.p1.c1.lastPos, { sid: 'm2', t: 123456 });
    const r = restoreBackup(state({}), clean, { mode: 'replace', poolOf, now: NOW });
    assert.ok(r.ok); assert.deepEqual(P(r.state.prog.p1.c1.lastPos), { sid: 'm2', t: 123456 });
  });
  it('an old backup without lastPos still restores, and the record gets none', () => {
    const clean = check(make(state({ p1: { c1: rec() } })));
    assert.equal('lastPos' in clean.state.prog.p1.c1, false);
    const r = restoreBackup(state({}), clean, { mode: 'merge', poolOf, now: NOW });
    assert.ok(r.ok); assert.equal('lastPos' in r.state.prog.p1.c1, false);
  });
  it('cleans a bad lastPos from a file', () => {
    const file = make(state({ p1: { c1: rec() } }));
    for (const bad of ['x', 5, null, [], {}, { sid: '', t: 1 }, { sid: 5, t: 1 }, { sid: 'm1', t: 'now' }, { sid: 'm1', t: -4 }, { sid: 'm1', t: Infinity }, { sid: 'm1' }]) {
      file.state.prog.p1.c1.lastPos = bad;
      assert.equal('lastPos' in check(file).state.prog.p1.c1, false, JSON.stringify(bad));
    }
  });
  it('cuts a very long section id and ignores extra fields', () => {
    const file = make(state({ p1: { c1: rec() } }));
    file.state.prog.p1.c1.lastPos = { sid: 'x'.repeat(5000), t: 9, evil: '<img src=x onerror=alert(1)>' };
    const lp = check(file).state.prog.p1.c1.lastPos;
    assert.equal(lp.sid.length, BK.id); assert.deepEqual(Object.keys(lp).sort(), ['sid', 't']);
  });
});

describe('merge keeps the newer position', () => {
  const merge = (local, file) => { const r = restoreBackup(local, check(make(file)), { mode: 'merge', poolOf, now: NOW }); assert.ok(r.ok, r.err); return P(r.state.prog.p1.c1); };
  const withDone = (n, pos) => rec({ done: Object.fromEntries(Array.from({ length: n }, (_, i) => ['m' + (i + 1), 1])), lastPos: pos });
  it('file record wins (more done) but local position is newer: local position stays', () => {
    const out = merge(state({ p1: { c1: withDone(0, { sid: 'm1', t: 900 }) } }), state({ p1: { c1: withDone(2, { sid: 'm2', t: 100 }) } }));
    assert.equal(Object.keys(out.done).length, 2); assert.deepEqual(out.lastPos, { sid: 'm1', t: 900 });
  });
  it('file record wins and its position is newer: the file position is used', () => {
    const out = merge(state({ p1: { c1: withDone(0, { sid: 'm1', t: 100 }) } }), state({ p1: { c1: withDone(2, { sid: 'm2', t: 900 }) } }));
    assert.deepEqual(out.lastPos, { sid: 'm2', t: 900 });
  });
  it('local record wins (more done) but the file position is newer: the file position is used', () => {
    const out = merge(state({ p1: { c1: withDone(2, { sid: 'm1', t: 100 }) } }), state({ p1: { c1: withDone(0, { sid: 'm2', t: 900 }) } }));
    assert.equal(Object.keys(out.done).length, 2); assert.deepEqual(out.lastPos, { sid: 'm2', t: 900 });
  });
  it('local record wins and its position is newer: unchanged', () => {
    const out = merge(state({ p1: { c1: withDone(2, { sid: 'm2', t: 900 }) } }), state({ p1: { c1: withDone(0, { sid: 'm1', t: 100 }) } }));
    assert.deepEqual(out.lastPos, { sid: 'm2', t: 900 });
  });
  it('only one side has a position: it is kept, in both directions', () => {
    assert.deepEqual(merge(state({ p1: { c1: withDone(2) } }), state({ p1: { c1: withDone(0, { sid: 'm1', t: 5 }) } })).lastPos, { sid: 'm1', t: 5 });
    assert.deepEqual(merge(state({ p1: { c1: withDone(0, { sid: 'm1', t: 5 }) } }), state({ p1: { c1: withDone(2) } })).lastPos, { sid: 'm1', t: 5 });
  });
  it('neither side has a position: none appears', () => {
    assert.equal('lastPos' in merge(state({ p1: { c1: rec() } }), state({ p1: { c1: rec() } })), false);
  });
  it('a record only in the file is added with its position', () => {
    const r = restoreBackup(state({}), check(make(state({ p1: { c1: rec({ lastPos: { sid: 'm1', t: 7 } }) } }))), { mode: 'merge', poolOf, now: NOW });
    assert.deepEqual(P(r.state.prog.p1.c1.lastPos), { sid: 'm1', t: 7 });
  });
});
