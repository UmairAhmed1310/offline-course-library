// API-10 tests. This file applies every up migration present, so it works with or without 0006
// and 0007 and does not need changes to the shared helpers. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { as, asMember, errorOf } from './helpers.js';
import { addressKey, clientNetwork, checkLimits, dbTake, tooManyRequests } from '../limits/limits.js';
import { evaluateAlerts, formatReport, DEFAULT_THRESHOLDS } from '../limits/alerts.js';

const dir = new URL('../db/migrations/', import.meta.url);
const read = (f) => readFileSync(new URL(f, dir), 'utf8');
const ups = readdirSync(dir).filter((f) => f.endsWith('.up.sql')).sort();
const NEW_TABLES = ['rate_limits', 'rate_counters', 'job_runs'];
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const hmacKey = randomBytes(32).toString('hex');

async function setup() {
  const db = new PGlite();
  for (const f of ups) await db.exec(read(f));
  const one = async (sql, p) => (await db.query(sql, p)).rows[0];
  const fx = {};
  for (const [k, sub] of [['a', 's1'], ['b', 's2']]) {
    const tenant = (await one(`insert into app.tenants (slug, name) values ($1, $1) returning id`, ['tenant-' + k])).id;
    const user = (await one(`insert into app.users (auth_issuer, auth_subject) values ('https://idp.example.test', $1) returning id`, [sub])).id;
    const member = (await one(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, 'org_admin') returning id`, [tenant, user])).id;
    fx[k] = { tenant, user, member };
  }
  return { db, fx };
}
const run = (db, role, sql, params) => db.transaction(async (tx) => {
  await tx.exec(`set local role ${role}`);
  return (await tx.query(sql, params)).rows;
});
const take = async (db, name, key, offsetSeconds = 0) =>
  (await run(db, 'app_limiter', `select app.take_rate_limit($1, $2, now() + make_interval(secs => $3)) r`, [name, key, offsetSeconds]))[0].r;
// A time in the middle of a past window, so no test depends on the clock's position.
const takeAt = async (db, name, key, iso) =>
  (await run(db, 'app_limiter', `select app.take_rate_limit($1, $2, $3::timestamptz) r`, [name, key, iso]))[0].r;
const snapshot = async (db) => (await run(db, 'app_monitor', `select app.usage_snapshot() r`))[0].r;
const setLimit = (db, name, max, window) => db.query(`update app.rate_limits set max_hits = $2, window_seconds = $3 where name = $1`, [name, max, window]);
const T = '2026-01-10T10:00:10Z';

test('limits_new_tables_have_forced_rls_and_no_definer_function_was_added', async () => {
  const { db } = await setup();
  const r = (await db.query(`select c.relname, c.relrowsecurity a, c.relforcerowsecurity b from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'app' and c.relname = any($1) order by 1`, [NEW_TABLES])).rows;
  assert.equal(r.length, 3);
  for (const x of r) assert.ok(x.a && x.b, x.relname);
  const d = (await db.query(`select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and prosecdef order by 1`)).rows;
  assert.deepEqual(d.map((x) => x.proname), ['audit_event', 'audit_row', 'begin_request', 'create_embed_launch', 'my_group_ids', 'partner_report_assessment', 'partner_report_completion', 'partner_report_module_progress', 'partner_report_sync_health', 'redeem_embed_launch', 'redeem_invitation']);
  for (const role of ['app_limiter', 'app_monitor']) {
    const a = (await db.query(`select rolsuper, rolbypassrls, rolcanlogin from pg_roles where rolname = $1`, [role])).rows[0];
    assert.deepEqual([a.rolsuper, a.rolbypassrls, a.rolcanlogin], [false, false, false], role);
  }
});

test('request_and_identity_roles_cannot_touch_limits_jobs_or_snapshot', async () => {
  const { db, fx } = await setup();
  for (const role of ['app_request', 'app_identity']) {
    for (const sql of [
      'select * from app.rate_limits', 'select * from app.rate_counters', 'select * from app.job_runs',
      'update app.rate_counters set hits = 1', 'delete from app.rate_counters', `update app.rate_limits set max_hits = 999999`,
      `select app.take_rate_limit('member_request', '${fx.a.member}')`, 'select app.usage_snapshot()', 'select app.prune_rate_counters()',
    ]) {
      const err = await errorOf(() => run(db, role, sql));
      assert.match(err ?? '', /permission denied/, `${role}: ${sql}`);
    }
  }
});

test('each_new_function_can_be_executed_by_its_one_role_only', async () => {
  const { db } = await setup();
  const owners = { 'app.take_rate_limit(text,text,timestamptz)': 'app_limiter', 'app.prune_rate_counters()': 'app_retention', 'app.usage_snapshot()': 'app_monitor' };
  for (const [fn, owner] of Object.entries(owners)) {
    for (const role of ['app_request', 'app_identity', 'app_definer', 'app_limiter', 'app_retention', 'app_monitor']) {
      const can = (await db.query('select has_function_privilege($1, $2, $3) c', [role, fn, 'execute'])).rows[0].c;
      assert.equal(can, role === owner, `${role} ${fn}`);
    }
  }
});

test('limiter_and_monitor_cannot_read_learning_data_or_each_others_things', async () => {
  const { db } = await setup();
  for (const [role, sql] of [
    ['app_limiter', 'select * from app.events'], ['app_limiter', 'select * from app.users'], ['app_limiter', 'select * from app.job_runs'],
    ['app_limiter', 'delete from app.rate_counters'], ['app_limiter', 'update app.rate_limits set max_hits = 999999'],
    ['app_monitor', 'select membership_id from app.events'], ['app_monitor', 'select * from app.users'],
    ['app_monitor', 'delete from app.job_runs'], ['app_monitor', `update app.job_runs set ok = true`],
    ['app_monitor', `update app.rate_counters set refused = 0`], ['app_monitor', 'select app.prune_rate_counters()'],
  ]) assert.match(await errorOf(() => run(db, role, sql)) ?? '', /permission denied/, `${role}: ${sql}`);
});

test('rate_limit_allows_the_limit_then_refuses_with_retry_after', async () => {
  const { db, fx } = await setup();
  await setLimit(db, 'member_request', 3, 60);
  for (const left of [2, 1, 0]) assert.deepEqual(await takeAt(db, 'member_request', fx.a.member, T), { allowed: true, remaining: left, retry_after_seconds: 0 });
  assert.deepEqual(await takeAt(db, 'member_request', fx.a.member, T), { allowed: false, remaining: 0, retry_after_seconds: 50 });
  assert.equal((await takeAt(db, 'member_request', fx.a.member, '2026-01-10T10:00:59.900Z')).retry_after_seconds, 1);
  assert.equal((await takeAt(db, 'member_request', fx.a.member, '2026-01-10T10:01:00Z')).allowed, true, 'new window');
  const c = (await db.query(`select hits, refused from app.rate_counters order by window_start`)).rows.map((x) => [Number(x.hits), Number(x.refused)]);
  assert.deepEqual(c, [[5, 2], [1, 0]]);
});

test('rate_limits_are_separate_per_key_and_per_name', async () => {
  const { db, fx } = await setup();
  await setLimit(db, 'member_request', 1, 60);
  await setLimit(db, 'member_sync', 1, 60);
  assert.equal((await takeAt(db, 'member_request', fx.a.member, T)).allowed, true);
  assert.equal((await takeAt(db, 'member_request', fx.a.member, T)).allowed, false);
  assert.equal((await takeAt(db, 'member_request', fx.b.member, T)).allowed, true);
  assert.equal((await takeAt(db, 'member_sync', fx.a.member, T)).allowed, true);
});

test('rate_limit_fails_closed_on_unknown_name_bad_key_or_future_time', async () => {
  const { db, fx } = await setup();
  const err = (name, key, offset) => errorOf(() => take(db, name, key, offset));
  assert.match(await err('nope', fx.a.member), /unknown_rate_limit/);
  assert.match(await err('member_request', ['someone', 'example.test-padding-to-length-36x'].join('@')), /invalid_rate_key/);
  assert.match(await err('address_signin', '203.0.113.7'), /invalid_rate_key/);
  assert.match(await err('address_signin', fx.a.member), /invalid_rate_key/);
  assert.match(await err('member_request', 'a'.repeat(64)), /invalid_rate_key/);
  assert.match(await err('member_request', null), /invalid_rate_key/);
  assert.match(await err('member_request', fx.a.member, 3600), /invalid_time/);
  assert.equal(Number((await db.query('select count(*) c from app.rate_counters')).rows[0].c), 0);
});

test('default_limits_are_the_recorded_starting_values', async () => {
  const { db } = await setup();
  const r = (await db.query(`select name, key_kind, max_hits, window_seconds from app.rate_limits order by name`)).rows.map(Object.values);
  assert.deepEqual(r, [['address_invite', 'address_hash', 100, 900], ['address_signin', 'address_hash', 100, 900], ['identity_invite', 'address_hash', 10, 900], ['member_request', 'id', 120, 60], ['member_sync', 'id', 30, 60], ['tenant_export', 'id', 5, 3600], ['tenant_request', 'id', 3000, 60], ['user_request', 'id', 240, 60]]);
});

test('rate_limit_returns_429_with_retry_after (AV-1)', async () => {
  const { db, fx } = await setup();
  await setLimit(db, 'member_request', 1, 86400);
  const checks = [{ name: 'member_request', key: fx.a.member }, { name: 'tenant_request', key: fx.a.tenant }];
  assert.deepEqual(await checkLimits(dbTake(db), checks), { allowed: true });
  const refused = await checkLimits(dbTake(db), checks);
  assert.equal(refused.allowed, false);
  const res = tooManyRequests(refused);
  assert.equal(res.status, 429);
  assert.equal(res.headers['Retry-After'], String(refused.retryAfterSeconds));
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.ok(refused.retryAfterSeconds >= 1 && refused.retryAfterSeconds <= 86400);
  assert.deepEqual(res.body, { error: 'rate_limited', retry_after_seconds: refused.retryAfterSeconds });
  // The refused request did not use the tenant's allowance.
  const tenantHits = (await db.query(`select hits from app.rate_counters where name = 'tenant_request'`)).rows;
  assert.deepEqual(tenantHits.map((x) => Number(x.hits)), [1]);
});

test('check_limits_fails_closed', async () => {
  await assert.rejects(checkLimits(async () => ({ allowed: true }), []), /no_limits_given/);
  await assert.rejects(checkLimits(async () => { throw new Error('db down'); }, [{ name: 'x', key: 'y' }]), /db down/);
  for (const bad of [undefined, {}, { allowed: 'yes' }]) {
    assert.deepEqual(await checkLimits(async () => bad, [{ name: 'x', key: 'y' }]), { allowed: false, limit: 'x', retryAfterSeconds: 60 });
  }
});

test('counted_request_stays_counted_when_the_request_itself_fails', async () => {
  const { db, fx } = await setup();
  await checkLimits(dbTake(db), [{ name: 'member_request', key: fx.a.member }]);
  await errorOf(() => asMember(db, fx.a.user, fx.a.tenant, async () => { throw new Error('boom'); }));
  assert.equal(Number((await db.query('select sum(hits) n from app.rate_counters')).rows[0].n), 1);
});

test('address_key_is_keyed_stable_and_never_the_raw_address', async () => {
  const k = addressKey(' 2001:DB8::1 ', hmacKey);
  assert.match(k, /^[0-9a-f]{64}$/);
  assert.equal(k, addressKey('2001:db8::1', hmacKey));
  assert.equal(k, addressKey('2001:db8:0:0:ffff::2', hmacKey), 'same /64');
  assert.notEqual(k, addressKey('2001:db8:0:1::1', hmacKey));
  assert.notEqual(addressKey('203.0.113.7', hmacKey), addressKey('203.0.113.8', hmacKey));
  assert.equal(addressKey('203.0.113.7', hmacKey), addressKey('::ffff:203.0.113.7', hmacKey));
  assert.equal(clientNetwork('::ffff:203.0.113.7'), '203.0.113.7');
  assert.equal(clientNetwork('fe80::1%eth0'), 'fe80:0:0:0::/64');
  assert.equal(clientNetwork('::1'), '0:0:0:0::/64');
  assert.throws(() => addressKey('not-an-address', hmacKey), /invalid_address/);
  assert.notEqual(k, addressKey('2001:db8::1', randomBytes(32).toString('hex')));
  assert.throws(() => addressKey('', hmacKey), /invalid_address/);
  assert.throws(() => addressKey('203.0.113.7', 'short'), /weak_secret/);
  assert.throws(() => addressKey('203.0.113.7'), /weak_secret/);
  const { db } = await setup();
  assert.equal((await take(db, 'address_signin', k)).allowed, true);
});

test('prune_removes_only_windows_older_than_two_days', async () => {
  const { db, fx } = await setup();
  for (const hours of [0, 30, 47, 49, 500]) {
    await db.query(`insert into app.rate_counters (name, key, window_start) values ('member_request', $1, now() - make_interval(hours => $2))`, [fx.a.member, hours]);
  }
  assert.equal((await run(db, 'app_retention', 'select app.prune_rate_counters() n'))[0].n, 2);
  // Even a direct delete by the retention role cannot reach recent windows.
  await run(db, 'app_retention', 'delete from app.rate_counters');
  const left = (await db.query(`select count(*) c from app.rate_counters where window_start > now() - interval '1 day'`)).rows[0].c;
  assert.equal(Number(left), 1);
});

test('usage_snapshot_totals_events_refusals_and_job_times_without_learner_ids', async () => {
  const { db, fx } = await setup();
  const add = (f, n, hoursAgo) => db.query(`insert into app.events (tenant_id, event_id, membership_id, device_id, device_sequence, event_type, course_id, occurred_at, received_at, schema_version)
    values ($1, $2, $3, 'd', $4, 'session_started', 'c', now(), now() - make_interval(hours => $5), 1)`, [f.tenant, uuid(n), f.member, n, hoursAgo]);
  await add(fx.a, 1, 1); await add(fx.b, 2, 2); await add(fx.b, 3, 3); await add(fx.a, 4, 30);
  await db.query(`insert into app.rate_counters (name, key, window_start, hits, refused) values
    ('member_request', $1, now() - interval '1 hour', 130, 10), ('member_request', $2, now() - interval '2 hours', 121, 1),
    ('member_sync', $1, now() - interval '1 hour', 5, 0), ('tenant_request', $1, now() - interval '30 hours', 9999, 500)`, [fx.a.member, fx.b.member]);
  for (const [job, hoursAgo, ok] of [['backup', 50, true], ['backup', 25, true], ['backup', 1, false], ['retention_purge', 3, true]]) {
    await run(db, 'app_monitor', `insert into app.job_runs (job, finished_at, ok) values ($1, now() - make_interval(hours => $2), $3)`, [job, hoursAgo, ok]);
  }
  const s = await snapshot(db);
  assert.equal(s.events_total, 4);
  assert.equal(s.events_24h, 3);
  assert.deepEqual(s.top_tenants_24h, [{ tenant_id: fx.b.tenant, events: 2 }, { tenant_id: fx.a.tenant, events: 1 }]);
  assert.deepEqual(s.refused_24h, { member_request: 11 });
  const age = (v) => Math.round((Date.parse(s.taken_at) - Date.parse(v)) / 3600000);
  assert.equal(age(s.last_backup_ok_at), 25, 'a failed backup does not count');
  assert.equal(s.last_restore_drill_ok_at, null);
  assert.equal(age(s.last_retention_purge_ok_at), 3);
  assert.deepEqual(s.failed_jobs, ['backup'], 'the latest backup failed');
  assert.ok(s.db_bytes > 0);
  const text = JSON.stringify(s);
  for (const id of [fx.a.member, fx.b.member, fx.a.user, fx.b.user]) assert.ok(!text.includes(id));
});

const NOW = Date.parse('2026-06-15T12:00:00Z');
const ago = (hours) => new Date(NOW - hours * 3600000).toISOString();
const good = (over = {}) => ({ taken_at: ago(0), db_bytes: 1000, events_total: 1, events_24h: 1, refused_24h: {}, failed_jobs: [], last_backup_ok_at: ago(2), last_restore_drill_ok_at: ago(24), ...over });
const codes = (s, th) => evaluateAlerts(s, th, NOW).map((a) => `${a.code}:${a.severity}`);

test('a_healthy_snapshot_raises_no_alert', () => {
  assert.deepEqual(codes(good()), []);
});

test('db_size_alert_fires_at_70_percent (AV-4)', () => {
  const at = (pct) => good({ db_bytes: Math.ceil((DEFAULT_THRESHOLDS.dbLimitBytes * pct) / 100) });
  assert.deepEqual(codes(at(69.9)), []);
  assert.deepEqual(codes(at(70)), ['db_size:warning']);
  assert.deepEqual(codes(at(89.9)), ['db_size:warning']);
  assert.deepEqual(codes(at(90)), ['db_size:high']);
});

test('backup_job_failure_alerts_owner (AV-4)', () => {
  assert.deepEqual(codes(good({ last_backup_ok_at: ago(26) })), []);
  assert.deepEqual(codes(good({ last_backup_ok_at: ago(27) })), ['backup_stale:high']);
  assert.deepEqual(codes(good({ last_backup_ok_at: null })), ['backup_missing:high']);
  assert.deepEqual(codes(good({ last_backup_ok_at: 'garbage' })), ['backup_missing:high']);
});

test('restore_drill_and_refusal_alerts', () => {
  assert.deepEqual(codes(good({ last_restore_drill_ok_at: null })), ['restore_drill_missing:warning']);
  assert.deepEqual(codes(good({ last_restore_drill_ok_at: ago(24 * 90) })), []);
  assert.deepEqual(codes(good({ last_restore_drill_ok_at: ago(24 * 91) })), ['restore_drill_stale:warning']);
  assert.deepEqual(codes(good({ refused_24h: { a: 60, b: 39 } })), []);
  assert.deepEqual(codes(good({ refused_24h: { a: 60, b: 40 } })), ['requests_refused:warning']);
  assert.deepEqual(codes(good({ refused_24h: { a: 2 } }), { refusedPer24h: 2 }), ['requests_refused:warning']);
});

test('a_failed_latest_job_alerts_even_when_the_last_success_is_recent', async () => {
  assert.deepEqual(codes(good({ failed_jobs: ['restore_drill'] })), ['job_failed:restore_drill:high']);
  const { db } = await setup();
  const add = (ok, hoursAgo) => run(db, 'app_monitor', `insert into app.job_runs (job, finished_at, ok) values ('restore_drill', now() - make_interval(hours => $1), $2)`, [hoursAgo, ok]);
  await add(false, 5); await add(true, 4);
  assert.deepEqual((await snapshot(db)).failed_jobs, [], 'a later success clears it');
  await add(false, 1);
  assert.deepEqual((await snapshot(db)).failed_jobs, ['restore_drill']);
});

test('a_future_job_time_is_refused_and_not_believed', async () => {
  const { db } = await setup();
  const add = (interval) => errorOf(() => run(db, 'app_monitor', `insert into app.job_runs (job, finished_at, ok) values ('backup', now() + interval '${interval}', true)`));
  assert.match(await add('10 years') ?? '', /row-level security/);
  assert.equal(await add('1 minute'), null);
  assert.deepEqual(codes(good({ last_backup_ok_at: ago(-24) })), ['backup_missing:high']);
});

test('thresholds_that_are_not_numbers_cannot_switch_a_check_off', () => {
  const full = good({ db_bytes: DEFAULT_THRESHOLDS.dbLimitBytes });
  assert.deepEqual(codes(full, { dbLimitBytes: undefined }), ['db_size:high']);
  for (const th of [{ dbLimitBytes: null }, { dbAlertPercent: '70' }, { refusedPer24h: NaN }, { dbLimit: 5 }]) {
    assert.throws(() => evaluateAlerts(full, th, NOW), /invalid_threshold/, JSON.stringify(th));
  }
});

test('erasing_a_member_removes_that_members_counters_only', async () => {
  const { db, fx } = await setup();
  const other = (await db.query(`insert into app.users (auth_issuer, auth_subject) values ('https://idp.example.test', 's9') returning id`)).rows[0].id;
  const learner = (await db.query(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, 'learner') returning id`, [fx.a.tenant, other])).rows[0].id;
  for (const [n, k] of [['member_request', learner], ['member_sync', learner], ['member_request', fx.a.member], ['tenant_request', fx.a.tenant]]) await take(db, n, k);
  await run(db, 'app_retention', 'delete from app.rate_counters where key = $1', [fx.a.member]);
  await run(db, 'app_retention', 'select app.erase_member($1, $2)', [fx.a.tenant, learner]);
  const keys = (await db.query('select key from app.rate_counters order by key')).rows.map((r) => r.key);
  assert.deepEqual(keys, [fx.a.member, fx.a.tenant].sort());
});

