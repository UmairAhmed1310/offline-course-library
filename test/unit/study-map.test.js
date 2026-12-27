import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { appSource } from '../helpers/app-source.js';

// PKG-09: missed diagnostic questions, grouped by module. The screen is tested in test/e2e/study-map.test.js.
const html = appSource();
const ctx = createContext({ TextDecoder, DecompressionStream });
runInContext(html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')) + '\n;globalThis.__P__={studyMap};', ctx);
const run = (...a) => JSON.parse(JSON.stringify(ctx.__P__.studyMap(...a)));
const diag = readFileSync('test/fixtures/package/golden/diagnostic.json', 'utf8');
const md = readFileSync('test/fixtures/package/golden/course.md', 'utf8');
const secs = [{ id: 'm1', title: 'Module 1 · Foundations of Safety' }, { id: 'm2', title: 'Module 2 · Common Attacks' }, { id: 'm10', title: 'Module 10 · Later' }];
const items = (list) => JSON.stringify({ items: list });

describe('PKG-09 study map', () => {
  it('groups the golden misses by module, in course order, foundation first', () => {
    const g = run(diag, ['P2', 'P5', 'P1'], md, secs);
    assert.deepEqual(g.map((x) => [x.sec, x.items.map((i) => i.p)]), [['m1', ['P1', 'P5']], ['m2', ['P2']]]);
    assert.deepEqual(g[1].items[0], { p: 'P2', skill: 'attack names', misconception: 'Mixes up spraying and stuffing', tier: 'foundation' });
  });

  it('lists only missed questions', () => {
    assert.deepEqual(run(diag, [], md, secs), []);
    assert.deepEqual(run(diag, ['P99'], md, secs), []);
  });

  it('sorts by tier, whatever order the file has, with unknown tiers last', () => {
    const t = items([['P1', 'x'], ['P3', 'stretch'], ['P4', 'core'], ['P5', 'foundation'], ['P6', 'constructor']].map(([p, tier]) => ({ p, tier, module: 'mod-foundations' })));
    assert.deepEqual(run(t, ['P1', 'P3', 'P4', 'P5', 'P6'], md, secs)[0].items.map((i) => i.p), ['P5', 'P4', 'P3', 'P1', 'P6']);
  });

  it('survives an untrusted file: bad entries are skipped, long and wrong values are limited', () => {
    for (const bad of ['', 'null', '[]', '{"items":3}', '{']) assert.deepEqual(run(bad, ['P1'], md, secs), []);
    const g = run(items([null, 5, { p: 'P1', module: 'mod-none' }, { p: 'P3', module: 'mod-foundations', skill: {}, misconception: 'a'.repeat(999) }, { p: 'P3', module: 'mod-attacks' }]), ['P1', 'P3'], md, secs);
    assert.equal(g.length, 1);
    assert.equal(g[0].items.length, 1);
    assert.equal(g[0].items[0].skill, '');
    assert.equal(g[0].items[0].misconception.length, 200);
  });

  it('does not take module 10 for module 1, and skips a module the course lacks', () => {
    assert.equal(run(diag, ['P1'], md, [secs[2], secs[0]])[0].sec, 'm1');
    assert.deepEqual(run(diag, ['P2'], md, [secs[0]]), []);
  });
});
