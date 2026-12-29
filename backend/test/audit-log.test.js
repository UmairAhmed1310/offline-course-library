// API-09 tests (database part): audit log written by triggers, append-only, readable by admins only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, as, asMember, asAdmin, errorOf, up4Sql, down4Sql, down5Sql, down6Sql, down7Sql, down15Sql } from './helpers.js';

const maxId = async (db) => Number((await db.query(`select coalesce(max(id), 0) m from app.audit_log`)).rows[0].m);
const since = async (db, id) => (await db.query(`select * from app.audit_log where id > $1 order by id`, [id])).rows;

test('role_change_is_audited_with_actor_old_and_new_value', async () => {
  const { db, t, m } = await freshDb();
  const mark = await maxId(db);
  await asAdmin(db, 'a', (tx) => tx.query(`update app.memberships set role = 'instructor' where id = $1`, [m.a_learner2]));
  const rows = await since(db, mark);
  assert.equal(rows.length, 1);
  const r = rows[0];
  assert.equal(r.action, 'membership.updated');
  assert.equal(r.entity_type, 'membership');
  assert.equal(r.entity_id, m.a_learner2);
  assert.equal(r.tenant_id, t['tenant-a']);
  assert.equal(r.actor_membership_id, m.a_admin);
  assert.equal(r.actor_role, 'org_admin');
  assert.equal(r.detail.old.role, 'learner');
  assert.equal(r.detail.new.role, 'instructor');
  assert.ok(r.occurred_at);
});

