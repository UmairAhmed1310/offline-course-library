// API-04 tests: server-derived context, role rules inside a tenant, cross-tenant regression matrix.
// Threat-model IDs worked on here: TI-1, TI-2, TI-4, AU-5 (database layer only, PGlite only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { freshDb, as, asMember, asAdmin, errorOf, TABLES, upSql, up2Sql, down2Sql, down3Sql, down4Sql, down5Sql, down6Sql, down7Sql, down9Sql, down10Sql, down11Sql, down12Sql, down13Sql, down15Sql } from './helpers.js';

const rows = async (tx, sql, args = []) => (await tx.query(sql, args)).rows;
const ids = (r, k = 'id') => r.map((x) => x[k]).sort();
const DENIED = /row-level security|permission denied/i;

test('begin_request_derives_context_from_server_side_membership', async () => {
  const { db, t, u, m } = await freshDb();
  await asMember(db, u.u2, t['tenant-a'], async (tx) => {
    const r = (await tx.query(`select current_setting('app.tenant_id') t, current_setting('app.membership_id') m, current_setting('app.member_role') r`)).rows[0];
    assert.deepEqual(r, { t: t['tenant-a'], m: m.a_learner, r: 'learner' });
  });
});

test('begin_request_refuses_a_user_with_no_active_membership_in_that_tenant (TI-1)', async () => {
  const { db, t, u } = await freshDb();
  // u3 is a member of tenant B only: asking for tenant A must fail, whatever the caller claims.
  const err = await errorOf(() => asMember(db, u.u3, t['tenant-a'], async () => {}));
  assert.match(err ?? '', /no active membership/);
  const err2 = await errorOf(() => asMember(db, '00000000-0000-0000-0000-000000000000', t['tenant-a'], async () => {}));
  assert.match(err2 ?? '', /no active membership/);
});

test('removed_member_loses_access_on_the_next_request (AU-5)', async () => {
  const { db, t, u } = await freshDb();
  await asMember(db, u.u2, t['tenant-a'], async () => {}); // works now
  await db.query(`update app.memberships set status = 'removed' where user_id = $1 and tenant_id = $2`, [u.u2, t['tenant-a']]);
  const err = await errorOf(() => asMember(db, u.u2, t['tenant-a'], async () => {}));
  assert.match(err ?? '', /no active membership/);
});

test('suspended_tenant_or_disabled_user_cannot_start_a_request', async () => {
  const { db, t, u } = await freshDb();
  await db.query(`update app.tenants set status = 'suspended' where id = $1`, [t['tenant-b']]);
  assert.match(await errorOf(() => asMember(db, u.u3, t['tenant-b'], async () => {})) ?? '', /no active membership/);
  await db.query(`update app.users set status = 'disabled' where id = $1`, [u.u2]);
  assert.match(await errorOf(() => asMember(db, u.u2, t['tenant-a'], async () => {})) ?? '', /no active membership/);
});

test('begin_request_is_not_callable_by_identity_role_or_public', async () => {
  const { db, t, u } = await freshDb();
  for (const role of ['app_identity']) {
    const err = await errorOf(() => as(db, role, undefined, (tx) => tx.query('select app.begin_request($1, $2)', [u.u2, t['tenant-a']])));
    assert.match(err ?? '', /permission denied/i, role);
  }
});

test('learner_cannot_read_peer_memberships_or_groups', async () => {
  const { db, t, u, m, g } = await freshDb();
  await asMember(db, u.u2, t['tenant-a'], async (tx) => {
    assert.deepEqual(ids(await rows(tx, `select id from app.memberships`)), [m.a_learner]);
    assert.deepEqual(ids(await rows(tx, `select id from app.groups`)), [g.a_class]);
    assert.deepEqual(ids(await rows(tx, `select membership_id as id from app.group_members`)), [m.a_learner]);
    assert.deepEqual(ids(await rows(tx, `select id from app.users`)), [u.u2]);
  });
});

test('instructor_sees_only_the_rosters_of_their_own_groups', async () => {
  const { db, t, u, m, g } = await freshDb();
  await asMember(db, u.u5, t['tenant-a'], async (tx) => {
    // instructor is in Class A1 with a_learner; a_learner2 is only in Class A2.
    assert.deepEqual(ids(await rows(tx, `select id from app.memberships`)), [m.a_instructor, m.a_learner].sort());
    assert.deepEqual(ids(await rows(tx, `select id from app.groups`)), [g.a_class]);
    assert.deepEqual(ids(await rows(tx, `select membership_id as id from app.group_members`)), [m.a_instructor, m.a_learner].sort());
  });
});

test('admin_sees_the_whole_tenant_and_nothing_of_another', async () => {
  const { db, m } = await freshDb();
  await asAdmin(db, 'a', async (tx) => {
    const r = ids(await rows(tx, `select id from app.memberships`));
    assert.deepEqual(r, [m.a_admin, m.a_learner, m.a_instructor, m.a_learner2].sort());
  });
});

