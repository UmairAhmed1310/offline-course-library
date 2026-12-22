// T1.22c: a roadmap step resolves to the active profile's own copy of a course (findCourse with a preferred profile).
//
// What this covers (CORE only): findCourse with and without the preferred-profile argument, including copies made by the T1.6b
// owner rule (ID = id + "--" + profile ID), shared aliases, the visibility filter and odd input; and roadStat counting progress on
// the own copy. The older three-argument behaviour is also pinned here (the T1.22b tests in course-alias.test.js stay as they are).
// What it does NOT cover: the Library roadmap cards (outside CORE; see the jsdom note in the SOR file and test/e2e/roadmap-own-copy.test.js, run by CI).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

const repoRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const html = readFileSync(join(repoRoot, 'index.html'), 'utf8');
const a = html.indexOf('/*CORE*/'), b = html.indexOf('/*ENDCORE*/');
assert.ok(a !== -1 && b !== -1, 'CORE markers not found');
const ctx = createContext({});
runInContext(html.slice(a + 8, b) + '\n;globalThis.__C__ = {findCourse,roadStat};', ctx);
const { findCourse, roadStat } = ctx.__C__;
const C = (id, owner, extra = {}) => ({ id, owner, secs: [{ id: 'm1', kind: 'module' }], ...extra });

describe('findCourse without a preferred profile (unchanged)', () => {
  const x = C('x', 'p1', { alias: 'k' }), cp = C('x--p2', 'p2', { alias: 'k' });
  it('exact ID, then alias, first in library order', () => {
    assert.equal(findCourse([x, cp], 'x'), x);
    assert.equal(findCourse([x, cp], 'k'), x);
    assert.equal(findCourse([cp, x], 'k'), cp);
    assert.equal(findCourse([x, cp], 'x--p2'), cp);
    assert.equal(findCourse([x, cp], 'nope'), undefined);
  });
  it('a copy is not found by the original ID when nobody prefers it', () => {
    assert.equal(findCourse([cp], 'x'), undefined);
  });
  it('null or undefined preference means no preference', () => {
    assert.equal(findCourse([x, cp], 'x', undefined, null), x);
    assert.equal(findCourse([x, cp], 'x', undefined, undefined), x);
  });
});

describe('findCourse with a preferred profile', () => {
  const x = C('x', 'p1'), cp2 = C('x--p2', 'p2'), cp3 = C('x--p3', 'p3');
  it('the profile that owns a copy gets its own copy', () => {
    assert.equal(findCourse([x, cp2, cp3], 'x', null, 'p2'), cp2);
    assert.equal(findCourse([x, cp2, cp3], 'x', null, 'p3'), cp3);
  });
  it('the original owner still gets the original', () => assert.equal(findCourse([x, cp2, cp3], 'x', null, 'p1'), x));
  it('a profile with no copy gets the original, never another profile\'s copy', () => {
    assert.equal(findCourse([x, cp2], 'x', null, 'p9'), x);
    assert.equal(findCourse([cp2], 'x', null, 'p9'), undefined);
  });
  it('a numbered copy (--p2-2) counts as a copy', () => {
    const n = C('x--p2-2', 'p2');
    assert.equal(findCourse([x, n], 'x', null, 'p2'), n);
  });
  it('an unrelated ID that merely starts the same way is not a copy', () => {
    for (const id of ['x--p2zzz', 'x--p2-', 'x--p2-a', 'xy--p2', 'x--p20']) assert.equal(findCourse([x, C(id, 'p2')], 'x', null, 'p2'), x, id);
  });
  it('the owner\'s own exact ID wins over an earlier course of someone else with that ID', () => {
    const other = C('x', 'p1'), mine = C('x', 'p2');
    assert.equal(findCourse([other, mine], 'x', null, 'p2'), mine);
  });
  it('shared alias: each owner gets her own copy, others get the first', () => {
    const o = C('x', 'p1', { alias: 'k' }), c2 = C('x--p2', 'p2', { alias: 'k' });
    assert.equal(findCourse([o, c2], 'k', null, 'p2'), c2);
    assert.equal(findCourse([o, c2], 'k', null, 'p1'), o);
    assert.equal(findCourse([o, c2], 'k', null, 'p3'), o);
  });
  it('among the owner\'s courses: exact ID, then alias, then copy', () => {
    const viaAlias = C('other', 'p2', { alias: 'x' }), viaCopy = C('x--p2', 'p2'), exact = C('x', 'p2');
    assert.equal(findCourse([viaCopy, viaAlias, exact], 'x', null, 'p2'), exact);
    assert.equal(findCourse([viaCopy, viaAlias], 'x', null, 'p2'), viaAlias);
    assert.equal(findCourse([viaCopy], 'x', null, 'p2'), viaCopy);
  });
  it('the visibility filter still applies to the owner\'s own courses', () => {
    const hidden = C('x--p2', 'p2');
    assert.equal(findCourse([x, hidden], 'x', c => c !== hidden, 'p2'), x);
    assert.equal(findCourse([hidden], 'x', c => c !== hidden, 'p2'), undefined);
  });
  it('copes with odd input', () => {
    assert.doesNotThrow(() => findCourse([null, undefined, 5, { id: 7, owner: 'p2' }, { owner: 'p2' }], 'x', null, 'p2'));
    assert.equal(findCourse([null, { id: 'x', owner: 'p1' }], 'x', null, 'p2').id, 'x');
    for (const pref of [0, '', {}, [], NaN]) assert.doesNotThrow(() => findCourse([x, cp2], 'x', null, pref));
  });
  it('does not change the library', () => {
    const cs = [x, cp2], before = JSON.stringify(cs);
    findCourse(cs, 'x', null, 'p2');
    assert.equal(JSON.stringify(cs), before);
  });
});

describe('roadStat counts progress on the own copy', () => {
  const r = { levels: [{ name: 'L', steps: [{ course: 'x', req: true, covers: 'all' }] }] };
  const x = C('x', 'p1'), cp2 = C('x--p2', 'p2');
  const done = c => (c.id === 'x--p2' ? { m1: 1 } : {});
  it('the second owner\'s roadmap shows her own copy\'s progress', () => {
    const st = roadStat(r, id => findCourse([x, cp2], id, null, 'p2'), done);
    assert.equal(st.pct, 100); assert.equal(st.have, 1); assert.equal(st.miss, 0);
  });
  it('the first owner\'s roadmap still shows the original', () => {
    const st = roadStat(r, id => findCourse([x, cp2], id, null, 'p1'), done);
    assert.equal(st.pct, 0); assert.equal(st.have, 1);
  });
  it('a profile with no copy and no original sees the step as missing', () => {
    const st = roadStat(r, id => findCourse([cp2], id, null, 'p3'), done);
    assert.equal(st.miss, 1); assert.equal(st.have, 0);
  });
});
