// API-07 tests (database part): idempotent, append-only event ingest with tenant and learner binding.
// Threat-model IDs worked on here: SY-1, SY-2, SY-3 (batch caps), SY-4, SY-6, SY-7, TI-2.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { freshDb, as, asMember, errorOf, upSql, up2Sql, up3Sql, down3Sql } from './helpers.js';

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const HASH = 'sha256:' + 'a'.repeat(64);
const ev = (n, over = {}) => ({
  event_id: uuid(n), device_id: 'dev-1', device_sequence: n, event_type: 'activity_completed',
  course_id: 'course-1', package_hash: HASH, item_id: 'item-' + n, outcome: 'correct', mode: 'practice',
  occurred_at: new Date().toISOString(), schema_version: 1, ...over,
});
const ingest = (db, user, tenant, events) =>
  asMember(db, user, tenant, async (tx) => (await tx.query('select app.ingest_events($1::jsonb) r', [JSON.stringify({ events })])).rows[0].r);
const stored = async (db, where = '') => Number((await db.query(`select count(*) c from app.events ${where}`)).rows[0].c);

test('valid_batch_is_accepted_and_bound_to_the_server_context (SY-2)', async () => {
  const { db, t, u, m } = await freshDb();
  const r = await ingest(db, u.u2, t['tenant-a'], [ev(1), ev(2, { event_type: 'session_started', package_hash: undefined, item_id: undefined, outcome: undefined, mode: undefined })]);
  assert.deepEqual([r.accepted, r.duplicates, r.rejected], [2, 0, 0]);
  assert.deepEqual(r.results.map((x) => x.status), ['accepted', 'accepted']);
  const row = (await db.query(`select tenant_id, membership_id, received_at from app.events where event_id = $1`, [uuid(1)])).rows[0];
  assert.equal(row.tenant_id, t['tenant-a']);
  assert.equal(row.membership_id, m.a_learner); // from begin_request, not the payload
  assert.ok(row.received_at, 'server receive time is stored');
});

test('duplicate_batch_counts_once (SY-1)', async () => {
  const { db, t, u } = await freshDb();
  const batch = [ev(1), ev(2), ev(3)];
  await ingest(db, u.u2, t['tenant-a'], batch);
  const again = await ingest(db, u.u2, t['tenant-a'], batch);
  assert.deepEqual([again.accepted, again.duplicates, again.rejected], [0, 3, 0]);
  assert.equal(await stored(db), 3);
});

test('partial_retry_is_safe: only the missing events are added', async () => {
  const { db, t, u } = await freshDb();
  await ingest(db, u.u2, t['tenant-a'], [ev(1), ev(2)]);
  const r = await ingest(db, u.u2, t['tenant-a'], [ev(1), ev(2), ev(3), ev(4)]);
  assert.deepEqual([r.accepted, r.duplicates], [2, 2]);
  assert.deepEqual(r.results.map((x) => x.status), ['duplicate', 'duplicate', 'accepted', 'accepted']);
  assert.equal(await stored(db), 4);
});

test('same_event_twice_in_one_batch_counts_once', async () => {
  const { db, t, u } = await freshDb();
  const r = await ingest(db, u.u2, t['tenant-a'], [ev(1), ev(1)]);
  assert.deepEqual(r.results.map((x) => x.status), ['accepted', 'duplicate']);
  assert.equal(await stored(db), 1);
});

test('forbidden_and_unknown_fields_are_rejected (TI-1, SY-2, SY-6)', async () => {
  const { db, t, u } = await freshDb();
  const bad = [
    ev(1, { tenant_id: t['tenant-b'] }),
    ev(2, { learner_id: u.u3 }),
    ev(3, { membership_id: uuid(99) }),
    ev(4, { role: 'org_admin' }),
    ev(5, { answer_text: 'free text typed by the learner' }),
    ev(6, { answer_key: 'B' }),
  ];
  const r = await ingest(db, u.u2, t['tenant-a'], bad);
  assert.equal(r.rejected, 6);
  assert.deepEqual(r.results.map((x) => x.reason), ['forbidden_field:tenant_id', 'forbidden_field:learner_id', 'forbidden_field:membership_id', 'forbidden_field:role', 'unknown_field', 'unknown_field']);
  assert.equal(await stored(db), 0);
});

