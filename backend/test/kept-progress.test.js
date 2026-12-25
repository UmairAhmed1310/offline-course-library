// 0010: completion survives the retention purge. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, as, asAdmin, asMember, errorOf, up10Sql, down10Sql } from './helpers.js';

const HASH = 'sha256:' + 'a'.repeat(64);
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OUTLINE = [{ item_id: 'l1', module_id: 'm1', kind: 'lesson' }, { item_id: 'a1', module_id: 'm2', kind: 'activity' }];

async function setup() {
  const s = await freshDb();
  const { db, t, m } = s;
  await asAdmin(db, 'a', (tx) => tx.query(`insert into app.release_outlines (tenant_id, course_id, package_hash, items) values ($1, 'c', $2, $3::jsonb)`, [t['tenant-a'], HASH, JSON.stringify(OUTLINE)]));
  s.assignment = (await asAdmin(db, 'a', (tx) => tx.query(`insert into app.assignments (tenant_id, course_id, course_version, release_sequence, package_hash, membership_id)
    values ($1, 'c', '1.0', 1, $2, $3) returning id`, [t['tenant-a'], HASH, m.a_learner]))).rows[0].id;
  await db.query('insert into app.tenant_retention (tenant_id, retention_days) values ($1, 30)', [t['tenant-a']]);
  return s;
}
let n = 0;
const add = (s, over = {}) => {
  const e = { type: 'lesson_completed', item: 'l1', outcome: 'completed', days: 40, hash: HASH, who: 'a_learner', course: 'c', ...over };
  n += 1;
  return s.db.query(`insert into app.events (tenant_id, event_id, membership_id, device_id, device_sequence, event_type, course_id, package_hash, item_id, outcome, occurred_at, received_at, schema_version)
    values ($1, $2, $3, 'd', $4, $5, $6, $7, $8, $9, now(), now() - make_interval(days => $10), 1)`,
    [s.t['tenant-a'], uuid(n), s.m[e.who], n, e.type, e.course, e.hash, e.item, e.outcome, e.days]);
};
const purge = (s, max = 10000) => as(s.db, 'app_retention', undefined, async (tx) => (await tx.query('select app.purge_expired_events(now(), $1) r', [max])).rows[0].r);
const erase = (s, who) => as(s.db, 'app_retention', undefined, async (tx) => (await tx.query('select app.erase_member($1, $2) r', [s.t['tenant-a'], s.m[who]])).rows[0].r);
const completion = async (s) => (await asAdmin(s.db, 'a', (tx) => tx.query('select status, items_done, items_total, last_activity_at from app.report_completion()'))).rows[0];
const modules = async (s) => (await asAdmin(s.db, 'a', (tx) => tx.query('select module_id, items_done from app.report_module_progress($1)', [s.assignment]))).rows.map((r) => [r.module_id, r.items_done]);
const kept = async (s) => (await s.db.query('select item_id, event_type from app.kept_progress order by item_id')).rows.map((r) => r.item_id);
const eventCount = async (s) => Number((await s.db.query('select count(*) c from app.events')).rows[0].c);

test('a_finished_course_stays_completed_after_its_events_are_purged', async () => {
  const s = await setup();
  await add(s);
  await add(s, { type: 'activity_completed', item: 'a1', outcome: 'incorrect', days: 35 });
  const before = await completion(s);
  assert.equal(before.status, 'completed');
  assert.equal((await purge(s)).deleted, 2);
  assert.equal(await eventCount(s), 0);
  const after = await completion(s);
  assert.deepEqual([after.status, after.items_done, after.items_total], ['completed', 2, 2]);
  assert.deepEqual(after.last_activity_at, before.last_activity_at);
  assert.deepEqual(await modules(s), [['m1', 1], ['m2', 1]]);
});

test('a_course_longer_than_the_retention_period_still_completes', async () => {
  const s = await setup();
  await add(s);
  await purge(s);
  assert.equal((await completion(s)).status, 'in_progress');
  await add(s, { type: 'activity_completed', item: 'a1', days: 1 });
  assert.deepEqual([(await completion(s)).status, (await completion(s)).items_done], ['completed', 2]);
  assert.deepEqual(await modules(s), [['m1', 1], ['m2', 1]]);
});

test('an_item_both_kept_and_sent_again_counts_once', async () => {
  const s = await setup();
  await add(s);
  await purge(s);
  await add(s, { days: 1 });
  assert.equal((await completion(s)).items_done, 1);
});

test('only_done_items_with_a_release_are_kept', async () => {
  const s = await setup();
  await add(s, { outcome: 'skipped' });
  await add(s, { type: 'session_started', item: 'x', outcome: null });
  await add(s, { item: 'nohash', hash: null });
  await add(s, { item: null });
  await add(s, { item: 'recent', days: 1 });
  assert.equal((await purge(s)).deleted, 4);
  assert.deepEqual(await kept(s), []);
});

