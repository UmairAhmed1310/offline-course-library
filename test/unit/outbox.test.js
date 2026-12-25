// RT-04: outbox and sync state machine (pure CORE). Synthetic data only.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const ctx = createContext({});
runInContext(html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/'))
  + '\n;globalThis.X={OB,evLogNew,evAppend,evMerge,evCompact,evProject,obNew,obShareable,obBytes,obBatch,obFail,obResult,obRetry,obDismiss,obSettled,obPrune,obStatus}', ctx);
const X = ctx.X;
const J = v => JSON.parse(JSON.stringify(v));
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = Date.UTC(2026, 11, 1);
const build = (n, course = () => 'c1', share = () => true) => {
  let log = X.evLogNew('dev-1');
  for (let i = 1; i <= n; i++) log = X.evAppend(log, { type: 'activity_completed', course: course(i), item: 'i' + i, share: share(i) }, uuid(i), T + i).log;
  return log;
};
const at = (over = {}) => ({ account: 'acct-1', courses: ['c1'], now: T + 1e6, ...over });
const answer = (sent, status = 'accepted', reason = null) => ({ results: sent.map((e, index) => ({ index, event_id: e.event_id, status, reason })) });
const ids = events => events.map(e => e.event_id).join();

describe('RT-04 what may leave', () => {
  it('sends pending events in log order, as copies', () => {
    const log = build(3), b = X.obBatch(X.obNew('acct-1'), log, at());
    assert.equal(b.why, '');
    assert.equal(ids(b.events), [uuid(1), uuid(2), uuid(3)].join());
    assert.notEqual(b.events[0], log.tail[0]);
  });

  it('holds private courses, unknown courses, and everything without a list', () => {
    const log = build(3, i => ['c1', 'secret', 'gone'][i - 1]);
    const share = X.obShareable([{ id: 'c1' }, { id: 'secret', vis: 'private' }]);
    assert.deepEqual(J(share), ['c1']);
    const box = X.obNew('acct-1'), b = X.obBatch(box, log, at({ courses: share }));
    assert.equal(ids(b.events), uuid(1));
    assert.ok(!JSON.stringify(b.events).includes('secret'));
    assert.deepEqual(J(X.obStatus(box, log, share)), { pending: 1, synced: 0, dismissed: 0, attention: 0, held: 2 });
    for (const courses of [undefined, [], 'c1']) assert.deepEqual(J(X.obBatch(box, log, at({ courses }))), { events: [], why: 'nothing' });
  });

  it('history from a hidden period is never sent, even after the course is made public', () => {
    const log = build(3, () => 'c1', i => i === 2);
    const box = X.obNew('acct-1');
    assert.equal(ids(X.obBatch(box, log, at()).events), uuid(2));
    assert.equal(X.obStatus(box, log, ['c1']).held, 2);
  });

  it('only share === true marks an event, and a merge brings the marks of its own log', () => {
    for (const share of [undefined, false, 'true', 1]) {
      assert.deepEqual(J(X.evAppend(X.evLogNew('d'), { type: 'session_started', course: 'c1', share }, uuid(1), T).log.send), {});
    }
    const src = build(2, () => 'c1', i => i === 1);
    const plain = X.evMerge(X.evLogNew('z'), src.tail).log;
    assert.deepEqual(J(plain.send), {}, 'without the marks everything stays local');
    const kept = X.evMerge(X.evLogNew('z'), src.tail, undefined, src.send).log;
    assert.deepEqual(J(kept.send), { [uuid(1)]: 1 });
    assert.equal(ids(X.obBatch(X.obNew('acct-1'), kept, at()).events), uuid(1));
  });

  it('shareable means absent or public visibility, nothing else', () => {
    const list = [{ id: 'a' }, { id: 'b', vis: 'public' }, { id: 'c', vis: 'private' }, { id: 'd', vis: 'PRIVATE' }, { id: 'e', vis: null }, { vis: 'public' }, null];
    assert.deepEqual(J(X.obShareable(list)), ['a', 'b']);
    assert.deepEqual(J(X.obShareable(null)), []);
  });

  it('gives another account nothing, and needs the time', () => {
    const log = build(2), box = X.obNew('acct-1');
    for (const account of ['acct-2', undefined]) assert.equal(X.obBatch(box, log, at({ account })).why, 'other_account');
    assert.equal(X.obBatch(box, log, at({ now: undefined })).why, 'no_time');
    assert.equal(X.obNew(''), null);
  });

  it('does not send a damaged stored event', () => {
    const log = build(2);
    log.tail[0].answer = 'x';
    const box = X.obNew('acct-1');
    assert.equal(ids(X.obBatch(box, log, at()).events), uuid(2));
    assert.equal(X.obStatus(box, log, ['c1']).attention, 1);
  });

  it('stays within the server count and size limits', () => {
    assert.equal(X.obBatch(X.obNew('acct-1'), build(501), at()).events.length, 500);
    const wide = '\u0001'.repeat(100), log = X.evLogNew('d'.repeat(100));
    for (let i = 1; i <= 600; i++) { log.tail.push({ ...build(1).tail[0], event_id: uuid(i), device_sequence: i, course_id: wide, item_id: '\u0001'.repeat(200) }); log.send[uuid(i)] = 1; }
    const b = X.obBatch(X.obNew('acct-1'), log, at({ courses: [wide] }));
    assert.ok(b.events.length > 0 && b.events.length < 500);
    assert.ok(Buffer.byteLength(JSON.stringify({ events: b.events })) <= X.OB.bytes);
    for (const s of ['a', 'é', '€', '\u{1F600}']) assert.equal(X.obBytes(s), Buffer.byteLength(s));
  });
});

