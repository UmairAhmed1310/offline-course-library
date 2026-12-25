// 0011: ways an erasure could be left incomplete. Synthetic data only. The two concurrency cases
// need two sessions, which PGlite does not have: see test/concurrency-erasure.sh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, as, asAdmin, errorOf, up11Sql, down11Sql } from './helpers.js';

const erase = (db, t, m) => as(db, 'app_retention', undefined, async (tx) => (await tx.query('select app.erase_member($1, $2) r', [t, m])).rows[0].r);
const addEvent = (db, t, m, n = 1) => db.query(`insert into app.events (tenant_id, event_id, membership_id, device_id, device_sequence, event_type, course_id, occurred_at, schema_version)
  values ($1, $2, $3, 'd', $4, 'session_started', 'c', now(), 1)`, [t, `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, m, n]);
const user = async (db, id) => (await db.query('select auth_subject, kind, status from app.users where id = $1', [id])).rows[0];
const identity = (db, sql, p) => errorOf(() => as(db, 'app_identity', undefined, (tx) => tx.query(sql, p)));

test('admin_cannot_delete_a_membership (identity would be left behind)', async () => {
  const { db, m } = await freshDb();
  assert.match(await errorOf(() => asAdmin(db, 'a', (tx) => tx.query('delete from app.memberships where id = $1', [m.a_learner2]))) ?? '', /membership_is_kept/);
  assert.equal((await db.query('select 1 from app.memberships where id = $1', [m.a_learner2])).rows.length, 1);
});

test('admin_cannot_move_a_membership_to_another_person', async () => {
  const { db, u, m } = await freshDb();
  const other = (await db.query(`insert into app.users (auth_issuer, auth_subject) values ('https://idp.example.test', 'u9') returning id`)).rows[0].id;
  assert.match(await errorOf(() => asAdmin(db, 'a', (tx) => tx.query('update app.memberships set user_id = $1 where id = $2', [other, m.a_learner]))) ?? '', /membership_is_fixed/);
  assert.equal((await db.query('select user_id from app.memberships where id = $1', [m.a_learner])).rows[0].user_id, u.u2);
});

test('admin_cannot_move_a_membership_to_another_tenant', async () => {
  const { db, t, m } = await freshDb();
  assert.match(await errorOf(() => asAdmin(db, 'a', (tx) => tx.query('update app.memberships set tenant_id = $1 where id = $2', [t['tenant-b'], m.a_learner]))) ?? '', /membership_is_fixed/);
});

test('identity_role_cannot_change_kind_or_use_the_reserved_subject', async () => {
  const { db, u } = await freshDb();
  assert.match(await identity(db, `update app.users set kind = 'service' where id = $1`, [u.u2]) ?? '', /identity_kind_is_fixed/);
  assert.match(await identity(db, `update app.users set auth_subject = 'erased:' || $1 where id = $2`, [u.u3, u.u2]) ?? '', /reserved/);
  assert.match(await identity(db, `insert into app.users (auth_issuer, auth_subject) values ('https://idp.example.test', 'erased:' || $1)`, [u.u2]) ?? '', /reserved/);
  assert.equal(await identity(db, `update app.users set status = 'disabled' where id = $1`, [u.u3]), null, 'ordinary changes still work');
});

test('identity_role_cannot_restore_a_scrubbed_identity', async () => {
  const { db, t, u, m } = await freshDb();
  await erase(db, t['tenant-a'], m.a_learner);
  for (const set of [`auth_subject = 'u2', status = 'active'`, `status = 'active'`]) {
    assert.match(await identity(db, `update app.users set ${set} where id = $1`, [u.u2]) ?? '', /identity_is_erased/, set);
  }
  assert.deepEqual(await user(db, u.u2), { auth_subject: `erased:${u.u2}`, kind: 'person', status: 'disabled' });
});

test('nothing_can_be_stored_for_an_erased_member', async () => {
  const { db, t, m } = await freshDb();
  await erase(db, t['tenant-a'], m.a_learner);
  assert.match(await errorOf(() => addEvent(db, t['tenant-a'], m.a_learner)) ?? '', /member is erased/);
  await addEvent(db, t['tenant-a'], m.a_learner2);
});

test('assignments_to_a_group_are_not_affected', async () => {
  const { db, t, g } = await freshDb();
  await asAdmin(db, 'a', (tx) => tx.query(`insert into app.assignments (tenant_id, course_id, course_version, release_sequence, package_hash, group_id)
    values ($1, 'c', '1.0', 1, $2, $3)`, [t['tenant-a'], 'sha256:' + 'a'.repeat(64), g.a_class]));
});

test('erasure_gaps_rollback_and_reapply', async () => {
  const { db, t, m } = await freshDb();
  await db.exec(down11Sql);
  await asAdmin(db, 'a', (tx) => tx.query('delete from app.memberships where id = $1', [m.a_learner2]));
  await erase(db, t['tenant-a'], m.a_learner);
  await addEvent(db, t['tenant-a'], m.a_learner);
  await db.exec(up11Sql);
  assert.match(await errorOf(() => addEvent(db, t['tenant-a'], m.a_learner, 2)) ?? '', /member is erased/);
});
