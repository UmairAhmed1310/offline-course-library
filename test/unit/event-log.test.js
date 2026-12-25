// RT-03: local append-only event log (pure CORE). Synthetic data only.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const ctx = createContext({});
runInContext(html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/'))
  + '\n;globalThis.X={EV,evCheck,evItemId,evLogNew,evAppend,evMerge,evRekey,evProject,evCompact,actItemKey}', ctx);
const X = ctx.X;
const J = v => JSON.parse(JSON.stringify(v));
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = Date.UTC(2026, 11, 1);
const HASH = 'sha256:' + 'a'.repeat(64);
const IN = { share: true, type: 'activity_completed', course: 'course-1', item: 'i1', outcome: 'correct', mode: 'practice', pack: HASH };
const build = (n, device = 'dev-1', base = 0, input = () => IN) => {
  let log = X.evLogNew(device);
  for (let i = 1; i <= n; i++) log = X.evAppend(log, input(i), uuid(base + i), T + i * 1000).log;
  return log;
};
const ev = (over = {}) => ({
  event_id: uuid(1), device_id: 'dev-1', device_sequence: 1, event_type: 'activity_completed', course_id: 'course-1',
  occurred_at: new Date(T).toISOString(), schema_version: 1, ...over,
});

describe('RT-03 envelope', () => {
  it('append writes exactly the server fields, with the next sequence number', () => {
    const r = X.evAppend(X.evLogNew('dev-1'), IN, uuid(1), T);
    assert.equal(r.err, '');
    assert.deepEqual(J(r.ev), ev({ package_hash: HASH, item_id: 'i1', outcome: 'correct', mode: 'practice' }));
    assert.equal(r.log.next, 2);
    assert.equal(build(3).tail.map(e => e.device_sequence).join(), '1,2,3');
  });

  it('optional fields are left out, never sent as null', () => {
    const r = X.evAppend(X.evLogNew('d'), { type: 'session_started', course: 'c', item: null }, uuid(1), T);
    assert.deepEqual(Object.keys(r.ev).sort(), ['course_id', 'device_id', 'device_sequence', 'event_id', 'event_type', 'occurred_at', 'schema_version']);
  });

  it('extra input (answer text, identity) never reaches the event', () => {
    const r = X.evAppend(X.evLogNew('d'), { ...IN, answer: 'secret', user_id: 'u', tenant_id: 't' }, uuid(1), T);
    assert.equal(r.err, '');
    assert.ok(!JSON.stringify(r.log).includes('secret'));
    assert.ok(!('user_id' in r.ev) && !('tenant_id' in r.ev));
  });

  it('refuses bad values with the server reason and leaves the log alone', () => {
    const bad = [
      [{ extra: 1 }, 'unknown_field'], [{ role: 'x' }, 'forbidden_field:role'], [{ event_id: 'abc' }, 'invalid_event_id'],
      [{ schema_version: 2 }, 'unsupported_schema_version'], [{ schema_version: '1' }, 'unsupported_schema_version'],
      [{ device_id: '' }, 'invalid_device_id'], [{ device_id: 'd'.repeat(101) }, 'invalid_device_id'],
      [{ device_sequence: -1 }, 'invalid_device_sequence'], [{ device_sequence: 1.5 }, 'invalid_device_sequence'],
      [{ device_sequence: 1e15 }, 'invalid_device_sequence'], [{ course_id: 'c'.repeat(101) }, 'invalid_course_id'],
      [{ course_id: 'a\u0000b' }, 'invalid_course_id'], [{ course_id: 'a\ud800' }, 'invalid_course_id'],
      [{ event_type: 'course_reset' }, 'invalid_event_type'], [{ package_hash: 'sha256:' + 'A'.repeat(64) }, 'invalid_package_hash'],
      [{ package_hash: null }, 'invalid_package_hash'], [{ item_id: 'x'.repeat(201) }, 'invalid_item_id'],
      [{ outcome: 'ok' }, 'invalid_outcome'], [{ mode: 'exam' }, 'invalid_mode'],
      [{ occurred_at: '2026-12-01' }, 'invalid_occurred_at'], [{ occurred_at: '2026-02-30T00:00:00.000Z' }, 'invalid_occurred_at'],
      [{ occurred_at: '2019-12-31T23:59:59.999Z' }, 'occurred_at_out_of_range'],
      [{ occurred_at: new Date(T + 864e5 + 1).toISOString() }, 'occurred_at_out_of_range'],
    ];
    for (const [over, reason] of bad) assert.equal(X.evCheck(ev(over), T), reason, JSON.stringify(over));
    for (const v of [null, 5, 'x', []]) assert.equal(X.evCheck(v), 'not_an_object');
    assert.equal(X.evCheck(ev({ occurred_at: new Date(T + 864e5).toISOString() }), T), '');
    assert.equal(X.evCheck(ev({ course_id: '\u{1F600}'.repeat(100) }), T), '', 'length is counted in characters');
    const log = X.evLogNew('d'), r = X.evAppend(log, { ...IN, type: 'nope' }, uuid(1), T);
    assert.equal(r.err, 'invalid_event_type');
    assert.equal(r.ev, null);
    assert.equal(r.log, log);
    assert.equal(X.evAppend(log, IN, uuid(1), NaN).err, 'invalid_occurred_at');
    assert.equal(X.evAppend(log, null, uuid(1), T).err, 'invalid_course_id');
    assert.equal(X.evLogNew(''), null);
  });

  it('item id keeps activity and part apart and fits the server limit', () => {
    assert.notEqual(X.evItemId('a|1:b', 'c'), X.evItemId('a', 'b|1:c'));
    assert.ok(X.evItemId('a'.repeat(80), 'p'.repeat(80)).length <= 200);
  });
});