test('create_delete_for_memberships_groups_and_group_members_are_audited', async () => {
  const { db, t, u, m, g } = await freshDb();
  const mark = await maxId(db);
  await asAdmin(db, 'a', async (tx) => {
    await tx.query(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, 'learner')`, [t['tenant-a'], u.u3]);
    await tx.query(`insert into app.groups (tenant_id, kind, name) values ($1, 'group', 'Study circle')`, [t['tenant-a']]);
    await tx.query(`update app.groups set status = 'archived' where id = $1`, [g.a_class2]);
    await tx.query(`insert into app.group_members (tenant_id, group_id, membership_id) values ($1, $2, $3)`, [t['tenant-a'], g.a_class2, m.a_learner]);
    await tx.query(`delete from app.group_members where group_id = $1 and membership_id = $2`, [g.a_class2, m.a_learner]);
  });
  // Since 0011 an admin cannot delete a membership; an operator still can, and it is still audited.
  await db.query(`delete from app.memberships where id = $1`, [m.a_learner2]); // cascades to its group_members row
  const actions = (await since(db, mark)).map((r) => r.action);
  assert.equal(actions.length, 7);
  assert.deepEqual(actions.slice(0, 5), ['membership.created', 'group.created', 'group.updated', 'group_member.created', 'group_member.deleted'], 'recorded in order');
  for (const a of ['membership.created', 'membership.deleted', 'group.created', 'group.updated', 'group_member.created', 'group_member.deleted']) {
    assert.ok(actions.includes(a), `${a} missing`);
  }
  assert.equal(actions.filter((a) => a === 'group_member.deleted').length, 2, 'the cascade delete is audited too');
});

test('tenant_status_change_is_audited_and_a_no_op_update_writes_nothing', async () => {
  const { db, t, m } = await freshDb();
  const mark = await maxId(db);
  await db.query(`update app.tenants set status = 'suspended' where id = $1`, [t['tenant-a']]);
  await asAdmin(db, 'b', (tx) => tx.query(`update app.memberships set status = status where id = $1`, [m.b_learner])); // no change
  const rows = await since(db, mark);
  assert.deepEqual(rows.map((r) => r.action), ['tenant.updated']);
  assert.equal(rows[0].actor_role, 'system', 'no request context: recorded as system');
  assert.equal(rows[0].actor_membership_id, null);
  assert.deepEqual(rows[0].detail, { old: { status: 'active' }, new: { status: 'suspended' } });
});

test('no_personal_data_in_the_log: group names and user ids of other kinds are not copied', async () => {
  const { db, t } = await freshDb();
  const mark = await maxId(db);
  await asAdmin(db, 'a', (tx) => tx.query(`insert into app.groups (tenant_id, kind, name) values ($1, 'class', 'Distinctive Class Name 77')`, [t['tenant-a']]));
  const dump = JSON.stringify(await since(db, mark));
  assert.ok(!dump.includes('Distinctive Class Name 77'));
  const cols = (await db.query(`select column_name from information_schema.columns where table_schema = 'app' and table_name = 'audit_log' order by 1`)).rows.map((r) => r.column_name);
  assert.deepEqual(cols, ['action', 'actor_membership_id', 'actor_role', 'detail', 'entity_id', 'entity_type', 'id', 'occurred_at', 'tenant_id']);
});

test('a_rolled_back_change_leaves_no_audit_row', async () => {
  const { db, m } = await freshDb();
  const mark = await maxId(db);
  const err = await errorOf(() => asAdmin(db, 'a', async (tx) => {
    await tx.query(`update app.memberships set role = 'instructor' where id = $1`, [m.a_learner2]);
    throw new Error('boom');
  }));
  assert.match(err ?? '', /boom/);
  assert.equal((await since(db, mark)).length, 0);
  assert.equal((await db.query(`select role from app.memberships where id = $1`, [m.a_learner2])).rows[0].role, 'learner');
});

test('only_admins_of_the_same_tenant_can_read_the_log', async () => {
  const { db, t, u } = await freshDb();
  await asAdmin(db, 'a', (tx) => tx.query(`insert into app.groups (tenant_id, kind, name) values ($1, 'group', 'G')`, [t['tenant-a']]));
  await asAdmin(db, 'b', (tx) => tx.query(`insert into app.groups (tenant_id, kind, name) values ($1, 'group', 'H')`, [t['tenant-b']]));
  const n = async (user, tenant) => asMember(db, user, tenant, async (tx) => (await tx.query(`select tenant_id from app.audit_log`)).rows);
  const adminA = await n(u.u1, t['tenant-a']);
  assert.ok(adminA.length > 0 && adminA.every((r) => r.tenant_id === t['tenant-a']), 'admin A sees only tenant A');
  const adminB = await n(u.u4, t['tenant-b']);
  assert.ok(adminB.length > 0 && adminB.every((r) => r.tenant_id === t['tenant-b']), 'admin B sees only tenant B');
  assert.equal((await n(u.u2, t['tenant-a'])).length, 0, 'learner sees nothing');
  assert.equal((await n(u.u5, t['tenant-a'])).length, 0, 'instructor sees nothing');
  await as(db, 'app_request', t['tenant-a'], async (tx) => assert.equal((await tx.query(`select 1 from app.audit_log`)).rows.length, 0, 'tenant context alone sees nothing'));
});

test('the_request_role_cannot_write_or_change_the_log', async () => {
  const { db, t } = await freshDb();
  for (const sql of [
    `insert into app.audit_log (tenant_id, actor_role, action, entity_type) values ('${t['tenant-a']}', 'org_admin', 'fake.event', 'x')`,
    `update app.audit_log set action = 'fake.event'`, `delete from app.audit_log`, `truncate app.audit_log`,
  ]) {
    const err = await errorOf(() => asAdmin(db, 'a', (tx) => tx.exec(sql))); // even an admin
    assert.match(err ?? '', /permission denied|row-level security/i, sql);
  }
});

test('the_log_is_append_only_even_for_the_table_owner', async () => {
  const { db } = await freshDb();
  const before = Number((await db.query(`select count(*) c from app.audit_log`)).rows[0].c);
  for (const sql of [`update app.audit_log set action = 'x.y'`, `delete from app.audit_log`, `truncate app.audit_log`]) {
    const err = await errorOf(() => db.exec(sql));
    assert.match(err ?? '', /append-only/, sql);
  }
  assert.equal(Number((await db.query(`select count(*) c from app.audit_log`)).rows[0].c), before);
});

test('audit_event_records_explicit_events_with_context_actor_and_tenant', async () => {
  const { db, t, m } = await freshDb();
  const mark = await maxId(db);
  const id = await asAdmin(db, 'a', async (tx) => (await tx.query(`select app.audit_event('export.requested', 'export', null, '{"scope":"progress"}'::jsonb) id`)).rows[0].id);
  const r = (await since(db, mark))[0];
  assert.equal(Number(r.id), Number(id));
  assert.deepEqual([r.action, r.tenant_id, r.actor_membership_id, r.actor_role], ['export.requested', t['tenant-a'], m.a_admin, 'org_admin']);
  assert.deepEqual(r.detail, { scope: 'progress' });
});

test('audit_event_refuses_no_context_bad_action_and_oversized_detail', async () => {
  const { db, t } = await freshDb();
  const noCtx = await errorOf(() => as(db, 'app_request', t['tenant-a'], (tx) => tx.query(`select app.audit_event('export.requested', 'export')`)));
  assert.match(noCtx ?? '', /no request context/);
  for (const action of ['no dots', 'UPPER.case', 'a.b.c', '', 'x'.repeat(70) + '.y']) {
    const err = await errorOf(() => asAdmin(db, 'a', (tx) => tx.query(`select app.audit_event($1, 'export')`, [action])));
    assert.match(err ?? '', /check constraint/i, action);
  }
  const big = JSON.stringify({ x: 'y'.repeat(5000) });
  const e2 = await errorOf(() => asAdmin(db, 'a', (tx) => tx.query(`select app.audit_event('export.requested', 'export', null, $1::jsonb)`, [big])));
  assert.match(e2 ?? '', /check constraint/i);
  const e3 = await errorOf(() => as(db, 'app_identity', undefined, (tx) => tx.query(`select app.audit_event('export.requested', 'export')`)));
  assert.match(e3 ?? '', /permission denied/i, 'identity role cannot call it');
});

test('schema_audit_audit_log_has_forced_rls_and_only_a_select_policy_for_the_request_role', async () => {
  const { db } = await freshDb();
  const c = (await db.query(`select relrowsecurity, relforcerowsecurity from pg_class where oid = 'app.audit_log'::regclass`)).rows[0];
  assert.deepEqual(c, { relrowsecurity: true, relforcerowsecurity: true });
  const pol = (await db.query(`select cmd from pg_policies where tablename = 'audit_log' and 'app_request' = any(roles)`)).rows.map((x) => x.cmd);
  assert.deepEqual(pol, ['SELECT']);
  const trg = (await db.query(`select tgname from pg_trigger where tgrelid = 'app.audit_log'::regclass and not tgisinternal order by 1`)).rows.map((x) => x.tgname);
  assert.deepEqual(trg, ['audit_log_no_change', 'audit_log_no_truncate']);
  const defs = (await db.query(`select p.proname, pg_get_userbyid(p.proowner) o, p.proconfig, has_function_privilege('public', p.oid, 'execute') pub
    from pg_proc p where p.pronamespace = 'app'::regnamespace and p.proname in ('audit_row', 'audit_event') order by 1`)).rows;
  assert.equal(defs.length, 2);
  for (const d of defs) {
    assert.equal(d.o, 'app_definer');
    assert.ok((d.proconfig ?? []).some((x) => /^search_path=/.test(x)));
    assert.equal(d.pub, false);
  }
});

test('rollback_0004_removes_the_log_and_triggers_and_keeps_the_data', async () => {
  const { db, t, u } = await freshDb();
  await db.exec(down15Sql);
  await db.exec(down7Sql);
  await db.exec(down6Sql); // newer migrations first
  await db.exec(down5Sql);
  await db.exec(down4Sql);
  assert.equal(Number((await db.query(`select count(*) c from pg_class where relname = 'audit_log' and relnamespace = 'app'::regnamespace`)).rows[0].c), 0);
  await asMember(db, u.u1, t['tenant-a'], async (tx) => {
    assert.equal((await tx.query(`select 1 from app.memberships`)).rows.length, 4);
    await tx.query(`update app.memberships set status = 'suspended' where user_id = $1`, [u.u6]); // works with no triggers
  });
  await db.exec(up4Sql); // re-applies
});
