// PKG-19: course review records. Synthetic names only.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, readFileSync, writeFileSync, appendFileSync, existsSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AREAS, readCourse, newRecord, setItem, move, stamp, courseProblems, recordProblems, summary, run, hashableCourse } from '../../tools/course-review.mjs';
import { appSource } from '../helpers/app-source.js';

const GOLDEN = fileURLToPath(new URL('../fixtures/package/golden', import.meta.url));
const NAME = 'Synthetic Reviewer';
const copy = () => { const d = mkdtempSync(join(tmpdir(), 'rev-')); cpSync(GOLDEN, d, { recursive: true }); return d; };
const edit = (dir, from, to) => { const p = join(dir, 'course.md'), t = readFileSync(p, 'utf8'); assert.ok(t.includes(from)); writeFileSync(p, t.replace(from, to)); };
const bump = dir => { edit(dir, '| course_version | 1.0 |', '| course_version | 1.1 |'); };
const rv = { role: 'reviewer', date: '2026-12-01' };
const started = c => move(newRecord(c), c, 'in-review', rv);
const ticked = c => AREAS.reduce((r, a) => setItem(r, c, a, 'pass'), started(c));
const approved = c => move(ticked(c), c, 'reviewed', { ...rv, reviewer: NAME });
const rejected = c => move(setItem(started(c), c, 'accuracy', 'fail', 'Answer key is wrong'), c, 'rejected', { ...rv, reason: 'Wrong facts' });

