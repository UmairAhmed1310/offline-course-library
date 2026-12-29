// API-11 tests (database part): retention purge and learner erasure, run as the app_retention role.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, as, asMember, asAdmin, errorOf, up5Sql, down5Sql, down6Sql, down7Sql, down15Sql } from './helpers.js';
import { randomUUID } from 'node:crypto';

const ret = (db, fn) => db.transaction(async (tx) => { await tx.exec('set local role app_retention'); return fn(tx); });
let seq = 0;
async function addEvent(db, tenant, membership, daysAgo, id = randomUUID()) {
  await db.query(
    `insert into app.events (tenant_id, event_id, membership_id, device_id, device_sequence, event_type, course_id, occurred_at, received_at, schema_version)
     values ($1, $2, $3, 'dev-1', $4, 'lesson_completed', 'course-1', now(), now() - make_interval(days => $5), 1)`,
    [tenant, id, membership, ++seq, daysAgo]);
}
const count = async (db, where = 'true', args = []) => Number((await db.query(`select count(*) c from app.events where ${where}`, args)).rows[0].c);
const setRetention = (db, tenant, days) => db.query(`insert into app.tenant_retention (tenant_id, retention_days) values ($1, $2)`, [tenant, days]);
const auditSince = async (db, action) => (await db.query(`select * from app.audit_log where action = $1 order by id`, [action])).rows;

test('retention_purge_removes_expired_events_and_keeps_newer_ones', async () => {
  const { db, t, m } = await freshDb();
  await setRetention(db, t['tenant-a'], 90);
  await addEvent(db, t['tenant-a'], m.a_learner, 120);
  await addEvent(db, t['tenant-a'], m.a_learner, 91);
  await addEvent(db, t['tenant-a'], m.a_learner, 89);
  await addEvent(db, t['tenant-a'], m.a_learner, 1);
  const r = await ret(db, async (tx) => (await tx.query(`select app.purge_expired_events() r`)).rows[0].r);
  assert.equal(r.deleted, 2);
  assert.equal(r.more, false);
  assert.equal(await count(db), 2);
});

test('a_tenant_without_a_retention_setting_keeps_everything_and_each_tenant_uses_its_own_days', async () => {
  const { db, t, m } = await freshDb();
  await setRetention(db, t['tenant-a'], 365);
  await addEvent(db, t['tenant-a'], m.a_learner, 200); // kept: within 365
  await addEvent(db, t['tenant-a'], m.a_learner, 400); // purged
  await addEvent(db, t['tenant-b'], m.b_learner, 4000); // tenant b has no setting: kept
  await ret(db, (tx) => tx.query(`select app.purge_expired_events()`));
  assert.equal(await count(db, 'tenant_id = $1', [t['tenant-a']]), 1);
  assert.equal(await count(db, 'tenant_id = $1', [t['tenant-b']]), 1);
});

test('purge_is_limited_per_call_and_reports_more_so_a_job_can_repeat', async () => {
  const { db, t, m } = await freshDb();
  await setRetention(db, t['tenant-a'], 30);
  for (let i = 0; i < 5; i++) await addEvent(db, t['tenant-a'], m.a_learner, 100 + i);
  const r1 = await ret(db, async (tx) => (await tx.query(`select app.purge_expired_events(now(), 3) r`)).rows[0].r);
  assert.deepEqual([r1.deleted, r1.more], [3, true]);
  const r2 = await ret(db, async (tx) => (await tx.query(`select app.purge_expired_events(now(), 3) r`)).rows[0].r);
  assert.deepEqual([r2.deleted, r2.more], [2, false]);
  assert.equal(await count(db), 0);
});

test('retention_days_must_be_between_30_and_3650', async () => {
  const { db, t } = await freshDb();
  for (const bad of [0, 29, 3651, -5]) assert.match(await errorOf(() => setRetention(db, t['tenant-a'], bad)), /check|violates/, String(bad));
  await setRetention(db, t['tenant-a'], 30);
});

