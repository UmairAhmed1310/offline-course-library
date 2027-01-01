// PKG-18: review sampling. Synthetic data only.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, cpSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makePlan, planIsSound, sampleStatus, run } from '../../tools/review-sample.mjs';
import { AREAS, readCourse, newRecord, setItem, move } from '../../tools/course-review.mjs';

const GOLDEN = fileURLToPath(new URL('../fixtures/package/golden', import.meta.url));
const ids = n => Array.from({ length: n }, (_, i) => `course-${i}`);
const opts = { wave: 'wave-1', seed: 'synthetic-seed' };
const course = readCourse(GOLDEN), ID = course.id, when = { role: 'reviewer', date: '2026-12-01' };
const started = () => move(newRecord(course), course, 'in-review', when);
const approved = () => move(AREAS.reduce((r, a) => setItem(r, course, a, 'pass'), started()), course, 'reviewed', { ...when, reviewer: 'Synthetic Reviewer' });
const rejected = () => move(setItem(started(), course, 'sources', 'fail', 'dead link'), course, 'rejected', { ...when, reason: 'sources' });
const one = makePlan([ID], opts);

describe('review sampling', () => {
  it('takes at least the percentage, rounded up', () => {
    for (const [n, size] of [[1, 1], [9, 1], [10, 1], [11, 2], [29, 3], [34, 4], [100, 10]]) assert.equal(makePlan(ids(n), opts).sample.length, size, String(n));
    assert.equal(makePlan(ids(10), { ...opts, percent: 25 }).sample.length, 3);
    assert.equal(makePlan(ids(10), { ...opts, percent: 100 }).sample.length, 10);
  });
  it('is repeatable whatever the order, and moves with the seed and the wave', () => {
    const a = makePlan(ids(100), opts);
    assert.deepEqual(makePlan(ids(100).reverse(), opts), a);
    assert.notDeepEqual(makePlan(ids(100), { ...opts, seed: 'other' }).sample, a.sample);
    assert.notDeepEqual(makePlan(ids(100), { ...opts, wave: 'wave-2' }).sample, a.sample);
    assert.ok(a.sample.every(i => a.courses.includes(i)));
  });
  it('refuses less than 10 percent and bad input', () => {
    for (const bad of [{ percent: 9 }, { percent: 101 }, { percent: 10.5 }, { percent: NaN }, { seed: '' }, { wave: undefined }])
      assert.throws(() => makePlan(ids(5), { ...opts, ...bad }), JSON.stringify(bad));
    for (const bad of [[], ['A b'], ['../x'], ['a', 'a'], [1]]) assert.throws(() => makePlan(bad, opts), JSON.stringify(bad));
  });
  it('refuses a plan that was edited', () => {
    const p = makePlan(ids(30), opts), other = p.courses.find(i => !p.sample.includes(i));
    assert.ok(planIsSound(p));
    for (const bad of [{ ...p, sample: [other, ...p.sample.slice(1)].sort() }, { ...p, sample: p.sample.slice(1) }, { ...p, percent: 5 }, { ...p, extra: 1 }, null])
      { assert.equal(planIsSound(bad), false); assert.throws(() => sampleStatus(bad, () => null), /does not match/); }
  });
  it('counts only reviews that apply to the files as they are', () => {
    const s = record => sampleStatus(one, () => record && { record, course });
    assert.deepEqual([s(approved()).complete, s(approved()).clean], [true, true]);
    assert.deepEqual([s(rejected()).complete, s(rejected()).clean, s(rejected()).failed.sources], [true, false, 1]);
    for (const r of [null, newRecord(course), started()]) assert.deepEqual([s(r).complete, s(r).open], [false, [ID]]);
    assert.deepEqual(s({ ...approved(), content_sha256: '0'.repeat(64) }).unusable, [ID]);
    assert.deepEqual(s({ ...approved(), checklist: {} }).unusable, [ID]);
    assert.deepEqual(sampleStatus(makePlan(['other-course'], opts), () => ({ record: approved(), course })).unusable, ['other-course']);
    assert.deepEqual(sampleStatus(one, () => { throw new Error('unreadable'); }).unusable, [ID]);
  });
  it('command: picks once, then checks records against course folders', () => {
    const d = mkdtempSync(join(tmpdir(), 'smp-')), plan = join(d, 'plan.json'), list = join(d, 'ids.txt'), recs = join(d, 'recs'), courses = join(d, 'courses');
    mkdirSync(recs); cpSync(GOLDEN, join(courses, ID), { recursive: true });
    writeFileSync(list, `${ID}\r\n\n`);
    const log = [], r = (...a) => run(a, m => log.push(m));
    assert.equal(r('pick', plan, list, '--wave', 'w', '--seed', 's'), 0, log.at(-1));
    assert.equal(r('pick', plan, list, '--wave', 'w', '--seed', 's'), 1);
    assert.equal(r('check', plan, recs, courses), 1);
    writeFileSync(join(recs, `${ID}.json`), JSON.stringify(approved()));
    assert.equal(r('check', plan, recs, courses), 0, log.at(-1));
    writeFileSync(join(recs, `${ID}.json`), JSON.stringify(rejected()));
    assert.equal(r('check', plan, recs, courses), 1);
    writeFileSync(join(recs, `${ID}.json`), JSON.stringify(approved()));
    appendFileSync(join(courses, ID, 'resources.json'), ' ');
    assert.equal(r('check', plan, recs, courses), 1);
    assert.equal(r('pick', join(d, 'p2.json'), list, '--wave', 'w', '--seed', 's', '--percent', '5'), 1);
    assert.equal(r(), 2);
    assert.equal(r('pick', plan, list, '--force', 'x'), 2);
    assert.equal(JSON.parse(readFileSync(plan, 'utf8')).contract, 'olib-review-sample/1');
  });
});