describe('course review record', () => {
  it('a new record is not-reviewed and well formed', () => {
    const r = newRecord(readCourse(GOLDEN));
    assert.equal(r.state, 'not-reviewed');
    assert.deepEqual(recordProblems(r), []);
  });
  it('nothing goes straight from not-reviewed to reviewed or rejected', () => {
    const c = readCourse(GOLDEN);
    for (const to of ['reviewed', 'rejected']) assert.throws(() => move(newRecord(c), c, to, { ...rv, reviewer: NAME, reason: 'x' }), /not allowed/);
  });
  it('only a reviewer may approve or reject', () => {
    const c = readCourse(GOLDEN);
    for (const role of ['coordinator', 'author', undefined])
      assert.throws(() => move(ticked(c), c, 'reviewed', { ...rv, role, reviewer: NAME }), /only reviewer/);
  });
  it('reviewed needs every area, a name and a date', () => {
    const c = readCourse(GOLDEN);
    for (const missing of AREAS) {
      const r = AREAS.filter(a => a !== missing).reduce((x, a) => setItem(x, c, a, 'pass'), started(c));
      assert.throws(() => move(r, c, 'reviewed', { ...rv, reviewer: NAME }), new RegExp('not_passed_' + missing));
    }
    const failed = setItem(ticked(c), c, 'sources', 'fail', 'No sources');
    assert.throws(() => move(failed, c, 'reviewed', { ...rv, reviewer: NAME }), /not_passed_sources/);
    for (const reviewer of [undefined, '', 'TBD', 'n/a', '—', 'A | B', 'a\nb'])
      assert.throws(() => move(ticked(c), c, 'reviewed', { ...rv, reviewer }), /name/, String(reviewer));
    for (const date of ['yesterday', '2026-13-01', '2026-02-30', '2026-11-01'])
      assert.throws(() => move(ticked(c), c, 'reviewed', { ...rv, date, reviewer: NAME }), /date/, date);
  });
  it('a fail needs a note; accuracy and safety always apply', () => {
    const c = readCourse(GOLDEN);
    assert.throws(() => setItem(started(c), c, 'sources', 'fail'), /note/);
    for (const a of ['accuracy', 'safety']) assert.throws(() => setItem(started(c), c, a, 'na'), /always applies/);
    assert.equal(setItem(started(c), c, 'accessibility', 'na').checklist.accessibility.result, 'na');
    assert.throws(() => setItem(started(c), c, 'style', 'pass'), /unknown area/);
    assert.throws(() => setItem(started(c), c, 'sources', 'ok'), /pass, fail or na/);
    assert.throws(() => setItem(newRecord(c), c, 'sources', 'pass'), /in-review/);
  });
  it('a rejection needs a reason and a failed item', () => {
    const c = readCourse(GOLDEN);
    assert.throws(() => move(ticked(c), c, 'rejected', { ...rv, reason: 'Bad' }), /failed checklist item/);
    assert.throws(() => move(setItem(started(c), c, 'safety', 'fail', 'Unsafe'), c, 'rejected', rv), /reason/);
    assert.equal(rejected(c).rejection_reason, 'Wrong facts');
  });
  it('a rejected course needs a new version before another round', () => {
    const d = copy(), c = readCourse(d), r = rejected(c), co = { role: 'coordinator', date: '2026-12-02' };
    assert.throws(() => move(r, c, 'not-reviewed', co), /new course_version/);
    bump(d);
    const again = move(r, readCourse(d), 'not-reviewed', co);
    assert.equal(again.course_version, '1.1');
    assert.deepEqual(again.checklist, {});
    assert.equal('rejection_reason' in again, false);
  });
  it('a changed course cannot be approved, stamped or ticked', () => {
    for (const file of ['course.md', 'diagnostic.json', 'resources.json', 'activities/act-quiz-layers.json', 'assets/browser-bar.svg', 'sims/lockout-sim.html']) {
      const d = copy(), r = ticked(readCourse(d));
      appendFileSync(join(d, file), '\nchanged\n');
      const c = readCourse(d);
      assert.deepEqual(courseProblems(r, c), ['content_changed'], file);
      assert.throws(() => move(r, c, 'reviewed', { ...rv, reviewer: NAME }), /changed/, file);
      assert.throws(() => setItem(r, c, 'sources', 'pass'), /changed/, file);
      assert.throws(() => stamp(r, c), /content_changed/, file);
    }
  });
  it('an added file counts as a change, and links are refused', () => {
    const d = copy(), r = approved(readCourse(d));
    writeFileSync(join(d, 'assets', 'extra.txt'), 'x');
    assert.deepEqual(courseProblems(r, readCourse(d)), ['content_changed']);
    symlinkSync('/etc/hostname', join(d, 'assets', 'link.txt'));
    assert.throws(() => readCourse(d), /links/);
  });
  it('after approval a change needs a new version, then a fresh round', () => {
    const d = copy(), r = approved(readCourse(d));
    edit(d, '# Safe Browsing Basics', '# Safe Browsing Basic');
    assert.throws(() => move(r, readCourse(d), 'in-review', rv), /new course_version/);
    bump(d);
    const again = move(r, readCourse(d), 'in-review', rv);
    assert.deepEqual([again.state, again.course_version, again.checklist, 'reviewer' in again], ['in-review', '1.1', {}, false]);
  });
  it('a record for another course or version does not apply', () => {
    const d = copy(), r = approved(readCourse(d));
    edit(d, '| course_id | safe-browsing-basics |', '| course_id | other-course |');
    assert.ok(courseProblems(r, readCourse(d)).includes('other_course'));
    assert.throws(() => move(r, readCourse(d), 'in-review', rv), /another course/);
  });
  it('a hand-edited record is refused', () => {
    const c = readCourse(GOLDEN), ok = approved(c);
    const forged = [
      { ...newRecord(c), state: 'reviewed', reviewer: NAME, reviewed_on: '2026-12-01' },
      { ...ok, history: [] }, { ...ticked(c), state: 'rejected', rejection_reason: 'x' },
      { ...ok, checklist: {} }, { ...ok, reviewer: 'TBD' }, { ...ok, extra: 1 },
      { ...ok, history: ok.history.slice(1) }, { ...ok, history: ok.history.map(h => ({ ...h, role: 'author' })) },
      { ...ok, contract: 'olib-course-review/2' }, { ...rejected(c), rejection_reason: '' }, null,
    ];
    for (const r of forged) { assert.notDeepEqual(recordProblems(r), [], JSON.stringify(r)); assert.throws(() => stamp(r, c)); }
  });
});