test('repeated_and_batched_purges_keep_the_latest_time_and_one_row', async () => {
  const s = await setup();
  await add(s, { days: 60 });
  await add(s, { days: 40 });
  assert.equal((await purge(s, 1)).more, true);
  await purge(s, 1);
  assert.deepEqual(await kept(s), ['l1']);
  const age = (await s.db.query('select round(extract(epoch from now() - last_received_at) / 86400)::int d from app.kept_progress')).rows[0].d;
  assert.equal(age, 40);
});

test('a_tenant_without_retention_keeps_events_and_no_copy', async () => {
  const s = await setup();
  await add(s);
  await s.db.query('delete from app.tenant_retention');
  await purge(s);
  assert.deepEqual([await eventCount(s), await kept(s)], [1, []]);
});

test('erasure_removes_kept_progress', async () => {
  const s = await setup();
  await add(s);
  await add(s, { who: 'a_learner2' });
  await purge(s);
  const r = await erase(s, 'a_learner');
  assert.equal(r.already_erased, false);
  const left = (await s.db.query('select membership_id from app.kept_progress')).rows.map((x) => x.membership_id);
  assert.deepEqual(left, [s.m.a_learner2]);
});

test('nothing_is_kept_for_an_erased_member_whose_late_event_is_purged', async () => {
  const s = await setup();
  await erase(s, 'a_learner');
  // Stored before 0011 existed (it can no longer happen): put there with triggers off.
  await s.db.exec('set session_replication_role = replica');
  await add(s);
  await s.db.exec('set session_replication_role = origin');
  assert.equal((await purge(s)).deleted, 1);
  assert.deepEqual(await kept(s), []);
});

test('the_readme_query_also_finds_kept_progress_left_for_an_erased_member', async () => {
  const s = await setup();
  await erase(s, 'a_learner');
  await s.db.query(`insert into app.kept_progress values ($1, $2, 'c', $3, 'lesson_completed', 'l1', now())`, [s.t['tenant-a'], s.m.a_learner, HASH]);
  const readme = readFileSync(new URL('../db/README.md', import.meta.url), 'utf8');
  const sql = readme.split('## Erasure guard')[1].split('```sql\n')[1].split('```')[0];
  assert.deepEqual((await s.db.exec(sql)).at(-2).rows.map((r) => r.id), [s.m.a_learner]);
});

test('erasure_again_removes_kept_progress_left_alone', async () => {
  const s = await setup();
  await erase(s, 'a_learner');
  await s.db.query(`insert into app.kept_progress values ($1, $2, 'c', $3, 'lesson_completed', 'l1', now())`, [s.t['tenant-a'], s.m.a_learner, HASH]);
  assert.equal((await erase(s, 'a_learner')).already_erased, false);
  assert.deepEqual(await kept(s), []);
  assert.deepEqual(await erase(s, 'a_learner'), { already_erased: true });
});

test('kept_progress_is_read_like_events_and_cannot_be_written_by_a_request', async () => {
  const s = await setup();
  await add(s);
  await add(s, { who: 'a_learner2' });
  await purge(s);
  const seen = (user, tenant = s.t['tenant-a']) => asMember(s.db, user, tenant, async (tx) => (await tx.query('select membership_id from app.kept_progress')).rows.map((r) => r.membership_id).sort());
  assert.deepEqual(await seen(s.u.u1), [s.m.a_learner, s.m.a_learner2].sort(), 'admin');
  assert.deepEqual(await seen(s.u.u2), [s.m.a_learner], 'own only');
  assert.deepEqual(await seen(s.u.u5), [s.m.a_learner], 'instructor sees own group only');
  assert.deepEqual(await seen(s.u.u4, s.t['tenant-b']), [], 'other tenant');
  for (const sql of [`insert into app.kept_progress values ('${s.t['tenant-a']}', '${s.m.a_learner}', 'c', '${HASH}', 'lesson_completed', 'z', now())`,
    'update app.kept_progress set item_id = \'z\'', 'delete from app.kept_progress']) {
    assert.match(await errorOf(() => asAdmin(s.db, 'a', (tx) => tx.query(sql))) ?? '', /permission denied/, sql);
  }
});

test('deleting_a_membership_removes_its_kept_progress', async () => {
  const s = await setup();
  await add(s, { who: 'a_learner2' });
  await purge(s);
  await s.db.query('delete from app.memberships where id = $1', [s.m.a_learner2]); // an operator: admins cannot
  assert.deepEqual(await kept(s), []);
});

test('kept_progress_rollback_and_reapply', async () => {
  const s = await setup();
  await s.db.exec(down10Sql);
  await add(s);
  assert.equal((await purge(s)).deleted, 1);
  assert.equal((await completion(s)).status, 'not_started', 'the 0009 behaviour is back');
  await s.db.exec(up10Sql);
  await add(s);
  await purge(s);
  assert.deepEqual(await kept(s), ['l1']);
});
