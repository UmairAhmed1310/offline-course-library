import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { appSource } from '../helpers/app-source.js';

// T1.12a: source retention (course.src, course.pv), reparseCourse, refreshCourses. Pure helpers in the CORE block.
const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const html = appSource();
const core = html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/'));
const ctx = createContext({});
runInContext(core + '\n;globalThis.__T__={PV,parseCourse,reparseCourse,refreshCourses};', ctx);
const { PV, parseCourse, reparseCourse, refreshCourses } = ctx.__T__;
const P = (x) => JSON.parse(JSON.stringify(x)); // results come from another vm realm
const sample = readFileSync(join(root, 'examples', 'sample-course.md'), 'utf8');
const stored = (extra = {}) => ({ ...P(parseCourse(sample).course), cat: 'Networks', imported: 1700000000000, owner: 'p1', vis: 'public', ...extra });
const parse = (t) => parseCourse(t);
const old = (c) => { const d = { ...c }; d.pv = 0; return d; }; // a course built by an older parser

describe('what parseCourse now keeps', () => {
  it('the exact file as src, and the parser version', () => {
    const c = parseCourse(sample).course;
    assert.equal(c.src, sample); assert.equal(c.pv, PV); assert.equal(PV, 2);
  });
  it('a file over 5 MB is still refused, so src never exceeds the backup limit', () => {
    const r = parseCourse('x'.repeat(5e6 + 1)); assert.ok(r.rep.errors.length && !r.course);
  });
});

describe('reparseCourse', () => {
  it('rebuilds a course from its source: same result, flagged as unchanged', () => {
    const c = stored(), r = reparseCourse(c, parse);
    assert.equal(r.ok, true); assert.equal(r.changed, false); assert.deepEqual(P(r.course), c);
  });
  it('keeps id, owner, visibility, password fields, import date, category and alias', () => {
    const c = stored({ vis: 'private', salt: 'ab', ph: 'cd', alias: 'old-alias', id: 'keep-this-id', owner: 'p9' });
    const r = reparseCourse(c, parse);
    assert.equal(r.ok, true);
    for (const k of ['id', 'vis', 'salt', 'ph', 'alias', 'owner', 'imported', 'cat', 'src']) assert.equal(r.course[k], c[k], k);
    const d = stored(); delete d.alias; assert.equal('alias' in reparseCourse(d, parse).course, false);
  });
  it('applies a parser change when module ids and question keys are the same', () => {
    const c = stored(), changedParser = (t) => { const r = parse(t); r.course.secs[1].md += '\nfixed text'; return r; };
    const r = reparseCourse(old(c), changedParser);
    assert.equal(r.ok, true); assert.equal(r.changed, true); assert.equal(r.course.pv, PV);
    assert.ok(r.course.secs[1].md.endsWith('fixed text'));
    assert.deepEqual(P(r.course.qs), c.qs);
  });
  it('refuses when a module id would change (progress is stored under it)', () => {
    const r = reparseCourse(old(stored()), (t) => { const x = parse(t); x.course.secs.find((s) => s.kind === 'module').id = 'mod-renamed'; return x; });
    assert.deepEqual(P(r), { ok: false, why: 'ids' });
  });
  it('refuses when a question key would change, is added or is removed', () => {
    const base = stored();
    assert.equal(reparseCourse(old(base), (t) => { const x = parse(t); x.course.qs[0].n = 999; x.course.qs[0].uid = undefined; return x; }).why, 'ids');
    assert.equal(reparseCourse(old(base), (t) => { const x = parse(t); x.course.qs.pop(); return x; }).why, 'ids');
    assert.equal(reparseCourse(old(base), (t) => { const x = parse(t); x.course.qs.push({ ...x.course.qs[0], n: 77, uid: 'new-q' }); return x; }).why, 'ids');
  });
  it('refuses a course with no source, a source that no longer parses, and a parser that throws', () => {
    assert.equal(reparseCourse({ ...stored(), src: undefined }, parse).why, 'nosrc');
    assert.equal(reparseCourse({ ...stored(), src: '' }, parse).why, 'nosrc');
    assert.equal(reparseCourse({ ...stored(), src: 'no title here' }, parse).why, 'parse');
    assert.equal(reparseCourse(stored(), () => { throw new Error('x'); }).why, 'parse');
    assert.equal(reparseCourse(null, parse).why, 'nosrc');
    assert.equal(reparseCourse(stored(), () => null).why, 'parse');
  });
  it('real parser, edited source: a text edit is applied', () => {
    const edited = sample.replace('(about 2 hours)', '(about 3 hours)');
    assert.notEqual(edited, sample);
    const t = reparseCourse({ ...stored(), src: edited, pv: 0 }, parse);
    assert.equal(t.ok, true); assert.equal(t.course.hours, 3); assert.equal(t.changed, true); assert.equal(t.course.src, edited);
  });
  it('real parser, edited source: removing a question (its row in the Library Data table) is refused', () => {
    const rows = sample.split('\n'), i = rows.findIndex((l) => /\bsample-q-5\b/.test(l));
    assert.ok(i > 0, 'the sample must have a Library Data row for sample-q-5');
    rows.splice(i, 1);
    const t = reparseCourse({ ...stored(), src: rows.join('\n'), pv: 0 }, parse);
    assert.deepEqual(P(t), { ok: false, why: 'ids' });
  });
  it('the rebuilt course always carries the stored source and the current parser version, whatever the parser returns', () => {
    const bare = (t) => { const x = parse(t); delete x.course.src; delete x.course.pv; return x; };
    const c = stored(), r = reparseCourse(old(c), bare);
    assert.equal(r.ok, true); assert.equal(r.course.src, c.src); assert.equal(r.course.pv, PV);
  });
  it('does not change the stored course it was given', () => {
    const c = stored(), before = JSON.stringify(c); reparseCourse(old(c), parse); assert.equal(JSON.stringify(c), before);
  });
});