test('purge_refuses_a_time_in_the_future_and_a_bad_batch_size', async () => {
  const { db, t, m } = await freshDb();
  await setRetention(db, t['tenant-a'], 30);
  await addEvent(db, t['tenant-a'], m.a_learner, 1);
  assert.match(await errorOf(() => ret(db, (tx) => tx.query(`select app.purge_expired_events(now() + interval '2 days')`))), /future/);
  for (const n of [0, 100001]) assert.match(await errorOf(() => ret(db, (tx) => tx.query(`select app.purge_expired_events(now(), $1)`, [n]))), /out of range/);
  assert.equal(await count(db), 1);
});

test('purge_writes_a_system_audit_row_with_counts_only', async () => {
  const { db, t, m } = await freshDb();
  await setRetention(db, t['tenant-a'], 60);
  await addEvent(db, t['tenant-a'], m.a_learner, 100);
  await addEvent(db, t['tenant-a'], m.a_learner2, 100);
  await ret(db, (tx) => tx.query(`select app.purge_expired_events()`));
  const rows = await auditSince(db, 'retention.purged');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].actor_role, 'system');
  assert.equal(rows[0].actor_membership_id, null);
  assert.equal(rows[0].tenant_id, t['tenant-a']);
  assert.deepEqual(rows[0].detail, { events_deleted: 2, retention_days: 60 });
  await ret(db, (tx) => tx.query(`select app.purge_expired_events()`)); // nothing left: no new row
  assert.equal((await auditSince(db, 'retention.purged')).length, 1);
});

test('the_request_role_still_cannot_delete_events_or_run_the_retention_functions', async () => {
  const { db, t, u, m } = await freshDb();
  await addEvent(db, t['tenant-a'], m.a_learner, 500);
  await setRetention(db, t['tenant-a'], 30);
  assert.match(await errorOf(() => asAdmin(db, 'a', (tx) => tx.query(`delete from app.events`))), /permission denied/, 'no delete right for the request role, even for an admin');
  const e1 = await errorOf(() => asAdmin(db, 'a', (tx) => tx.query(`select app.purge_expired_events()`)));
  const e2 = await errorOf(() => asAdmin(db, 'a', (tx) => tx.query(`select app.erase_member($1, $2)`, [t['tenant-a'], m.a_learner])));
  assert.match(e1, /permission denied/); assert.match(e2, /permission denied/);
  for (const f of ['app.purge_expired_events(timestamptz, int)', 'app.erase_member(uuid, uuid)']) {
    assert.equal((await db.query(`select has_function_privilege('app_request', '${f}', 'execute') x`)).rows[0].x, false, `${f}: request role must not execute`);
    assert.equal((await db.query(`select has_function_privilege('app_retention', '${f}', 'execute') x`)).rows[0].x, true);
  }
  assert.equal(await count(db), 1);
});

test('an_admin_sets_retention_for_their_own_tenant_only_and_the_change_is_audited', async () => {
  const { db, t, m } = await freshDb();
  await asAdmin(db, 'a', (tx) => tx.query(`insert into app.tenant_retention (tenant_id, retention_days) values ($1, 180)`, [t['tenant-a']]));
  assert.ok(await errorOf(() => asAdmin(db, 'a', (tx) => tx.query(`insert into app.tenant_retention (tenant_id, retention_days) values ($1, 180)`, [t['tenant-b']]))));
  await asAdmin(db, 'a', (tx) => tx.query(`update app.tenant_retention set retention_days = 365 where tenant_id = $1`, [t['tenant-a']]));
  const rows = (await db.query(`select * from app.audit_log where entity_type = 'tenant_retention' order by id`)).rows;
  assert.deepEqual(rows.map((r) => r.action), ['tenant_retention.created', 'tenant_retention.updated']);
  assert.equal(rows[1].actor_membership_id, m.a_admin);
  assert.equal(rows[1].entity_id, t['tenant-a']);
  assert.deepEqual(rows[1].detail, { old: { retention_days: 180 }, new: { retention_days: 365 } });
});