test('invalid_events_are_rejected_with_a_reason_and_do_not_block_valid_ones (SY-3, SY-7)', async () => {
  const { db, t, u } = await freshDb();
  const future = new Date(Date.now() + 5 * 86400000).toISOString();
  const cases = [
    [ev(10, { schema_version: 2 }), 'unsupported_schema_version'],
    [ev(11, { event_id: 'not-a-uuid' }), 'invalid_event'],
    [ev(12, { event_id: 12 }), 'invalid_event_id'],
    [ev(13, { event_type: 'delete_everything' }), 'invalid_event_type'],
    [ev(14, { package_hash: 'md5:abc' }), 'invalid_package_hash'],
    [ev(15, { outcome: 'maybe' }), 'invalid_outcome'],
    [ev(16, { mode: 'exam' }), 'invalid_mode'],
    [ev(17, { device_sequence: -1 }), 'invalid_device_sequence'],
    [ev(18, { device_sequence: 1.5 }), 'invalid_device_sequence'],
    [ev(19, { occurred_at: 'yesterday-ish' }), 'invalid_event'],
    [ev(20, { occurred_at: future }), 'occurred_at_out_of_range'],
    [ev(21, { occurred_at: '2001-01-01T00:00:00Z' }), 'occurred_at_out_of_range'],
    [ev(22, { course_id: '' }), 'invalid_course_id'],
    [ev(23, { device_id: 'x'.repeat(101) }), 'invalid_device_id'],
    [ev(24, { item_id: 'y'.repeat(201) }), 'invalid_item_id'],
    ['just a string', 'not_an_object'],
    [{ ...ev(25), schema_version: undefined }, 'unsupported_schema_version'],
  ];
  const r = await ingest(db, u.u2, t['tenant-a'], [...cases.map((c) => c[0]), ev(30)]);
  assert.deepEqual(r.results.slice(0, cases.length).map((x) => x.reason), cases.map((c) => c[1]));
  assert.equal(r.accepted, 1);
  assert.equal(r.rejected, cases.length);
  assert.equal(r.results.at(-1).status, 'accepted');
  assert.equal(await stored(db), 1);
});

test('batch_limits_raise_and_store_nothing (SY-3)', async () => {
  const { db, t, u } = await freshDb();
  const many = Array.from({ length: 501 }, (_, i) => ev(i + 1));
  assert.match(await errorOf(() => ingest(db, u.u2, t['tenant-a'], many)) ?? '', /batch_too_large/);
  const fat = Array.from({ length: 300 }, (_, i) => ev(i + 1, { padding: 'p'.repeat(5000) })); // under 500 events, over 1 MB
  assert.match(await errorOf(() => ingest(db, u.u2, t['tenant-a'], fat)) ?? '', /batch_too_large/);
  assert.equal(await stored(db), 0);
  const exact = Array.from({ length: 500 }, (_, i) => ev(i + 1));
  const r = await ingest(db, u.u2, t['tenant-a'], exact);
  assert.equal(r.accepted, 500);
});

test('malformed_batch_shapes_raise', async () => {
  const { db, t, u } = await freshDb();
  for (const body of ['[]', '{}', '{"events":"x"}', '"text"', 'null', '{"events":{}}']) {
    const err = await errorOf(() => asMember(db, u.u2, t['tenant-a'], (tx) => tx.query('select app.ingest_events($1::jsonb)', [body])));
    assert.match(err ?? '', /invalid_batch/, body);
  }
});

test('event_for_other_learner_rejected: an event id owned by another learner is never confirmed', async () => {
  const { db, t, u } = await freshDb();
  await ingest(db, u.u2, t['tenant-a'], [ev(1)]);          // learner 1 stores event 1
  const r = await ingest(db, u.u6, t['tenant-a'], [ev(1)]); // another learner reuses the id
  assert.equal(r.results[0].status, 'rejected');
  assert.equal(r.results[0].reason, 'conflict');            // not "duplicate": nothing about the other learner is revealed
  assert.equal(await stored(db), 1);
});

