// T2.2: the learner home ("Today" panel). Pure helper homePlan (CORE): reviews due, next module, totals.
//
// What this covers: the rules for what is due, what is next up, and the totals, from existing progress fields.
// What it does NOT cover: the panel, the buttons, or the page. Those are in test/e2e/home.test.js (Playwright; not run where
// it was written) and were checked against the real page in a simulated browser.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const a = html.indexOf('/*CORE*/'), b = html.indexOf('/*ENDCORE*/');
const ctx = createContext({});
runInContext(html.slice(a + 8, b) + '\n;globalThis.__C__ = {homePlan};', ctx);
const { homePlan } = ctx.__C__;
const P = x => JSON.parse(JSON.stringify(x));
const DAY = 864e5, NOW = 2e12;

const course = (id, mods = ['m1', 'm2', 'm3'], extra = []) => ({ id, title: 'C' + id, secs: [{ kind: 'page', id: 'p0', title: 'Intro' }, ...mods.map(m => ({ kind: 'module', id: m, title: 'M ' + m, md: 'x' })), ...extra] });
const rec = (o = {}) => ({ done: {}, dt: {}, rv: {}, ...o });
const plan = (cs, prog, hooks, now = NOW) => P(homePlan(cs, prog, now, hooks));

describe('homePlan: reviews due', () => {
  it('a finished module with a review date in the past is due; in the future it is not', () => {
    const prog = { c1: rec({ done: { m1: 1, m2: 1 }, rv: { m1: { stage: 1, due: NOW - 1, last: 1 }, m2: { stage: 1, due: NOW + 1, last: 1 } } }) };
    const r = plan([course('c1')], prog);
    assert.deepEqual(r.due.map(d => d.m.id), ['m1']);
  });
  it('due exactly now counts', () => {
    const r = plan([course('c1')], { c1: rec({ done: { m1: 1 }, rv: { m1: { stage: 1, due: NOW } } }) });
    assert.equal(r.due.length, 1);
  });
  it('a finished module with no review record is due one day after it was first finished', () => {
    const early = plan([course('c1')], { c1: rec({ done: { m1: 1 }, dt: { m1: NOW - DAY } }) });
    assert.equal(early.due.length, 1);
    const late = plan([course('c1')], { c1: rec({ done: { m1: 1 }, dt: { m1: NOW - DAY + 5 } }) });
    assert.equal(late.due.length, 0);
  });
  it('a finished module with no review record and no finish date is due now (same rule as the review tab)', () => {
    assert.equal(plan([course('c1')], { c1: rec({ done: { m1: 1 } }) }).due.length, 1);
  });
  it('a review record decides, even if the module is no longer marked finished (same as the review tab)', () => {
    const r = plan([course('c1')], { c1: rec({ done: {}, rv: { m1: { due: NOW - 5 } } }) });
    assert.equal(r.due.length, 1, 'a review record without done: the review tab shows it too (rv wins over done)');
  });
  it('modules without recall cards or that may not be opened are left out (hooks)', () => {
    const prog = { c1: rec({ done: { m1: 1, m2: 1 }, rv: { m1: { due: 1 }, m2: { due: 1 } } }) };
    assert.deepEqual(plan([course('c1')], prog, { hasCards: m => m.id !== 'm1' }).due.map(d => d.m.id), ['m2']);
    assert.deepEqual(plan([course('c1')], prog, { open: (c, s) => s.id !== 'm2' }).due.map(d => d.m.id), ['m1']);
  });
  it('oldest first, across courses', () => {
    const prog = { c1: rec({ done: { m1: 1 }, rv: { m1: { due: 30 } } }), c2: rec({ done: { m1: 1 }, rv: { m1: { due: 10 } } }) };
    const r = plan([course('c1'), course('c2')], prog);
    assert.deepEqual(r.due.map(d => d.c.id), ['c2', 'c1']);
  });
  it('only the courses passed in are counted', () => {
    const prog = { c1: rec({ done: { m1: 1 }, rv: { m1: { due: 1 } } }), c2: rec({ done: { m1: 1 }, rv: { m1: { due: 1 } } }) };
    assert.equal(plan([course('c1')], prog).due.length, 1);
  });
});

describe('homePlan: next up', () => {
  it('the first open module that is not finished', () => {
    const r = plan([course('c1')], { c1: rec({ done: { m1: 1 } }) });
    assert.equal(r.next.m.id, 'm2');
  });
  it('a locked module is skipped; if the rule locks everything after m1, m1 is next', () => {
    const locked = { open: (c, s) => s.id === 'm1' };
    assert.equal(plan([course('c1')], {}, locked).next.m.id, 'm1');
    assert.equal(plan([course('c1')], { c1: rec({ done: { m1: 1 } }) }, locked).next, null);
  });
  it('prefers the given course, else the first course in library order', () => {
    assert.equal(plan([course('c1'), course('c2')], {}, { prefer: 'c2' }).next.c.id, 'c2');
    assert.equal(plan([course('c1'), course('c2')], {}).next.c.id, 'c1');
  });
  it('a finished preferred course falls through to the next course that has something to do', () => {
    const prog = { c2: rec({ done: { m1: 1, m2: 1, m3: 1 } }) };
    assert.equal(plan([course('c1'), course('c2')], prog, { prefer: 'c2' }).next.c.id, 'c1');
  });
  it('nothing when everything is finished, or there are no modules', () => {
    assert.equal(plan([course('c1')], { c1: rec({ done: { m1: 1, m2: 1, m3: 1 } }) }).next, null);
    assert.equal(plan([course('c1', [])], {}).next, null);
  });
});

describe('homePlan: totals', () => {
  it('counts courses, modules, finished modules and fully finished courses', () => {
    const prog = { c1: rec({ done: { m1: 1, m2: 1, m3: 1 } }), c2: rec({ done: { m1: 1 } }) };
    const r = plan([course('c1'), course('c2'), course('c3', [])], prog);
    assert.deepEqual(r.totals, { courses: 3, modules: 6, done: 4, finished: 1 });
  });
  it('a course with no modules is never "finished"', () => {
    assert.equal(plan([course('c1', [])], {}).totals.finished, 0);
  });
});

describe('homePlan: odd input never throws', () => {
  it('missing, null or wrong-typed pieces', () => {
    for (const c of [undefined, null, 'x', [null, 5, 'x', {}], [{ id: 'c', secs: 'x' }], [{ id: 'c', secs: [null, 7] }]])
      for (const pr of [undefined, null, 'x', {}, { c: null }, { c: { done: 5, rv: 'x', dt: [] } }]) {
        const r = homePlan(c, pr, NOW, undefined);
        assert.ok(Array.isArray(r.due)); assert.equal(typeof r.totals.modules, 'number');
      }
  });
  it('a bad review date or a bad hook is ignored', () => {
    const prog = { c1: rec({ done: { m1: 1 }, rv: { m1: { due: 'soon' } } }) };
    assert.equal(plan([course('c1')], prog).due.length, 0);
    assert.doesNotThrow(() => homePlan([course('c1')], prog, NOW, { open: 5, hasCards: 'x', prefer: 7 }));
  });
  it('does not change its input', () => {
    const cs = [course('c1')], prog = { c1: rec({ done: { m1: 1 } }) }, before = JSON.stringify([cs, prog]);
    homePlan(cs, prog, NOW, {}); assert.equal(JSON.stringify([cs, prog]), before);
  });
});
