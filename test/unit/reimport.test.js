// T1.6 (finding F-06): re-importing a course that is already in the library.
//
// What this covers (CORE helpers only): courseDiff (what changed between two versions of a course), diffLines, defaultChoice,
// resetRecord, keepRecord, applyReimport, reimportEffect and reimportProfiles, using the real parser on the sample course with
// edits, plus hand-built progress records for several profiles and courses.
// What it does NOT cover: the import preview, the radio buttons, the safety-copy download or the library note (they are
// outside CORE; see test/e2e/reimport.test.js, which CI runs, and the notes in docs/REIMPORT.md).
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
runInContext(html.slice(a + 8, b) + '\n;globalThis.__C__ = {parseCourse,courseDiff,diffLines,defaultChoice,resetRecord,keepRecord,applyReimport,reimportEffect,reimportProfiles,recHasProgress};', ctx);
const { parseCourse, courseDiff, diffLines, defaultChoice, resetRecord, keepRecord, applyReimport, reimportEffect, reimportProfiles, recHasProgress } = ctx.__C__;
const plain = x => JSON.parse(JSON.stringify(x));

const SAMPLE = readFileSync(join(repoRoot, 'examples', 'sample-course.md'), 'utf8');
const load = t => { const r = parseCourse(t); assert.equal(r.rep.errors.length, 0, 'fixture must parse: ' + r.rep.errors.join('; ')); return r.course; };
const edit = (from, to) => { assert.ok(SAMPLE.includes(from), 'fixture text not found: ' + from); return SAMPLE.replace(from, to); };
const without = (text, start, end) => { const i = text.indexOf(start), j = text.indexOf(end); assert.ok(i !== -1 && j > i, 'cut markers'); return text.slice(0, i) + text.slice(j); };
const OLD = load(SAMPLE);
const CID = OLD.id;

// Module 2 and its two questions removed.
const noMod2 = (() => {
  let t = without(SAMPLE, '## Module 2', '## Practice Lab');
  t = t.split('\n').filter(l => !/^\*\*Q[45]\./.test(l) && !/^\| [45] \|/.test(l)).join('\n');
  return t;
})();
// Module 2 text removed, its questions left in the file. (In the sample the diagnostic lives in Module 2, so the diagnostic goes too.)
const modOnly = without(SAMPLE, '## Module 2', '## Practice Lab');
// Hand-built: a module removed while every question stays exactly the same.
const two = { id: 'c', secs: [{ id: 'm1', kind: 'module', title: 'One', md: 'a', dom: 'D1' }, { id: 'm2', kind: 'module', title: 'Two', md: 'b', dom: 'D2' }],
  qs: [{ n: 1, uid: 'q1', type: 'mcq', stem: 's', opts: { A: '1' }, ans: 'A', scored: true, mod: 'm1', dom: 'D1' }, { n: 2, uid: 'q2', type: 'mcq', stem: 't', opts: { A: '1' }, ans: 'A', scored: true, mod: 'm2', dom: 'D2' }] };
const oneOnly = JSON.parse(JSON.stringify(two)); oneOnly.secs.pop();

function progress() {
  const rec = () => ({
    done: { m1: 1, m2: 1 },
    rec: { m1: { best: 90, tries: 2 }, m2: { best: 80, tries: 1 } },
    rv: { m1: { stage: 1, due: 5, last: 1 }, m2: { stage: 2, due: 9, last: 2 } },
    dt: { m1: 5, m2: 6 },
    seen: ['sample-q-1', 'sample-q-3', 'sample-q-4'],
    att: [{ t: 1, got: 1, max: 2, ev: 'recap', run: 1 }],
    run: 1, ach: ['first'], diag: { lv: 1 }
  });
  return { p1: { [CID]: rec(), other: rec() }, p2: { [CID]: rec() }, p3: {}, p4: { other: rec() }, p5: { [CID]: { done: {}, att: [] } } };
}

