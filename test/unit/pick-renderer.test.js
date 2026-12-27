import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { appSource } from '../helpers/app-source.js';

// PKG-06b: match, sort and categorize (CORE block).
const html = appSource();
const ctx = createContext({ TextDecoder, TextEncoder, DecompressionStream });
runInContext("const esc=s=>String(s).replace(/[&<>\"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c]));\n"
  + html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')).replace(/^const esc=.*$/m, '')
  + '\n;globalThis.__Q__={qzItems,qzGrade,qzBody,qzPlay};', ctx);
const { qzItems, qzGrade, qzBody, qzPlay } = ctx.__Q__;
const gold = (n) => JSON.parse(readFileSync(`test/fixtures/package/golden/activities/${n}.json`, 'utf8'));
const match = gold('act-match-controls'), sort = gold('act-sort-incident-steps'), cat = gold('act-categorize-signals');
const states = (a, r) => Array.from(qzGrade(a, r).items, (x) => x.state);
const ids = (l) => Array.from(l, (x) => x.id);

describe('PKG-06b match, sort, categorize', () => {
  it('reads the golden activities', () => {
    for (const a of [match, sort, cat]) assert.equal(qzPlay(a), true, a.id);
    assert.equal(qzItems(match).length, 4);
    assert.equal(qzItems(match)[0].options.length, 5);
    assert.deepEqual(ids(qzItems(cat)[0].options), ['b1', 'b2']);
  });
  it('does not show the answer order', () => {
    const rev = structuredClone(sort); rev.data.items.reverse();
    assert.deepEqual(ids(qzItems(sort)), ids(qzItems(rev)));
    assert.deepEqual(ids(qzItems(sort)), ['s3', 's1', 's2', 's4']); // by text
    assert.deepEqual(ids(qzItems(match)[0].options), ['r2', 'r4', 'r5', 'r3', 'r1']);
  });
  it('marks right, wrong and blank', () => {
    assert.deepEqual(states(match, { l1: 'r1', l2: 'r2', l3: 'r3', l4: 'r4' }), Array(4).fill('right'));
    assert.deepEqual(states(match, { l1: 'r5', l2: 'r2' }), ['wrong', 'right', 'blank', 'blank']);
    assert.deepEqual(states(sort, { s1: '1', s2: '2', s4: '3', s3: '4' }), Array(4).fill('right'));
    assert.deepEqual(states(sort, { s3: '3', s1: '1' }), ['wrong', 'right', 'blank', 'blank']);
    assert.deepEqual(states(cat, { c1: 'b1', c2: 'b1' }), ['right', 'wrong', 'blank', 'blank']);
  });
  it('a key that does not fit marks nothing', () => {
    for (const order of [['s1', 's2'], ['s1', 's1', 's2', 's3'], ['s1', 's2', 's3', 'zz'], ['s1', 's2', 's3', 's4', 'zz'], 'x', null]) {
      assert.deepEqual(states({ ...sort, solution: { order } }, { s1: '1', s2: '2', s3: '3', s4: '4' }), Array(4).fill('nokey'));
    }
    for (const solution of [null, {}, { pairs: 'x', map: 5 }, { pairs: [['l1'], null], map: { zz: 'b1' } }]) {
      assert.ok(states({ ...match, solution }, { l1: 'r1' }).every((s) => s === 'nokey' || s === 'blank'));
      assert.ok(states({ ...cat, solution }, { c1: 'b1' }).every((s) => s === 'nokey' || s === 'blank'));
    }
  });
  it('accepts any of several listed pairs for one item', () => {
    const a = { ...match, solution: { pairs: [['l1', 'r1'], ['l1', 'r5']] } };
    assert.equal(states(a, { l1: 'r1' })[0], 'right');
    assert.equal(states(a, { l1: 'r5' })[0], 'right');
    assert.equal(states(a, { l1: 'r2' })[0], 'wrong');
  });
  it('needs at least two choices', () => {
    const a = structuredClone(cat); a.data.buckets = a.data.buckets.slice(0, 1);
    assert.deepEqual(states(a, { c1: 'b1' }), Array(4).fill('nokey'));
    assert.ok(!qzBody(a, {}, null).includes('<select'));
  });
  it('escapes package text, keeps the choice, and locks after checking', () => {
    const evil = '"><img src=x onerror=1>';
    const a = { type: 'categorize', data: { items: [{ id: 'a', text: evil }], buckets: [{ id: 'b', label: evil }, { id: 'c', label: 'C' }] }, solution: { map: { a: 'c' } } };
    const h = qzBody(a, { a: 'b' }, qzGrade(a, { a: 'b' }));
    assert.ok(!h.includes('<img'));
    assert.ok(h.includes('<option value="b" selected>'));
    assert.ok(h.includes('" disabled>'));
    assert.ok(h.includes('Not correct'));
    assert.ok(!h.includes('value="c" selected'));
    assert.equal(qzPlay({ type: 'label', data: a.data }), false);
  });
});