describe('RT-03 append-only', () => {
  it('never changes the log passed in', () => {
    const log = build(3), before = JSON.stringify(log);
    X.evAppend(log, IN, uuid(9), T);
    X.evMerge(log, [ev({ device_id: 'dev-2', event_id: uuid(50) })]);
    X.evCompact(log, { keep: 0, noSync: true });
    X.evRekey(log, 'dev-9');
    X.evProject(log);
    assert.equal(JSON.stringify(log), before);
  });

  it('a reused event id is refused', () => {
    const log = build(2);
    const r = X.evAppend(log, IN, uuid(1), T);
    assert.equal(r.err, 'conflict');
    assert.equal(r.log, log);
  });

  it('merge: repeats, clashes and invalid events are counted, not stored', () => {
    const log = build(2);
    const other = ev({ device_id: 'dev-2', event_id: uuid(50) });
    const r = X.evMerge(log, [log.tail[0], other, other, { ...log.tail[1], outcome: 'incorrect' },
      ev({ event_id: uuid(60), device_sequence: 2 }), ev({ mode: 'x' })], T + 1e6);
    assert.deepEqual([r.added, r.duplicate, r.conflict, r.folded, r.invalid], [1, 2, 2, 0, 1]);
    assert.equal(r.log.tail.length, 3);
    assert.equal(r.log.next, 3, 'another device does not move our counter');
  });

  it('merge of our own later events moves the counter past them', () => {
    const r = X.evMerge(build(2), [ev({ event_id: uuid(70), device_sequence: 7 })]);
    assert.equal(r.log.next, 8);
  });

  it('rekey after a restore: new device id, counter from 1, old events unchanged', () => {
    const log = build(3), r = X.evRekey(log, 'dev-new');
    assert.deepEqual([r.device, r.next, r.tail.length], ['dev-new', 1, 3]);
    assert.equal(X.evAppend(r, IN, uuid(9), T).ev.device_sequence, 1);
    assert.equal(X.evRekey(log, 'dev-1'), null);
    assert.equal(X.evRekey(X.evCompact(r, { keep: 0, noSync: true }), 'dev-1'), null, 'an id already folded is not new');
    assert.equal(X.evRekey(r, 'dev-1'), null, 'an id already in the tail is not new');
    assert.equal(X.evRekey(log, ''), null);
  });
});

describe('RT-03 projection', () => {
  const outcomes = ['correct', 'incorrect', 'partial'];
  const mixed = (device, base) => build(12, device, base, i => ({
    ...IN, course: i % 3 ? 'c1' : '__proto__', item: 'i' + (i % 2), outcome: outcomes[(i * 7) % 3], mode: i % 4 ? 'practice' : 'assessment',
  }));

  it('counts, first and last, per course, item, version and mode', () => {
    let log = X.evLogNew('d');
    for (const [i, outcome] of ['incorrect', 'correct', 'partial'].entries()) {
      log = X.evAppend(log, { ...IN, outcome }, uuid(i + 1), T + i).log;
    }
    const [row] = J(X.evProject(log));
    assert.equal(row.n, 3);
    assert.deepEqual(row.outcomes, { correct: 1, incorrect: 1, partial: 1 });
    assert.equal(row.first[3], 'incorrect');
    assert.equal(row.last[3], 'partial', 'the latest answer, not the best one');
    log = X.evAppend(log, { ...IN, mode: 'assessment' }, uuid(8), T).log;
    log = X.evAppend(log, { ...IN, pack: 'sha256:' + 'b'.repeat(64) }, uuid(9), T).log;
    assert.equal(X.evProject(log).length, 3);
  });

  it('adds up repeated outcomes', () => {
    const [row] = J(X.evProject(build(3)));
    assert.deepEqual(row.outcomes, { correct: 3 });
  });

  it('does not depend on the order events arrive in', () => {
    const all = [...mixed('dev-a', 0).tail, ...mixed('dev-b', 100).tail];
    const want = J(X.evProject(X.evMerge(X.evLogNew('z'), all).log));
    for (const order of [[...all].reverse(), [...all].sort((a, b) => (a.event_id.slice(-2) < b.event_id.slice(-2) ? -1 : 1))]) {
      assert.deepEqual(J(X.evProject(X.evMerge(X.evLogNew('z'), order).log)), want);
    }
    assert.equal(want.reduce((n, r) => n + r.n, 0), 24);
  });

  it('same clock time on two devices still has one answer', () => {
    const a = ev({ event_id: uuid(1), device_id: 'a', outcome: 'correct' }), b = ev({ event_id: uuid(2), device_id: 'b', outcome: 'incorrect' });
    for (const order of [[a, b], [b, a]]) {
      const [row] = X.evProject(X.evMerge(X.evLogNew('z'), order).log);
      assert.equal(row.last[3], 'incorrect');
      assert.equal(row.first[3], 'correct');
    }
  });
});