test('monitor_cannot_read_counter_keys', async () => {
  const { db } = await setup();
  for (const sql of ['select key from app.rate_counters', 'select hits from app.rate_counters', 'select * from app.rate_counters']) {
    assert.match(await errorOf(() => run(db, 'app_monitor', sql)) ?? '', /permission denied/, sql);
  }
});

test('a_broken_snapshot_never_reads_as_healthy', () => {
  for (const s of [undefined, null, {}, good({ db_bytes: undefined }), good({ db_bytes: '1000' }), good({ refused_24h: undefined }), good({ failed_jobs: undefined })]) {
    assert.ok(codes(s).includes('snapshot_incomplete:high'), JSON.stringify(s));
  }
});

test('report_is_plain_text_with_sizes_and_alerts', async () => {
  const s = good({ db_bytes: 2 * 1048576, refused_24h: { member_sync: 3 } });
  const text = formatReport(s, evaluateAlerts(s, {}, NOW));
  assert.match(text, /Database size: 2\.0 MB/);
  assert.match(text, /member_sync=3/);
  assert.match(text, /Alerts: none/);
  assert.match(formatReport({}, evaluateAlerts({}, {}, NOW)), /Alerts:\n- \[high\]/);
  const { db } = await setup();
  const live = await snapshot(db);
  assert.deepEqual(evaluateAlerts(live).map((a) => a.code), ['backup_missing', 'restore_drill_missing']);
});

