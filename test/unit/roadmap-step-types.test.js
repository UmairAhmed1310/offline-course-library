import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

// PKG-13: the optional Type column of a roadmap. The screen is tested in test/e2e/roadmap-step-types.test.js.
const html = readFileSync('index.html', 'utf8');
const ctx = createContext({ TextDecoder });
runInContext(html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')) + '\n;globalThis.__P__={parseRoads,roadStat,roadsMd,bkState};', ctx);
const { parseRoads, roadStat, roadsMd, bkState } = ctx.__P__;
const plain = (v) => JSON.parse(JSON.stringify(v));
const md = (rows, head = '| Step | Course ID | Required | Covers | Note | Type |') => ['# Roadmap: R', '', '## L1', '', head, '|---|---|---|---|---|---|', ...rows, ''].join('\n');
const steps = (t) => plain(parseRoads(t).roads[0].levels[0].steps);

describe('PKG-13 roadmap step types', () => {
  it('reads the five types in any case; course and empty stay plain course steps', () => {
    const rows = ['certificate', 'Exam', 'EVIDENCE', 'experience', 'milestone', 'course', ''].map((t, i) => `| ${i + 1} | x${i} | yes | all | | ${t} |`);
    assert.deepEqual(steps(md(rows)).map((s) => s.type), ['certificate', 'exam', 'evidence', 'experience', 'milestone', undefined, undefined]);
    assert.equal(parseRoads(md(rows)).warns.length, 0);
  });

  it('warns about an unknown type and treats the step as a course', () => {
    const r = parseRoads(md(['| 1 | a | yes | all | | constructor |']));
    assert.match(r.warns.join(), /Unknown step type “constructor”/);
    assert.equal(plain(r.roads[0].levels[0].steps)[0].type, undefined);
  });

  it('takes the type only from a column headed Type, per table', () => {
    assert.equal(steps(md(['| 1 | a | yes | all | | exam |'], '| Step | Course ID | Required | Covers | Note | Remarks |'))[0].type, undefined);
    const two = md(['| 1 | a | yes | all | | exam |']) + '\n## L2\n\n| 1 | b | yes | all | | exam |\n';
    assert.equal(plain(parseRoads(two).roads[0].levels[1].steps)[0].type, undefined);
  });

  it('never counts a typed step as a course, as missing or as done', () => {
    const r = parseRoads(md(['| 1 | a | yes | all | | |', '| 2 | b | yes | all | | |', '| 3 | cert-x | yes | all | | certificate |', '| 4 | job | no | all | | experience |'])).roads[0];
    const looked = [];
    const course = { id: 'a', secs: [{ kind: 'module', id: 'm1' }] };
    const st = roadStat(r, (id) => { looked.push(id); return id === 'b' ? null : course; }, () => ({ m1: 1 }));
    assert.deepEqual(looked, ['a', 'b']);
    assert.deepEqual([st.pct, st.miss, st.other, st.total, st.have], [50, 1, 1, 2, 1]);
  });

  it('exports the column only when needed, and reads it back', () => {
    const typed = md(['| 1 | a | yes | all | | |', '| 2 | c | no | all | n | exam |']);
    assert.deepEqual(steps(roadsMd(parseRoads(typed).roads)), steps(typed));
    const untyped = roadsMd(parseRoads(md(['| 1 | a | yes | all | | |'])).roads);
    assert.ok(!untyped.includes('Type'));
  });

  it('keeps the type through the backup cleaner and drops unknown values', () => {
    const roads = [{ id: 'r', title: 'R', meta: {}, levels: [{ name: 'L', steps: [{ course: 'a', req: true, type: 'exam' }, { course: 'b', type: '<img>' }, { course: 'c' }] }] }];
    const out = plain(bkState({ warns: [] }, { profiles: [{ id: 'p', name: 'P' }], courses: [], roads }));
    assert.deepEqual(out.roads[0].levels[0].steps.map((s) => s.type), ['exam', undefined, undefined]);
  });
});