test('a_learner_or_instructor_cannot_read_or_change_retention', async () => {
  const { db, t, u } = await freshDb();
  await setRetention(db, t['tenant-a'], 90);
  for (const who of [u.u2, u.u5]) {
    await asMember(db, who, t['tenant-a'], async (tx) => {
      assert.equal((await tx.query(`select 1 from app.tenant_retention`)).rows.length, 0);
    });
    assert.ok(await errorOf(() => asMember(db, who, t['tenant-a'], (tx) => tx.query(`update app.tenant_retention set retention_days = 30`))) === null, 'update of invisible rows changes nothing');
  }
  assert.equal(Number((await db.query(`select retention_days d from app.tenant_retention`)).rows[0].d), 90);
});

test('learner_delete_removes_events_and_group_links_and_leaves_others_untouched', async () => {
  const { db, t, m } = await freshDb();
  await addEvent(db, t['tenant-a'], m.a_learner, 1); await addEvent(db, t['tenant-a'], m.a_learner, 2);
  await addEvent(db, t['tenant-a'], m.a_learner2, 1);
  await addEvent(db, t['tenant-b'], m.b_learner, 1);
  const r = await ret(db, async (tx) => (await tx.query(`select app.erase_member($1, $2) r`, [t['tenant-a'], m.a_learner])).rows[0].r);
  assert.deepEqual(r, { already_erased: false, events_deleted: 2, identity_scrubbed: true });
  assert.equal(await count(db, 'membership_id = $1', [m.a_learner]), 0);
  assert.equal(await count(db), 2, 'other learners keep their events, in both tenants');
  assert.equal(Number((await db.query(`select count(*) c from app.group_members where membership_id = $1`, [m.a_learner])).rows[0].c), 0);
  assert.equal(Number((await db.query(`select count(*) c from app.group_members where membership_id = $1`, [m.a_learner2])).rows[0].c), 1);
  assert.equal((await db.query(`select status from app.memberships where id = $1`, [m.a_learner])).rows[0].status, 'erased');
});

