// T1.6b: course ownership on import (owner rule, 21 Dec 2026).
//
// What this covers (CORE helpers only): ownerSlug, importTarget (add / update / copy-add / copy-update / blocked), ownerLabel,
// reimportCounts, and applyReimport / reimportEffect with the owner scope (every profile for a public course; the owner's own record
// for a hidden course, other profiles only cleaned the "keep" way).
// What it does NOT cover: the preview text, the library card, the course header or the commit branch (outside CORE; the jsdom run
// described in the SOR note and test/e2e/ownership.test.js cover them, and the e2e file is run by CI first).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { appSource } from '../helpers/app-source.js';

const repoRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const html = appSource();
const a = html.indexOf('/*CORE*/'), b = html.indexOf('/*ENDCORE*/');
assert.ok(a !== -1 && b !== -1, 'CORE markers not found');
const ctx = createContext({});
runInContext(html.slice(a + 8, b) + '\n;globalThis.__C__ = {ownerSlug,importTarget,ownerLabel,reimportCounts,applyReimport,reimportEffect,courseDiff,recHasProgress,parseCourse};', ctx);
const { ownerSlug, importTarget, ownerLabel, reimportCounts, applyReimport, reimportEffect, courseDiff, parseCourse } = ctx.__C__;
const plain = x => JSON.parse(JSON.stringify(x));
const course = (id, owner, vis = 'public') => ({ id, title: 'T ' + id, owner, vis, secs: [], qs: [] });
const nc = id => ({ id, title: 'New', secs: [], qs: [] });

describe('ownerSlug', () => {
  it('makes a safe lower-case piece of an ID', () => {
    assert.equal(ownerSlug('p2'), 'p2');
    assert.equal(ownerSlug('P_2 Ünï'), 'p-2-n');
    assert.equal(ownerSlug('  '), 'p');
    assert.equal(ownerSlug(''), 'p');
    assert.equal(ownerSlug(undefined), 'undefined');
  });
  it('only ever produces characters allowed in a course ID', () => {
    for (const x of ['a b', 'A/B', '../x', 'é', '😀', 'p1']) assert.match(ownerSlug(x), /^[a-z0-9]+(-[a-z0-9]+)*$/, x);
  });
});

describe('importTarget', () => {
  it('a new ID is added under that ID', () => {
    const t = importTarget([course('x', 'p1')], nc('y'), 'p2');
    assert.equal(t.mode, 'add'); assert.equal(t.id, 'y'); assert.equal(t.existing, null); assert.equal(t.blocker, null);
  });
  it('the owner re-importing replaces their own course', () => {
    const cs = [course('x', 'p1')], t = importTarget(cs, nc('x'), 'p1');
    assert.equal(t.mode, 'update'); assert.equal(t.id, 'x'); assert.equal(t.existing, cs[0]);
  });
  it('another profile never replaces it: it gets its own course with a derived ID', () => {
    const cs = [course('x', 'p1')], t = importTarget(cs, nc('x'), 'p2');
    assert.equal(t.mode, 'copy-add'); assert.equal(t.id, 'x--p2'); assert.equal(t.existing, null); assert.equal(t.blocker, cs[0]);
  });
  it('the same is true when the other course is hidden', () => {
    const cs = [course('x', 'p1', 'private')];
    assert.equal(importTarget(cs, nc('x'), 'p2').mode, 'copy-add');
  });
  it('the second import by the same profile updates that profile\'s own copy', () => {
    const cs = [course('x', 'p1'), course('x--p2', 'p2')], t = importTarget(cs, nc('x'), 'p2');
    assert.equal(t.mode, 'copy-update'); assert.equal(t.id, 'x--p2'); assert.equal(t.existing, cs[1]); assert.equal(t.blocker, cs[0]);
  });
  it('three owners get three separate courses', () => {
    const cs = [course('x', 'p1'), course('x--p2', 'p2')];
    const t = importTarget(cs, nc('x'), 'p3');
    assert.equal(t.mode, 'copy-add'); assert.equal(t.id, 'x--p3');
  });
  it('a derived ID that is taken by someone else gets a number', () => {
    const cs = [course('x', 'p1'), course('x--p2', 'someone')], t = importTarget(cs, nc('x'), 'p2');
    assert.equal(t.mode, 'copy-add'); assert.equal(t.id, 'x--p2-2');
    const cs2 = [...cs, course('x--p2-2', 'p2')], t2 = importTarget(cs2, nc('x'), 'p2');
    assert.equal(t2.mode, 'copy-update'); assert.equal(t2.id, 'x--p2-2');
  });
  it('is blocked, not looping, if no free ID exists', () => {
    const cs = [course('x', 'p1'), course('x--p2', 'z')];
    for (let n = 2; n <= 1000; n++) cs.push(course('x--p2-' + n, 'z'));
    const t = importTarget(cs, nc('x'), 'p2');
    assert.equal(t.mode, 'blocked'); assert.equal(t.id, null);
  });
  it('the original course is never in the result as something to replace', () => {
    for (const vis of ['public', 'private']) {
      const cs = [course('x', 'p1', vis)];
      assert.notEqual(importTarget(cs, nc('x'), 'p2').existing, cs[0]);
    }
  });
  it('a course with no owner is nobody\'s: another profile gets a copy', () => {
    const t = importTarget([{ id: 'x', secs: [], qs: [] }], nc('x'), 'p2');
    assert.equal(t.mode, 'copy-add');
  });
  it('copes with a bad library list', () => {
    for (const cs of [null, undefined, 5, [null, 3, 'a'], {}]) assert.equal(importTarget(cs, nc('x'), 'p1').mode, 'add');
  });
  it('does not change the library or the new course', () => {
    const cs = [course('x', 'p1')], n = nc('x'), before = JSON.stringify([cs, n]);
    importTarget(cs, n, 'p2');
    assert.equal(JSON.stringify([cs, n]), before);
  });
});