test('same_event_id_in_another_tenant_is_independent', async () => {
  const { db, t, u } = await freshDb();
  await ingest(db, u.u2, t['tenant-a'], [ev(1)]);
  const r = await ingest(db, u.u3, t['tenant-b'], [ev(1)]);
  assert.equal(r.results[0].status, 'accepted');
  assert.equal(await stored(db), 2);
});

test('device_sequence_cannot_be_reused_for_a_different_event', async () => {
  const { db, t, u } = await freshDb();
  await ingest(db, u.u2, t['tenant-a'], [ev(1)]);
  const r = await ingest(db, u.u2, t['tenant-a'], [ev(2, { device_sequence: 1 })]);
  assert.equal(r.results[0].status, 'rejected');
  assert.equal(r.results[0].reason, 'conflict');
  // A different device may use the same sequence number.
  const ok = await ingest(db, u.u2, t['tenant-a'], [ev(3, { device_sequence: 1, device_id: 'dev-2' })]);
  assert.equal(ok.results[0].status, 'accepted');
});

test('ingest_needs_a_request_context_and_a_submitting_role', async () => {
  const { db, t, u, m } = await freshDb();
  const noCtx = await errorOf(() => as(db, 'app_request', undefined, (tx) => tx.query(`select app.ingest_events('{"events":[]}'::jsonb)`)));
  assert.match(noCtx ?? '', /no request context/);
  const tenantOnly = await errorOf(() => as(db, 'app_request', t['tenant-a'], (tx) => tx.query(`select app.ingest_events('{"events":[]}'::jsonb)`)));
  assert.match(tenantOnly ?? '', /no request context/, 'tenant alone is not a learner');
  // integration role may not submit learner events
  await db.query(`update app.memberships set role = 'integration' where id = $1`, [m.a_learner2]);
  const integ = await errorOf(() => ingest(db, u.u6, t['tenant-a'], [ev(1)]));
  assert.match(integ ?? '', /role cannot submit events/);
  // the identity role and PUBLIC cannot call it
  const idErr = await errorOf(() => as(db, 'app_identity', undefined, (tx) => tx.query(`select app.ingest_events('{"events":[]}'::jsonb)`)));
  assert.match(idErr ?? '', /permission denied/i);
});

test('learner_cannot_read_peer_events (TI-2)', async () => {
  const { db, t, u } = await freshDb();
  await ingest(db, u.u2, t['tenant-a'], [ev(1), ev(2)]);
  await ingest(db, u.u6, t['tenant-a'], [ev(3, { device_sequence: 1 })]);
  await asMember(db, u.u2, t['tenant-a'], async (tx) => {
    const ids = (await tx.query(`select event_id from app.events order by 1`)).rows.map((x) => x.event_id);
    assert.deepEqual(ids, [uuid(1), uuid(2)]);
  });
  await asMember(db, u.u6, t['tenant-a'], async (tx) => {
    assert.equal((await tx.query(`select 1 from app.events`)).rows.length, 1);
  });
});

test('instructor_reads_events_of_own_group_members_only', async () => {
  const { db, t, u } = await freshDb();
  await ingest(db, u.u2, t['tenant-a'], [ev(1)]);                            // a_learner, in the instructor's class
  await ingest(db, u.u6, t['tenant-a'], [ev(2, { device_sequence: 1 })]);    // a_learner2, in another class
  await asMember(db, u.u5, t['tenant-a'], async (tx) => {
    const ids = (await tx.query(`select event_id from app.events`)).rows.map((x) => x.event_id);
    assert.deepEqual(ids, [uuid(1)]);
  });
});

test('admin_reads_the_tenant_and_no_role_reads_another_tenant', async () => {
  const { db, t, u } = await freshDb();
  await ingest(db, u.u2, t['tenant-a'], [ev(1)]);
  await ingest(db, u.u3, t['tenant-b'], [ev(2)]);
  await asMember(db, u.u1, t['tenant-a'], async (tx) => {
    assert.deepEqual((await tx.query(`select event_id from app.events`)).rows.map((x) => x.event_id), [uuid(1)]);
  });
  await asMember(db, u.u4, t['tenant-b'], async (tx) => {
    assert.deepEqual((await tx.query(`select event_id from app.events`)).rows.map((x) => x.event_id), [uuid(2)]);
  });
});

