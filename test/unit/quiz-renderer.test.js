import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { appSource } from '../helpers/app-source.js';

// PKG-06a: quiz items, marking and HTML (CORE block).
const html = appSource();
const ctx = createContext({ TextDecoder, TextEncoder, DecompressionStream });
runInContext("const esc=s=>String(s).replace(/[&<>\"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c]));\n"
  + html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')).replace(/^const esc=.*$/m, '')
  + '\n;globalThis.__Q__={qzItems,qzGrade,qzBody,qzSummary,pkActivities,actFrame};', ctx);
const { qzItems, qzGrade, qzBody, qzSummary, pkActivities, actFrame } = ctx.__Q__;
const gold = JSON.parse(readFileSync('test/fixtures/package/golden/activities/act-quiz-layers.json', 'utf8'));
const right = { i1: 'A', i2: ['C', 'B'], i3: 'false', i4: '20', i5: 'Only what the job needs.', i6: { b1: '  Log  In ' } };
const states = (a, r) => Array.from(qzGrade(a, r).items, (x) => x.state);
const one = (kind, key, extra = {}) => ({ type: 'quiz', data: { items: [{ id: 'x', kind, stem: 'Q', ...extra }] }, solution: { answers: { x: key } } });
const mark = (a, v) => states(a, { x: v })[0];

describe('PKG-06a quiz marking', () => {
  it('reads all six kinds of the golden quiz', () => {
    assert.deepEqual(Array.from(qzItems(gold), (q) => q.kind), ['mcq', 'multi', 'truefalse', 'numeric', 'short', 'fill']);
  });
  it('marks the right answers, and never marks the short answer', () => {
    assert.deepEqual(states(gold, right), ['right', 'right', 'right', 'right', 'self', 'right']);
    const r = qzGrade(gold, right); assert.deepEqual([r.right, r.marked, r.self], [5, 5, 1]);
    assert.match(r.items[4].model, /access/); assert.equal(r.items[4].criteria.length, 2);
  });
  it('marks wrong and empty answers', () => {
    assert.deepEqual(states(gold, { i1: 'B', i2: ['B'], i3: 'true', i4: '19', i5: 'x', i6: { b1: 'password' } }), ['wrong', 'wrong', 'wrong', 'wrong', 'self', 'wrong']);
    assert.deepEqual(states(gold, {}), Array(6).fill('blank'));
    assert.equal(mark(one('multi', ['A'], { options: [{ id: 'A' }, { id: 'B' }] }), ['A', 'B']), 'wrong');
  });
  it('numbers: tolerance, and only a plain number', () => {
    const a = one('numeric', { value: 2.5, tolerance: 0.1 });
    for (const v of ['2.5', '2.4', '2.6', '+2.5']) assert.equal(mark(a, v), 'right', v);
    for (const v of ['2.7', '2,5', '0x2', '2.5 apples', 'Infinity']) assert.equal(mark(a, v), 'wrong', v);
    assert.equal(mark(one('numeric', { value: 0 }), '1e-20'), 'wrong');
  });
  it('a missing or odd key is "not marked", never right', () => {
    assert.equal(mark(one('mcq', undefined, { options: [{ id: 'A' }, { id: 'B' }] }), 'A'), 'nokey');
    assert.equal(mark(one('truefalse', 'false'), 'false'), 'nokey');
    assert.equal(mark(one('numeric', 5), '5'), 'nokey');
    assert.equal(mark(one('fill', { b1: [] }, { stem: 'a {{b1}}' }), { b1: 'z' }), 'nokey');
    assert.equal(mark(one('weird', 'a'), 'a'), 'nokey');
    assert.deepEqual(states({ data: { items: [{ id: 'constructor', kind: 'truefalse' }] }, solution: { answers: {} } }, {}), ['blank']);
  });
  it('the page never carries the answers before or after checking a wrong one', () => {
    const before = qzBody(gold, {}, null);
    assert.doesNotMatch(before, /sign-in|only the access|Names access|checked/);
    const after = qzBody(gold, { i6: { b1: 'nope' } }, qzGrade(gold, { i6: { b1: 'nope' } }));
    assert.doesNotMatch(after, /sign-in|only the access/);
    assert.match(after, /Not correct/);
  });
  it('escapes everything that comes from the package', () => {
    const bad = '"><img src=x onerror=1>';
    const a = { type: 'quiz', data: { items: [{ id: 'a"b', kind: 'mcq', stem: bad, options: [{ id: bad.replace(/ /g, ''), text: bad }, { id: 'B', text: 'b' }] }, { id: 'f', kind: 'fill', stem: bad + ' {{b1}}' }, { id: 's', kind: 'short', stem: 's' }] },
      solution: { answers: { s: { model: bad, criteria: [bad] } } } };
    const r = { f: { b1: bad }, s: bad };
    assert.doesNotMatch(qzBody(a, r, qzGrade(a, r)) + actFrame(a, { body: qzBody(a, r, null) }), /<img/);
  });
  it('repeated or unusable ids are left out', () => {
    assert.equal(qzItems({ data: { items: [{ id: 'a', kind: 'short' }, { id: 'a', kind: 'short' }, { kind: 'short' }, null] } }).length, 1);
    assert.equal(qzItems(null).length, 0);
  });
  it('the summary counts, and uses the package feedback', () => {
    assert.match(qzSummary(gold, qzGrade(gold, right)), /^5 of 5 marked answers correct\. 1 to check yourself\. Yes\./);
    assert.match(qzSummary(gold, qzGrade(gold, {})), /^0 of 6 marked answers correct\. Not quite\./);
  });
  it('reads activity files, and leaves out what it cannot parse', () => {
    const e = (path, t) => ({ path, data: new TextEncoder().encode(t) });
    assert.equal(pkActivities([e('activities/a.json', '{"id":"a"}'), e('activities/b.json', 'not json'), e('activities/c.json', '[1]'), e('course.md', '{}')]).length, 1);
  });
});
