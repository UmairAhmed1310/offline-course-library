// T1.12b-1: split / join / diff / fingerprint for storage v2 (docs/STORAGE-V2.md). Pure CORE functions; nothing is wired.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const ctx = createContext({});
runInContext(html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')) +
  '\n;globalThis.__CORE__={stSplit,stJoin,stDiff,stFingerprint,stCanon,stSnap,stSame,parseCourse,BK};', ctx);
const { stSplit, stJoin, stDiff, stFingerprint, stCanon, stSnap, stSame, parseCourse, BK } = ctx.__CORE__;

// Independent of stCanon: copy into this realm and let assert compare.
const same = (a, b) => assert.deepStrictEqual(structuredClone(a), structuredClone(b));
// What IndexedDB would hand back: cloned records, ordered by key, not by insertion.
const stored = recs => structuredClone([...recs.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(e => e[1]));
const trip = S => stJoin(stored(stSplit(S)));
const own = (o, k, v) => Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
const course = (id, x = {}) => ({ id, title: 'T ' + id, secs: [{ id: 's1', md: 'text' }], qs: [], ...x });
const rec = n => ({ done: { s1: 1 }, att: [{ t: n, got: 1, max: 2 }], rec: {}, seen: [], rv: {}, dt: {}, run: 1, ach: [] });
const typical = () => ({
  profiles: [{ id: 'p1', name: 'Me' }, { id: 'p2', name: 'Two' }], active: 'p1',
  courses: [course('b', { src: '# x\r\n', pv: 1 }), course('a')],
  prog: { p1: { a: rec(1), b: rec(2) }, p2: { a: rec(3) } },
  cats: [], roads: [], gone: { z: { title: 'Z', t: 1 } }, unl: { p1: ['a'] }, cfg: { lock: true },
});
const lastOf = S => stDiff(new Map(), stSplit(S)).next;
const names = d => ({ put: d.put.map(r => r.store + ':' + [r.key].flat().join('/')).sort(), del: d.del.map(r => r.store + ':' + [r.key].flat().join('/')).sort() });

describe('stSplit and stJoin', () => {
  it('uses the documented layout', () => {
    const r = [...stSplit(typical()).values()];
    same(r.filter(x => x.store === 'courses').map(x => x.key), ['b', 'a']);
    same(r.filter(x => x.store === 'progress').map(x => x.key), [['p1', 'a'], ['p1', 'b'], ['p2', 'a']]);
    const core = r.find(x => x.store === 'core').value;
    same(core.order, ['b', 'a']);
    assert.equal('courses' in core.v || 'prog' in core.v, false);
  });
  it('round-trips a typical state, keeping library order', () => {
    const S = typical(), T = trip(S);
    same(T, S);
    same(T.courses.map(c => c.id), ['b', 'a']);
  });
  it('round-trips a course made by the real parser', () => {
    const c = parseCourse(readFileSync(new URL('../../examples/' + 'sample-course.md', import.meta.url), 'utf8'));
    const S = { ...typical(), courses: [c] };
    same(trip(S), S);
  });
  it('round-trips empty and partial states without adding keys', () => {
    for (const S of [{}, { courses: [] }, { prog: {} }, { prog: { p1: {} } }, { profiles: [], active: 'p1', courses: [], prog: {} }]) same(trip(S), S);
  });
  it('keeps a top-level key it has never heard of, including one called order', () => {
    const S = { ...typical(), migEmptyPool2: 1, order: ['mine'], later: { deep: [1, null] } };
    same(trip(S), S);
  });
  it('loses nothing on duplicate ids, null entries and courses without an id', () => {
    const S = { courses: [course('a'), null, course('a', { title: 'second' }), { title: 'no id' }, 7, course(''), 'a'], prog: {} };
    same(trip(S), S);
    assert.equal([...stSplit(S).values()].filter(r => r.store === 'courses').length, 2);
  });
  it('keeps odd progress values', () => {
    const S = { courses: [], prog: { p1: null, p2: 5, p3: [1], p4: { a: null, b: 0 }, p5: {} } };
    same(trip(S), S);
  });
  it('treats an undefined progress record as absent', () => {
    same(trip({ prog: { p1: { a: undefined } } }), { prog: { p1: {} } });
  });
  it('keeps ids named __proto__, constructor and toString as ordinary keys', () => {
    const ids = ['__proto__', 'constructor', 'toString'];
    const prog = {}, maps = {};
    for (const p of ids) { const m = {}; for (const c of ids) own(m, c, rec(1)); own(prog, p, m); }
    own(maps, '__proto__', 'x');
    const S = { courses: ids.map(i => course(i)), prog, gone: maps };
    own(S, '__proto__', { top: 1 });
    const T = stJoin([...stSplit(S).values()].reverse());
    for (const o of [T, T.prog, T.gone]) assert.equal(Object.prototype.hasOwnProperty.call(o, '__proto__'), true);
    for (const p of ids) {
      const m = Object.getOwnPropertyDescriptor(T.prog, p).value;
      same(Object.keys(m).sort(), [...ids].sort());
    }
    assert.equal(stCanon(T), stCanon(S));
    assert.equal(stCanon(trip(S)), stCanon(S)); // and after a structured clone, as IndexedDB does
  });
  it('round-trips at the backup limits', () => {
    const profiles = Array.from({ length: BK.profiles }, (_, i) => ({ id: 'p' + i, name: 'n' + i }));
    const courses = Array.from({ length: BK.courses }, (_, i) => course('c' + i));
    const prog = Object.fromEntries(profiles.map((p, i) => [p.id, Object.fromEntries(courses.slice(i, i + 20).map(c => [c.id, rec(i)]))]));
    const S = { profiles, courses, prog };
    same(trip(S), S);
  });
  it('round-trips 300 random states', () => {
    let n = 12345;
    const rnd = m => (n = (n * 1103515245 + 12345) % 2147483648) % m;
    const id = () => ['a', 'b', 'c', '', 'p1', 'x/y', '["a"]', 'ü'][rnd(8)];
    const val = d => {
      switch (rnd(d > 2 ? 5 : 7)) {
        case 0: return null; case 1: return rnd(100) - 50; case 2: return id(); case 3: return !!rnd(2); case 4: return 0.5;
        case 5: return Array.from({ length: rnd(3) }, () => val(d + 1));
        default: return Object.fromEntries(Array.from({ length: rnd(3) }, () => [id(), val(d + 1)]));
      }
    };
    for (let i = 0; i < 300; i++) {
      const S = {};
      if (rnd(5)) S.courses = Array.from({ length: rnd(5) }, () => (rnd(4) ? { id: id(), x: val(0) } : val(0)));
      if (rnd(5)) S.prog = Object.fromEntries(Array.from({ length: rnd(4) }, () => [id(), rnd(5) ? Object.fromEntries(Array.from({ length: rnd(4) }, () => [id(), val(1)])) : val(0)]));
      if (rnd(2)) S.cfg = val(0);
      same(trip(S), S);
    }
  });
  it('refuses a state that is not an object', () => {
    for (const x of [null, undefined, 1, 'x', []]) assert.throws(() => stSplit(x), /not an object/);
  });
});

describe('stJoin refuses incomplete or left-over records', () => {
  const all = () => stored(stSplit(typical()));
  const core = r => r.find(x => x.store === 'core').value;
  const cases = {
    'no core record': r => r.filter(x => x.store !== 'core'),
    'a missing course': r => r.filter(x => !(x.store === 'courses' && x.key === 'a')),
    'a course nobody lists': r => [...r, { store: 'courses', key: 'zz', value: course('zz') }],
    'progress of an unlisted profile': r => [...r, { store: 'progress', key: ['p9', 'a'], value: rec(1) }],
    'progress with a bad key': r => [...r, { store: 'progress', key: 'p1', value: rec(1) }],
    'an unknown store': r => [...r, { store: 'other', key: ['p1', 'a2'], value: 1 }],
    'the same record twice': r => [...r, r.find(x => x.store === 'progress')],
    'a course listed twice': r => { core(r).order.push('a'); return r; },
    'a bad order entry': r => { core(r).order.push(5); return r; },
    'an order that is not a list': r => { core(r).order = {}; return r; },
    'a profile listed twice': r => { core(r).prog.push(['p1']); return r; },
    'a profile list that is not a list': r => { core(r).prog = {}; return r; },
    'a bad profile entry': r => { core(r).prog.push('p3'); return r; },
  };
  for (const [name, breakIt] of Object.entries(cases)) it(name, () => assert.throws(() => stJoin(breakIt(all())), /^Error: stJoin: /));
});

describe('stCanon and stFingerprint', () => {
  it('ignores key order and keeps array order', () => {
    assert.equal(stCanon({ a: 1, b: { c: 2, d: 3 } }), stCanon({ b: { d: 3, c: 2 }, a: 1 }));
    assert.notEqual(stCanon([1, 2]), stCanon([2, 1]));
  });
  it('tells apart values that must not look equal', () => {
    const v = [null, 0, '0', '', false, 'null', NaN, Infinity, [], {}, [null], { a: null }, { a: 1 }];
    assert.equal(new Set(v.map(stCanon)).size, v.length);
    assert.equal(stCanon({ a: undefined }), stCanon({}));
  });
  it('refuses data that is not plain', () => {
    for (const x of [new Date(), new Map(), { d: new Date() }, () => 1]) assert.throws(() => stCanon(x), /not plain/);
  });
  it('changes when the value changes', () => {
    assert.equal(stFingerprint(rec(1)), stFingerprint(rec(1)));
    assert.notEqual(stFingerprint(rec(1)), stFingerprint(rec(2)));
    assert.equal(stFingerprint(undefined), stFingerprint(null));
  });
});

describe('stSnap and stSame', () => {
  it('a snapshot equals its source and does not follow later changes to it', () => {
    const S = typical(), snap = stSnap(S);
    assert.equal(stSame(snap, S), true);
    S.prog.p1.a.att[0].got = 2;
    assert.equal(stSame(snap, S), false);
    assert.equal(snap.prog.p1.a.att[0].got, 1);
  });
  it('notices every kind of difference, in both directions', () => {
    const v = [null, undefined, 0, -0, 1, NaN, '', '0', false, [], [undefined], [1], [1, 2], [2, 1], {}, { a: undefined }, { b: undefined }, { a: 1 }, { a: 2 }, { a: { b: [] } }, { a: { b: {} } }];
    v.forEach((a, i) => v.forEach((b, j) => assert.equal(stSame(stSnap(a), b), i === j, i + ' and ' + j)));
  });
  it('ignores key order', () => assert.equal(stSame({ a: 1, b: 2 }, { b: 2, a: 1 }), true));
  it('keeps a __proto__ key', () => {
    const a = JSON.parse('{"__proto__":{"x":1}}');
    assert.equal(stSame(stSnap(a), a), true);
    assert.equal(stSame(stSnap(a), JSON.parse('{"__proto__":{"x":2}}')), false);
    assert.equal(stSame(stSnap(a), { y: {} }), false);
  });
  it('never calls data that is not plain the same', () => {
    for (const x of [new Date(0), new Map(), new Set()]) assert.equal(stSame(stSnap(x), x), false);
    assert.equal(stSame({}, new Date(0)), false);
  });
});

describe('stDiff', () => {
  it('sees a change made inside an object it has already seen', () => {
    const S = typical(), last = lastOf(S);
    S.courses[0].secs[0].md = 'edited';
    same(names(stDiff(last, stSplit(S))), { put: ['courses:b'], del: [] });
  });
  it('writes everything the first time and nothing when nothing changed', () => {
    const S = typical(), first = stDiff(new Map(), stSplit(S));
    assert.equal(first.put.length, stSplit(S).size);
    same(names(stDiff(first.next, stSplit(S))), { put: [], del: [] });
  });
  it('writes one record for one progress change', () => {
    const S = typical(), last = lastOf(S);
    S.prog.p1.b.done.s2 = 1;
    same(names(stDiff(last, stSplit(S))), { put: ['progress:p1/b'], del: [] });
  });
  it('removing a course deletes it and rewrites the order', () => {
    const S = typical(), last = lastOf(S);
    S.courses = S.courses.filter(c => c.id !== 'a');
    same(names(stDiff(last, stSplit(S))), { put: ['core:core'], del: ['courses:a'] });
  });
  it('replacing a course writes only that course', () => {
    const S = typical(), last = lastOf(S);
    S.courses[1] = course('a', { title: 'new' });
    same(names(stDiff(last, stSplit(S))), { put: ['courses:a'], del: [] });
  });
  it('replace everything deletes every old key, with array keys intact', () => {
    const last = lastOf(typical());
    const d = stDiff(last, stSplit({ courses: [course('n')], prog: {} }));
    same(names(d), { put: ['core:core', 'courses:n'], del: ['courses:a', 'courses:b', 'progress:p1/a', 'progress:p1/b', 'progress:p2/a'] });
    same(d.del.find(r => r.store === 'progress').key, ['p1', 'a']);
  });
  it('does not change the map it was given, so a failed write is retried', () => {
    const S = typical(), last = lastOf(S), before = [...last];
    S.cfg.lock = false;
    const a = stDiff(last, stSplit(S));
    same([...last], before);
    same(names(stDiff(last, stSplit(S))), names(a));
  });
  it('a full save applied to a store then joined gives the state back', () => {
    const disk = new Map();
    let last = new Map();
    const save = S => {
      const d = stDiff(last, stSplit(S));
      for (const r of d.put) disk.set(JSON.stringify([r.store, r.key]), structuredClone(r));
      for (const r of d.del) disk.delete(JSON.stringify([r.store, r.key]));
      last = d.next;
    };
    const S = typical();
    save(S);
    delete S.prog.p2; S.courses.reverse(); S.prog.p1.a.done.zz = 1; S.gone = {};
    save(S);
    same(stJoin(disk.values()), S);
  });
});
