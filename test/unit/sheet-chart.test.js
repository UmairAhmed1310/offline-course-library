import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { appSource } from '../helpers/app-source.js';

// PKG-06c: worksheet and chart (CORE block).
const html = appSource();
const ctx = createContext({ TextDecoder, TextEncoder, DecompressionStream });
runInContext("const esc=s=>String(s).replace(/[&<>\"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c]));\n"
  + html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')).replace(/^const esc=.*$/m, '')
  + '\n;globalThis.__Q__={qzItems,qzGrade,qzBody,qzPlay,qzChart};', ctx);
const { qzItems, qzGrade, qzBody, qzPlay, qzChart } = ctx.__Q__;
const gold = (n) => JSON.parse(readFileSync(`test/fixtures/package/golden/activities/${n}.json`, 'utf8'));
const sheet = gold('act-worksheet-password'), chart = gold('act-chart-phishing');
const states = (a, r) => Array.from(qzGrade(a, r).items, (x) => x.state);
const EVIL = '"><img src=x onerror=1>';
const count = (s, part) => s.split(part).length - 1;

describe('PKG-06c worksheet', () => {
  it('reads the golden worksheet and keeps its text block in place', () => {
    assert.equal(qzPlay(sheet), true);
    assert.deepEqual(Array.from(qzItems(sheet), (q) => q.kind), ['numeric', 'choice', 'text']);
    const h = qzBody(sheet, {}, null);
    assert.ok(h.indexOf('12 characters long') < h.indexOf('<fieldset'));
    assert.equal(count(h, '12 characters long'), 1);
  });
  it('keeps text that follows the last question', () => {
    const a = structuredClone(sheet); a.data.blocks.push({ kind: 'text', text: 'Closing note' });
    const h = qzBody(a, {}, null);
    assert.ok(h.lastIndexOf('</fieldset>') < h.indexOf('Closing note'));
  });
  it('marks numbers, choices and typed words', () => {
    assert.deepEqual(states(sheet, { f1: '12', f2: 'o2', f3: '  A Password   Manager ' }), ['right', 'right', 'right']);
    assert.deepEqual(states(sheet, { f1: '13', f2: 'o1', f3: 'memory' }), ['wrong', 'wrong', 'wrong']);
    assert.deepEqual(states(sheet, {}), ['blank', 'blank', 'blank']);
  });
  it('a missing or odd key marks nothing', () => {
    for (const solution of [null, {}, { fields: 'x' }, { fields: { f1: { accepted: ['12'] }, f2: { accepted: ['No such option'] }, f3: { value: 1 } } }]) {
      assert.deepEqual(states({ ...sheet, solution }, { f1: '12', f2: 'o2', f3: '1' }), ['nokey', 'nokey', 'nokey']);
    }
  });
  it('escapes package text and drops unusable blocks', () => {
    const a = { type: 'worksheet', data: { blocks: [null, { kind: 'text', text: EVIL }, { kind: 'field', id: 'a b' },
      { kind: 'choice', id: 'c', prompt: EVIL, options: [EVIL, 'Two', ' two '] }, { kind: 'choice', id: 'd', options: ['one'] }, { kind: 'field', id: 'c' }] } };
    assert.deepEqual(Array.from(qzItems(a), (q) => [q.id, q.kind, q.options.length]), [['c', 'choice', 2], ['d', '', 1]]);
    assert.ok(!qzBody(a, { c: 'o1' }, null).includes('<img'));
  });
});

describe('PKG-06c chart', () => {
  it('asks the golden chart questions', () => {
    assert.deepEqual(Array.from(qzItems(chart), (q) => q.kind), ['mcq', 'numeric']);
    assert.deepEqual(states(chart, { i1: 'D', i2: '12' }), ['right', 'right']);
    assert.deepEqual(states(chart, { i1: 'A', i2: '1' }), ['wrong', 'wrong']);
  });
  it('shows every value in a table, with bars scaled from zero', () => {
    const h = qzChart(chart);
    for (const part of ['<caption>Reported phishing emails by month (emails)</caption>', '<th scope="row">Mar</th><td>9<span', '>21<span', 'width:100%', 'width:43%']) assert.ok(h.includes(part), part);
    assert.ok(qzBody(chart, {}, null).includes('<table>'));
  });
  it('draws no bars for negative or missing values', () => {
    for (const values of [[1, -2, 3, 4], [1, 2, 3], [1, '2', 3, 4], [0, 0, 0, 0]]) {
      const a = structuredClone(chart); a.data.chart.series[0].values = values;
      assert.ok(!qzChart(a).includes('qz-bar'), JSON.stringify(values));
    }
  });
  it('bounds and escapes odd chart data', () => {
    for (const c of [null, 5, {}, { categories: ['a'] }, { categories: [], series: [{ values: [] }] }, { categories: ['a'], series: [null] }]) {
      assert.ok(qzChart({ data: { chart: c } }).includes('could not be shown'));
    }
    const big = qzChart({ data: { chart: { title: EVIL, unit: EVIL, x_label: EVIL, categories: Array(500).fill(EVIL), series: Array(20).fill({ name: EVIL, values: [] }) } } });
    assert.ok(!big.includes('<img'));
    assert.equal(count(big, '<th scope="row">'), 60);
    assert.equal(count(big, '<th scope="col">'), 7);
  });
});
