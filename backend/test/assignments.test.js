// API-06 tests: course assignments to groups, classes and learners. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, as, asMember, asAdmin, errorOf, up6Sql, down6Sql, down7Sql, down15Sql } from './helpers.js';

const HASH = 'sha256:' + 'a'.repeat(64);
const HASH2 = 'sha256:' + 'b'.repeat(64);

async function assign(tx, tenant, over = {}) {
  const a = { course_id: 'course-one', course_version: '1.0', release_sequence: 1, package_hash: HASH, group_id: null, membership_id: null, due_at: null, ...over };
  const r = await tx.query(`insert into app.assignments (tenant_id, course_id, course_version, release_sequence, package_hash, group_id, membership_id, due_at)
    values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`,
    [tenant, a.course_id, a.course_version, a.release_sequence, a.package_hash, a.group_id, a.membership_id, a.due_at]);
  return r.rows[0];
}
const admin = (db, over) => asAdmin(db, 'a', (tx) => assign(tx, db.fx.t['tenant-a'], over));
const mine = (db, user, tenant = 'tenant-a') => asMember(db, user, db.fx.t[tenant], async (tx) =>
  (await tx.query(`select course_id, package_hash from app.my_assignments()`)).rows.map((r) => r.course_id));
const visible = (db, user) => asMember(db, user, db.fx.t['tenant-a'], async (tx) =>
  (await tx.query(`select course_id from app.assignments order by 1`)).rows.map((r) => r.course_id));
const total = async (db) => Number((await db.query(`select count(*) c from app.assignments`)).rows[0].c);

test('admin_assigns_to_a_group_and_to_one_learner; each learner sees only theirs', async () => {
  const { db, u, m, g } = await freshDb();
  await admin(db, { course_id: 'for-class-1', group_id: g.a_class });
  await admin(db, { course_id: 'for-class-2', group_id: g.a_class2 });
  await admin(db, { course_id: 'for-learner-2', membership_id: m.a_learner2 });
  assert.deepEqual(await mine(db, u.u2), ['for-class-1']);
  assert.deepEqual(await mine(db, u.u6), ['for-class-2', 'for-learner-2']);
  assert.deepEqual(await visible(db, u.u2), ['for-class-1']);
  assert.deepEqual(await visible(db, u.u6), ['for-class-2', 'for-learner-2']);
  assert.deepEqual(await visible(db, u.u1), ['for-class-1', 'for-class-2', 'for-learner-2']);
});

test('instructor_sees_own_groups_and_their_members_only', async () => {
  const { db, u, m } = await freshDb();
  await admin(db, { course_id: 'direct-member-of-my-group', membership_id: m.a_learner });
  await admin(db, { course_id: 'direct-other', membership_id: m.a_learner2 });
  await admin(db, { course_id: 'other-class', group_id: db.fx.g.a_class2 });
  assert.deepEqual(await visible(db, u.u5), ['direct-member-of-my-group']);
  assert.deepEqual(await mine(db, u.u5), [], 'visible to the instructor, but not their own study list');
});

test('a_learner_cannot_see_a_classmates_personal_assignment', async () => {
  const { db, t, u, m, g } = await freshDb();
  await db.query(`insert into app.group_members (tenant_id, group_id, membership_id) values ($1, $2, $3)`, [t['tenant-a'], g.a_class, m.a_learner2]);
  await admin(db, { course_id: 'personal', membership_id: m.a_learner2 });
  assert.deepEqual(await visible(db, u.u2), []);
  assert.deepEqual(await mine(db, u.u2), []);
  assert.deepEqual(await visible(db, u.u5), ['personal'], 'their instructor can');
});

test('admin_my_assignments_is_their_own_list_not_the_whole_tenant', async () => {
  const { db, u, g } = await freshDb();
  await admin(db, { group_id: g.a_class });
  assert.deepEqual(await mine(db, u.u1), []);
});

test('only_admins_can_write', async () => {
  const { db, t, u, g } = await freshDb();
  await admin(db, { group_id: g.a_class });
  for (const who of [u.u2, u.u5]) {
    assert.match(await errorOf(() => asMember(db, who, t['tenant-a'], (tx) => assign(tx, t['tenant-a'], { course_id: 'x', group_id: g.a_class }))) ?? '', /row-level security|not available/);
    const n = await asMember(db, who, t['tenant-a'], async (tx) => (await tx.query(`update app.assignments set status = 'cancelled' returning 1`)).rows.length);
    assert.equal(n, 0);
  }
  assert.equal(await total(db), 1);
});