test('non_admin_roles_cannot_write_anything', async () => {
  const { db, t, u, m, g } = await freshDb();
  const writes = [
    [`insert into app.groups (tenant_id, kind, name) values ($1, 'class', 'X')`, [t['tenant-a']]],
    [`update app.groups set name = 'Y' where id = $1`, [g.a_class]],
    [`delete from app.groups where id = $1`, [g.a_class]],
    [`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, 'learner')`, [t['tenant-a'], u.u3]],
    [`update app.memberships set role = 'org_admin' where id = $1`, [m.a_learner]],
    [`delete from app.memberships where id = $1`, [m.a_learner]],
    [`insert into app.group_members (tenant_id, group_id, membership_id) values ($1, $2, $3)`, [t['tenant-a'], g.a_class2, m.a_learner]],
    [`delete from app.group_members where group_id = $1`, [g.a_class]],
  ];
  for (const who of [u.u2, u.u5]) { // learner, instructor
    for (const [sql, args] of writes) {
      let denied = false, affected = null;
      try {
        affected = await asMember(db, who, t['tenant-a'], async (tx) => (await tx.query(sql, args)).affectedRows);
      } catch (e) { denied = DENIED.test(String(e.message)); }
      assert.ok(denied || affected === 0, `${who} must not write: ${sql}`);
    }
  }
  // Nothing changed.
  const n = (await db.query(`select count(*) c from app.memberships where tenant_id = $1`, [t['tenant-a']])).rows[0].c;
  assert.equal(Number(n), 4);
});

test('self_promotion_is_blocked: a learner cannot make themselves an admin', async () => {
  const { db, t, u, m } = await freshDb();
  await asMember(db, u.u2, t['tenant-a'], async (tx) => {
    const r = await tx.query(`update app.memberships set role = 'org_admin' where id = $1`, [m.a_learner]);
    assert.equal(r.affectedRows, 0);
  });
  assert.equal((await db.query(`select role from app.memberships where id = $1`, [m.a_learner])).rows[0].role, 'learner');
});

test('only_an_owner_can_create_change_or_remove_an_owner (an admin cannot escalate)', async () => {
  const { db, t, u, m } = await freshDb();
  // Make u2 an org_owner (done as the owner of the tables: migration/admin path).
  await db.query(`update app.memberships set role = 'org_owner' where id = $1`, [m.a_learner]);
  // Admin u1 may not touch the owner row, nor create another owner.
  await asAdmin(db, 'a', async (tx) => {
    assert.equal((await tx.query(`update app.memberships set status = 'suspended' where id = $1`, [m.a_learner])).affectedRows, 0);
    assert.equal((await tx.query(`delete from app.memberships where id = $1`, [m.a_learner])).affectedRows, 0);
  });
  const err = await errorOf(() => asAdmin(db, 'a', (tx) =>
    tx.query(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, 'org_owner')`, [t['tenant-a'], u.u3])));
  assert.match(err ?? '', DENIED);
  // An admin also cannot promote another member to owner.
  const err3 = await errorOf(() => asAdmin(db, 'a', (tx) =>
    tx.query(`update app.memberships set role = 'org_owner' where id = $1`, [m.a_instructor])));
  assert.match(err3 ?? '', DENIED);
  // The owner can.
  await asMember(db, u.u2, t['tenant-a'], async (tx) => {
    assert.equal((await tx.query(`update app.memberships set status = 'suspended' where id = $1`, [m.a_instructor])).affectedRows, 1);
  });
});

test('admin_can_manage_members_and_groups_in_own_tenant', async () => {
  const { db, t, u, m, g } = await freshDb();
  await asAdmin(db, 'a', async (tx) => {
    await tx.query(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, 'learner')`, [t['tenant-a'], u.u3]);
    await tx.query(`insert into app.groups (tenant_id, kind, name) values ($1, 'group', 'Study group')`, [t['tenant-a']]);
    await tx.query(`insert into app.group_members (tenant_id, group_id, membership_id) values ($1, $2, $3)`, [t['tenant-a'], g.a_class2, m.a_learner]);
    assert.equal((await tx.query(`update app.groups set status = 'archived' where id = $1`, [g.a_class2])).affectedRows, 1);
  });
});

test('admin_of_one_tenant_cannot_act_on_another_tenant', async () => {
  const { db, t, m, g } = await freshDb();
  await asAdmin(db, 'a', async (tx) => {
    assert.equal((await tx.query(`update app.memberships set status = 'removed' where id = $1`, [m.b_learner])).affectedRows, 0);
    assert.equal((await tx.query(`delete from app.groups where id = $1`, [g.b_class])).affectedRows, 0);
  });
  const err = await errorOf(() => asAdmin(db, 'a', (tx) =>
    tx.query(`insert into app.groups (tenant_id, kind, name) values ($1, 'class', 'Inject')`, [t['tenant-b']])));
  assert.match(err ?? '', DENIED);
});

