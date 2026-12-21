// API-02 tests: tenant and membership model, and tenant-scoped access.
// Threat-model IDs closed or partly closed here: TI-1 (db layer), TI-3, TI-4, TI-5.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, as, errorOf, TABLES, upSql, downSql } from './helpers.js';
import { PGlite } from '@electric-sql/pglite';

const count = async (tx, table) => Number((await tx.query(`select count(*) c from app.${table}`)).rows[0].c);

test('schema_audit_every_table_has_forced_rls', async () => {
  const { db } = await freshDb();
  const r = await db.query(`select c.relname, c.relrowsecurity, c.relforcerowsecurity
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'app' and c.relkind = 'r' and c.relname <> 'schema_migrations' order by 1`);
  assert.deepEqual(r.rows.map((x) => x.relname), [...TABLES].sort());
  for (const row of r.rows) {
    assert.equal(row.relrowsecurity, true, `${row.relname}: RLS must be enabled`);
    assert.equal(row.relforcerowsecurity, true, `${row.relname}: RLS must be forced`);
  }
});

test('request_role_is_not_owner_and_not_bypassrls', async () => {
  const { db } = await freshDb();
  for (const role of ['app_request', 'app_identity']) {
    const r = (await db.query(`select rolsuper, rolbypassrls from pg_roles where rolname = $1`, [role])).rows[0];
    assert.equal(r.rolsuper, false, `${role} must not be a superuser`);
    assert.equal(r.rolbypassrls, false, `${role} must not have BYPASSRLS`);
    const owned = await db.query(`select count(*) c from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'app' and pg_get_userbyid(c.relowner) = $1`, [role]);
    assert.equal(Number(owned.rows[0].c), 0, `${role} must not own any table`);
  }
});

test('rls_blocks_query_without_tenant_context', async () => {
  const { db } = await freshDb();
  for (const ctx of [undefined, null]) { // never set, and set to empty
    await as(db, 'app_request', ctx, async (tx) => {
      for (const t of TABLES) assert.equal(await count(tx, t), 0, `${t} must be empty without tenant context`);
    });
  }
});

test('tenant_context_is_transaction_local', async () => {
  const { db, t } = await freshDb();
  await as(db, 'app_request', t['tenant-a'], async (tx) => assert.ok((await count(tx, 'memberships')) > 0));
  // New transaction, no context set: nothing may leak from the previous one.
  await as(db, 'app_request', undefined, async (tx) => assert.equal(await count(tx, 'memberships'), 0));
});

test('each_tenant_sees_only_its_own_rows', async () => {
  const { db, t } = await freshDb();
  await as(db, 'app_request', t['tenant-a'], async (tx) => {
    assert.equal(await count(tx, 'tenants'), 1);
    assert.equal(await count(tx, 'memberships'), 2);
    assert.equal(await count(tx, 'groups'), 1);
    assert.equal(await count(tx, 'group_members'), 1);
    const ids = (await tx.query(`select distinct tenant_id from app.memberships`)).rows.map((r) => r.tenant_id);
    assert.deepEqual(ids, [t['tenant-a']]);
  });
  await as(db, 'app_request', t['tenant-b'], async (tx) => {
    assert.equal(await count(tx, 'tenants'), 1);
    assert.equal(await count(tx, 'memberships'), 1);
    assert.equal(await count(tx, 'groups'), 1);
  });
});

test('users_visible_only_through_membership_in_current_tenant', async () => {
  const { db, t, u } = await freshDb();
  await as(db, 'app_request', t['tenant-a'], async (tx) => {
    const ids = (await tx.query(`select id from app.users order by 1`)).rows.map((r) => r.id).sort();
    assert.deepEqual(ids, [u.u1, u.u2].sort());
    assert.equal((await tx.query(`select * from app.users where id = $1`, [u.u3])).rows.length, 0, 'tenant B user hidden from tenant A');
  });
});