test('tenants_are_isolated_and_cross_tenant_targets_are_refused', async () => {
  const { db, t, u, m, g } = await freshDb();
  await admin(db, { group_id: g.a_class });
  await asAdmin(db, 'b', async (tx) => {
    assert.equal((await tx.query(`select 1 from app.assignments`)).rows.length, 0);
    assert.equal((await tx.query(`update app.assignments set status = 'cancelled' returning 1`)).rows.length, 0);
  });
  assert.deepEqual(await mine(db, u.u3, 'tenant-b'), []);
  assert.ok(await errorOf(() => admin(db, { group_id: g.b_class })), 'another tenant group');
  assert.ok(await errorOf(() => admin(db, { membership_id: m.b_learner })), 'another tenant learner');
  assert.ok(await errorOf(() => asAdmin(db, 'a', (tx) => assign(tx, t['tenant-b'], { group_id: g.b_class }))), 'another tenant id');
  // the foreign key holds even without the guard (owner connection)
  await db.exec('alter table app.assignments disable trigger assignments_guard');
  assert.match(await errorOf(() => db.query(`insert into app.assignments (tenant_id, course_id, course_version, release_sequence, package_hash, group_id) values ($1,'x','1.0',1,$2,$3)`, [t['tenant-a'], HASH, g.b_class])) ?? '', /foreign key/);
});

test('no_context_reads_nothing', async () => {
  const { db, t, g } = await freshDb();
  await admin(db, { group_id: g.a_class });
  await as(db, 'app_request', undefined, async (tx) => assert.equal((await tx.query(`select 1 from app.assignments`)).rows.length, 0));
});

test('exactly_one_target_and_valid_release_fields', async () => {
  const { db, m, g } = await freshDb();
  for (const [label, over] of [
    ['no target', {}], ['two targets', { group_id: g.a_class, membership_id: m.a_learner }],
    ['course id', { group_id: g.a_class, course_id: 'Bad Id' }], ['version', { group_id: g.a_class, course_version: '1' }],
    ['sequence', { group_id: g.a_class, release_sequence: 0 }], ['hash', { group_id: g.a_class, package_hash: 'a'.repeat(64) }],
  ]) assert.match(await errorOf(() => admin(db, over)) ?? '', /check constraint/, label);
  assert.equal(await total(db), 0);
});

test('unusable_targets_are_refused: archived group, removed, suspended or integration member', async () => {
  const { db, t, m, g } = await freshDb();
  await db.query(`update app.groups set status = 'archived' where id = $1`, [g.a_class2]);
  assert.match(await errorOf(() => admin(db, { group_id: g.a_class2 })) ?? '', /group is not available/);
  for (const set of [`status = 'removed'`, `status = 'suspended'`, `status = 'erased'`, `status = 'active', role = 'integration'`]) {
    await db.query(`update app.memberships set ${set} where id = $1`, [m.a_learner]);
    assert.match(await errorOf(() => admin(db, { membership_id: m.a_learner })) ?? '', /member is not available/, set);
  }
  await db.query(`update app.memberships set status = 'invited', role = 'learner' where id = $1`, [m.a_learner]);
  assert.ok((await admin(db, { membership_id: m.a_learner })).id, 'an invited learner can be assigned in advance');
});

test('one_active_assignment_per_course_and_target; cancel then assign the new version', async () => {
  const { db, u, m, g } = await freshDb();
  for (const target of [{ group_id: g.a_class }, { membership_id: m.a_learner }]) {
    await admin(db, target);
    assert.match(await errorOf(() => admin(db, { ...target, course_version: '1.1', release_sequence: 2, package_hash: HASH2 })) ?? '', /duplicate key|unique/);
  }
  await asAdmin(db, 'a', (tx) => tx.query(`update app.assignments set status = 'cancelled'`));
  await admin(db, { group_id: g.a_class, course_version: '1.1', release_sequence: 2, package_hash: HASH2 });
  assert.deepEqual(await mine(db, u.u2), ['course-one']);
  assert.equal(await total(db), 3, 'history is kept');
});

test('release_fields_and_targets_cannot_be_edited_and_nothing_can_be_deleted', async () => {
  const { db, m, g } = await freshDb();
  await admin(db, { group_id: g.a_class });
  for (const sql of [
    `update app.assignments set package_hash = '${HASH2}'`, `update app.assignments set course_version = '2.0'`,
    `update app.assignments set course_id = 'other'`, `update app.assignments set release_sequence = 9`,
    `update app.assignments set group_id = null, membership_id = '${m.a_learner}'`, `delete from app.assignments`,
    `insert into app.assignments (tenant_id, course_id, course_version, release_sequence, package_hash, group_id, status) values ('${db.fx.t['tenant-a']}','y','1.0',1,'${HASH}','${g.a_class}','cancelled')`,
  ]) assert.match(await errorOf(() => asAdmin(db, 'a', (tx) => tx.exec(sql))) ?? '', /permission denied/, sql);
});

test('due_date_can_change; a_cancelled_assignment_stays_cancelled', async () => {
  const { db, u, g } = await freshDb();
  await admin(db, { group_id: g.a_class });
  await asAdmin(db, 'a', (tx) => tx.query(`update app.assignments set due_at = '2027-01-31T00:00:00Z'`));
  await asAdmin(db, 'a', (tx) => tx.query(`update app.assignments set status = 'cancelled'`));
  assert.deepEqual(await mine(db, u.u2), []);
  for (const set of [`status = 'active'`, `due_at = now()`]) {
    assert.match(await errorOf(() => asAdmin(db, 'a', (tx) => tx.query(`update app.assignments set ${set}`))) ?? '', /cancelled assignment/);
  }
});