describe('refreshCourses', () => {
  it('does nothing while every course is already at this parser version', () => {
    const cs = [stored(), stored({ id: 'b' })], r = refreshCourses(cs, parse);
    assert.equal(r.stamped, 0); assert.equal(r.changed, 0); assert.ok(r.courses[0] === cs[0] && r.courses[1] === cs[1]);
  });
  it('courses without a source pass through untouched (the same objects)', () => {
    const a = stored(); delete a.src; delete a.pv; const b = { ...a, id: 'b', pv: 0 };
    const r = refreshCourses([a, b], parse); assert.equal(r.stamped, 0); assert.ok(r.courses[0] === a && r.courses[1] === b);
  });
  it('rebuilds only courses with a source and an older parser version, and counts them', () => {
    const cur = stored({ id: 'cur' }), o1 = old(stored({ id: 'o1' })), o2 = old(stored({ id: 'o2' }));
    const bumped = (t) => { const x = parse(t); x.course.secs[1].md += '!'; return x; };
    const r = refreshCourses([cur, o1, o2], bumped);
    assert.equal(r.stamped, 2); assert.equal(r.changed, 2); assert.ok(r.courses[0] === cur);
    assert.equal(r.courses[1].pv, PV); assert.equal(r.courses[2].pv, PV); assert.equal(r.skipped.ids + r.skipped.parse, 0);
  });
  it('stamps a course whose rebuild is identical (so it is not tried again) without calling it changed', () => {
    const r = refreshCourses([old(stored())], parse); assert.equal(r.stamped, 1); assert.equal(r.changed, 0); assert.equal(r.courses[0].pv, PV);
  });
  it('leaves a course exactly as it was when its ids would change, and counts it', () => {
    const o = old(stored()), bad = (t) => { const x = parse(t); x.course.secs.find((s) => s.kind === 'module').id = 'zzz'; return x; };
    const r = refreshCourses([o], bad); assert.ok(r.courses[0] === o); assert.equal(r.skipped.ids, 1); assert.equal(r.stamped, 0);
    const broken = refreshCourses([{ ...o, src: 'nothing' }], parse); assert.equal(broken.skipped.parse, 1);
  });
  it('is idempotent and never changes its input list', () => {
    const cs = [old(stored())], before = JSON.stringify(cs), bumped = (t) => { const x = parse(t); x.course.secs[1].md += '!'; return x; };
    const r1 = refreshCourses(cs, bumped); assert.equal(JSON.stringify(cs), before);
    const r2 = refreshCourses(r1.courses, bumped); assert.equal(r2.stamped, 0); assert.ok(r2.courses[0] === r1.courses[0]);
  });
  it('survives junk in the list', () => {
    const r = refreshCourses([null, 5, 'x', {}, { src: 5 }], parse); assert.equal(r.courses.length, 5);
    assert.equal(refreshCourses(undefined, parse).courses.length, 0);
  });
});

describe('the app wiring (read from index.html)', () => {
  it('the course page offers the source file only when there is one', () => {
    assert.match(html, /\$\{typeof c\.src==='string'&&c\.src\?`<button data-a='mdx'/);
    assert.match(html, /else if\(a==='mdx'\)\{const c=C\(\);if\(c&&typeof c\.src==='string'&&c\.src\)dlf\(slug\(c\.title\)\+'\.md',c\.src/);
  });
  it('the startup refresh runs after the T1.2b migration and saves only when something was stamped', () => {
    const i = html.indexOf('T1.2b migration skipped'), j = html.indexOf('refreshCourses(S.courses,parseCourse)');
    assert.ok(i > 0 && j > i); assert.match(html.slice(j, j + 200), /if\(rf\.stamped\)\{S\.courses=rf\.courses;await save\(\)\}/);
  });
  it('the Backup cleaner keeps src and pv', () => {
    assert.match(html, /if\(typeof c\.src==='string'\)o\.src=c\.src\.slice\(0,BK\.text\);\s*\n\s*if\(Number\.isInteger\(c\.pv\)/);
  });
});
