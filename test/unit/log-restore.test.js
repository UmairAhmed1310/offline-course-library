// RT-05a: reading and restoring a saved event log (pure CORE). Synthetic data only.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const ctx = createContext({});
runInContext(html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/'))
  + '\n;globalThis.X={EV,evLogNew,evAppend,evCompact,evProject,evLogRead,evRestore}', ctx);
const X = ctx.X;
const J = (v) => JSON.parse(JSON.stringify(v));
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = Date.UTC(2026, 11, 1);
const add = (log, n) => X.evAppend(log, { type: 'activity_completed', course: 'c1', item: 'i' + (n % 3), outcome: 'correct', share: n % 2 === 0 }, uuid(n), T + n).log;
const make = (dev, from, to) => { let l = X.evLogNew(dev); for (let i = from; i <= to; i++) l = add(l, i); return l; };
const fold = (log, keep) => X.evCompact(log, { keep, noSync: true });
const total = (log) => X.evProject(log).reduce((a, r) => a + r.n, 0);
const read = (raw) => X.evLogRead(J(raw));
const restore = (cur, log, opts = {}, account) => X.evRestore(cur && J(cur), J(account === undefined ? { log } : { log, account }), { mode: 'merge', device: 'new-dev', ...opts });

describe('RT-05a reading a saved log', () => {
  it('returns a sound log unchanged, folded or not', () => {
    for (const l of [make('d1', 1, 5), fold(make('d1', 1, 5), 2), X.evLogNew('d1')]) {
      const r = read(l);
      assert.equal(r.err, ''); assert.equal(r.dropped, 0);
      assert.deepEqual(J(r.log), J(l));
    }
  });
  it('refuses what is not a log, and a newer version', () => {
    const l = make('d1', 1, 2);
    for (const bad of [null, [], 'x', {}, { ...l, v: 0 }, { ...l, device: '' }, { ...l, folded: [] }, { ...l, rows: {} }, { ...l, tail: null }]) assert.equal(read(bad).err, 'not_a_log');
    assert.equal(read({ ...l, v: 2 }).err, 'newer');
  });
  it('refuses the whole log when the totals are damaged', () => {
    const l = J(fold(make('d1', 1, 5), 1));
    const row = l.rows[0];
    const bad = [
      (x) => { x.rows[0].n += 1; }, (x) => { x.folded.d1 -= 1; }, (x) => { x.folded = {}; }, (x) => { x.rows = []; },
      (x) => { x.folded.d1 = -1; }, (x) => { x.rows.push(row); x.folded.d1 += row.n; }, (x) => { x.rows[0].type = 'other'; },
      (x) => { x.rows[0].course = ''; }, (x) => { x.rows[0].mode = 'x'; }, (x) => { x.rows[0].pack = 'x'; },
      (x) => { x.rows[0].item = 5; }, (x) => { x.rows[0].outcomes = { correct: 99 }; }, (x) => { x.rows[0].outcomes = { nope: 1 }; },
      (x) => { x.folded.d1 += 1; x.folded.d9 = -1; }, // the sum still matches
      (x) => { x.rows[0].first = []; }, (x) => { x.rows[0].last = null; },
    ];
    bad.forEach((spoil, i) => { const x = J(l); spoil(x); const r = read(x); assert.equal(r.err, 'damaged_totals', 'case ' + i); assert.equal(r.log, null); });
  });
  it('drops and counts a damaged, repeated or already-counted event, keeping the rest', () => {
    const l = J(fold(make('d1', 1, 4), 2)); // 1 and 2 folded, 3 and 4 kept
    const [three] = l.tail;
    l.tail.push({ ...three, secret: 'x', event_id: uuid(10), device_sequence: 10 }, three, { ...three, event_id: uuid(11) },
      { ...three, device_sequence: 12 }, { ...three, event_id: uuid(13), device_sequence: 1 });
    const r = read(l);
    assert.equal(r.dropped, 5); assert.equal(r.log.tail.length, 2); assert.equal(total(r.log), 4);
  });
  it('never hands out a used sequence number again', () => {
    assert.equal(read({ ...make('d1', 1, 4), next: 1 }).log.next, 5);
    assert.equal(read({ ...fold(make('d1', 1, 4), 0), next: 'x' }).log.next, 5);
  });
});

describe('RT-05a which events may be sent (RT-04b)', () => {
  const sent = (log) => Object.keys(log.send).sort();
  const ids = (...n) => n.map(uuid);
  it('keeps the marks, drops junk, and a log without them sends nothing', () => {
    const l = J(make('d1', 1, 4));
    assert.deepEqual(sent(read(l).log), ids(2, 4));
    l.send[uuid(99)] = 1; l.send[uuid(1)] = true;
    assert.deepEqual(sent(read(l).log), ids(2, 4));
    for (const send of [undefined, null, [], 'x']) assert.deepEqual(sent(read({ ...l, send }).log), []);
    assert.doesNotThrow(() => fold(read({ ...l, send: undefined }).log, 0));
  });
  it('replace and merge carry the marks of the restored events', () => {
    assert.deepEqual(sent(restore(null, make('d1', 1, 4), { mode: 'replace' }).log), ids(2, 4));
    assert.deepEqual(sent(restore(make('d2', 5, 6), make('d1', 1, 4)).log), ids(2, 4, 6));
    assert.deepEqual(sent(restore(make('d2', 20, 22), fold(make('d1', 1, 5), 2)).log), ids(4, 20, 22));
  });
  it('a file cannot make history that is on this device sendable', () => {
    const cur = make('d1', 1, 4), file = J(make('d1', 1, 4));
    file.send = Object.fromEntries(file.tail.map((e) => [e.event_id, 1]));
    for (const f of [file, J(fold(file, 3))]) {
      const got = sent(restore(cur, f).log);
      assert.ok(!got.includes(uuid(3)), 'unmarked here stays unmarked');
      assert.ok(got.includes(uuid(4)), 'marked here stays marked');
    }
    const clash = J(make('d1', 1, 2)); clash.tail[1].item_id = 'other';
    assert.deepEqual(sent(restore(make('d1', 1, 2), fold(clash, 1)).log), []); // the file's copy is kept, so it is not sendable
  });
});

