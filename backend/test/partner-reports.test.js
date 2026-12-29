// INT-05 third slice: partner system accounts read reports, and nothing else. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { freshDb, asMember, asAdmin, errorOf, up15Sql, down15Sql } from './helpers.js';

const HASH = 'sha256:' + 'a'.repeat(64);
const DENIED = /permission denied|row-level security|for partner system accounts only|reports are for/i;
const FNS = ['completion', 'module_progress', 'assessment', 'sync_health'];

// Two tenants, each with an assignment, an outline, one event and a partner account.
async function setup() {
  const fx = await freshDb();
  const { db, t, u, g } = fx;
  const partner = {};
  const assignment = {};
  for (const [slug, learner, cls] of [['a', u.u2, g.a_class], ['b', u.u3, g.b_class]]) {
    const tenant = t['tenant-' + slug];
    partner[slug] = (await db.query(`insert into app.users (auth_issuer, auth_subject) values ('https://idp.example.test', $1) returning id`, ['p' + slug])).rows[0].id;
    await db.query(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, 'integration')`, [tenant, partner[slug]]);
    assignment[slug] = await asAdmin(db, slug, async (tx) => {
      await tx.query(`insert into app.release_outlines (tenant_id, package_hash, course_id, items) values ($1, $2, 'course-one', $3)`,
        [tenant, HASH, JSON.stringify([{ item_id: 'q1', module_id: 'mod-1', kind: 'assessment' }])]);
      return (await tx.query(`insert into app.assignments (tenant_id, course_id, course_version, release_sequence, package_hash, group_id)
        values ($1, 'course-one', '1.0', 1, $2, $3) returning id`, [tenant, HASH, cls])).rows[0].id;
    });
    await asMember(db, learner, tenant, (tx) => tx.query(`select app.ingest_events($1)`, [JSON.stringify({ events: [{
      event_id: randomUUID(), device_id: 'd1', device_sequence: 1, event_type: 'assessment_completed', course_id: 'course-one',
      package_hash: HASH, item_id: 'q1', outcome: 'correct', mode: 'assessment', occurred_at: new Date().toISOString(), schema_version: 1 }] })]));
  }
  // Saved completion (0010): rows that outlive the retention purge.
  for (const [slug, learner] of [['a', fx.m.a_learner], ['b', fx.m.b_learner]]) {
    await db.query(`insert into app.kept_progress (tenant_id, membership_id, course_id, package_hash, event_type, item_id, last_received_at)
      values ($1, $2, 'course-one', $3, 'activity_completed', 'kept-1', now())`, [t['tenant-' + slug], learner, HASH]);
  }
  const run = (user, slug, sql, args = []) => asMember(db, user, t['tenant-' + slug], async (tx) => (await tx.query(sql, args)).rows);
  const call = (fn, prefix, user, id) => run(user, 'a', `select * from app.${prefix}report_${fn}(${fn === 'sync_health' ? '' : '$1'})`, fn === 'sync_health' ? [] : [id]);
  return { ...fx, partner, assignment, run, call };
}

test('partner_reports_equal_the_admin_reports_and_are_not_empty', async () => {
  const { u, partner, assignment, call } = await setup();
  for (const fn of FNS) {
    const admin = await call(fn, '', u.u1, assignment.a);
    assert.ok(admin.length > 0, fn);
    assert.deepEqual(await call(fn, 'partner_', partner.a, assignment.a), admin, fn);
  }
});

test('partner_of_one_tenant_sees_nothing_of_another', async () => {
  const { m, partner, assignment, call, run } = await setup();
  for (const fn of ['module_progress', 'assessment']) assert.deepEqual(await call(fn, 'partner_', partner.a, assignment.b), [], fn);
  assert.deepEqual(await call('completion', 'partner_', partner.a, assignment.b), []);
  const all = await run(partner.a, 'a', `select * from app.partner_report_completion()`);
  assert.ok(all.length > 0 && all.every((r) => r.assignment_id === assignment.a));
  assert.ok((await call('sync_health', 'partner_', partner.a)).every((r) => r.membership_id !== m.b_learner));
  assert.match((await errorOf(() => run(partner.a, 'b', `select * from app.partner_report_sync_health()`))) ?? '', /no active membership/);
});

test('only_partner_accounts_may_call_the_partner_functions', async () => {
  const { u, assignment, call } = await setup();
  for (const user of [u.u1, u.u5, u.u2]) {
    for (const fn of FNS) assert.match((await errorOf(() => call(fn, 'partner_', user, assignment.a))) ?? '', /partner system accounts only/, fn);
  }
});

test('partner_gets_no_direct_report_or_table_access_and_cannot_write', async () => {
  const { t, partner, assignment, call, run } = await setup();
  for (const fn of FNS) assert.match((await errorOf(() => call(fn, '', partner.a, assignment.a))) ?? '', /reports are for/, fn);
  for (const table of ['events', 'assignments', 'release_outlines', 'groups', 'kept_progress']) {
    assert.deepEqual(await run(partner.a, 'a', `select * from app.${table}`), [], table);
  }
  assert.match((await errorOf(() => run(partner.a, 'a', `insert into app.groups (tenant_id, kind, name) values ($1, 'class', 'X')`, [t['tenant-a']]))) ?? '', DENIED);
  assert.deepEqual(await run(partner.a, 'a', `update app.assignments set status = 'cancelled' returning id`), []);
});

test('a_suspended_partner_is_refused', async () => {
  const { db, partner, run } = await setup();
  await db.query(`update app.memberships set status = 'suspended' where user_id = $1`, [partner.a]);
  assert.match((await errorOf(() => run(partner.a, 'a', `select * from app.partner_report_sync_health()`))) ?? '', /no active membership/);
});

test('rollback_removes_partner_access_keeps_staff_reports_and_can_be_applied_again', async () => {
  const { db, u, partner, assignment, call } = await setup();
  await db.exec(down15Sql);
  assert.match((await errorOf(() => call('sync_health', 'partner_', partner.a))) ?? '', /does not exist/);
  assert.ok((await call('completion', '', u.u1, assignment.a)).length > 0);
  const left = (await db.query(`select count(*)::int n from pg_policies where policyname like '%partner_report'`)).rows[0].n;
  assert.equal(left, 0);
  assert.equal((await db.query(`select has_table_privilege('app_definer', 'app.events', 'select') p`)).rows[0].p, false);
  await db.exec(up15Sql);
  assert.ok((await call('completion', 'partner_', partner.a, assignment.a)).length > 0);
});

// Defence in depth: the report functions filter by tenant themselves, so test the policies directly.
test('the_definer_role_table_policies_are_tenant_and_partner_limited', async () => {
  const { db, t } = await setup();
  const seen = (table, role) => db.transaction(async (tx) => {
    await tx.query(`select set_config('app.tenant_id', $1, true), set_config('app.member_role', $2, true)`, [t['tenant-a'], role]);
    await tx.exec('set local role app_definer');
    return (await tx.query(`select tenant_id from app.${table}`)).rows.map((r) => r.tenant_id);
  });
  for (const table of ['events', 'assignments', 'release_outlines', 'groups', 'kept_progress']) {
    const own = await seen(table, 'integration');
    assert.ok(own.length > 0 && own.every((id) => id === t['tenant-a']), table);
    assert.deepEqual(await seen(table, 'learner'), [], table);
  }
});