describe('RT-04 answers and retry', () => {
  it('accepted and duplicate are synced and not sent again', () => {
    const log = build(2), box = X.obNew('acct-1'), sent = X.obBatch(box, log, at()).events;
    const res = answer(sent);
    res.results[1].status = 'duplicate';
    const done = X.obResult(box, sent, res, T);
    assert.equal(X.obBatch(done, log, at()).why, 'nothing');
    assert.equal(X.obStatus(done, log, ['c1']).synced, 2);
    assert.deepEqual(J(box.done), {}, 'the old state is not changed');
  });

  it('a lost answer keeps everything pending and sends the same events again', () => {
    const log = build(2), sent = X.obBatch(X.obNew('acct-1'), log, at()).events;
    const box = X.obFail(X.obNew('acct-1'), T);
    assert.equal(X.obBatch(box, log, at({ now: T + 4999 })).why, 'waiting');
    assert.equal(ids(X.obBatch(box, log, at({ now: T + 5000 })).events), ids(sent));
  });

  it('waits double up to an hour, and a success resets', () => {
    let box = X.obNew('acct-1');
    const waits = [];
    for (let i = 0; i < 30; i++) { box = X.obFail(box, T); waits.push(box.until - T); }
    assert.deepEqual(waits.slice(0, 4), [5000, 10000, 20000, 40000]);
    assert.equal(waits[29], 36e5);
    const log = build(1), ok = X.obResult(box, log.tail, answer(log.tail), T);
    assert.deepEqual([ok.fails, ok.until], [0, 0]);
  });

  it('a clock set back does not stop sync for long', () => {
    const box = X.obFail(X.obNew('acct-1'), T + 864e5);
    assert.equal(X.obBatch(box, build(1), at({ now: T + 1e3 })).why, '');
  });

  it('ignores answers that do not clearly belong, and backs off if none does', () => {
    const log = build(2), box = X.obNew('acct-1'), sent = log.tail;
    for (const res of [null, {}, { results: 'x' }, { results: [null, { index: 5, status: 'accepted' }, { index: -1, status: 'accepted' },
      { index: 0, event_id: uuid(9), status: 'accepted' }, { index: 1, event_id: uuid(2), status: 'maybe' }] }]) {
      const r = X.obResult(box, sent, res, T);
      assert.deepEqual([Object.keys(r.done).length, r.fails], [0, 1]);
    }
    const part = X.obResult(box, sent, { results: [{ index: 1, event_id: null, status: 'accepted' }] }, T);
    assert.deepEqual(Object.keys(part.done), [uuid(2)]);
    assert.equal(ids(X.obBatch(part, log, at()).events), uuid(1));
  });

  it('rejected events need attention; retry and dismiss work only on them', () => {
    const log = build(3), box = X.obNew('acct-1');
    let r = X.obResult(box, log.tail.slice(0, 2), answer(log.tail.slice(0, 2), 'rejected', 'unknown_field'), T);
    r = X.obResult(r, [log.tail[2]], answer([log.tail[2]]), T);
    assert.equal(r.done[uuid(1)], 'no:unknown_field');
    assert.equal(X.obStatus(r, log, ['c1']).attention, 2);
    assert.equal(X.obBatch(r, log, at()).why, 'nothing');
    assert.equal(ids(X.obBatch(X.obRetry(r, [uuid(1), uuid(3)]), log, at()).events), uuid(1), 'a synced event is not resent');
    const d = X.obDismiss(r, [uuid(2), 'nope']);
    assert.deepEqual(J(X.obSettled(d)).sort(), [uuid(2), uuid(3)]);
    assert.equal(X.obStatus(d, log, ['c1']).dismissed, 1);
    assert.equal(Object.keys(d.done).length, 3);
  });

  it('with compaction: only settled events are folded, totals stay, entries are pruned', () => {
    const log = build(4), sent = log.tail.slice(0, 2);
    let box = X.obResult(X.obNew('acct-1'), sent, answer(sent), T);
    const small = X.evCompact(log, { keep: 0, settled: X.obSettled(box) });
    assert.equal(small.tail.length, 2);
    assert.deepEqual(J(X.evProject(small)), J(X.evProject(log)));
    box = X.obPrune(box, small);
    assert.deepEqual(J(box.done), {});
    assert.equal(ids(X.obBatch(box, small, at()).events), [uuid(3), uuid(4)].join());
  });
});
