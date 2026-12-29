// API-08 tests: staff reports (completion, module progress, assessments, sync health).
// Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { freshDb, as, asMember, asAdmin, errorOf, up7Sql, down7Sql, down15Sql } from './helpers.js';

const HASH = 'sha256:' + 'a'.repeat(64);
const OLD = 'sha256:' + 'b'.repeat(64);
const COURSE = 'course-one';
const ITEMS = [
  { item_id: 'l1', module_id: 'mod-1', kind: 'lesson' },
  { item_id: 'a1', module_id: 'mod-1', kind: 'activity' },
  { item_id: 'q1', module_id: 'mod-2', kind: 'assessment' },
];

const assign = (db, over = {}) => asAdmin(db, 'a', async (tx) => {
  const a = { course_id: COURSE, package_hash: HASH, group_id: null, membership_id: null, due_at: null, ...over };
  return (await tx.query(`insert into app.assignments (tenant_id, course_id, course_version, release_sequence, package_hash, group_id, membership_id, due_at)
    values ($1,$2,'1.0',1,$3,$4,$5,$6) returning id`, [db.fx.t['tenant-a'], a.course_id, a.package_hash, a.group_id, a.membership_id, a.due_at])).rows[0].id;
});
const insertOutline = (tx, tenant, items = ITEMS, hash = HASH, course = COURSE) =>
  tx.query(`insert into app.release_outlines (tenant_id, package_hash, course_id, items) values ($1,$2,$3,$4) returning id`,
    [tenant, hash, course, JSON.stringify(items)]);
const outline = (db, items, hash, course) => asAdmin(db, 'a', (tx) => insertOutline(tx, db.fx.t['tenant-a'], items, hash, course));

// Store events the way the app will: through ingest_events, as the learner.
let seq = 0;
async function send(db, user, events, tenant = 'tenant-a') {
  const batch = events.map((e) => ({
    event_id: randomUUID(), device_id: 'device-1', device_sequence: ++seq, event_type: 'lesson_completed',
    course_id: COURSE, package_hash: HASH, item_id: 'l1', outcome: 'completed',
    occurred_at: new Date().toISOString(), schema_version: 1, ...e,
  }));
  const r = await asMember(db, user, db.fx.t[tenant], async (tx) =>
    (await tx.query(`select app.ingest_events($1) r`, [JSON.stringify({ events: batch })])).rows[0].r);
  assert.equal(r.rejected, 0, JSON.stringify(r.results));
}
const ALL_DONE = [
  { event_type: 'lesson_completed', item_id: 'l1' },
  { event_type: 'activity_completed', item_id: 'a1', outcome: 'incorrect' },
  { event_type: 'assessment_completed', item_id: 'q1', outcome: 'correct', mode: 'assessment' },
];
const rows = (db, user, sql, args = []) => asMember(db, user, db.fx.t['tenant-a'], async (tx) => (await tx.query(sql, args)).rows);
const completion = (db, user = db.fx.u.u1) => rows(db, user, `select * from app.report_completion()`);
const of = (list, member) => list.find((r) => r.membership_id === member);

test('completion_moves_from_not_started_to_completed', async () => {
  const { db, u, m, g } = await freshDb();
  await assign(db, { group_id: g.a_class });
  await outline(db);
  let r = of(await completion(db), m.a_learner);
  assert.deepEqual([r.status, r.items_done, r.items_total, r.last_activity_at], ['not_started', 0, 3, null]);
  await send(db, u.u2, [ALL_DONE[0]]);
  r = of(await completion(db), m.a_learner);
  assert.deepEqual([r.status, r.items_done], ['in_progress', 1]);
  assert.ok(r.last_activity_at);
  await send(db, u.u2, ALL_DONE);
  r = of(await completion(db), m.a_learner);
  assert.deepEqual([r.status, r.items_done, r.items_total], ['completed', 3, 3], 'repeats are not counted twice');
});