describe('RT-05a restoring', () => {
  it('replace takes a new device id and keeps the history', () => {
    const file = fold(make('d1', 1, 5), 2);
    const r = restore(make('d2', 20, 22), file, { mode: 'replace' });
    assert.equal(r.err, ''); assert.equal(r.log.device, 'new-dev'); assert.equal(r.log.next, 1);
    assert.equal(total(r.log), 5);
    for (const device of ['d1', undefined]) assert.equal(restore(null, file, { mode: 'replace', device }).err, 'device_not_new');
  });
  it('onto an empty install it is the same as replace', () => {
    const r = restore(null, make('d1', 1, 3));
    assert.equal(r.log.device, 'new-dev'); assert.equal(total(r.log), 3); assert.equal(r.added, 3);
  });
  it('merge keeps this device and counts each event once', () => {
    const cur = make('d2', 4, 6), r = restore(cur, make('d1', 1, 3));
    assert.equal(r.log.device, 'd2'); assert.equal(r.log.next, cur.next); assert.equal(r.added, 3); assert.equal(total(r.log), 6);
    const again = restore(r.log, make('d1', 1, 3));
    assert.equal(again.added, 0); assert.equal(total(again.log), 6);
  });
  it('merge works whichever side has folded more', () => {
    const full = make('d1', 1, 6);
    for (const [cur, file] of [[fold(full, 2), full], [full, fold(full, 2)], [fold(full, 4), fold(full, 1)], [fold(full, 1), fold(full, 4)]]) {
      const r = restore(cur, file);
      assert.equal(r.err, ''); assert.equal(total(r.log), 6); assert.equal(r.added, 0); assert.equal(r.conflict, 0); assert.equal(r.log.next, 7);
    }
  });
  it('merge counts only what was new when the file holds the totals', () => {
    const r = restore(make('d2', 20, 22), fold(make('d1', 1, 5), 2));
    assert.equal(r.added, 2); assert.equal(total(r.log), 8); assert.equal(r.log.device, 'd2'); assert.equal(r.log.next, make('d2', 20, 22).next);
  });
  it('an old backup of this device cannot make it reuse a number', () => {
    const full = make('d1', 1, 6);
    assert.equal(restore(X.evLogNew('d1'), full).log.next, 7);
    assert.equal(restore(make('d1', 1, 2), fold(full, 0)).log.next, 7);
  });
  it('refuses to add totals that may overlap', () => {
    const r = restore(fold(make('d2', 10, 12), 0), fold(make('d1', 1, 3), 0));
    assert.equal(r.err, 'totals_overlap'); assert.equal(r.log, null);
  });
  it('counts a clash and keeps one', () => {
    const file = J(make('d1', 1, 1)); file.tail[0].item_id = 'other';
    const r = restore(make('d1', 1, 1), file);
    assert.equal(r.conflict, 1); assert.equal(total(r.log), 1);
  });
  it('never crosses accounts', () => {
    const f = make('d1', 1, 2), cur = make('d2', 3, 4);
    assert.equal(restore(cur, f, { account: 'b' }, 'a').err, 'other_account');
    assert.equal(restore(cur, f, { currentAccount: 'b' }, 'a').err, 'other_account');
    assert.equal(restore(cur, f, { account: 'a', currentAccount: 'b' }).err, 'other_account');
    assert.equal(restore(cur, f, {}, 'a').account, 'a');
    assert.equal(restore(cur, f, { currentAccount: 'b' }).account, 'b');
    assert.equal(restore(cur, f, { account: 'c' }).account, 'c');
    assert.equal(restore(cur, f, { mode: 'replace', currentAccount: 'b' }, 'a').account, 'a'); // the current log is thrown away
    for (const bad of [5, null, {}]) assert.equal(restore(cur, f, {}, bad).err, 'not_a_log');
  });
  it('refuses a bad mode or a bad log on either side, and changes no input', () => {
    const f = J(make('d1', 1, 3)), cur = J(fold(make('d2', 4, 6), 1)), before = JSON.stringify([f, cur]);
    assert.equal(X.evRestore(cur, { log: f }, { mode: 'x', device: 'n' }).err, 'bad_mode');
    assert.equal(restore(cur, {}).err, 'not_a_log');
    assert.equal(restore({ v: 1 }, f).err, 'current_not_a_log');
    X.evRestore(cur, { log: f }, { mode: 'merge', device: 'n' });
    assert.equal(JSON.stringify([f, cur]), before);
  });
});