describe('stamping the course file', () => {
  const app = appSource();
  const cut = app.slice(app.indexOf('const PROV_F='), app.indexOf('// Library card.'));
  const provClean = new Function(cut + 'return provClean')();

  it('changes only the three review rows, and the app reads them', () => {
    const c = readCourse(GOLDEN), out = stamp(approved(c), c);
    const before = c.text.split('\n'), after = out.split('\n');
    assert.equal(after.length, before.length);
    assert.deepEqual(after.filter((l, i) => l !== before[i]), ['| review_status | reviewed |', `| reviewed_by | ${NAME} |`, '| reviewed_on | 2026-12-01 |']);
    const p = provClean({ review_status: 'reviewed', reviewed_by: NAME, reviewed_on: '2026-12-01' });
    assert.equal(p.review_status, 'reviewed');
  });
  it('stamping does not make the record stale', () => {
    const d = copy(), c = readCourse(d), r = approved(c);
    writeFileSync(join(d, 'course.md'), stamp(r, c));
    assert.deepEqual(courseProblems(r, readCourse(d)), []);
  });
  it('a rejected course is stamped without a reviewer name', () => {
    const c = readCourse(GOLDEN), out = stamp(rejected(c), c);
    assert.ok(out.includes('| review_status | rejected |') && out.includes('| reviewed_by |  |'));
  });
  it('line endings and a byte order mark are kept, and do not change the hash', () => {
    const d = copy(), p = join(d, 'course.md'), lf = readCourse(d);
    writeFileSync(p, '\uFEFF' + readFileSync(p, 'utf8').replace(/\n/g, '\r\n'));
    const c = readCourse(d);
    assert.equal(c.hash, lf.hash);
    const out = stamp(approved(c), c);
    assert.ok(out.startsWith('\uFEFF') && out.includes('| review_status | reviewed |\r\n'));
  });
  it('rows outside the metadata table stay part of the hash', () => {
    const t = readFileSync(join(GOLDEN, 'course.md'), 'utf8');
    const lesson = t.replace('## Library Data', '| review_status | lesson text |\n\n## Library Data');
    assert.ok(hashableCourse(lesson).includes('| review_status | lesson text |'));
    // and after the metadata table has ended (the ID | Kind table begins)
    assert.ok(hashableCourse(t + '\n| review_status | later row |\n').includes('| review_status | later row |'));
  });
  it('a course without the review rows is not stamped', () => {
    const d = copy();
    edit(d, '| reviewed_by |  |\n', '');
    const c = readCourse(d);
    assert.throws(() => stamp(approved(c), c), /once/);
  });
  it('summary counts states, lists rejections and never counts an invalid record', () => {
    const c = readCourse(GOLDEN);
    const s = summary([{ name: 'a', record: approved(c) }, { name: 'b', record: rejected(c) }, { name: 'c', record: { ...approved(c), checklist: {} } }]);
    assert.deepEqual(s.counts, { 'not-reviewed': 0, 'in-review': 0, reviewed: 1, rejected: 1 });
    assert.equal(s.rejected[0].reason, 'Wrong facts');
    assert.deepEqual(s.invalid, ['c']);
  });
});

describe('command line', () => {
  it('runs a whole review, keeps a backup and never overwrites', () => {
    const d = copy(), rec = join(mkdtempSync(join(tmpdir(), 'rec-')), 'r.json'), out = rec + '.course.md';
    const log = [], r = (...a) => run(a, m => log.push(m));
    assert.equal(r('new', d, rec), 0);
    assert.equal(r('new', d, rec), 1);
    assert.equal(r('move', rec, d, 'in-review', '--role', 'coordinator'), 0, log.at(-1));
    for (const a of AREAS) assert.equal(r('set', rec, d, a, 'pass'), 0);
    assert.equal(r('move', rec, d, 'reviewed', '--role', 'reviewer', '--reviewer', NAME), 0, log.at(-1));
    assert.ok(existsSync(rec + '.bak'));
    assert.equal(JSON.parse(readFileSync(rec + '.bak', 'utf8')).state, 'in-review');
    assert.equal(r('check', rec, d), 0);
    assert.equal(r('stamp', rec, d, out), 0);
    assert.equal(r('stamp', rec, d, out), 1);
    assert.equal(r('stamp', rec, d, join(d, 'course.md')), 1);
    assert.equal(r('status', rec), 0);
    appendFileSync(join(d, 'resources.json'), ' ');
    assert.equal(r('check', rec, d), 1);
    assert.equal(r('status', rec, rec + '.missing'), 1);
    assert.equal(r(), 2);
    assert.equal(r('move', rec, d, 'in-review', '--force', 'yes'), 2);
  });
});