test('limits_rollback_removes_everything_it_added_and_can_be_applied_again', async () => {
  const { db, fx } = await setup();
  await take(db, 'member_request', fx.a.member);
  const applied = async () => (await db.query(`select count(*) c from app.schema_migrations where version = '0008_limits'`)).rows[0].c;
  assert.equal(Number(await applied()), 1);
  await db.exec(read('0008_limits.down.sql'));
  assert.equal(Number(await applied()), 0);
  assert.equal((await db.query(`select count(*) c from pg_trigger where tgname = 'memberships_forget_rate_counters'`)).rows[0].c, 0);
  const left = (await db.query(`select
    (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'app' and c.relname = any($1)) t,
    (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and proname in ('take_rate_limit','prune_rate_counters','usage_snapshot')) f,
    (select count(*) from pg_policies where schemaname = 'app' and policyname = 'events_monitor_read') p,
    has_column_privilege('app_monitor', 'app.events', 'tenant_id', 'select') c,
    has_schema_privilege('app_limiter', 'app', 'usage') u`, [NEW_TABLES])).rows[0];
  assert.deepEqual([Number(left.t), Number(left.f), Number(left.p), left.c, left.u], [0, 0, 0, false, false]);
  await db.exec(read('0008_limits.up.sql'));
  assert.equal((await take(db, 'member_request', fx.a.member)).allowed, true);
});