describe('ownerLabel', () => {
  const profiles = [{ id: 'p1', name: 'Me' }, { id: 'p2', name: 'Sara' }];
  it('is the owner\'s name', () => assert.equal(ownerLabel(profiles, { owner: 'p2' }), 'Sara'));
  it('says "unknown owner" for a missing profile, a missing owner or a bad list', () => {
    assert.equal(ownerLabel(profiles, { owner: 'gone' }), 'unknown owner');
    assert.equal(ownerLabel(profiles, {}), 'unknown owner');
    assert.equal(ownerLabel(null, { owner: 'p1' }), 'unknown owner');
    assert.equal(ownerLabel([null, { id: 'p1' }], { owner: 'p1' }), 'unknown owner');
  });
});

const SAMPLE = readFileSync(join(repoRoot, 'examples', 'sample-course.md'), 'utf8');
const CID = 'cx';
const rec = () => ({ done: { m1: 1, m2: 1 }, rec: { m1: { best: 90 }, m2: { best: 85 } }, rv: { m1: {}, m2: {} }, dt: { m1: 1, m2: 2 }, seen: ['sample-q-1', 'sample-q-3', 'sample-q-4'], att: [{ t: 1 }], run: 1, ach: ['a'], diag: { lv: 1 } });
const prog = () => ({ p1: { [CID]: rec() }, p2: { [CID]: rec() }, p3: { [CID]: { done: {}, att: [] } }, p4: {} });
const OLD = parseCourse(SAMPLE).course;
const CHANGED = parseCourse(SAMPLE.replace('| 1 | B | D1 |', '| 1 | C | D1 |')).course;
const d = courseDiff(OLD, CHANGED);

describe('reimportCounts', () => {
  it('splits the owner\'s own progress from everyone else\'s', () => {
    assert.equal(JSON.stringify(reimportCounts(prog(), CID, 'p1')), JSON.stringify({ mine: 1, others: 1 }));
    assert.equal(JSON.stringify(reimportCounts(prog(), CID, 'p9')), JSON.stringify({ mine: 0, others: 2 }));
    assert.equal(JSON.stringify(reimportCounts(null, CID, 'p1')), JSON.stringify({ mine: 0, others: 0 }));
  });
});

describe('applyReimport with the owner scope', () => {
  it('public course (wide): the choice applies to every profile with progress', () => {
    const P = prog(), out = {};
    assert.equal(applyReimport(P, CID, d, 'reset', 'p1', true, out), 2);
    assert.equal(P.p1[CID].run, 2); assert.equal(P.p2[CID].run, 2);
    assert.equal(out.reset, 2); assert.equal(out.kept, 0);
  });
  it('hidden course (not wide): the owner is reset, other profiles only cleaned the keep way', () => {
    const P = prog(), out = {};
    assert.equal(applyReimport(P, CID, d, 'reset', 'p1', false, out), 2);
    assert.equal(P.p1[CID].run, 2); assert.equal(Object.keys(P.p1[CID].done).length, 0);
    assert.equal(P.p2[CID].run, 1, 'the other profile is not reset');
    assert.deepEqual(Object.keys(P.p2[CID].done), ['m2'], 'only the changed module is cleared');
    assert.equal(P.p2[CID].att.length, 1);
    assert.equal(out.reset, 1); assert.equal(out.kept, 1);
  });
  it('hidden course, owner has no progress: other profiles are still cleaned, nobody is reset', () => {
    const P = prog(); P.p1 = {};
    const out = {};
    applyReimport(P, CID, d, 'reset', 'p1', false, out);
    assert.equal(out.reset, 0); assert.equal(out.kept, 1);
    assert.equal(P.p2[CID].run, 1);
  });
  it('hidden course with "keep": everyone is cleaned the keep way', () => {
    const P = prog(), out = {};
    applyReimport(P, CID, d, 'keep', 'p1', false, out);
    assert.equal(out.reset, 0); assert.equal(out.kept, 2);
    assert.equal(P.p1[CID].run, 1); assert.equal(P.p2[CID].run, 1);
  });
  it('other courses are never touched, in either scope', () => {
    for (const wide of [true, false]) {
      const P = prog(); P.p1.other = rec(); P.p2.other = rec(); const before = JSON.stringify([P.p1.other, P.p2.other]);
      applyReimport(P, CID, d, 'reset', 'p1', wide);
      assert.equal(JSON.stringify([P.p1.other, P.p2.other]), before);
    }
  });
  it('the old four-argument call still means "every profile"', () => {
    const P = prog();
    assert.equal(applyReimport(P, CID, d, 'reset'), 2);
  });
});

describe('reimportEffect with the owner scope', () => {
  it('counts what would change without changing it', () => {
    const P = prog(), before = JSON.stringify(P);
    assert.equal(reimportEffect(P, CID, d, 'reset', 'p1', true), 2);
    assert.equal(reimportEffect(P, CID, d, 'reset', 'p1', false), 2);
    assert.equal(JSON.stringify(P), before);
  });
  it('is 0 for a hidden course when nobody has progress', () => {
    assert.equal(reimportEffect({ p1: {}, p2: {} }, CID, d, 'reset', 'p1', false), 0);
  });
});
