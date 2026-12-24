// API-11 fix (0009): 'erased' can only be reached through app.erase_member. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, as, asAdmin, asMember, errorOf, up9Sql, down9Sql } from './helpers.js';

const status = async (db, id) => (await db.query('select status from app.memberships where id = $1', [id])).rows[0].status;
const addEvent = (db, t, m, n = 1) => db.query(`insert into app.events (tenant_id, event_id, membership_id, device_id, device_sequence, event_type, course_id, occurred_at, schema_version)
  values ($1, $2, $3, 'd', $4, 'session_started', 'c', now(), 1)`, [t, `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, m, n]);
const events = async (db, m) => Number((await db.query('select count(*) c from app.events where membership_id = $1', [m])).rows[0].c);
const audits = async (db) => Number((await db.query(`select count(*) c from app.audit_log where action = 'member.erased'`)).rows[0].c);
const erase = (db, t, m) => as(db, 'app_retention', undefined, async (tx) => (await tx.query('select app.erase_member($1, $2) r', [t, m])).rows[0].r);
// What the defect allowed: the row says erased, everything else is still there.
const markErasedOnly = (db, m) => db.query(`update app.memberships set status = 'erased' where id = $1`, [m]);

test('admin_cannot_mark_a_member_erased (DL-3)', async () => {
  const { db, m } = await freshDb();
  for (const set of [`status = 'erased'`, `status = 'erased', role = 'instructor'`]) {
    assert.match(await errorOf(() => asAdmin(db, 'a', (tx) => tx.query(`update app.memberships set ${set} where id = $1`, [m.a_learner]))) ?? '', /erased_is_reserved/);
  }
  assert.equal(await status(db, m.a_learner), 'active');
});

test('admin_cannot_create_an_erased_membership_or_upsert_into_one', async () => {
  const { db, t, u, m } = await freshDb();
  const user = (await db.query(`insert into app.users (auth_issuer, auth_subject) values ('https://idp.example.test', 'u9') returning id`)).rows[0].id;
  assert.match(await errorOf(() => asAdmin(db, 'a', (tx) => tx.query(`insert into app.memberships (tenant_id, user_id, role, status) values ($1, $2, 'learner', 'erased')`, [t['tenant-a'], user]))) ?? '', /erased_is_reserved/);
  assert.match(await errorOf(() => asAdmin(db, 'a', (tx) => tx.query(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, 'learner')
    on conflict (tenant_id, user_id) do update set status = 'erased'`, [t['tenant-a'], u.u2]))) ?? '', /erased_is_reserved/);
  assert.equal(await status(db, m.a_learner), 'active');
});

test('admin_cannot_bring_an_erased_member_back', async () => {
  const { db, t, m } = await freshDb();
  await erase(db, t['tenant-a'], m.a_learner);
  for (const set of [`status = 'active'`, `status = 'removed'`, `role = 'instructor'`]) {
    assert.match(await errorOf(() => asAdmin(db, 'a', (tx) => tx.query(`update app.memberships set ${set} where id = $1`, [m.a_learner]))) ?? '', /erased_is_reserved/, set);
  }
  assert.equal(await status(db, m.a_learner), 'erased');
});

test('a_login_role_that_inherits_the_request_role_is_refused_too', async () => {
  const { db, t, u, m } = await freshDb();
  await db.exec('create role api_login nologin; grant app_request to api_login');
  const attempt = (sql) => errorOf(() => db.transaction(async (tx) => {
    await tx.exec('set local role api_login');
    await tx.query('select app.begin_request($1, $2)', [u.u1, t['tenant-a']]);
    await tx.query(sql, [m.a_learner]);
  }));
  assert.match(await attempt(`update app.memberships set status = 'erased' where id = $1`) ?? '', /erased_is_reserved/);
  assert.equal(await status(db, m.a_learner), 'active');
});

test('admin_cannot_delete_an_erased_member_or_put_one_back_in_a_group', async () => {
  const { db, t, m, g } = await freshDb();
  await erase(db, t['tenant-a'], m.a_learner);
  const admin = (sql, p) => errorOf(() => asAdmin(db, 'a', (tx) => tx.query(sql, p)));
  assert.match(await admin('delete from app.memberships where id = $1', [m.a_learner]) ?? '', /erased_is_reserved/);
  assert.match(await admin('insert into app.group_members (tenant_id, group_id, membership_id) values ($1, $2, $3)', [t['tenant-a'], g.a_class, m.a_learner]) ?? '', /erased_is_reserved/);
  assert.match(await admin('update app.group_members set membership_id = $1 where membership_id = $2', [m.a_learner, m.a_learner2]) ?? '', /erased_is_reserved/);
  assert.equal(await status(db, m.a_learner), 'erased');
});

test('admin_can_still_delete_a_member_who_is_not_erased', async () => {
  const { db, m } = await freshDb();
  await asAdmin(db, 'a', (tx) => tx.query('delete from app.memberships where id = $1', [m.a_learner2]));
  assert.equal((await db.query('select 1 from app.memberships where id = $1', [m.a_learner2])).rows.length, 0);
});

test('a_disabled_but_unscrubbed_identity_is_scrubbed_and_audited', async () => {
  const { db, t, u, m } = await freshDb();
  await db.query('delete from app.group_members where membership_id = $1', [m.a_learner]);
  await db.query(`update app.users set status = 'disabled' where id = $1`, [u.u2]);
  await markErasedOnly(db, m.a_learner);
  assert.deepEqual(await erase(db, t['tenant-a'], m.a_learner), { already_erased: false, events_deleted: 0, identity_scrubbed: true });
  assert.equal(await audits(db), 1);
  assert.deepEqual(await erase(db, t['tenant-a'], m.a_learner), { already_erased: true });
});