test('skipped_wrong_kind_unknown_item_and_session_start_do_not_count_as_done', async () => {
  const { db, u, m } = await freshDb();
  await assign(db, { membership_id: m.a_learner });
  await outline(db);
  await send(db, u.u2, [
    { item_id: 'l1', outcome: 'skipped' },
    { event_type: 'lesson_completed', item_id: 'a1' },
    { item_id: 'not-in-the-course' },
    { event_type: 'session_started', item_id: 'q1' },
  ]);
  const r = of(await completion(db), m.a_learner);
  assert.deepEqual([r.status, r.items_done], ['in_progress', 0]);
});

test('only_the_assigned_release_counts_and_other_releases_are_flagged', async () => {
  const { db, u, m } = await freshDb();
  await assign(db, { membership_id: m.a_learner });
  await outline(db);
  await send(db, u.u2, ALL_DONE.map((e) => ({ ...e, package_hash: OLD })));
  await send(db, u.u2, ALL_DONE.map((e) => ({ ...e, course_id: 'another-course' })));
  let r = of(await completion(db), m.a_learner);
  assert.deepEqual([r.status, r.items_done, r.other_release_activity], ['not_started', 0, true]);
});

test('events_without_a_package_hash_are_neither_counted_nor_called_another_release', async () => {
  const { db, u, m } = await freshDb();
  await assign(db, { membership_id: m.a_learner });
  await outline(db);
  await send(db, u.u2, ALL_DONE.map((e) => ({ ...e, package_hash: undefined })));
  const r = of(await completion(db), m.a_learner);
  assert.deepEqual([r.status, r.items_done, r.other_release_activity], ['not_started', 0, false]);
});

test('without_an_outline_completion_is_unknown_not_guessed', async () => {
  const { db, u, m } = await freshDb();
  const id = await assign(db, { membership_id: m.a_learner, due_at: '2020-01-02T00:00:00Z' });
  await send(db, u.u2, ALL_DONE);
  const r = of(await completion(db), m.a_learner);
  assert.deepEqual([r.status, r.items_done, r.items_total, r.overdue], ['in_progress', 3, null, null]);
  assert.deepEqual(await rows(db, u.u1, `select * from app.report_module_progress($1)`, [id]), []);
});

test('overdue_only_when_due_date_passed_and_not_completed', async () => {
  const { db, u, m } = await freshDb();
  await assign(db, { membership_id: m.a_learner, due_at: '2020-01-02T00:00:00Z' });
  await assign(db, { membership_id: m.a_learner2, due_at: '2099-01-01T00:00:00Z' });
  await outline(db);
  assert.equal(of(await completion(db), m.a_learner).overdue, true);
  assert.equal(of(await completion(db), m.a_learner2).overdue, false);
  await send(db, u.u2, ALL_DONE);
  assert.equal(of(await completion(db), m.a_learner).overdue, false);
});

test('who_is_counted: learners_of_active_groups_and_direct_targets_not_cancelled_or_removed', async () => {
  const { db, m, g } = await freshDb();
  const id = await assign(db, { group_id: g.a_class });
  assert.deepEqual((await completion(db)).map((r) => r.membership_id), [m.a_learner], 'the instructor in the group is not a target');
  await db.query(`update app.memberships set status = 'removed' where id = $1`, [m.a_learner]);
  assert.deepEqual(await completion(db), []);
  await db.query(`update app.memberships set status = 'active' where id = $1`, [m.a_learner]);
  await db.query(`update app.groups set status = 'archived' where id = $1`, [g.a_class]);
  assert.deepEqual(await completion(db), []);
  await db.query(`update app.groups set status = 'active' where id = $1`, [g.a_class]);
  await asAdmin(db, 'a', (tx) => tx.query(`update app.assignments set status = 'cancelled' where id = $1`, [id]));
  assert.deepEqual(await completion(db), []);
});

test('a_cancelled_direct_assignment_is_not_reported', async () => {
  const { db, m } = await freshDb();
  const id = await assign(db, { membership_id: m.a_learner });
  assert.equal((await completion(db)).length, 1);
  await asAdmin(db, 'a', (tx) => tx.query(`update app.assignments set status = 'cancelled' where id = $1`, [id]));
  assert.deepEqual(await completion(db), []);
});