test('cross_tenant_regression_matrix: no role in tenant A ever sees tenant B rows, and the reverse', async () => {
  const { db, t, u } = await freshDb();
  const people = [
    ['a', [u.u1, u.u2, u.u5, u.u6], t['tenant-a'], t['tenant-b']],
    ['b', [u.u3, u.u4], t['tenant-b'], t['tenant-a']],
  ];
  for (const [, users, own, other] of people) {
    for (const user of users) {
      await asMember(db, user, own, async (tx) => {
        for (const table of ['memberships', 'groups', 'group_members']) {
          const leaked = await rows(tx, `select 1 from app.${table} where tenant_id = $1`, [other]);
          assert.equal(leaked.length, 0, `${table}: user ${user} sees rows of the other tenant`);
        }
        const tenants = await rows(tx, `select id from app.tenants`);
        assert.deepEqual(tenants.map((x) => x.id), [own]);
      });
    }
  }
});

test('forged_context_without_begin_request_grants_nothing_beyond_tenant_rules', async () => {
  const { db, t } = await freshDb();
  // Setting only the tenant (as the 0001 tests do) gives no membership and no role: no rows,
  // and no writes. Role-based rules need begin_request.
  await as(db, 'app_request', t['tenant-a'], async (tx) => {
    for (const table of ['memberships', 'groups', 'group_members']) assert.equal((await rows(tx, `select 1 from app.${table}`)).length, 0);
  });
  const err = await errorOf(() => as(db, 'app_request', t['tenant-a'], (tx) =>
    tx.query(`insert into app.groups (tenant_id, kind, name) values ($1, 'class', 'X')`, [t['tenant-a']])));
  assert.match(err ?? '', DENIED);
});

test('schema_audit_security_definer_functions_are_exactly_the_reviewed_list', async () => {
  const { db } = await freshDb();
  const r = (await db.query(`select p.proname, pg_get_userbyid(p.proowner) owner, p.proconfig,
      has_function_privilege('public', p.oid, 'execute') public_exec
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app' and p.prosecdef order by 1`)).rows;
  assert.deepEqual(r.map((x) => x.proname), ['audit_event', 'audit_row', 'begin_request', 'create_embed_launch', 'my_group_ids', 'partner_report_assessment', 'partner_report_completion', 'partner_report_module_progress', 'partner_report_sync_health', 'redeem_embed_launch']);
  for (const x of r) {
    assert.equal(x.owner, 'app_definer');
    assert.ok((x.proconfig ?? []).some((c) => /^search_path=/.test(c)), `${x.proname}: search_path must be fixed`);
    assert.equal(x.public_exec, false, `${x.proname}: must not be executable by PUBLIC`);
  }
  const role = (await db.query(`select rolsuper, rolbypassrls from pg_roles where rolname = 'app_definer'`)).rows[0];
  assert.deepEqual(role, { rolsuper: false, rolbypassrls: false });
});

test('schema_audit_every_write_policy_requires_admin_and_tenant', async () => {
  const { db } = await freshDb();
  const r = (await db.query(`select tablename, policyname, cmd, roles, qual, with_check from pg_policies
    where schemaname = 'app' and tablename not in ('events', 'audit_log') and 'app_request' = any(roles) and cmd in ('INSERT','UPDATE','DELETE')`)).rows;
  assert.equal(r.length, 16); // insert, update, delete on 3 tables, tenant_retention (insert, update, delete), assignments (insert, update) and release_outlines (insert, delete)
  for (const p of r) {
    const text = `${p.qual ?? ''} ${p.with_check ?? ''}`;
    assert.match(text, /current_tenant/, `${p.policyname}: must check the tenant`);
    assert.match(text, /is_admin/, `${p.policyname}: must require an admin`);
  }
});

test('rollback_0002_restores_the_0001_state_and_keeps_data', async () => {
  const { db, t } = await freshDb();
  await db.exec(down15Sql); // newer migrations first
  await db.exec(down13Sql);
  await db.exec(down12Sql);
  await db.exec(down11Sql);
  await db.exec(down10Sql);
  await db.exec(down9Sql);
  await db.exec(down7Sql);
  await db.exec(down6Sql);
  await db.exec(down5Sql);
  await db.exec(down4Sql);
  await db.exec(down3Sql);
  await db.exec(down2Sql);
  const left = (await db.query(`select count(*) c from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname in ('begin_request','my_group_ids')`)).rows[0].c;
  assert.equal(Number(left), 0);
  // 0001 behaviour is back: tenant context alone is enough, data is intact.
  await as(db, 'app_request', t['tenant-a'], async (tx) => assert.equal(Number((await tx.query(`select count(*) c from app.memberships`)).rows[0].c), 4));
  await db.exec(up2Sql); // and it can be applied again
  assert.equal(Number((await db.query(`select count(*) c from app.schema_migrations`)).rows[0].c), 2);
});