test('erasure_scrubs_the_identity_link_only_when_no_other_live_membership_remains', async () => {
  const { db, t, u, m } = await freshDb();
  // u3 gets a second membership in tenant a, so erasing the tenant-b one must keep the user.
  const second = (await db.query(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, 'learner') returning id`, [t['tenant-a'], u.u3])).rows[0].id;
  const r1 = await ret(db, async (tx) => (await tx.query(`select app.erase_member($1, $2) r`, [t['tenant-b'], m.b_learner])).rows[0].r);
  assert.equal(r1.identity_scrubbed, false);
  assert.equal((await db.query(`select auth_subject, status from app.users where id = $1`, [u.u3])).rows[0].auth_subject, 'u3');
  const r2 = await ret(db, async (tx) => (await tx.query(`select app.erase_member($1, $2) r`, [t['tenant-a'], second])).rows[0].r);
  assert.equal(r2.identity_scrubbed, true);
  const row = (await db.query(`select auth_issuer, auth_subject, status from app.users where id = $1`, [u.u3])).rows[0];
  assert.equal(row.auth_subject, `erased:${u.u3}`); assert.equal(row.status, 'disabled');
  assert.equal((await db.query(`select 1 from app.users where auth_issuer = 'https://idp.example.test' and auth_subject = 'u3'`)).rows.length, 0, 'the old sign-in no longer finds this user');
});

test('erasure_is_safe_to_repeat_and_refuses_unknown_or_cross_tenant_ids', async () => {
  const { db, t, m } = await freshDb();
  await ret(db, (tx) => tx.query(`select app.erase_member($1, $2)`, [t['tenant-a'], m.a_learner]));
  const again = await ret(db, async (tx) => (await tx.query(`select app.erase_member($1, $2) r`, [t['tenant-a'], m.a_learner])).rows[0].r);
  assert.deepEqual(again, { already_erased: true });
  assert.equal((await auditSince(db, 'member.erased')).length, 1, 'only one audit row');
  assert.match(await errorOf(() => ret(db, (tx) => tx.query(`select app.erase_member($1, $2)`, [t['tenant-b'], m.a_learner]))), /not found/);
  assert.match(await errorOf(() => ret(db, (tx) => tx.query(`select app.erase_member($1, $2)`, [t['tenant-a'], randomUUID()]))), /not found/);
});

test('erasure_refuses_the_last_active_owner_but_allows_it_when_another_owner_exists', async () => {
  const { db, t, u, m } = await freshDb();
  const owner = (await db.query(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, 'org_owner') returning id`, [t['tenant-a'], u.u3])).rows[0].id;
  assert.match(await errorOf(() => ret(db, (tx) => tx.query(`select app.erase_member($1, $2)`, [t['tenant-a'], owner]))), /last active owner/);
  const owner2 = (await db.query(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, 'org_owner') returning id`, [t['tenant-a'], u.u4])).rows[0].id;
  await ret(db, (tx) => tx.query(`select app.erase_member($1, $2)`, [t['tenant-a'], owner]));
  assert.equal((await db.query(`select status from app.memberships where id = $1`, [owner])).rows[0].status, 'erased');
  assert.ok(owner2);
});

test('erasure_audit_row_holds_ids_and_counts_only', async () => {
  const { db, t, m } = await freshDb();
  await addEvent(db, t['tenant-a'], m.a_learner, 1);
  await ret(db, (tx) => tx.query(`select app.erase_member($1, $2)`, [t['tenant-a'], m.a_learner]));
  const rows = await auditSince(db, 'member.erased');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].actor_role, 'system'); assert.equal(rows[0].entity_id, m.a_learner);
  assert.deepEqual(rows[0].detail, { events_deleted: 1, identity_scrubbed: true });
  const text = JSON.stringify((await db.query(`select * from app.audit_log`)).rows);
  assert.ok(!text.includes('u2') && !text.includes('idp.example'), 'no sign-in subject or issuer in any audit row');
});

test('service_accounts_are_not_scrubbed_by_erasure', async () => {
  const { db, t } = await freshDb();
  const svc = (await db.query(`insert into app.users (auth_issuer, auth_subject, kind) values ('https://idp.example.test', 'svc1', 'service') returning id`)).rows[0].id;
  const mem = (await db.query(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, 'integration') returning id`, [t['tenant-a'], svc])).rows[0].id;
  const r = await ret(db, async (tx) => (await tx.query(`select app.erase_member($1, $2) r`, [t['tenant-a'], mem])).rows[0].r);
  assert.equal(r.identity_scrubbed, false);
  assert.equal((await db.query(`select auth_subject from app.users where id = $1`, [svc])).rows[0].auth_subject, 'svc1');
  // and the policy itself refuses it, not only the function
  const n = await ret(db, async (tx) => (await tx.query(`update app.users set auth_subject = 'erased:x', status = 'disabled' where id = $1 returning 1`, [svc])).rows.length);
  assert.equal(n, 0);
});

