// T1.3b: self-check items are added to practice tests and module recaps. Pure helpers (selfRun, selfModel)
// run from the /*CORE*/ block; the page wiring is checked on the source text (the browser flow is in test/e2e/self-check.test.js).
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { appSource } from '../helpers/app-source.js';

const repoRoot = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const html = appSource();
const core = html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')).trim();
const ctx = createContext({});
runInContext(core + '\n;globalThis.__C__ = {parseCourse, selfRun, selfModel, SELF_N};', ctx);
const { parseCourse, selfRun, selfModel, SELF_N } = ctx.__C__;
const nums = l => Array.from(l, q => q.n);
const q = (n, o = {}) => ({ n, scored: false, stem: 'S' + n, ans: '', why: '', dom: '', ...o });

describe('T1.3b: selfRun', () => {
  it('limits: 2 for a module recap, 3 for a course practice test', () => {
    assert.equal(SELF_N.mod, 2);
    assert.equal(SELF_N.course, 3);
    const m = { id: 'm1', dom: '' };
    const qs = [1, 2, 3, 4, 5].map(n => q(n, { mod: 'm1' }));
    assert.deepEqual(nums(selfRun(qs, m, [])), [1, 2]);
    assert.deepEqual(nums(selfRun(qs, null, [])), [1, 2, 3]);
  });
  it('items not shown before come first; shown ones fill the rest', () => {
    const qs = [1, 2, 3, 4].map(n => q(n));
    assert.deepEqual(nums(selfRun(qs, null, [1, 2])), [3, 4, 1]);
  });
  it('never returns a scored question', () => {
    assert.deepEqual(nums(selfRun([q(1, { scored: true }), q(2)], null, [])), [2]);
  });
  it('sample course: Module 1 none, Module 2 Q4, whole course Q4', () => {
    const c = parseCourse(readFileSync(join(repoRoot, 'examples', 'sample-course.md'), 'utf8')).course;
    const mods = c.secs.filter(s => s.kind === 'module');
    assert.deepEqual(nums(selfRun(c.qs, mods[0], [])), []);
    assert.deepEqual(nums(selfRun(c.qs, mods[1], [])), [4]);
    assert.deepEqual(nums(selfRun(c.qs, null, [])), [4]);
  });
});

describe('T1.3b: selfModel', () => {
  it('a generic label in ans is not shown as the answer; the explanation is', () => {
    for (const a of ['Model answer', 'model answer', 'Rubric', 'Tests', 'test', 'N/A', '-', ''])
      assert.deepEqual({ ...selfModel(q(1, { ans: a, why: 'Because.' })) }, { lead: '', why: 'Because.' }, a);
  });
  it('a real answer is kept', () => {
    assert.deepEqual({ ...selfModel(q(1, { ans: 'CMYK', why: 'Ink subtracts.' })) }, { lead: 'CMYK', why: 'Ink subtracts.' });
  });
  it('missing fields do not throw', () => {
    assert.deepEqual({ ...selfModel({}) }, { lead: '', why: '' });
    assert.deepEqual({ ...selfModel(null) }, { lead: '', why: '' });
  });
  it('the sample Q4 gets its explanation', () => {
    const c = parseCourse(readFileSync(join(repoRoot, 'examples', 'sample-course.md'), 'utf8')).course;
    const m = selfModel(c.qs.find(x => x.n === 4));
    assert.equal(m.why, 'Printers use CMYK because ink subtracts light.');
  });
});

describe('T1.3b: page wiring (source checks)', () => {
  it('start and recap runs carry self items', () => {
    assert.match(html, /a==='start'[^\n]*self:selfRun\(c\.qs,null,CP\(c\.id\)\.seen\)/);
    assert.match(html, /a==='recap'[^\n]*self:selfRun\(c\.qs,s,CP\(c\.id\)\.seen\)/);
  });
  it('submit keeps the score scored-only and records shown self ids in seen', () => {
    const s = html.slice(html.indexOf("a==='submit'"), html.indexOf("a==='again'"));
    assert.match(s, /r\.self=\(V\.run\.self\|\|\[\]\)\.map/);
    assert.match(s, /V\.run\.qs\.concat\(V\.run\.self\|\|\[\]\)\.forEach/);
    assert.match(s, /V\.run\.qs\.forEach\(q=>\{\s*const els/);      // scoring loop still over scored questions only
    assert.doesNotMatch(s, /V\.run\.self[^;]*r\.max/);
  });
  it('the learner text is escaped in the results', () => {
    assert.match(html, /Your answer:<\/b> \$\{q\.given\?esc\(q\.given\)/);
  });
});