describe('courseDiff: what changed', () => {
  it('identical courses: nothing changed, no choice needed', () => {
    const d = courseDiff(OLD, load(SAMPLE));
    assert.equal(d.same, true);
    assert.equal(d.needsChoice, false);
    assert.equal(d.questions, false);
    assert.equal(plain(d.affected).length, 0);
  });
  it('a changed answer key marks the question and its module', () => {
    const d = courseDiff(OLD, load(edit('| 1 | B | D1 |', '| 1 | C | D1 |')));
    assert.equal(d.qChanged, 1);
    assert.equal(d.questions, true);
    assert.deepEqual(plain(d.affected), ['m1']);
    assert.deepEqual(plain(d.staleSeen), ['sample-q-1']);
    assert.equal(d.needsChoice, true);
    assert.equal(d.same, false);
  });
  it('a changed question text marks the question and its module', () => {
    const d = courseDiff(OLD, load(edit('A word is 4 bytes.', 'A word is 8 bytes.')));
    assert.equal(d.qChanged, 1);
    assert.deepEqual(plain(d.affected), ['m1']);
    assert.deepEqual(plain(d.staleSeen), ['sample-q-3']);
  });
  it('a changed option text counts as a change', () => {
    const d = courseDiff(OLD, load(edit('**Q1.** How many bits are in a byte? (mcq) A. 4 · B. 8 · C. 16 · D. 32', '**Q1.** How many bits are in a byte? (mcq) A. 4 · B. 8 · C. 16 · D. 64')));
    assert.equal(d.qChanged, 1);
  });
  it('a changed explanation (the "why") does not count', () => {
    const d = courseDiff(OLD, load(edit('A byte is eight bits. |', 'Eight bits make a byte. |')));
    assert.equal(d.qChanged, 0);
    assert.equal(d.questions, false);
    assert.equal(d.needsChoice, false);
  });
  it('a module and its questions removed', () => {
    const d = courseDiff(OLD, load(noMod2));
    assert.deepEqual(plain(d.modsRemoved).map(m => m.id), ['m2']);
    assert.equal(d.qRemoved, 2);
    assert.equal(d.questions, true);
    assert.deepEqual(plain(d.staleSeen).sort(), ['sample-q-4', 'sample-q-5']);
    assert.equal(d.needsChoice, true);
  });
  it('a module removed but its questions left: needs a choice, questions unchanged', () => {
    const d = courseDiff(two, oneOnly);
    assert.deepEqual(plain(d.modsRemoved).map(m => m.id), ['m2']);
    assert.equal(d.questions, false);
    assert.equal(d.needsChoice, true);
    assert.equal(defaultChoice(d), 'keep');
  });
  it('removing the sample\'s Module 2 text also removes its diagnostic, and says so', () => {
    const d = courseDiff(OLD, load(modOnly));
    assert.deepEqual(plain(d.modsRemoved).map(m => m.id), ['m2']);
    assert.equal(d.diagChanged, true);
  });
  it('a module added: progress is not affected, no choice', () => {
    const t = SAMPLE.replace('## Practice Lab', '## Module 3 · Extra\n\n**link:** D3\n\nNew text.\n\n## Practice Lab');
    const d = courseDiff(OLD, load(t));
    assert.deepEqual(plain(d.modsAdded).map(m => m.id), ['m3']);
    assert.equal(d.needsChoice, false);
    assert.equal(d.same, false);
  });
  it('a module renamed or its text edited: progress is not affected, no choice', () => {
    const d1 = courseDiff(OLD, load(edit('Module 2 · Colour models', 'Module 2 · Colour theory')));
    assert.equal(d1.modsRenamed.length, 1);
    assert.equal(d1.needsChoice, false);
    const d2 = courseDiff(OLD, load(edit('Hex colour codes are RGB written in base 16.', 'Hex codes are base-16 RGB.')));
    assert.equal(d2.textEdited, 1);
    assert.equal(d2.needsChoice, false);
    assert.equal(d2.same, false);
  });
  it('a question added to a module marks that module', () => {
    const t = SAMPLE.replace('## Answer Key', '**Q6.** Which unit is 1000 bytes? (mcq) A. KB · B. MB · C. GB · D. TB\n\n## Answer Key').replace('| 5 | B | D2 | CMYK is the subtractive model. |', '| 5 | B | D2 | CMYK is the subtractive model. |\n| 6 | A | D1 | A kilobyte. |');
    const d = courseDiff(OLD, load(t));
    assert.equal(d.qAdded, 1);
    assert.equal(d.questions, true);
  });
  it('a changed diagnostic counts as a question change and is reported', () => {
    const n = load(SAMPLE); n.diag = { items: [{ n: 1 }] };
    const d = courseDiff(OLD, n);
    assert.equal(d.diagChanged, true);
    assert.equal(d.questions, true);
    assert.ok(diffLines(d).some(l => /diagnostic/i.test(l)));
  });
  it('a question that belongs to no module can change without marking a module', () => {
    const o = { id: 'c', secs: [{ id: 'm1', kind: 'module', title: 'M', md: 'x', dom: 'D1' }], qs: [{ n: 1, type: 'mcq', stem: 'a', opts: {}, ans: 'A', scored: true }] };
    const n = JSON.parse(JSON.stringify(o)); n.qs[0].stem = 'b';
    const d = courseDiff(o, n);
    assert.equal(d.qChanged, 1);
    assert.equal(plain(d.affected).length, 0);
    assert.equal(defaultChoice(d), 'reset');
  });
  it('questions are matched by their stable ID, so renumbering alone is not a change', () => {
    const o = { id: 'c', secs: [], qs: [{ n: 1, uid: 'u1', type: 'mcq', stem: 'a', opts: {}, ans: 'A' }, { n: 2, uid: 'u2', type: 'mcq', stem: 'b', opts: {}, ans: 'B' }] };
    const n = { id: 'c', secs: [], qs: [{ n: 1, uid: 'u2', type: 'mcq', stem: 'b', opts: {}, ans: 'B' }, { n: 2, uid: 'u1', type: 'mcq', stem: 'a', opts: {}, ans: 'A' }] };
    const d = courseDiff(o, n);
    assert.equal(d.questions, false);
  });
  it('copes with missing or garbage input', () => {
    for (const [x, y] of [[null, null], [undefined, {}], [{}, { secs: 5, qs: 'no' }], [{ secs: [null, 3, { kind: 'module' }], qs: [null, 7] }, {}], ['a', 'b']]) {
      assert.doesNotThrow(() => courseDiff(x, y));
      assert.doesNotThrow(() => diffLines(courseDiff(x, y)));
    }
    assert.equal(courseDiff(null, null).same, true);
  });
});