test('cross_tenant_payload_rejected: insert carrying another tenant_id fails', async () => {
  const { db, t, u } = await freshDb();
  const err = await errorOf(() => as(db, 'app_request', t['tenant-a'], (tx) =>
    tx.query(`insert into app.groups (tenant_id, kind, name) values ($1, 'class', 'Injected')`, [t['tenant-b']])));
  assert.match(err ?? '', /row-level security/i);
  const err2 = await errorOf(() => as(db, 'app_request', t['tenant-a'], (tx) =>
    tx.query(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, 'learner')`, [t['tenant-b'], u.u1])));
  assert.match(err2 ?? '', /row-level security/i);
});

test('cross_tenant_update_and_delete_touch_nothing', async () => {
  const { db, t, g } = await freshDb();
  await as(db, 'app_request', t['tenant-a'], async (tx) => {
    const up = await tx.query(`update app.groups set name = 'Hacked' where id = $1`, [g.b_class]);
    assert.equal(up.affectedRows, 0);
    const del = await tx.query(`delete from app.groups where id = $1`, [g.b_class]);
    assert.equal(del.affectedRows, 0);
  });
  const still = (await db.query(`select name from app.groups where id = $1`, [g.b_class])).rows[0];
  assert.equal(still.name, 'Class B1');
});

test('row_cannot_be_moved_to_another_tenant', async () => {
  const { db, t, g } = await freshDb();
  const err = await errorOf(() => as(db, 'app_request', t['tenant-a'], (tx) =>
    tx.query(`update app.groups set tenant_id = $1 where id = $2`, [t['tenant-b'], g.a_class])));
  assert.match(err ?? '', /row-level security/i);
});

test('cross_tenant_foreign_key_rejected', async () => {
  const { db, t, m, g } = await freshDb();
  // As the owner (RLS is forced, but the owner may insert via a permissive context): the foreign key
  // itself must reject a link between a tenant-A group and a tenant-B membership.
  const err = await errorOf(() => db.query(
    `insert into app.group_members (tenant_id, group_id, membership_id) values ($1, $2, $3)`,
    [t['tenant-a'], g.a_class, m.b_learner]));
  assert.ok(err, 'insert must fail');
  assert.match(err, /foreign key|row-level security/i);
  // And through the request role in tenant A context.
  const err2 = await errorOf(() => as(db, 'app_request', t['tenant-a'], (tx) => tx.query(
    `insert into app.group_members (tenant_id, group_id, membership_id) values ($1, $2, $3)`,
    [t['tenant-a'], g.a_class, m.b_learner])));
  assert.match(err2 ?? '', /foreign key/i);
});

test('request_role_cannot_create_or_change_tenants_or_users', async () => {
  const { db, t } = await freshDb();
  for (const sql of [
    `insert into app.tenants (slug, name) values ('tenant-c', 'C')`,
    `update app.tenants set name = 'x'`,
    `delete from app.tenants`,
    `insert into app.users (auth_issuer, auth_subject) values ('https://idp.example.test', 'evil')`,
    `truncate app.memberships`,
  ]) {
    const err = await errorOf(() => as(db, 'app_request', t['tenant-a'], (tx) => tx.exec(sql)));
    assert.match(err ?? '', /permission denied|row-level security/i, sql);
  }
});

test('identity_role_creates_users_but_cannot_read_tenant_tables', async () => {
  const { db } = await freshDb();
  await as(db, 'app_identity', undefined, async (tx) => {
    const r = await tx.query(`insert into app.users (auth_issuer, auth_subject, kind) values ('https://idp.example.test', 'new-user', 'person') returning id`);
    assert.ok(r.rows[0].id);
  });
  for (const table of ['memberships', 'groups', 'group_members', 'tenants']) {
    const err = await errorOf(() => as(db, 'app_identity', undefined, (tx) => tx.query(`select * from app.${table}`)));
    assert.match(err ?? '', /permission denied/i, table);
  }
});

test('malformed_tenant_context_fails_closed', async () => {
  const { db } = await freshDb();
  const err = await errorOf(() => as(db, 'app_request', 'not-a-uuid', (tx) => tx.query(`select * from app.memberships`)));
  assert.ok(err, 'must raise, not return rows');
});

test('membership_rules: one per user per tenant, same user may join two tenants, role is checked', async () => {
  const { db, t, u } = await freshDb();
  const dup = await errorOf(() => as(db, 'app_request', t['tenant-a'], (tx) =>
    tx.query(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, 'instructor')`, [t['tenant-a'], u.u2])));
  assert.match(dup ?? '', /duplicate key|unique/i);
  await as(db, 'app_request', t['tenant-b'], (tx) =>
    tx.query(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, 'instructor')`, [t['tenant-b'], u.u2]));
  const badRole = await errorOf(() => as(db, 'app_request', t['tenant-a'], (tx) =>
    tx.query(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, 'platform_operator')`, [t['tenant-a'], u.u3])));
  assert.match(badRole ?? '', /check constraint/i);
});

test('group_name_unique_per_tenant_and_kind, but the same name may exist in another tenant', async () => {
  const { db, t } = await freshDb();
  const dup = await errorOf(() => as(db, 'app_request', t['tenant-a'], (tx) =>
    tx.query(`insert into app.groups (tenant_id, kind, name) values ($1, 'class', 'Class A1')`, [t['tenant-a']])));
  assert.match(dup ?? '', /duplicate key|unique/i);
  await as(db, 'app_request', t['tenant-b'], (tx) =>
    tx.query(`insert into app.groups (tenant_id, kind, name) values ($1, 'class', 'Class A1')`, [t['tenant-b']]));
});

test('tenants_with_data_cannot_be_deleted (restrict), status is used instead', async () => {
  const { db, t } = await freshDb();
  const err = await errorOf(() => db.query(`delete from app.tenants where id = $1`, [t['tenant-a']]));
  assert.match(err ?? '', /foreign key|violates/i);
});

test('rollback: down migration removes the schema and up can be applied again', async () => {
  const db = new PGlite();
  await db.exec(upSql);
  assert.equal((await db.query(`select count(*) c from app.schema_migrations`)).rows[0].c, 1);
  await db.exec(downSql);
  const gone = await db.query(`select count(*) c from pg_namespace where nspname = 'app'`);
  assert.equal(Number(gone.rows[0].c), 0);
  await db.exec(upSql); // roles already exist: must be idempotent
  assert.equal(Number((await db.query(`select count(*) c from app.tenants`)).rows[0].c), 0);
});