test('events_are_append_only: no update, delete or truncate for the request role', async () => {
  const { db, t, u } = await freshDb();
  await ingest(db, u.u2, t['tenant-a'], [ev(1)]);
  for (const sql of [`update app.events set outcome = 'incorrect'`, `delete from app.events`, `truncate app.events`]) {
    const err = await errorOf(() => asMember(db, u.u1, t['tenant-a'], (tx) => tx.exec(sql))); // even an admin
    assert.match(err ?? '', /permission denied/i, sql);
  }
  assert.equal(await stored(db), 1);
});

test('direct_insert_for_another_membership_is_blocked_by_row_security (SY-2)', async () => {
  const { db, t, u, m } = await freshDb();
  const err = await errorOf(() => asMember(db, u.u2, t['tenant-a'], (tx) => tx.query(
    `insert into app.events (tenant_id, event_id, membership_id, device_id, device_sequence, event_type, course_id, occurred_at, schema_version)
     values ($1, $2, $3, 'd', 1, 'session_started', 'c', now(), 1)`, [t['tenant-a'], uuid(1), m.a_learner2])));
  assert.match(err ?? '', /row-level security/i);
});

test('events_must_belong_to_a_membership_of_the_same_tenant (composite key)', async () => {
  const { db, t, m } = await freshDb();
  const err = await errorOf(() => db.query(
    `insert into app.events (tenant_id, event_id, membership_id, device_id, device_sequence, event_type, course_id, occurred_at, schema_version)
     values ($1, $2, $3, 'd', 1, 'session_started', 'c', now(), 1)`, [t['tenant-a'], uuid(1), m.b_learner]));
  assert.match(err ?? '', /foreign key|row-level security/i);
});

test('client_clock_is_advisory: received_at is the server time (SY-4)', async () => {
  const { db, t, u } = await freshDb();
  await ingest(db, u.u2, t['tenant-a'], [ev(1, { occurred_at: '2021-03-04T05:06:07Z' })]);
  const r = (await db.query(`select occurred_at, received_at from app.events`)).rows[0];
  assert.equal(new Date(r.occurred_at).toISOString(), '2021-03-04T05:06:07.000Z');
  assert.ok(Math.abs(Date.now() - new Date(r.received_at).getTime()) < 60000);
});

test('schema_audit_events_has_forced_rls_and_ingest_is_not_security_definer', async () => {
  const { db } = await freshDb();
  const c = (await db.query(`select relrowsecurity, relforcerowsecurity from pg_class where oid = 'app.events'::regclass`)).rows[0];
  assert.deepEqual(c, { relrowsecurity: true, relforcerowsecurity: true });
  const f = (await db.query(`select prosecdef, has_function_privilege('public', oid, 'execute') pub from pg_proc where proname = 'ingest_events'`)).rows[0];
  assert.deepEqual(f, { prosecdef: false, pub: false });
  const pol = (await db.query(`select cmd from pg_policies where tablename = 'events' and 'app_request' = any(roles) order by 1`)).rows.map((x) => x.cmd);
  assert.deepEqual(pol, ['INSERT', 'SELECT'], 'no update or delete policy exists');
});

test('rollback_0003_removes_events_and_keeps_the_rest', async () => {
  const { db, t, u } = await freshDb();
  await ingest(db, u.u2, t['tenant-a'], [ev(1)]);
  await db.exec(down3Sql);
  assert.equal(Number((await db.query(`select count(*) c from pg_class where relname = 'events' and relnamespace = 'app'::regnamespace`)).rows[0].c), 0);
  await asMember(db, u.u1, t['tenant-a'], async (tx) => assert.equal((await tx.query(`select 1 from app.memberships`)).rows.length, 4));
  await db.exec(up3Sql);
  assert.equal(await stored(db), 0);
});