describe('defaultChoice and diffLines', () => {
  it('reset when questions changed, otherwise keep', () => {
    assert.equal(defaultChoice(courseDiff(OLD, load(edit('| 1 | B | D1 |', '| 1 | C | D1 |')))), 'reset');
    assert.equal(defaultChoice(courseDiff(OLD, load(noMod2))), 'reset');
    assert.equal(defaultChoice(courseDiff(two, oneOnly)), 'keep');
    assert.equal(defaultChoice(courseDiff(OLD, load(SAMPLE))), 'keep');
  });
  it('describes the changes in plain words', () => {
    assert.deepEqual(plain(diffLines(courseDiff(OLD, load(SAMPLE)))), ['No changes to the modules or questions.']);
    const l = diffLines(courseDiff(OLD, load(noMod2)));
    assert.ok(l.some(x => /1 module removed: Module 2/.test(x)), l.join('|'));
    assert.ok(l.some(x => /Questions: 0 added, 2 removed, 0 changed\./.test(x)), l.join('|'));
  });
  it('shortens a long list of module names', () => {
    const o = { id: 'c', secs: [], qs: [] };
    const n = { id: 'c', secs: Array.from({ length: 8 }, (_, i) => ({ id: 'm' + i, kind: 'module', title: 'T' + i, md: 'x' })), qs: [] };
    const l = diffLines(courseDiff(o, n));
    assert.match(l[0], /8 modules added: T0, T1, T2, T3, T4 and 3 more\./);
  });
});

describe('resetRecord (the same reset as the "Reset this course" button)', () => {
  it('starts a new attempt and clears progress; history and achievements stay', () => {
    const r = progress().p1[CID];
    resetRecord(r);
    assert.equal(r.run, 2);
    for (const f of ['done', 'rec', 'rv', 'dt']) assert.equal(Object.keys(r[f]).length, 0, f);
    assert.equal(r.seen.length, 0);
    assert.equal('diag' in r, false);
    assert.equal(r.att.length, 1);
    assert.equal(r.ach.length, 1);
  });
  it('a record with no run number goes to 2', () => assert.equal(resetRecord({ done: {}, att: [] }).run, 2));
});

