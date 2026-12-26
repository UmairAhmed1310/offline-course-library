// T1.15: provenance as the course file states it. Names here are roles, not people.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const core = html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/'));
const { PV, parseCourse, reparseCourse, refreshCourses, provClean, provShort, provLong, buildBackup, validateBackup } =
  new Function(core + ';return{PV,parseCourse,reparseCourse,refreshCourses,provClean,provShort,provLong,buildBackup,validateBackup}')();

const golden = readFileSync(new URL('../fixtures/golden/v1_course.md', import.meta.url), 'utf8');
const plain = readFileSync(new URL('../../examples/sample-course.md', import.meta.url), 'utf8');
const set = (text, k, v) => { const out = text.replace(new RegExp(`^\\| ${k} \\|.*$`, 'm'), `| ${k} | ${v} |`); assert.notEqual(out, text, k); return out; };
const reviewed = () => set(set(set(golden, 'review_status', 'reviewed'), 'reviewed_by', 'Subject Reviewer'), 'reviewed_on', '2026-11-20');
const prov = t => parseCourse(t).course.prov;

describe('reading provenance from a course file', () => {
  it('reads the listed fields of a generated course', () => {
    assert.deepEqual(prov(golden), { ai_generated: 'yes', review_status: 'not-reviewed', course_version: '1.0', generator: 'mastery-course-builder 0.7.0', generated_on: '2026-10-21', last_verified: '2026-10-21' });
  });
  it('reads Windows line endings the same way', () => assert.deepEqual(prov(golden.replace(/\n/g, '\r\n')), prov(golden)));
  it('adds nothing when the file says nothing', () => {
    assert.equal('prov' in parseCourse(plain).course, false);
  });
  it('keeps a review only with a reviewer and a date', () => {
    assert.equal(prov(reviewed()).review_status, 'reviewed');
    assert.equal(prov(reviewed()).reviewed_by, 'Subject Reviewer');
    for (const [k, v] of [['reviewed_by', ''], ['reviewed_by', '—'], ['reviewed_by', 'TBD'], ['reviewed_by', 'n/a'], ['reviewed_on', ''], ['reviewed_on', 'yesterday']]) {
      const p = prov(set(reviewed(), k, v));
      assert.equal('review_status' in p, false, k + '=' + v); assert.equal('reviewed_by' in p, false);
    }
  });
  it('drops values the workflow does not list', () => {
    for (const bad of ['teacher-verified', 'Reviewed', 'approved', 'toString', '__proto__']) assert.equal('review_status' in prov(set(golden, 'review_status', bad)), false, bad);
    assert.equal('ai_generated' in prov(set(golden, 'ai_generated', 'maybe')), false);
  });
  it('does not keep a reviewer name on a course that is not reviewed', () => {
    assert.equal('reviewed_by' in prov(set(golden, 'reviewed_by', 'Someone')), false);
  });
  it('never reads signature or content_hash, and limits length', () => {
    const p = provClean({ signature: 's', content_hash: 'h', generator: 'g'.repeat(500), extra: 'x', course_version: 7 });
    assert.deepEqual(p, { generator: 'g'.repeat(120) });
    for (const x of [null, 'yes', 1, {}, { signature: 's' }]) assert.equal(provClean(x), null);
  });
  it('does not take metadata-looking rows from the lesson text', () => {
    const t = plain.replace('## Module 2', '| review_status | reviewed |\n| reviewed_by | A |\n| reviewed_on | 2026-01-01 |\n\n## Module 2');
    assert.equal('prov' in parseCourse(t).course, false);
  });
});

describe('what is shown', () => {
  it('never shows "AI-generated" or a review claim the file did not make', () => {
    assert.equal(provShort(undefined), 'Source not stated');
    assert.equal(provLong(null), 'Source not stated.');
    assert.equal(provShort({ course_version: '1.0' }), '');
  });
  it('card: AI label and the state, but never "Reviewed"', () => {
    assert.equal(provShort(prov(golden)), 'AI-generated, Not reviewed');
    assert.equal(provShort(prov(set(golden, 'review_status', 'rejected'))), 'AI-generated, Not approved for use');
    assert.equal(provShort(prov(set(golden, 'review_status', 'in-review'))), 'AI-generated, Review in progress');
    assert.equal(provShort(prov(reviewed())), 'AI-generated');
  });
  it('course page: says it is the file’s claim and that the app cannot verify it', () => {
    const s = provLong(prov(reviewed()));
    assert.match(s, /^According to the course file: AI-generated · reviewed by Subject Reviewer on 2026-11-20 · course version 1\.0/);
    assert.match(s, /The app cannot verify this\.$/);
  });
  it('F7: for a course added from a package, "reviewed" is shown only as the package\'s unverified claim', () => {
    const s = provLong(prov(reviewed()), true);
    assert.match(s, /the package says it was reviewed by Subject Reviewer on 2026-11-20 \(not verified\)/);
    assert.doesNotMatch(s, /· reviewed by/);
    assert.equal(provLong(prov(golden), true), provLong(prov(golden)));
  });
  it('cleans stored values again before showing them', () => {
    assert.equal(provShort({ review_status: '<img src=x>' }), 'Source not stated');
  });
});

describe('stored courses', () => {
  it('a course with its source gets prov at the next start; one without is untouched', () => {
    assert.equal(PV, 2);
    const fresh = parseCourse(golden).course, older = { ...fresh, pv: 1 }; delete older.prov;
    const bare = { id: 'x', title: 'X', secs: [], qs: [] };
    const r = refreshCourses([older, bare], parseCourse);
    assert.deepEqual(r.courses[0].prov, fresh.prov); assert.equal(r.courses[0].pv, 2); assert.equal(r.changed, 1);
    assert.equal(r.courses[1], bare);
  });
  it('does not keep a stored prov that the source no longer states', () => {
    const c = { ...parseCourse(plain).course, pv: 1, prov: { review_status: 'not-reviewed' } };
    assert.equal('prov' in reparseCourse(c, parseCourse).course, false);
  });
  it('backups keep prov and clean a hostile one', () => {
    const c = parseCourse(reviewed()).course;
    const trip = course => {
      const state = { profiles: [{ id: 'p1', name: 'Me' }], active: 'p1', courses: [course], prog: {}, cats: [], roads: [], gone: {}, unl: {}, cfg: {} };
      const made = buildBackup(state, { appVersion: 't', now: 1 });
      assert.equal(made.ok, true, JSON.stringify(made.errors));
      const back = validateBackup(JSON.stringify(made.backup));
      assert.equal(back.ok, true, JSON.stringify(back.errors));
      return back.clean.state.courses[0];
    };
    assert.deepEqual(trip(c).prov, c.prov);
    assert.equal('prov' in trip({ ...c, prov: { review_status: 'reviewed', signature: 's' } }), false);
  });
});