test('archived_group_and_left_group_drop_out_of_the_study_list', async () => {
  const { db, u, m, g } = await freshDb();
  await admin(db, { group_id: g.a_class });
  await db.query(`update app.groups set status = 'archived' where id = $1`, [g.a_class]);
  assert.deepEqual(await mine(db, u.u2), []);
  await db.query(`update app.groups set status = 'active' where id = $1`, [g.a_class]);
  await db.query(`delete from app.group_members where membership_id = $1`, [m.a_learner]);
  assert.deepEqual(await mine(db, u.u2), []);
});

test('a_group_or_member_with_assignments_cannot_be_deleted', async () => {
  const { db, m, g } = await freshDb();
  await admin(db, { group_id: g.a_class });
  await admin(db, { membership_id: m.a_learner2 });
  assert.match(await errorOf(() => asAdmin(db, 'a', (tx) => tx.query(`delete from app.groups where id = $1`, [g.a_class]))) ?? '', /foreign key/);
  assert.match(await errorOf(() => asAdmin(db, 'a', (tx) => tx.query(`delete from app.memberships where id = $1`, [m.a_learner2]))) ?? '', /membership_is_kept/);
  assert.match(await errorOf(() => db.query(`delete from app.memberships where id = $1`, [m.a_learner2])) ?? '', /foreign key/);
});

test('create_and_cancel_are_audited_with_the_acting_admin', async () => {
  const { db, m, g } = await freshDb();
  const a = await admin(db, { group_id: g.a_class });
  await asAdmin(db, 'a', (tx) => tx.query(`update app.assignments set status = 'cancelled'`));
  const rows = (await db.query(`select * from app.audit_log where entity_type = 'assignment' order by id`)).rows;
  assert.deepEqual(rows.map((r) => r.action), ['assignment.created', 'assignment.updated']);
  for (const r of rows) { assert.equal(r.entity_id, a.id); assert.equal(r.actor_membership_id, m.a_admin); }
  assert.equal(rows[0].detail.new.package_hash, HASH);
  assert.equal(rows[1].detail.new.status, 'cancelled');
});

test('erasure_removes_direct_assignments_of_that_person_only', async () => {
  const { db, t, m, g } = await freshDb();
  await admin(db, { course_id: 'direct-a', membership_id: m.a_learner });
  await admin(db, { course_id: 'direct-b', membership_id: m.a_learner2 });
  await admin(db, { course_id: 'group', group_id: g.a_class });
  await as(db, 'app_retention', undefined, (tx) => tx.query(`select app.erase_member($1, $2)`, [t['tenant-a'], m.a_learner]));
  const left = (await db.query(`select course_id from app.assignments order by 1`)).rows.map((r) => r.course_id);
  assert.deepEqual(left, ['direct-b', 'group']);
  // the retention role cannot remove group assignments or read what was assigned
  const n = await as(db, 'app_retention', undefined, async (tx) => (await tx.query(`delete from app.assignments where tenant_id = $1 returning id`, [t['tenant-a']])).rows.length);
  assert.equal(n, 1, 'only the remaining direct row');
  assert.equal(await total(db), 1);
  assert.match(await errorOf(() => as(db, 'app_retention', undefined, (tx) => tx.query(`select course_id from app.assignments`))) ?? '', /permission denied/);
});

test('definer_list_unchanged_and_new_functions_are_not_public', async () => {
  const { db } = await freshDb();
  const d = (await db.query(`select proname from pg_proc where pronamespace = 'app'::regnamespace and prosecdef order by 1`)).rows;
  assert.deepEqual(d.map((x) => x.proname), ['audit_event', 'audit_row', 'begin_request', 'create_embed_launch', 'my_group_ids', 'partner_report_assessment', 'partner_report_completion', 'partner_report_module_progress', 'partner_report_sync_health', 'redeem_embed_launch']);
  const p = (await db.query(`select has_function_privilege('public', 'app.my_assignments()', 'execute') p, has_function_privilege('app_identity', 'app.my_assignments()', 'execute') i`)).rows[0];
  assert.deepEqual(p, { p: false, i: false });
});

test('rollback_0006_keeps_other_data_restores_erasure_and_can_be_applied_again', async () => {
  const { db, t, m, g } = await freshDb();
  await admin(db, { group_id: g.a_class });
  await db.exec(down15Sql);
  await db.exec(down7Sql);
  await db.exec(down6Sql);
  assert.equal(Number((await db.query(`select count(*) c from pg_tables where schemaname='app' and tablename='assignments'`)).rows[0].c), 0);
  assert.equal(Number((await db.query(`select count(*) c from app.memberships`)).rows[0].c), 6);
  // erasure and auditing still work after the rollback
  await as(db, 'app_retention', undefined, (tx) => tx.query(`select app.erase_member($1, $2)`, [t['tenant-a'], m.a_learner]));
  assert.equal((await db.query(`select status from app.memberships where id = $1`, [m.a_learner])).rows[0].status, 'erased');
  await db.exec(up6Sql);
  assert.equal(await total(db), 0);
});