describe('keepRecord', () => {
  it('drops removed and recap-changed modules and stale seen marks only', () => {
    const d = courseDiff(OLD, load(edit('A word is 4 bytes.', 'A word is 8 bytes.')));
    const r = keepRecord(progress().p1[CID], d);
    assert.deepEqual(Object.keys(r.done), ['m2']);
    assert.deepEqual(Object.keys(r.rec), ['m2']);
    assert.deepEqual(Object.keys(r.rv), ['m2']);
    assert.deepEqual(Object.keys(r.dt), ['m2']);
    assert.deepEqual(plain(r.seen), ['sample-q-1', 'sample-q-4']);
    assert.equal(r.att.length, 1);
    assert.equal(r.ach.length, 1);
    assert.equal(r.run, 1);
    assert.ok(r.diag, 'diagnostic result stays when the diagnostic did not change');
  });
  it('drops a removed module', () => {
    const r = keepRecord(progress().p1[CID], courseDiff(two, oneOnly));
    assert.deepEqual(Object.keys(r.done), ['m1']);
    assert.deepEqual(Object.keys(r.rec), ['m1']);
    assert.deepEqual(plain(r.seen), ['sample-q-1', 'sample-q-3', 'sample-q-4']);
    assert.ok(r.diag);
  });
  it('drops the learner\'s diagnostic result when the diagnostic changed', () => {
    const n = load(SAMPLE); n.diag = { items: [{ n: 1 }] };
    assert.equal('diag' in keepRecord(progress().p1[CID], courseDiff(OLD, n)), false);
  });
  it('copes with records that lack fields', () => {
    const d = courseDiff(OLD, load(noMod2));
    assert.doesNotThrow(() => keepRecord({}, d));
    assert.doesNotThrow(() => keepRecord({ done: null, rec: 5, seen: 'x' }, d));
  });
  it('seen marks are compared as text, so a number and a string match', () => {
    const o = { id: 'c', secs: [], qs: [{ n: 7, type: 'mcq', stem: 'a', opts: {}, ans: 'A' }] };
    const n = { id: 'c', secs: [], qs: [{ n: 7, type: 'mcq', stem: 'b', opts: {}, ans: 'A' }] };
    const r = keepRecord({ seen: [7, 8] }, courseDiff(o, n));
    assert.deepEqual(plain(r.seen), [8]);
  });
});

describe('applyReimport', () => {
  it('reset: every profile with progress in this course is reset; other courses, empty records and absent profiles are not touched', () => {
    const P = progress(), d = courseDiff(OLD, load(noMod2));
    const other = JSON.stringify([P.p1.other, P.p4.other, P.p5, P.p3]);
    const n = applyReimport(P, CID, d, 'reset');
    assert.equal(n, 2, 'p1 and p2 only; p5 has no progress');
    assert.equal(P.p1[CID].run, 2);
    assert.equal(P.p2[CID].run, 2);
    assert.equal(JSON.stringify([P.p1.other, P.p4.other, P.p5, P.p3]), other);
  });
  it('keep: only the affected records change', () => {
    const P = progress(), d = courseDiff(OLD, load(noMod2));
    const n = applyReimport(P, CID, d, 'keep');
    assert.equal(n, 2);
    assert.deepEqual(Object.keys(P.p1[CID].done), ['m1']);
    assert.equal(P.p1.other.done.m2, 1);
  });
  it('keep with nothing to drop changes nothing', () => {
    const P = progress(), before = JSON.stringify(P);
    const d = courseDiff(OLD, load(edit('Module 2 · Colour models', 'Module 2 · Colour theory')));
    assert.equal(applyReimport(P, CID, d, 'keep'), 0);
    assert.equal(JSON.stringify(P), before);
  });
  it('bad progress objects are ignored', () => {
    const d = courseDiff(OLD, load(noMod2));
    for (const P of [null, undefined, 5, [], { p: null }, { p: 7 }, { p: { [CID]: null } }]) assert.doesNotThrow(() => applyReimport(P, CID, d, 'reset'));
  });
});

describe('reimportEffect and reimportProfiles', () => {
  it('reports how many records would change without changing anything', () => {
    const P = progress(), d = courseDiff(OLD, load(noMod2)), before = JSON.stringify(P);
    assert.equal(reimportEffect(P, CID, d, 'reset'), 2);
    assert.equal(reimportEffect(P, CID, d, 'keep'), 2);
    assert.equal(JSON.stringify(P), before);
  });
  it('is 0 when no profile has progress in the course', () => {
    const P = { p1: { other: progress().p1.other }, p2: {} };
    assert.equal(reimportEffect(P, CID, courseDiff(OLD, load(noMod2)), 'reset'), 0);
    assert.equal(reimportProfiles(P, CID), 0);
  });
  it('counts profiles with progress in this course', () => {
    assert.equal(reimportProfiles(progress(), CID), 2);
    assert.equal(reimportProfiles(null, CID), 0);
  });
  it('recHasProgress', () => {
    assert.equal(recHasProgress({ done: {}, att: [] }), false);
    assert.equal(recHasProgress(null), false);
    for (const r of [{ done: { m1: 1 } }, { att: [1] }, { seen: ['a'] }, { rec: { m1: {} } }, { diag: {} }, { rv: { m1: {} } }, { dt: { m1: 1 } }]) assert.equal(recHasProgress(r), true, JSON.stringify(r));
  });
});