describe('RT-03 compaction', () => {
  const many = () => build(40, 'dev-1', 0, i => ({ ...IN, item: 'i' + (i % 5), outcome: i % 3 ? 'correct' : 'incorrect' }));

  it('keeps every total, first and last exactly, in one step or several', () => {
    const log = many(), want = J(X.evProject(log));
    for (const keep of [0, 1, 7, 39, 40, 100]) {
      const c = X.evCompact(log, { keep, noSync: true });
      assert.equal(c.tail.length, Math.min(keep, 40));
      assert.deepEqual(J(X.evProject(c)), want);
      assert.deepEqual(J(X.evProject(X.evCompact(c, { keep: 0, noSync: true }))), want);
    }
  });

  it('keeps the newest events and the counter', () => {
    const c = X.evCompact(many(), { keep: 5, noSync: true });
    assert.equal(c.tail.map(e => e.device_sequence).join(), '36,37,38,39,40');
    assert.equal(c.next, 41);
    assert.equal(c.folded['dev-1'], 35);
  });

  it('by default folds nothing: an event sync has not finished with stays', () => {
    const log = many();
    assert.equal(X.evCompact(log, { keep: 0 }), log);
    assert.equal(X.evCompact(log), log, 'default keep is larger than this log');
    const settled = log.tail.filter(e => e.device_sequence !== 4).map(e => e.event_id);
    const c = X.evCompact(log, { keep: 0, settled });
    assert.equal(c.tail.length, 37);
    assert.equal(c.tail[0].device_sequence, 4, 'stops at the first unfinished event of the device');
  });

  it('by default leaves the newest 2000 events whole', () => {
    const log = many();
    assert.equal(X.evCompact(log, { noSync: true }), log);
    const long = build(2003);
    assert.equal(X.evCompact(long, { noSync: true }).tail.length, 2000);
  });

  it('keeps the send mark only for shared events still in the log', () => {
    const log = build(5, 'dev-1', 0, i => ({ ...IN, share: i % 2 === 1 }));
    assert.deepEqual(Object.keys(log.send), [uuid(1), uuid(3), uuid(5)]);
    const c = X.evCompact(log, { keep: 2, noSync: true });
    assert.deepEqual(Object.keys(c.send), [uuid(5)]);
  });

  it('folds local-only events without waiting for sync, and stops at an unfinished shared one', () => {
    const log = build(5, 'dev-1', 0, i => ({ ...IN, share: i === 3 }));
    const c = X.evCompact(log, { keep: 0 });
    assert.deepEqual(J(c.tail.map(e => e.device_sequence)), [3, 4, 5]);
  });

  it('a repeat of a folded event is reported and not counted again', () => {
    const log = many(), c = X.evCompact(log, { keep: 0, noSync: true });
    const r = X.evMerge(c, log.tail);
    assert.deepEqual([r.added, r.folded], [0, 40]);
    assert.deepEqual(J(X.evProject(r.log)), J(X.evProject(log)));
  });

  it('works out of order and leaves a history with a hole whole', () => {
    const from = n => ev({ event_id: uuid(n), device_id: 'b', device_sequence: n });
    const shuffled = X.evMerge(X.evLogNew('z'), [from(3), from(1), from(2)]).log;
    assert.equal(X.evCompact(shuffled, { keep: 0, noSync: true }).tail.length, 0);
    const late = X.evMerge(X.evLogNew('z'), [from(5), from(6)]).log;
    assert.equal(X.evCompact(late, { keep: 0, noSync: true }), late);
  });

  it('a device named like an object property is handled', () => {
    for (const d of ['__proto__', 'constructor', 'toString']) {
      const c = X.evCompact(build(3, d), { keep: 0, noSync: true });
      assert.equal(c.tail.length, 0, d);
      assert.equal(X.evProject(c)[0].n, 3);
    }
  });
});
