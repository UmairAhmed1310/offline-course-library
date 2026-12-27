// PKG-05a: activity registry (pure CORE): item ids, item keys, text fallback. Same harness as core.test.js.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { appSource } from '../helpers/app-source.js';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const html = appSource();
const a = html.indexOf('/*CORE*/'), b = html.indexOf('/*ENDCORE*/');
assert.ok(a !== -1 && b !== -1);
const ctx = createContext({});
runInContext(html.slice(a + 8, b) + '\n;globalThis.X={ACT,PK,actInfo,actItems,actItemKey,actFallback}', ctx);
const X = ctx.X;
const J = v => JSON.parse(JSON.stringify(v));
const dir = join(root, 'test', 'fixtures', 'package', 'golden', 'activities');
const acts = readdirSync(dir).filter(f => f.endsWith('.json')).map(f => JSON.parse(readFileSync(join(dir, f), 'utf8')));
const ids = a => J(X.actItems(a).map(x => x.id));

// what the sample data shows, written out by hand (not derived from the code)
const EXPECT = {
  'act-quiz-layers': ['i1', 'i2', 'i3', 'i4', 'i5', 'i6'], 'act-chart-phishing': ['i1', 'i2'],
  'act-match-controls': ['l1', 'l2', 'l3', 'l4'], 'act-sort-incident-steps': ['s1', 's2', 's3', 's4'],
  'act-categorize-signals': ['c1', 'c2', 'c3', 'c4'], 'act-label-browser': ['t1', 't2', 't3'],
  'act-code-ale': ['t1', 't2'], 'act-flowchart-report': ['n3', 'n4'],
  'act-game-basket': ['p1', 'p2', 'p3', 'p4'], 'act-game-memory': ['pair1', 'pair2', 'pair3'],
  'act-game-tap-safe': ['round1', 'round2', 'round3'], 'act-sheet-risk': ['B4', 'B5'],
  'act-sim-lockout': ['tries'], 'act-task-report': ['st1', 'st2', 'st3'],
  'act-worksheet-password': ['f1', 'f2', 'f3'], 'act-template-checklist': ['whole'],
  'act-media-video': ['whole'], 'act-reflection-habits': ['whole'],
};

function leaves(v, out = []) { // every string and number inside a solution
  if (typeof v === 'string') out.push(v);
  else if (typeof v === 'number') out.push(String(v));
  else if (v && typeof v === 'object') Object.values(v).forEach(x => leaves(x, out));
  return out;
}
function visible(a) { // strings the learner is meant to see as choices: they may appear in the fallback
  const V = new Set();
  (function w(v, key) {
    if (typeof v === 'string') V.add(v);
    else if (Array.isArray(v)) v.forEach(x => w(x, key));
    else if (v && typeof v === 'object') Object.values(v).forEach(x => w(x, key));
  })(a.data);
  return V;
}

describe('PKG-05a registry', () => {
  it('covers the 16 package types, no more', () => {
    assert.deepEqual(J(Object.keys(X.ACT).sort()), J([...X.PK.types].sort()));
  });
  it('the sample set has all 16 types', () => {
    assert.equal(new Set(acts.map(x => x.type)).size, 16);
    assert.equal(acts.length, Object.keys(EXPECT).length);
  });
  it('actInfo: known, whole, auto', () => {
    assert.deepEqual(J(X.actInfo('quiz')), { known: true, whole: false, auto: true });
    assert.deepEqual(J(X.actInfo('task')), { known: true, whole: false, auto: false });
    assert.deepEqual(J(X.actInfo('media')), { known: true, whole: true, auto: false });
    for (const t of [null, undefined, 5, {}, 'nope', '__proto__', 'constructor', 'toString'])
      assert.deepEqual(J(X.actInfo(t)), { known: false, whole: false, auto: false });
  });
  it('auto agrees with PK.auto for every type', () => {
    for (const t of X.PK.types) assert.equal(X.actInfo(t).auto, X.PK.auto.includes(t), t);
  });
});