test('per_assignment_reports_with_no_assignment_id_return_nothing', async () => {
  const { db, u, g } = await freshDb();
  await assign(db, { group_id: g.a_class });
  await outline(db);
  await send(db, u.u2, ALL_DONE);
  assert.deepEqual(await rows(db, u.u1, `select * from app.report_module_progress(null)`), []);
  assert.deepEqual(await rows(db, u.u1, `select * from app.report_assessment(null)`), []);
});

test('completion_can_be_limited_to_one_assignment', async () => {
  const { db, u, m, g } = await freshDb();
  await assign(db, { group_id: g.a_class });
  const two = await assign(db, { membership_id: m.a_learner2 });
  const r = await rows(db, u.u1, `select * from app.report_completion($1)`, [two]);
  assert.deepEqual(r.map((x) => x.membership_id), [m.a_learner2]);
});

test('module_progress_counts_per_module', async () => {
  const { db, u, m, g } = await freshDb();
  const id = await assign(db, { group_id: g.a_class });
  await assign(db, { membership_id: m.a_learner2 });
  await outline(db);
  await send(db, u.u2, [ALL_DONE[0], { event_type: 'activity_completed', item_id: 'a1', outcome: 'skipped' }]);
  const r = await rows(db, u.u1, `select * from app.report_module_progress($1)`, [id]);
  assert.deepEqual(r, [
    { membership_id: m.a_learner, module_id: 'mod-1', items_done: 1, items_total: 2 },
    { membership_id: m.a_learner, module_id: 'mod-2', items_done: 0, items_total: 1 },
  ]);
});

test('assessment_summary_counts_scored_attempts_of_the_assigned_people_only', async () => {
  const { db, t, u, m, g } = await freshDb();
  await db.query(`insert into app.group_members (tenant_id, group_id, membership_id) values ($1,$2,$3)`, [t['tenant-a'], g.a_class, m.a_learner2]);
  const id = await assign(db, { group_id: g.a_class });
  const q = { event_type: 'assessment_completed', item_id: 'q1' };
  await send(db, u.u2, [
    { ...q, outcome: 'incorrect' }, { ...q, outcome: 'correct' },
    { event_type: 'activity_completed', item_id: 'a1', outcome: 'partial', mode: 'assessment' },
    { event_type: 'activity_completed', item_id: 'a2', outcome: 'correct', mode: 'practice' },
    { ...q, outcome: 'skipped' },
    { ...q, outcome: 'correct', package_hash: OLD },
  ]);
  await send(db, u.u6, [{ ...q, outcome: 'partial' }]);
  await send(db, u.u5, [{ ...q, outcome: 'correct' }]); // the instructor is not an assigned learner
  const r = await rows(db, u.u1, `select * from app.report_assessment($1)`, [id]);
  assert.deepEqual(r, [
    { item_id: 'a1', learners: 1, attempts: 1, correct: 0, incorrect: 0, partial: 1 },
    { item_id: 'q1', learners: 2, attempts: 3, correct: 1, incorrect: 1, partial: 1 },
  ]);
});

test('sync_health_lists_every_active_learner_never_synced_first', async () => {
  const { db, u, m } = await freshDb();
  const hourAgo = new Date(Date.now() - 3600_000).toISOString();
  await send(db, u.u2, [{ occurred_at: hourAgo }, { device_id: 'device-2' }]);
  // an old event: received 30 days ago, outside the 7 day window
  await db.query(`insert into app.events (tenant_id, event_id, membership_id, device_id, device_sequence, event_type, course_id, occurred_at, received_at, schema_version)
    values ($1, gen_random_uuid(), $2, 'device-old', 999999, 'session_started', 'x', now() - interval '40 days', now() - interval '30 days', 1)`,
    [db.fx.t['tenant-a'], m.a_learner]);
  const r = await rows(db, u.u1, `select * from app.report_sync_health()`);
  assert.deepEqual(r.map((x) => x.membership_id), [m.a_learner2, m.a_learner], 'learners only, never-synced first');
  assert.deepEqual([r[0].last_synced_at, r[0].events_7d, r[0].devices_7d, r[0].max_delay_seconds_7d], [null, 0, 0, null]);
  assert.deepEqual([r[1].events_7d, r[1].devices_7d], [2, 2]);
  assert.ok(Number(r[1].max_delay_seconds_7d) >= 3599 && Number(r[1].max_delay_seconds_7d) < 3700);
});

