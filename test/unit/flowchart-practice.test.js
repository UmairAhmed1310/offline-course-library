import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { appSource } from '../helpers/app-source.js';

// PKG-06e: flowchart fill practice (CORE block).
const html = appSource();
const ctx = createContext({ TextDecoder, TextEncoder, DecompressionStream, btoa });
runInContext("const esc=s=>String(s).replace(/[&<>\"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c]));\n"
  + html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')).replace(/^const esc=.*$/m, '')
  + '\n;globalThis.__Q__={qzItems,qzGrade,qzBody,qzPlay};', ctx);
const { qzItems, qzGrade, qzBody, qzPlay } = ctx.__Q__;
const golden = () => JSON.parse(readFileSync('test/fixtures/package/golden/activities/act-flowchart-report.json', 'utf8'));
const states = (a, r) => Array.from(qzGrade(a, r).items, (x) => x.state);
const texts = (a) => Array.from(qzItems(a)[0].options, (o) => o.text);
const EVIL = '"><img src=x onerror=1>';
const flow = (nodes, extra = {}) => ({ type: 'flowchart', data: { nodes, edges: [], exercise: { kind: 'fill', hidden: ['a'], choices: ['A', 'B'] }, ...extra }, solution: { hidden: { a: 'A' } } });

describe('PKG-06e flowchart', () => {
  it('asks for the two empty boxes of the golden flowchart, with choices in alphabetical order', () => {
    const a = golden();
    assert.equal(qzPlay(a), true);
    assert.deepEqual(Array.from(qzItems(a), (q) => q.stem), ['Empty box 3', 'Empty box 4']);
    assert.deepEqual(texts(a), ['Forward to everyone', 'Read as normal', 'Report it']);
  });
  it('shows the boxes and arrows as a list and never writes a hidden label into a box', () => {
    const h = qzBody(golden(), {}, null);
    const list = h.slice(h.indexOf('<ol class="qz-flow">'), h.indexOf('</ol>'));
    assert.equal((list.match(/<li>/g) || []).length, 5);
    for (const part of ['Receive email (start)', 'Looks suspicious? (question)', 'yes: go to 3; no: go to 4', '<b>Empty box 3</b>', 'Done (end)']) assert.ok(list.includes(part), part);
    assert.ok(!list.includes('Report it') && !list.includes('Read as normal'));
    assert.ok(h.includes('aria-label="Words for Empty box 3"'));
  });
  it('marks by the words, not by where they sit in the data', () => {
    const a = golden();
    const id = Object.fromEntries(qzItems(a)[0].options.map((o) => [o.text, o.id]));
    assert.deepEqual(states(a, { n3: id['Report it'], n4: id['Read as normal'] }), ['right', 'right']);
    assert.deepEqual(states(a, { n3: id['Forward to everyone'] }), ['wrong', 'blank']);
    a.data.exercise.choices.reverse();
    assert.deepEqual(states(a, { n3: id['Report it'], n4: id['Read as normal'] }), ['right', 'right']);
    a.solution.hidden = { n3: 'Not a choice' };
    assert.deepEqual(states(a, { n3: id['Report it'], n4: id['Read as normal'] }), ['nokey', 'nokey']);
  });
  it('stays a text version when there is nothing sound to fill in', () => {
    const nodes = [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }];
    assert.equal(qzPlay(flow(nodes)), true);
    for (const exercise of [undefined, null, 'x', { kind: 'explore', hidden: ['a'], choices: ['A', 'B'] },
      { kind: 'fill', hidden: [], choices: ['A', 'B'] }, { kind: 'fill', hidden: ['zz'], choices: ['A', 'B'] },
      { kind: 'fill', hidden: ['a'], choices: ['A', ' a '] }, { kind: 'fill', hidden: ['a'] }]) {
      assert.equal(qzPlay(flow(nodes, { exercise })), false, JSON.stringify(exercise));
    }
    for (const bad of [5, null, [null, 5, {}], 'x']) assert.equal(qzPlay(flow(bad, { edges: bad })), false);
  });
  it('escapes package text and ignores arrows to boxes that do not exist', () => {
    const a = flow([{ id: 'a', label: 'hidden' }, { id: 'b', label: EVIL, shape: EVIL }, { id: 'b', label: 'twice' }], {
      edges: [{ from: 'b', to: 'a', label: EVIL }, { from: 'b', to: 'nowhere' }, { from: '__proto__', to: 'a' }],
      exercise: { kind: 'fill', hidden: ['a'], choices: [EVIL, 'B'] },
    });
    const h = qzBody(a, {}, null);
    assert.ok(!h.includes('<img'));
    assert.ok(!h.includes('twice') && !h.includes('hidden'));
    assert.equal((h.match(/go to/g) || []).length, 1);
  });
});
