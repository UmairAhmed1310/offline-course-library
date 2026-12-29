// Test helpers. PGlite is an in-process Postgres (WASM) used only for tests.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations');
export const upSql = readFileSync(join(dir, '0001_tenant_membership.up.sql'), 'utf8');
export const downSql = readFileSync(join(dir, '0001_tenant_membership.down.sql'), 'utf8');
export const up3Sql = readFileSync(join(dir, '0003_events.up.sql'), 'utf8');
export const down3Sql = readFileSync(join(dir, '0003_events.down.sql'), 'utf8');
export const up4Sql = readFileSync(join(dir, '0004_audit.up.sql'), 'utf8');
export const down4Sql = readFileSync(join(dir, '0004_audit.down.sql'), 'utf8');
export const up5Sql = readFileSync(join(dir, '0005_retention.up.sql'), 'utf8');
export const down5Sql = readFileSync(join(dir, '0005_retention.down.sql'), 'utf8');
export const up6Sql = readFileSync(join(dir, '0006_assignments.up.sql'), 'utf8');
export const down6Sql = readFileSync(join(dir, '0006_assignments.down.sql'), 'utf8');
export const up7Sql = readFileSync(join(dir, '0007_reporting.up.sql'), 'utf8');
export const down7Sql = readFileSync(join(dir, '0007_reporting.down.sql'), 'utf8');
export const up9Sql = readFileSync(join(dir, '0009_erasure_guard.up.sql'), 'utf8');
export const down9Sql = readFileSync(join(dir, '0009_erasure_guard.down.sql'), 'utf8');
export const up10Sql = readFileSync(join(dir, '0010_kept_progress.up.sql'), 'utf8');
export const down10Sql = readFileSync(join(dir, '0010_kept_progress.down.sql'), 'utf8');
export const up11Sql = readFileSync(join(dir, '0011_erasure_gaps.up.sql'), 'utf8');
export const down11Sql = readFileSync(join(dir, '0011_erasure_gaps.down.sql'), 'utf8');
export const up12Sql = readFileSync(join(dir, '0012_tenant_export.up.sql'), 'utf8');
export const down12Sql = readFileSync(join(dir, '0012_tenant_export.down.sql'), 'utf8');
export const up15Sql = readFileSync(join(dir, '0015_partner_reports.up.sql'), 'utf8');
export const down15Sql = readFileSync(join(dir, '0015_partner_reports.down.sql'), 'utf8');
export const up2Sql = readFileSync(join(dir, '0002_tenant_authorisation.up.sql'), 'utf8');
export const down2Sql = readFileSync(join(dir, '0002_tenant_authorisation.down.sql'), 'utf8');

export const up13Sql = readFileSync(join(dir, '0013_embed_launch.up.sql'), 'utf8');
export const down13Sql = readFileSync(join(dir, '0013_embed_launch.down.sql'), 'utf8');

export const TABLES = ['tenants', 'users', 'memberships', 'groups', 'group_members', 'events', 'audit_log', 'tenant_retention', 'assignments', 'release_outlines', 'kept_progress', 'embed_launches'];

// Fresh database with the migration applied and two synthetic tenants.
// Synthetic data only: no real people, names or addresses.
export async function freshDb() {
  const db = new PGlite();
  await db.exec(upSql);
  await db.exec(up2Sql);
  await db.exec(up3Sql);
  await db.exec(up4Sql);
  await db.exec(up5Sql);
  await db.exec(up6Sql);
  await db.exec(up7Sql);
  await db.exec(up9Sql);
  await db.exec(up10Sql);
  await db.exec(up11Sql);
  await db.exec(up12Sql);
  await db.exec(up13Sql);
  await db.exec(up15Sql);
  const t = {};
  for (const slug of ['tenant-a', 'tenant-b']) {
    t[slug] = (await db.query(`insert into app.tenants (slug, name) values ($1, $2) returning id`, [slug, slug.toUpperCase()])).rows[0].id;
  }
  const u = {};
  for (const sub of ['u1', 'u2', 'u3', 'u4', 'u5', 'u6']) {
    u[sub] = (await db.query(`insert into app.users (auth_issuer, auth_subject) values ('https://idp.example.test', $1) returning id`, [sub])).rows[0].id;
  }
  const m = {};
  const mk = async (key, tenant, user, role) => {
    m[key] = (await db.query(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, $3) returning id`, [tenant, user, role])).rows[0].id;
  };
  await mk('a_admin', t['tenant-a'], u.u1, 'org_admin');
  await mk('a_learner', t['tenant-a'], u.u2, 'learner');
  await mk('b_learner', t['tenant-b'], u.u3, 'learner');
  await mk('b_admin', t['tenant-b'], u.u4, 'org_admin');
  await mk('a_instructor', t['tenant-a'], u.u5, 'instructor');
  await mk('a_learner2', t['tenant-a'], u.u6, 'learner');
  const g = {};
  for (const [k, tenant, name] of [['a_class', t['tenant-a'], 'Class A1'], ['a_class2', t['tenant-a'], 'Class A2'], ['b_class', t['tenant-b'], 'Class B1']]) {
    g[k] = (await db.query(`insert into app.groups (tenant_id, kind, name) values ($1, 'class', $2) returning id`, [tenant, name])).rows[0].id;
  }
  await db.query(`insert into app.group_members (tenant_id, group_id, membership_id) values ($1, $2, $3)`, [t['tenant-a'], g.a_class, m.a_learner]);
  await db.query(`insert into app.group_members (tenant_id, group_id, membership_id) values ($1, $2, $3)`, [t['tenant-b'], g.b_class, m.b_learner]);
  await db.query(`insert into app.group_members (tenant_id, group_id, membership_id) values ($1, $2, $3), ($1, $4, $5)`, [t['tenant-a'], g.a_class, m.a_instructor, g.a_class2, m.a_learner2]);
  db.fx = { t, u, m, g };
  return { db, t, u, m, g };
}

// Run fn inside one transaction as `role` with the tenant context set (transaction local),
// the way the API will do it. tenantId may be null to test "no context".
export async function as(db, role, tenantId, fn) {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role ${role}`);
    if (tenantId !== undefined) await tx.query(`select set_config('app.tenant_id', $1, true)`, [tenantId ?? '']);
    return fn(tx);
  });
}

// Returns the error message if fn throws, or null if it does not.
export async function errorOf(fn) {
  try { await fn(); return null; } catch (e) { return String(e.message || e); }
}

// Start a request the way the API will: as app_request, with the context derived by app.begin_request.
export async function asMember(db, userId, tenantId, fn) {
  return db.transaction(async (tx) => {
    await tx.exec('set local role app_request');
    await tx.query('select app.begin_request($1, $2)', [userId, tenantId]);
    return fn(tx);
  });
}
// Shortcuts for the fixture's admin of tenant 'a' or 'b'.
export const asAdmin = (db, which, fn) =>
  asMember(db, which === 'a' ? db.fx.u.u1 : db.fx.u.u4, db.fx.t[which === 'a' ? 'tenant-a' : 'tenant-b'], fn);