test('instructor_sees_only_own_groups_and_members_in_every_report', async () => {
  const { db, u, m, g } = await freshDb();
  const mineId = await assign(db, { group_id: g.a_class });
  const otherId = await assign(db, { course_id: 'other', group_id: g.a_class2 });
  await outline(db);
  await send(db, u.u6, [{ event_type: 'assessment_completed', item_id: 'q1', outcome: 'correct' }]);
  assert.deepEqual((await completion(db, u.u5)).map((r) => r.membership_id), [m.a_learner]);
  assert.deepEqual(await rows(db, u.u5, `select * from app.report_module_progress($1)`, [otherId]), []);
  assert.deepEqual(await rows(db, u.u5, `select * from app.report_assessment($1)`, [otherId]), []);
  assert.equal((await rows(db, u.u5, `select * from app.report_module_progress($1)`, [mineId])).length, 2);
  assert.deepEqual((await rows(db, u.u5, `select * from app.report_sync_health()`)).map((r) => r.membership_id), [m.a_learner]);
});

const REPORTS = (id) => [
  [`select * from app.report_completion()`, []],
  [`select * from app.report_module_progress($1)`, [id]],
  [`select * from app.report_assessment($1)`, [id]],
  [`select * from app.report_sync_health()`, []],
];

test('learners_integrations_and_requests_without_context_are_refused', async () => {
  const { db, t, u, g } = await freshDb();
  const id = await assign(db, { group_id: g.a_class });
  await db.query(`update app.memberships set role = 'integration' where id = $1`, [db.fx.m.a_learner2]);
  for (const [sql, args] of REPORTS(id)) {
    for (const who of [u.u2, u.u6]) assert.match(await errorOf(() => rows(db, who, sql, args)) ?? '', /reports are for admins and instructors/);
    for (const ctx of [undefined, t['tenant-a']]) {
      assert.match(await errorOf(() => as(db, 'app_request', ctx, (tx) => tx.query(sql, args))) ?? '', /reports are for admins and instructors/);
    }
  }
});

test('another_tenant_gets_nothing_from_any_report', async () => {
  const { db, u, m, g } = await freshDb();
  const id = await assign(db, { group_id: g.a_class });
  await outline(db);
  await send(db, u.u2, ALL_DONE);
  for (const [sql, args] of REPORTS(id)) {
    const r = await asAdmin(db, 'b', async (tx) => (await tx.query(sql, args)).rows);
    assert.ok(r.every((x) => x.membership_id === m.b_learner && x.last_synced_at === null), sql);
  }
});

test('outline_only_admins_write_nobody_updates_learners_cannot_read', async () => {
  const { db, t, u } = await freshDb();
  for (const who of [u.u2, u.u5]) {
    assert.match(await errorOf(() => asMember(db, who, t['tenant-a'], (tx) => insertOutline(tx, t['tenant-a']))) ?? '', /row-level security/);
  }
  await outline(db);
  const n = (who) => rows(db, who, `select 1 from app.release_outlines`);
  assert.equal((await n(u.u5)).length, 1);
  assert.equal((await n(u.u2)).length, 0);
  assert.match(await errorOf(() => asAdmin(db, 'a', (tx) => tx.query(`update app.release_outlines set course_id = 'x'`))) ?? '', /permission denied/);
  await asMember(db, u.u5, t['tenant-a'], (tx) => tx.query(`delete from app.release_outlines`));
  assert.equal((await n(u.u1)).length, 1, 'an instructor cannot delete');
  await asAdmin(db, 'b', async (tx) => {
    assert.equal((await tx.query(`select 1 from app.release_outlines`)).rows.length, 0);
    assert.equal((await tx.query(`delete from app.release_outlines returning 1`)).rows.length, 0);
  });
  assert.ok(await errorOf(() => asAdmin(db, 'a', (tx) => insertOutline(tx, t['tenant-b']))), 'cannot write into another tenant');
  assert.match(await errorOf(() => outline(db)) ?? '', /duplicate key/);
});

