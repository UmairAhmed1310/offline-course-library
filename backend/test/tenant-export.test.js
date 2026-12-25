import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { freshDb, as, asMember, asAdmin, errorOf, up12Sql, down12Sql } from './helpers.js';

// Every table in schema app must be in one of these two lists, so a new table cannot be forgotten.
const EXPORTED = {
  tenants: 'tenant', users: 'user', memberships: 'membership', groups: 'group', group_members: 'group_member',
  assignments: 'assignment', release_outlines: 'release_outline', events: 'event', kept_progress: 'kept_progress',
  tenant_retention: 'retention_setting', audit_log: 'audit_entry',
};
// Not tenant data: the migration record, and the platform's own limit and job tables (API-10).
const NOT_EXPORTED = ['schema_migrations', 'rate_limits', 'rate_counters', 'job_runs', 'embed_launches'];

// 0008 is not part of freshDb, so the table check adds it here.
const up8Sql = readFileSync(new URL('../db/migrations/0008_limits.up.sql', import.meta.url), 'utf8');

const HASH = `sha256:${'a'.repeat(64)}`;

async function seed(db, t, m, g) {
  for (const [tenant, member] of [['tenant-a', m.a_learner], ['tenant-b', m.b_learner]]) {
    const course = `course-${tenant}`;
    await db.query(`insert into app.events (tenant_id, event_id, membership_id, device_id, device_sequence, event_type, course_id, package_hash, item_id, occurred_at, schema_version)
      values ($1, $2, $3, 'dev', 1, 'lesson_completed', $4, $5, 'l1', now(), 1)`, [t[tenant], randomUUID(), member, course, HASH]);
    await db.query(`insert into app.kept_progress (tenant_id, membership_id, course_id, package_hash, event_type, item_id, last_received_at)
      values ($1, $2, $3, $4, 'lesson_completed', 'l1', now())`, [t[tenant], member, course, HASH]);
    await db.query(`insert into app.tenant_retention (tenant_id, retention_days) values ($1, 365)`, [t[tenant]]);
    await db.query(`insert into app.release_outlines (tenant_id, package_hash, course_id, items) values ($1, $2, $3, $4)`,
      [t[tenant], HASH, course, JSON.stringify([{ item_id: 'l1', module_id: 'm1', kind: 'lesson' }])]);
  }
  for (const [tenant, group] of [['tenant-a', g.a_class], ['tenant-b', g.b_class]]) {
    await db.query(`insert into app.assignments (tenant_id, course_id, course_version, release_sequence, package_hash, group_id)
      values ($1, $2, '1.0', 1, $3, $4)`, [t[tenant], `course-${tenant}`, HASH, group]);
  }
}
const run = async (tx) => (await tx.query('select app.export_tenant() as r')).rows.map((x) => x.r);
const of = (rows, type) => rows.filter((r) => r.type === type).map((r) => r.data);

test('every_table_is_either_exported_or_listed_as_not_tenant_data', async () => {
  const { db } = await freshDb();
  await db.exec(up8Sql);
  const tables = (await db.query(`select relname from pg_class where relnamespace = 'app'::regnamespace and relkind in ('r', 'p')`)).rows.map((x) => x.relname);
  for (const name of tables) assert.ok(name in EXPORTED || NOT_EXPORTED.includes(name), `${name}: add it to the export or to NOT_EXPORTED`);
  for (const name of Object.keys(EXPORTED)) assert.ok(tables.includes(name), name);
});

test('export_holds_every_row_of_the_tenant_and_nothing_of_another', async () => {
  const { db, t, u, m, g } = await freshDb();
  await seed(db, t, m, g);
  const rows = await asAdmin(db, 'a', run);
  const all = JSON.stringify(rows);
  for (const other of [t['tenant-b'], m.b_learner, m.b_admin, g.b_class, u.u3, u.u4, 'course-tenant-b']) assert.ok(!all.includes(other), other);
  for (const [table, type] of Object.entries(EXPORTED)) {
    const where = table === 'tenants' ? 'id = $1' : table === 'users'
      ? 'id in (select user_id from app.memberships where tenant_id = $1)' : 'tenant_id = $1';
    // The export's own audit entry is written after its snapshot.
    const extra = table === 'audit_log' ? ` and action <> 'export.requested'` : '';
    const n = (await db.query(`select count(*)::int as n from app.${table} where ${where}${extra}`, [t['tenant-a']])).rows[0].n;
    assert.ok(n > 0, `${table}: fixture must have a row`);
    assert.equal(of(rows, type).length, n, table);
  }
});