describe('PKG-05a item ids on the sample activities', () => {
  for (const act of acts) it(act.id + ' (' + act.type + ')', () => {
    assert.deepEqual(ids(act), EXPECT[act.id]);
  });
  it('flowchart: the hidden boxes, not all nodes', () => {
    const f = acts.find(x => x.type === 'flowchart');
    assert.ok(f.data.nodes.length > 2);
    assert.deepEqual(ids(f), ['n3', 'n4']);
  });
  it('flowchart without a hidden list: every node', () => {
    assert.deepEqual(ids({ type: 'flowchart', data: { nodes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] } }), ['a', 'b']);
  });
  it('worksheet: only fields and choices are parts, not text blocks', () => {
    const w = acts.find(x => x.type === 'worksheet');
    assert.ok(w.data.blocks.some(x => x.kind === 'text'));
    assert.deepEqual(ids(w), ['f1', 'f2', 'f3']);
  });
  it('worksheet: a text block that has an id is still not a part', () => {
    assert.deepEqual(ids({ type: 'worksheet', data: { blocks: [{ kind: 'text', id: 't1', text: 'x' }, { kind: 'field', id: 'f1', prompt: 'p' }] } }), ['f1']);
  });
  it('sheet-check uses the cell reference as the id', () => {
    assert.deepEqual(ids(acts.find(x => x.type === 'sheet-check')), ['B4', 'B5']);
  });
  it('duplicate ids in the data give one part each', () => {
    assert.deepEqual(ids({ type: 'sort', data: { items: [{ id: 'x', text: 'a' }, { id: 'x', text: 'b' }, { id: 'y', text: 'c' }] } }), ['x', 'y']);
  });
  it('the ids do not depend on the order of the data keys or on the solution', () => {
    for (const act of acts) {
      const c = J(act); c.solution = { changed: true }; c.hints = []; c.feedback = {};
      assert.deepEqual(ids(c), EXPECT[act.id]);
    }
  });
});

describe('PKG-05a item keys', () => {
  it('stable and printable', () => {
    assert.equal(X.actItemKey('c1', 'act-a', 'i1'), X.actItemKey('c1', 'act-a', 'i1'));
    assert.match(X.actItemKey('c1', 'act-a', 'i1'), /^[\x20-\x7e]+$/);
  });
  it('no two different triples give one key', () => {
    const parts = ['', 'a', 'b', 'a|b', '1:a', 'a|1:b', '|', '1:', 'ab', 'a b'];
    const seen = new Map();
    for (const x of parts) for (const y of parts) for (const z of parts) {
      const k = X.actItemKey(x, y, z), t = JSON.stringify([x, y, z]);
      assert.ok(!seen.has(k) || seen.get(k) === t, k + ' for ' + t + ' and ' + seen.get(k));
      seen.set(k, t);
    }
    assert.equal(seen.size, 1000);
  });
  it('every sample part has its own key', () => {
    const K = new Set(); let n = 0;
    for (const act of acts) for (const p of X.actItems(act)) { K.add(X.actItemKey('course-1', act.id, p.id)); n++; }
    assert.equal(K.size, n);
  });
  it('odd input still gives a string', () => {
    for (const v of [null, undefined, 3, {}, [], NaN, Infinity]) assert.equal(typeof X.actItemKey(v, v, v), 'string');
  });
});

