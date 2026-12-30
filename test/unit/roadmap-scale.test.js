import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createContext, runInContext } from 'node:vm';
import { appSource } from '../helpers/app-source.js';

// PKG-14: what an import would change, and the school groups. The screen is tested in test/e2e/roadmap-scale.test.js.
const app = appSource();
const ctx = createContext({});
runInContext(app.slice(app.indexOf('/*CORE*/') + 8, app.indexOf('/*ENDCORE*/')) + '\n;globalThis.__P__={roadChange,roadGroups,roadFind};', ctx);
const { roadChange, roadGroups, roadFind } = ctx.__P__;
const road = (steps, meta = {}, extra = {}) => ({ id: 'r', title: 'R', meta, levels: [{ name: 'L', steps: steps.map((course) => ({ course, req: true, covers: 'all', note: '' })) }], ...extra });
const change = (a, b) => JSON.parse(JSON.stringify(roadChange(a, b)));

describe('PKG-14 roadmap changes', () => {
  it('tells new from unchanged, whatever the order of the field rows', () => {
    assert.equal(change(undefined, road(['a'])).kind, 'added');
    assert.equal(change(road(['a'], { x: '1', y: '2' }), road(['a'], { y: '2', x: '1' })).kind, 'same');
  });

  it('notices a changed note, requirement, title or meta value', () => {
    for (const edit of [(r) => { r.levels[0].steps[0].note = 'n'; }, (r) => { r.levels[0].steps[0].req = false; }, (r) => { r.title = 'S'; }, (r) => { r.meta.x = '2'; }]) {
      const next = road(['a'], { x: '1' }); edit(next);
      assert.equal(change(road(['a'], { x: '1' }), next).kind, 'updated');
    }
  });

  it('counts added and removed steps, also repeated ones', () => {
    const d = change(road(['a', 'b', 'b']), road(['a', 'b', 'c', 'd']));
    assert.deepEqual([d.added, d.removed], [2, 1]);
  });

  it('compares versions as numbers and flags only an older one', () => {
    const v = (version) => road(['a'], { version });
    assert.equal(change(v('1.9.0'), v('1.10.0')).older, false);
    assert.equal(change(v('1.10.0'), v('1.9.0')).older, true);
    assert.equal(change(v('1.0.0'), road(['b'])).older, false);
  });

  it('groups by school only when a school is named; careers and the rest come last', () => {
    const r = (title, meta) => ({ title, meta, id: title });
    assert.deepEqual(JSON.parse(JSON.stringify(roadGroups([r('b', {}), r('a', {})]).map((g) => [g.name, g.roads.map((x) => x.title)]))), [['', ['b', 'a']]]);
    const g = roadGroups([r('z', {}), r('c', { career_field: 'IT' }), r('b', { school: 'Zed' }), r('d', { school: 'Art' }), r('a', { school: 'Zed' })]);
    assert.deepEqual(JSON.parse(JSON.stringify(g.map((x) => [x.name, x.roads.map((y) => y.title)]))), [['Art', ['d']], ['Zed', ['a', 'b']], ['Career paths', ['c']], ['No school stated', ['z']]]);
  });

  it('searches the title and the school and programme fields, ignoring case', () => {
    const text = roadFind({ id: 'ug-1', title: 'BS Computer Science', meta: { school: 'Computing School', programme_id: 'UG-001', source: 'hidden.xlsx' } });
    for (const q of ['computer', 'computing school', 'ug-001']) assert.ok(text.includes(q), q);
    assert.ok(!text.includes('hidden'));
  });
});