test('other_status_changes_by_an_admin_still_work', async () => {
  const { db, m } = await freshDb();
  for (const s of ['suspended', 'removed', 'active']) {
    await asAdmin(db, 'a', (tx) => tx.query('update app.memberships set status = $1 where id = $2', [s, m.a_learner]));
    assert.equal(await status(db, m.a_learner), s);
  }
});

test('erase_member_finishes_a_row_that_was_only_marked_erased', async () => {
  const { db, t, u, m } = await freshDb();
  await addEvent(db, t['tenant-a'], m.a_learner);
  await markErasedOnly(db, m.a_learner);
  const r = await erase(db, t['tenant-a'], m.a_learner);
  assert.deepEqual(r, { already_erased: false, events_deleted: 1, identity_scrubbed: true });
  assert.equal(await events(db, m.a_learner), 0);
  const user = (await db.query('select auth_subject, status from app.users where id = $1', [u.u2])).rows[0];
  assert.deepEqual([user.auth_subject, user.status], [`erased:${u.u2}`, 'disabled']);
  assert.equal(await audits(db), 1);
  assert.deepEqual(await erase(db, t['tenant-a'], m.a_learner), { already_erased: true });
  assert.equal(await audits(db), 1, 'a real repeat adds nothing');
});

test('erase_member_scrubs_the_identity_even_when_there_is_nothing_to_delete', async () => {
  const { db, t, u, m } = await freshDb();
  await db.query('delete from app.group_members where membership_id = $1', [m.a_learner]);
  await markErasedOnly(db, m.a_learner);
  assert.equal((await erase(db, t['tenant-a'], m.a_learner)).already_erased, false);
  assert.equal((await db.query('select auth_subject from app.users where id = $1', [u.u2])).rows[0].auth_subject, `erased:${u.u2}`);
  assert.deepEqual(await erase(db, t['tenant-a'], m.a_learner), { already_erased: true });
});

test('each_kind_of_leftover_alone_is_removed', async () => {
  for (const leftover of ['event', 'group_link', 'assignment']) {
    const { db, t, m } = await freshDb();
    await db.query('delete from app.group_members where membership_id = $1', [m.a_learner]);
    await db.query(`update app.users set status = 'disabled' where id = (select user_id from app.memberships where id = $1)`, [m.a_learner]);
    await db.query(`update app.users set auth_subject = 'erased:' || id::text where id = (select user_id from app.memberships where id = $1)`, [m.a_learner]);
    if (leftover === 'event') await addEvent(db, t['tenant-a'], m.a_learner);
    else if (leftover === 'group_link') {
      await db.query('insert into app.group_members (tenant_id, group_id, membership_id) select $1, id, $2 from app.groups where tenant_id = $1 limit 1', [t['tenant-a'], m.a_learner]);
    } else {
      await db.query(`insert into app.assignments (tenant_id, course_id, course_version, release_sequence, package_hash, membership_id)
        values ($1, 'c', '1.0', 1, $2, $3)`, [t['tenant-a'], 'sha256:' + 'a'.repeat(64), m.a_learner]);
    }
    await markErasedOnly(db, m.a_learner);
    assert.equal((await erase(db, t['tenant-a'], m.a_learner)).already_erased, false, leftover);
    assert.deepEqual(await erase(db, t['tenant-a'], m.a_learner), { already_erased: true }, leftover);
  }
});

test('request_role_still_cannot_call_erasure', async () => {
  const { db, t, u, m } = await freshDb();
  assert.match(await errorOf(() => asMember(db, u.u1, t['tenant-a'], (tx) => tx.query('select app.erase_member($1, $2)', [t['tenant-a'], m.a_learner]))) ?? '', /permission denied/);
});

test('erasure_guard_rollback_and_reapply', async () => {
  const { db, t, m } = await freshDb();
  await db.exec(down9Sql);
  await asAdmin(db, 'a', (tx) => tx.query(`update app.memberships set status = 'erased' where id = $1`, [m.a_learner]));
  assert.deepEqual(await erase(db, t['tenant-a'], m.a_learner), { already_erased: true }, 'the 0006 behaviour is back');
  await db.exec(up9Sql);
  assert.equal((await erase(db, t['tenant-a'], m.a_learner)).already_erased, false);
});

test('the_readme_query_finds_rows_that_were_only_marked_erased', async () => {
  const { db, t, m } = await freshDb();
  const readme = readFileSync(new URL('../db/README.md', import.meta.url), 'utf8');
  const sql = readme.split('## Erasure guard')[1].split('```sql\n')[1].split('```')[0];
  const rows = async () => (await db.exec(sql)).at(-2).rows.map((r) => r.id);
  assert.deepEqual(await rows(), []);
  await addEvent(db, t['tenant-a'], m.a_learner);
  await markErasedOnly(db, m.a_learner);
  assert.deepEqual(await rows(), [m.a_learner]);
  await erase(db, t['tenant-a'], m.a_learner);
  assert.deepEqual(await rows(), []);
  assert.match(await errorOf(() => db.transaction(async (tx) => { await tx.exec('set local role app_retention'); await tx.exec(sql); })) ?? '', /row-level security|permission denied/);
});