describe('PKG-05a text fallback', () => {
  for (const act of acts) it(act.id + ': no answer in the text', () => {
    const txt = X.actFallback(act);
    assert.ok(txt.includes(act.title));
    const vis = visible(act), stems = [act.title, act.instructions, ...(act.data.items || act.data.questions || []).map(x => x.stem)].filter(x => typeof x === 'string');
    for (const s of leaves(act.solution)) {
      if (s.length < 4 || vis.has(s) || stems.some(x => x.includes(s))) continue; // short ids and values; choices and words of a question the learner sees
      assert.ok(!txt.includes(s), 'leaks "' + s + '"');
    }
    for (const t of (act.data.tests || [])) assert.ok(!txt.includes(t.assertion), 'leaks a test assertion');
    if (act.type === 'code') assert.ok(!txt.includes('assert '));
  });
  it('hints and feedback are not in the text', () => {
    for (const act of acts) {
      const txt = X.actFallback(act);
      for (const h of act.hints || []) assert.ok(!txt.includes(h));
    }
  });
  it('flowchart hides the box text', () => {
    const t = X.actFallback(acts.find(x => x.type === 'flowchart'));
    assert.match(t, /\(blank box n3\)/);
    assert.ok(!/^\d+\. Report it$/m.test(t));
  });
  it('sort steps are shown alphabetically, not in data order', () => {
    const t = X.actFallback({ type: 'sort', title: 'T', data: { items: [{ id: 'a', text: 'Zeta' }, { id: 'b', text: 'Alpha' }] } });
    assert.ok(t.indexOf('Alpha') < t.indexOf('Zeta'));
  });
  it('an unknown type still gives its title and instructions', () => {
    assert.equal(X.actFallback({ type: 'hologram', title: 'T', instructions: 'Do it', data: { secret: 'x' }, solution: 'S' }), 'T\nDo it');
  });
  it('strips control characters and caps the length', () => {
    const t = X.actFallback({ type: 'reflection', title: 'a\u0000b\u202ec\nd', data: { prompt: 'x'.repeat(5000) } });
    assert.ok(!/[\u0000-\u001f\u202e]/.test(t.split('\n')[0]));
    assert.equal(t.split('\n')[0], 'a b c d');
    assert.ok(t.length < 400);
    const big = { type: 'quiz', title: 'T', data: { items: Array.from({ length: 5000 }, (_, i) => ({ id: 'q' + i, stem: 's'.repeat(300), options: [] })) } };
    assert.ok(X.actFallback(big).length <= 4000);
    assert.equal(X.actItems(big).length, 200);
  });
});

describe('PKG-05a odd input never throws', () => {
  const bad = [undefined, null, 0, 1, NaN, '', 'x', true, [], [1], {}, { type: 5 }, { type: 'quiz' }, { type: 'quiz', data: null },
    { type: 'quiz', data: [] }, { type: 'quiz', data: { items: 'no' } }, { type: 'quiz', data: { items: [null, 1, 'a', [], {}, { id: {} }, { id: '' }, { id: 'a b' }, { id: 7, stem: 5 }] } },
    { type: 'game', data: {} }, { type: 'game', data: { pairs: [null, 1, [], [null], [{}]] } }, { type: 'game', data: { rounds: [null, 1, {}] } },
    { type: 'flowchart', data: { exercise: 'x', nodes: 5 } }, { type: 'flowchart', data: { exercise: { hidden: [null, {}, 3] } } },
    { type: '__proto__', data: {} }, { type: 'constructor' }, { type: 'toString', data: { items: [] } },
    JSON.parse('{"type":"quiz","data":{"__proto__":{"items":[{"id":"p"}]},"items":[{"id":"a","__proto__":{"id":"z"}}]}}'),
    { type: 'quiz', title: {}, instructions: [], data: { items: [{ id: 'a', stem: {}, options: 'no' }] } },
    { type: 'worksheet', data: { blocks: [null, { kind: 'field' }, { kind: 'field', id: 'f' }, { kind: {} }] } }];
  for (const [i, v] of bad.entries()) it('case ' + i, () => {
    assert.doesNotThrow(() => { X.actItems(v); X.actFallback(v); X.actInfo(v); });
    assert.ok(Array.isArray(X.actItems(v)));
    assert.equal(typeof X.actFallback(v), 'string');
  });
  it('__proto__ data keys do not add parts', () => {
    const v = JSON.parse('{"type":"quiz","data":{"__proto__":{"items":[{"id":"p"}]},"items":[{"id":"a"}]}}');
    assert.deepEqual(ids(v), ['a']);
  });
  it('part ids are only strings made of safe characters', () => {
    const v = { type: 'quiz', data: { items: [{ id: 'a b' }, { id: 'a\nb' }, { id: 'x'.repeat(81) }, { id: 'ok' }, { id: 4 }] } };
    assert.deepEqual(ids(v), ['ok', '4']);
  });
  it('does not change its input', () => {
    for (const act of acts) {
      const before = JSON.stringify(act);
      X.actItems(act); X.actFallback(act);
      assert.equal(JSON.stringify(act), before);
    }
  });
});
