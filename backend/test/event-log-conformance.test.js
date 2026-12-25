// RT-03: what the client log (CORE of index.html) produces and refuses must match app.ingest_events.
// PGlite only, not a real Postgres. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { freshDb, asMember } from './helpers.js';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const ctx = createContext({});
runInContext(html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/'))
  + '\n;globalThis.X={evCheck,evItemId,evLogNew,evAppend,EV}', ctx);
const X = ctx.X;
const J = v => JSON.parse(JSON.stringify(v));
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ingest = (db, user, tenant, events) =>
  asMember(db, user, tenant, async tx => (await tx.query('select app.ingest_events($1::jsonb) r', [JSON.stringify({ events })])).rows[0].r);

test('every event the client log writes is accepted, and a resend is a duplicate', async () => {
  const { db, t, u } = await freshDb();
  let log = X.evLogNew('dev-1'), n = 0;
  const now = Date.now();
  const add = input => { const r = X.evAppend(log, input, uuid(++n), now); assert.equal(r.err, ''); log = r.log; };
  for (const type of X.EV.types) add({ type, course: 'course-1' });
  for (const outcome of X.EV.outcomes) add({ type: 'activity_completed', course: 'course-1', item: X.evItemId('act', outcome), outcome });
  for (const mode of X.EV.modes) add({ type: 'assessment_completed', course: '\u{1F600}'.repeat(100), mode, pack: 'sha256:' + 'f'.repeat(64) });
  add({ type: 'activity_completed', course: 'c', item: X.evItemId('a'.repeat(80), 'p'.repeat(80)) });
  const sent = J(log.tail);
  const first = await ingest(db, u.u2, t['tenant-a'], sent);
  assert.deepEqual([first.accepted, first.duplicates, first.rejected], [sent.length, 0, 0], JSON.stringify(first.results));
  const again = await ingest(db, u.u2, t['tenant-a'], sent);
  assert.deepEqual([again.accepted, again.duplicates, again.rejected], [0, sent.length, 0]);
});

test('client and server refuse the same bad events with the same reason', async () => {
  const { db, t, u } = await freshDb();
  const good = { event_id: uuid(1), device_id: 'dev-1', device_sequence: 1, event_type: 'activity_completed', course_id: 'c', occurred_at: new Date().toISOString(), schema_version: 1 };
  const overs = [
    { extra: 1 }, { role: 'x' }, { tenant_id: 'x' }, { event_id: 7 }, { schema_version: 2 }, { device_id: '' }, { device_id: 'd'.repeat(101) },
    { device_sequence: -1 }, { device_sequence: 1.5 }, { device_sequence: 1e15 }, { course_id: 'c'.repeat(101) }, { event_type: 'course_reset' },
    { package_hash: null }, { package_hash: 'sha256:' + 'A'.repeat(64) }, { item_id: '' }, { item_id: 'x'.repeat(201) }, { outcome: 'ok' }, { mode: 'exam' },
    { occurred_at: '2019-01-01T00:00:00.000Z' }, { occurred_at: new Date(Date.now() + 3 * 864e5).toISOString() },
  ];
  for (const over of overs) {
    const e = { ...good, ...over };
    const server = (await ingest(db, u.u2, t['tenant-a'], [e])).results[0];
    assert.equal(server.status, 'rejected', JSON.stringify(over));
    assert.equal(X.evCheck(e, Date.now()), server.reason, JSON.stringify(over));
  }
  // known difference: where a cast fails inside the SQL, the server says only invalid_event; the client names the field
  for (const [over, mine] of [[{ event_id: 'abc' }, 'invalid_event_id'], [{ occurred_at: '2026-13-01T00:00:00.000Z' }, 'invalid_occurred_at']]) {
    const e = { ...good, ...over };
    assert.equal((await ingest(db, u.u2, t['tenant-a'], [e])).results[0].reason, 'invalid_event', JSON.stringify(over));
    assert.equal(X.evCheck(e, Date.now()), mine);
  }
});

test('characters the client refuses would sink the whole batch on the server', async () => {
  const { db, t, u } = await freshDb();
  const good = { event_id: uuid(1), device_id: 'dev-1', device_sequence: 1, event_type: 'activity_completed', course_id: 'c', occurred_at: new Date().toISOString(), schema_version: 1 };
  for (const course_id of ['a\u0000b', 'a\ud800']) {
    const bad = { ...good, event_id: uuid(2), device_sequence: 2, course_id };
    await assert.rejects(ingest(db, u.u2, t['tenant-a'], [good, bad]), JSON.stringify(course_id));
    assert.equal(X.evCheck(bad, Date.now()), 'invalid_course_id');
  }
  assert.equal(Number((await db.query('select count(*) c from app.events')).rows[0].c), 0, 'the good event was lost with the bad one');
});

test('outbox: a worst-case batch fits the server limits and its answer settles every event', async () => {
  const { db, t, u } = await freshDb();
  const ob = createContext({});
  runInContext(html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/'))
    + '\n;globalThis.X={evLogNew,evAppend,obNew,obBatch,obResult,obStatus}', ob);
  const O = ob.X, now = Date.now(), course = '\u0001'.repeat(100);
  let log = O.evLogNew('d'.repeat(100));
  for (let i = 1; i <= 520; i++) log = O.evAppend(log, { type: 'activity_completed', course, item: '\u0001'.repeat(200), share: true }, uuid(i), now).log;
  let box = O.obNew('acct-1'), total = 0;
  for (let round = 0; round < 3; round++) {
    const b = O.obBatch(box, log, { account: 'acct-1', courses: [course], now });
    if (!b.events.length) break;
    const res = await ingest(db, u.u2, t['tenant-a'], J(b.events));
    assert.equal(res.rejected, 0);
    total += res.accepted;
    box = O.obResult(box, b.events, res, now);
  }
  assert.equal(total, 520);
  assert.equal(O.obStatus(box, log, [course]).synced, 520);
});
