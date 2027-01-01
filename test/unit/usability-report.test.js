// PKG-16 preparation: usability records. Synthetic data only.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { problemsIn, summarise, markdown, run, CONTRACT } from '../../tools/usability-report.mjs';

const session = (n, course = 'course-a', module1 = 'unaided', extra = {}) => ({ learner: 'P0' + n, date: '2027-01-15', device: 'phone', consent: true, offline_checked: true,
  courses: [{ course_id: course, module1, minutes: 10 * n }], problems: [], ...extra });
const file = (...sessions) => ({ contract: CONTRACT, sessions });
const good = () => file(session(1, 'course-a'), session(2, 'course-b'), session(3, 'course-c'), session(4), session(5));

describe('usability records', () => {
  it('accepts a good file and the example in the kit', () => {
    assert.deepEqual(problemsIn(good()), []);
    const doc = readFileSync(new URL('../../docs/USABILITY-SESSION-KIT.md', import.meta.url), 'utf8');
    assert.deepEqual(problemsIn(JSON.parse(/```json\n([\s\S]*?)```/.exec(doc)[1])), []);
  });
  it('refuses what should not be counted', () => {
    const s = session(1), c = s.courses[0], p = { step: 'quiz', severity: 'minor', what: 'x' };
    for (const bad of [{ consent: false }, { consent: 'yes' }, { learner: 'Synthetic Person' }, { date: '2027-02-30' }, { device: 'watch' },
      { offline_checked: 'yes' }, { courses: [] }, { courses: [{ ...c, module1: 'done' }] }, { courses: [{ ...c, minutes: 0 }] }, { courses: [{ ...c, minutes: '5' }] },
      { courses: [{ ...c, course_id: 'A | B' }] }, { courses: [c, c] }, { name: 'x' }, { problems: undefined }, { problems: [{ ...p, severity: 'bad' }] },
      { problems: [{ ...p, step: 'x' }] }, { problems: [{ ...p, what: 'a\nb' }] }, { problems: [{ ...p, what: '<img>' }] }, { problems: [{ ...p, what: ' ' }] }])
      assert.notDeepEqual(problemsIn(file({ ...s, ...bad })), [], JSON.stringify(bad));
    assert.notDeepEqual(problemsIn({ contract: 'x', sessions: [] }), []);
    assert.notDeepEqual(problemsIn(file(null)), []);
    assert.notDeepEqual(problemsIn(file(s, s)), []);
  });
  it('needs five different learners and three courses finished unaided', () => {
    assert.equal(summarise(good()).met, true);
    const four = file(...good().sessions.slice(0, 4));
    assert.equal(summarise(four).met, false);
    const sameLearner = file(...four.sessions, { ...session(4, 'course-d'), date: '2027-01-16' });
    assert.deepEqual([summarise(sameLearner).learners, summarise(sameLearner).met], [4, false]);
    const helped = good(); helped.sessions[2].courses[0].module1 = 'helped';
    assert.deepEqual([summarise(helped).unaidedCourses, summarise(helped).met], [2, false]);
  });
  it('takes the median of unaided, timed results only', () => {
    const d = file(session(1), session(2), session(3, 'course-a', 'helped'), session(4), session(5));
    d.sessions[4].courses[0].minutes = null;
    const [a] = summarise(d).courses;
    assert.deepEqual([a.tried, a.unaided, a.helped, a.timed, a.median_minutes], [5, 4, 1, 3, 20]);
    const even = summarise(file(session(1), session(2), session(4), session(5))).courses[0];
    assert.equal(even.median_minutes, 30);
  });
  it('counts offline checks on phones only, and lists the worst problems first', () => {
    const d = good();
    d.sessions[0].device = 'computer'; d.sessions[1].offline_checked = false;
    d.sessions[0].problems = [{ step: 'quiz', severity: 'minor', what: 'small' }];
    d.sessions[1].problems = [{ step: 'offline', severity: 'blocked', what: 'would not open' }];
    const s = summarise(d);
    assert.equal(s.offlineOnPhone, 3);
    assert.deepEqual(s.problems.map(p => p.severity), ['blocked', 'minor']);
    const text = markdown(s);
    assert.ok(text.indexOf('would not open') < text.indexOf('small'));
    assert.ok(text.includes('are met') && text.includes('does not close T7.16'));
    assert.ok(markdown(summarise(file(session(1)))).includes('NOT met'));
  });
  it('command: writes once, refuses a bad file, never overwrites', () => {
    const dir = mkdtempSync(join(tmpdir(), 'use-')), src = join(dir, 's.json'), out = join(dir, 'r.md'), log = [];
    writeFileSync(src, JSON.stringify(good()));
    assert.equal(run([src, out], m => log.push(m)), 0);
    assert.equal(run([src, out], m => log.push(m)), 1);
    writeFileSync(src, JSON.stringify(file({ ...session(1), consent: false })));
    assert.equal(run([src, join(dir, 'x.md')], m => log.push(m)), 1);
    assert.equal(run([join(dir, 'missing')], () => {}), 1);
    assert.equal(run([], () => {}), 2);
  });
});