test('outline_rejects_bad_item_lists', async () => {
  const { db } = await freshDb();
  const ok = ITEMS[0];
  const bad = {
    'not a list': { a: 1 }, empty: [], 'not an object': ['x'],
    'extra field': [{ ...ok, title: 'x' }], 'missing field': [{ item_id: 'a', module_id: 'm' }],
    'wrong key': [{ item_id: 'a', module_id: 'm', sort: 'lesson' }], 'number id': [{ ...ok, item_id: 1 }],
    'number module': [{ ...ok, module_id: 1 }], 'empty id': [{ ...ok, item_id: '' }],
    'long id': [{ ...ok, item_id: 'x'.repeat(201) }], 'long module': [{ ...ok, module_id: 'x'.repeat(201) }],
    'bad kind': [{ ...ok, kind: 'video' }], 'repeated id': [ok, { ...ok, module_id: 'mod-9' }],
    'too many': Array.from({ length: 5001 }, (_, i) => ({ ...ok, item_id: 'i' + i })),
  };
  for (const [name, items] of Object.entries(bad)) {
    assert.match(await errorOf(() => outline(db, items)) ?? '', /invalid_outline/, name);
  }
});

test('outline_changes_are_audited_without_the_item_list', async () => {
  const { db } = await freshDb();
  await outline(db);
  await asAdmin(db, 'a', (tx) => tx.query(`delete from app.release_outlines`));
  const r = (await db.query(`select action, actor_role, detail from app.audit_log where entity_type = 'release_outline' order by id`)).rows;
  assert.deepEqual(r.map((x) => [x.action, x.actor_role]), [['release_outline.created', 'org_admin'], ['release_outline.deleted', 'org_admin']]);
  assert.deepEqual(r[0].detail, { new: { course_id: COURSE, package_hash: HASH, item_count: 3 } });
});

test('erasure_removes_the_person_from_reports_without_any_new_step', async () => {
  const { db, t, u, m, g } = await freshDb();
  const id = await assign(db, { group_id: g.a_class });
  await outline(db);
  await send(db, u.u2, ALL_DONE);
  await as(db, 'app_retention', undefined, (tx) => tx.query(`select app.erase_member($1,$2)`, [t['tenant-a'], m.a_learner]));
  assert.deepEqual(await completion(db), []);
  assert.deepEqual(await rows(db, u.u1, `select * from app.report_assessment($1)`, [id]), []);
  assert.equal(of(await rows(db, u.u1, `select * from app.report_sync_health()`), m.a_learner), undefined);
});

test('report_functions_run_as_the_caller_and_are_not_public', async () => {
  const { db } = await freshDb();
  const f = (await db.query(`select p.oid::regprocedure::text sig, p.prosecdef,
      has_function_privilege('public', p.oid, 'execute') pub, has_function_privilege('app_identity', p.oid, 'execute') ident
    from pg_proc p where p.pronamespace = 'app'::regnamespace and (p.proname like 'report\\_%' or p.proname in ('require_staff','release_outline_guard'))`)).rows;
  assert.equal(f.length, 7);
  for (const x of f) {
    assert.equal(x.prosecdef, false, x.sig);
    if (!x.sig.includes('release_outline_guard')) assert.deepEqual([x.pub, x.ident], [false, false], x.sig);
  }
});

test('rollback_0007_keeps_other_data_and_can_be_applied_again', async () => {
  const { db, u, g } = await freshDb();
  await assign(db, { group_id: g.a_class });
  await outline(db);
  await send(db, u.u2, ALL_DONE);
  await db.exec(down15Sql);
  await db.exec(down7Sql);
  const count = async (t) => Number((await db.query(`select count(*) c from app.${t}`)).rows[0].c);
  assert.deepEqual([await count('events'), await count('assignments')], [3, 1]);
  assert.equal(Number((await db.query(`select count(*) c from pg_proc where pronamespace='app'::regnamespace and proname like 'report%'`)).rows[0].c), 0);
  await asAdmin(db, 'a', (tx) => tx.query(`update app.assignments set status = 'cancelled'`)); // auditing still works
  await db.exec(up7Sql);
  assert.equal(await count('release_outlines'), 0);
});