test('the_retention_role_is_narrow: cannot read device data, cannot edit the audit log, cannot touch other tables', async () => {
  const { db, t, m } = await freshDb();
  await addEvent(db, t['tenant-a'], m.a_learner, 1);
  const role = (await db.query(`select rolsuper, rolbypassrls, rolcanlogin from pg_roles where rolname = 'app_retention'`)).rows[0];
  assert.deepEqual(role, { rolsuper: false, rolbypassrls: false, rolcanlogin: false });
  const owns = (await db.query(`select count(*) c from pg_tables where schemaname = 'app' and tableowner = 'app_retention'`)).rows[0].c;
  assert.equal(Number(owns), 0);
  for (const sql of [
    // 0010 lets this role read which item was done (to keep completion); still no device or client time.
    `select device_id from app.events`, `select occurred_at from app.events`, `select mode from app.events`,
    `update app.audit_log set action = 'x.y'`, `delete from app.audit_log`,
    `insert into app.audit_log (tenant_id, actor_role, action, entity_type) values ('${t['tenant-a']}', 'org_admin', 'retention.purged', 'tenant')`,
    `insert into app.audit_log (tenant_id, actor_role, action, entity_type) values ('${t['tenant-a']}', 'system', 'membership.deleted', 'membership')`,
    `update app.memberships set role = 'org_owner'`, `update app.memberships set status = 'active'`,
    `update app.users set auth_subject = 'someone-else'`, `delete from app.memberships`, `delete from app.users`,
    `select name from app.groups`, `delete from app.tenants`, `insert into app.events (tenant_id) values ('${t['tenant-a']}')`,
  ]) {
    assert.ok(await errorOf(() => ret(db, (tx) => tx.query(sql))), `should be refused: ${sql}`);
  }
});

test('schema_audit_every_table_that_names_a_person_is_handled_by_erasure', async () => {
  // A new table with a membership_id or user_id column must be added to erase_member (and to this list) on purpose.
  const { db } = await freshDb();
  const rows = (await db.query(`select table_name, column_name from information_schema.columns
    where table_schema = 'app' and column_name in ('membership_id', 'user_id', 'actor_membership_id') order by 1, 2`)).rows;
  assert.deepEqual(rows.map((r) => `${r.table_name}.${r.column_name}`),
    ['assignments.membership_id', 'audit_log.actor_membership_id', 'embed_launches.membership_id', 'events.membership_id', 'group_members.membership_id', 'kept_progress.membership_id', 'memberships.user_id']);
});

test('definer_list_is_unchanged_by_retention', async () => {
  const { db } = await freshDb();
  const r = (await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.prosecdef order by 1`)).rows;
  assert.deepEqual(r.map((x) => x.proname), ['audit_event', 'audit_row', 'begin_request', 'create_embed_launch', 'my_group_ids', 'partner_report_assessment', 'partner_report_completion', 'partner_report_module_progress', 'partner_report_sync_health', 'redeem_embed_launch']);
  const f = (await db.query(`select proname, prosecdef from pg_proc where pronamespace = 'app'::regnamespace and proname in ('purge_expired_events','erase_member')`)).rows;
  assert.ok(f.every((x) => x.prosecdef === false));
});

test('rollback_0005_removes_retention_and_keeps_learning_data', async () => {
  const { db, t, m } = await freshDb();
  await addEvent(db, t['tenant-a'], m.a_learner, 1);
  await ret(db, (tx) => tx.query(`select app.erase_member($1, $2)`, [t['tenant-a'], m.a_learner2]));
  await db.exec(down15Sql);
  await db.exec(down7Sql);
  await db.exec(down6Sql); // newer migrations first
  await db.exec(down5Sql);
  assert.equal(await count(db), 1);
  assert.equal((await db.query(`select status from app.memberships where id = $1`, [m.a_learner2])).rows[0].status, 'removed');
  // Roles are never dropped (same rule as 0001 to 0004): the role stays but holds no rights on the app schema.
  assert.equal((await db.query(`select has_schema_privilege('app_retention', 'app', 'usage') x`)).rows[0].x, false);
  assert.equal((await db.query(`select has_table_privilege('app_retention', 'app.events', 'delete') x`)).rows[0].x, false);
  assert.equal((await db.query(`select 1 from pg_class where relname = 'tenant_retention'`)).rows.length, 0);
  // audit_row is back to its 0004 text: a membership change is still audited
  await asAdmin(db, 'a', (tx) => tx.query(`update app.memberships set role = 'instructor' where id = $1`, [m.a_learner]));
  assert.ok((await auditSince(db, 'membership.updated')).length >= 1);
  await db.exec(up5Sql); // applies again
});