test('export_starts_with_a_header_and_ends_with_matching_counts', async () => {
  const { db, t, m, g } = await freshDb();
  await seed(db, t, m, g);
  const rows = await asAdmin(db, 'a', run);
  assert.equal(rows[0].type, 'header');
  assert.equal(rows[0].format, 'olib-tenant-export');
  assert.equal(rows[0].format_version, 1);
  assert.equal(rows[0].tenant_id, t['tenant-a']);
  assert.match(rows[0].exported_at, /\+00:00$/);
  const end = rows.at(-1);
  assert.equal(end.type, 'end');
  assert.equal(end.records, rows.length - 2);
  const counted = {};
  for (const r of rows.slice(1, -1)) counted[r.type] = (counted[r.type] || 0) + 1;
  assert.deepEqual(end.counts, counted);
});

test('audit_entries_are_in_number_order', async () => {
  const { db } = await freshDb();
  for (let i = 0; i < 12; i++) await asAdmin(db, 'a', run);
  const ids = of(await asAdmin(db, 'a', run), 'audit_entry').map((x) => x.id);
  assert.ok(ids.length >= 12);
  assert.deepEqual(ids, [...ids].sort((a, b) => a - b));
});

test('user_records_carry_identity_columns_only', async () => {
  const { db } = await freshDb();
  for (const user of of(await asAdmin(db, 'a', run), 'user')) assert.deepEqual(Object.keys(user).sort(), ['auth_issuer', 'auth_subject', 'id', 'kind']);
});

test('export_requires_admin_and_is_audited', async () => {
  const { db, t, u } = await freshDb();
  for (const user of [u.u2, u.u5]) { // learner, instructor
    assert.match(await errorOf(() => asMember(db, user, t['tenant-a'], run)), /export is for tenant admins/);
  }
  assert.match(await errorOf(() => as(db, 'app_request', t['tenant-a'], run)), /export is for tenant admins/);
  assert.match(await errorOf(() => as(db, 'app_identity', t['tenant-a'], run)), /permission denied/);
  assert.match(await errorOf(() => as(db, 'app_retention', t['tenant-a'], run)), /permission denied/);
  const count = async () => (await db.query(`select count(*)::int as n from app.audit_log where action = 'export.requested'`)).rows[0].n;
  assert.equal(await count(), 0);
  const rows = await asAdmin(db, 'a', run);
  const e = (await db.query(`select tenant_id, actor_role, entity_id, detail from app.audit_log where action = 'export.requested'`)).rows;
  assert.equal(e.length, 1);
  assert.deepEqual(e[0], { tenant_id: t['tenant-a'], actor_role: 'org_admin', entity_id: t['tenant-a'], detail: { records: rows.length - 2, format_version: 1 } });
});

test('an_erased_member_leaves_no_events_or_identity_in_the_export', async () => {
  const { db, t, u, m, g } = await freshDb();
  await seed(db, t, m, g);
  await as(db, 'app_retention', t['tenant-a'], (tx) => tx.query('select app.erase_member($1, $2)', [t['tenant-a'], m.a_learner]));
  const rows = await asAdmin(db, 'a', run);
  assert.equal(of(rows, 'event').filter((x) => x.membership_id === m.a_learner).length, 0);
  assert.equal(of(rows, 'kept_progress').filter((x) => x.membership_id === m.a_learner).length, 0);
  assert.match(of(rows, 'user').find((x) => x.id === u.u2).auth_subject, /^erased:/);
  assert.equal(of(rows, 'membership').find((x) => x.id === m.a_learner).status, 'erased');
});

test('export_runs_as_the_caller_and_rolls_back_cleanly', async () => {
  const { db } = await freshDb();
  const f = (await db.query(`select prosecdef, has_function_privilege('public', oid, 'execute') as pub from pg_proc where proname = 'export_tenant'`)).rows[0];
  assert.deepEqual(f, { prosecdef: false, pub: false });
  await db.exec(down12Sql);
  assert.equal((await db.query(`select count(*)::int as n from pg_proc where proname = 'export_tenant'`)).rows[0].n, 0);
  await db.exec(up12Sql);
  assert.equal((await asAdmin(db, 'a', run))[0].type, 'header');
});

test('the_tenant_filter_holds_on_its_own_without_row_security', async () => {
  const { db, t, u, m, g } = await freshDb();
  await seed(db, t, m, g);
  // The owner of the database bypasses row security, so only the function's own filters apply.
  const rows = await db.transaction(async (tx) => {
    await tx.query(`select set_config('app.tenant_id', $1, true), set_config('app.membership_id', $2, true), set_config('app.member_role', 'org_admin', true)`, [t['tenant-a'], m.a_admin]);
    return run(tx);
  });
  const all = JSON.stringify(rows);
  for (const other of [t['tenant-b'], m.b_learner, m.b_admin, g.b_class, u.u3, u.u4, 'course-tenant-b']) assert.ok(!all.includes(other), other);
});
