// The operator command for erasure and the retention purge (API-11). Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { freshDb, asMember, asAdmin } from './helpers.js';
import { run, connectionFromEnv } from '../ops/retention.js';

async function setup() {
  const x = await freshDb();
  const { db, u, m, g, t } = x;
  const tenant = t['tenant-a'];
  const batch = [1, 2, 3].map((n) => ({ event_id: randomUUID(), device_id: 'device-1', device_sequence: n, event_type: 'lesson_completed', course_id: 'course-one', item_id: `l${n}`, outcome: 'completed', occurred_at: new Date().toISOString(), schema_version: 1 }));
  await asMember(db, u.u2, tenant, (tx) => tx.query('select app.ingest_events($1)', [JSON.stringify({ events: batch })]));
  const lines = [];
  const call = async (argv, list) => {
    lines.length = 0;
    const code = await run(argv, { db, out: (l) => lines.push(l), readFile: () => { if (list === undefined) throw new Error('no file'); return list; } });
    return { code, lines: [...lines] };
  };
  const count = async (sql) => Number((await db.query(`select count(*) n from ${sql}`)).rows[0].n);
  const state = async () => [await count('app.events'), await count(`app.memberships where status = 'erased'`), await count(`app.audit_log where action in ('member.erased', 'retention.purged')`)];
  const erase = (member, ...more) => call(['erase', '--tenant', tenant, '--member', member, ...more]);
  return { ...x, tenant, call, erase, state, count, learner: m.a_learner, m, g };
}

test('a_preview_shows_the_real_counts_and_changes_nothing', async () => {
  const s = await setup();
  const r = await s.erase(s.learner);
  assert.equal(r.code, 0);
  assert.deepEqual(r.lines, [{ mode: 'preview_nothing_changed', tenant: s.tenant, member: s.learner, already_erased: false, events_deleted: 3, identity_scrubbed: true }]);
  assert.deepEqual(await s.state(), [3, 0, 0]);
});

test('confirm_erases_and_running_again_is_safe', async () => {
  const s = await setup();
  const r = await s.erase(s.learner.toUpperCase(), '--confirm');
  assert.deepEqual([r.code, r.lines[0].mode, r.lines[0].events_deleted], [0, 'done', 3]);
  assert.deepEqual(await s.state(), [0, 1, 1]);
  const again = await s.erase(s.learner, '--confirm');
  assert.deepEqual([again.code, again.lines[0].already_erased], [0, true]);
  assert.deepEqual(await s.state(), [0, 1, 1]);
});

test('the_last_owner_and_unknown_ids_are_refused_and_the_rest_of_a_list_still_runs', async () => {
  const s = await setup();
  await s.db.query(`update app.memberships set role = 'org_owner' where id = $1`, [s.m.a_admin]);
  const list = `# restored from 2027-01-01\n${s.tenant} ${s.m.a_admin}\n\n${s.tenant} ${randomUUID()}\n${s.tenant}\t${s.learner}\n`;
  const r = await s.call(['erase', '--file', 'x', '--confirm'], list);
  assert.equal(r.code, 1);
  assert.deepEqual(r.lines.map((l) => l.error ?? 'ok'), ['refused_last_owner', 'not_found', 'ok']);
  assert.deepEqual(await s.state(), [0, 1, 1]);
});

test('a_member_of_another_organisation_is_not_found', async () => {
  const s = await setup();
  const r = await s.call(['erase', '--tenant', s.t['tenant-b'], '--member', s.learner, '--confirm']);
  assert.deepEqual([r.code, r.lines[0].error], [1, 'not_found']);
  assert.deepEqual(await s.state(), [3, 0, 0]);
});

test('anything_not_understood_runs_nothing', async () => {
  const s = await setup();
  const good = `${s.tenant} ${s.learner}`;
  for (const [argv, list] of [
    [[]], [['erase']], [['erase', '--tenant', s.tenant]], [['erase', '--member', s.learner, '--confirm']],
    [['erase', '--tenant', s.tenant, '--member', 'x', '--confirm']], [['erase', '--tenant', s.tenant, '--member', s.learner, '--yes']],
    [['erase', '--tenant', s.tenant, '--member', s.learner, '--tenant', s.tenant, '--confirm']],
    [['erase', '--file', 'x', '--confirm']], [['erase', '--file', 'x', '--confirm'], '# nothing\n'],
    [['erase', '--file', 'x', '--confirm'], `${good}\nnot a line\n`], [['erase', '--file', 'x', '--confirm'], `${good} extra\n`],
    [['erase', '--file', 'x', '--tenant', s.tenant, '--confirm'], good], [['purge', '--tenant', s.tenant]], [['drop', '--confirm']],
  ]) {
    const r = await s.call(argv, list);
    assert.equal(r.code, 2, JSON.stringify(argv));
    assert.ok(r.lines[0].error, JSON.stringify(argv));
  }
  assert.deepEqual(await s.state(), [3, 0, 0]);
});

test('purge_previews_then_deletes_only_what_is_older_than_the_setting', async () => {
  const s = await setup();
  await asAdmin(s.db, 'a', (tx) => tx.query('insert into app.tenant_retention (tenant_id, retention_days) values ($1, 30)', [s.tenant]));
  await s.db.query(`update app.events set received_at = now() - interval '31 days' where item_id <> 'l3'`);
  const preview = await s.call(['purge']);
  assert.deepEqual(preview.lines, [{ mode: 'preview_nothing_changed', tenant: s.tenant, events_deleted: 2 }, { mode: 'preview_nothing_changed', total_events_deleted: 2, more_left: false }]);
  assert.deepEqual(await s.state(), [3, 0, 0]);
  const done = await s.call(['purge', '--confirm']);
  assert.deepEqual([done.code, done.lines.at(-1).total_events_deleted], [0, 2]);
  assert.deepEqual(await s.state(), [1, 0, 1]);
});

test('a_database_failure_is_reported_by_code_only', async () => {
  const lines = [];
  const db = { transaction: async () => { throw Object.assign(new Error('secret detail'), { code: '40P01' }); } };
  const id = randomUUID();
  assert.equal(await run(['erase', '--tenant', id, '--member', id, '--confirm'], { db, out: (l) => lines.push(l) }), 1);
  assert.equal(await run(['purge', '--confirm'], { db, out: (l) => lines.push(l) }), 1);
  assert.deepEqual(lines.map((l) => l.error), ['busy_run_again', 'busy_run_again']);
  assert.ok(!JSON.stringify(lines).includes('secret detail'));
});

test('the_connection_needs_tls_unless_it_is_local', () => {
  const env = { PGHOST: 'db.example.test', PGDATABASE: 'd', PGUSER: 'olib_retention' };
  assert.equal(connectionFromEnv(env).ssl, true);
  assert.equal(connectionFromEnv({ ...env, PGHOST: '/tmp/socket' }).ssl, undefined);
  assert.throws(() => connectionFromEnv({ PGDATABASE: 'd', PGUSER: 'u' }));
});

test('a_list_is_previewed_as_it_will_run', async () => {
  const s = await setup();
  await s.db.query(`update app.memberships set role = 'org_owner' where id in ($1, $2)`, [s.m.a_admin, s.learner]);
  const list = `${s.tenant} ${s.m.a_admin}\n${s.tenant} ${s.learner}\n${s.tenant} ${randomUUID()}\n${s.tenant} ${s.m.a_admin}\n`;
  const outcomes = (r) => r.lines.map((l) => l.error ?? [l.already_erased, l.identity_scrubbed ?? null]);
  const preview = await s.call(['erase', '--file', 'x'], list);
  assert.deepEqual([preview.code, preview.lines.map((l) => l.error ?? 'ok')], [1, ['ok', 'refused_last_owner', 'not_found', 'ok']]);
  assert.deepEqual(await s.state(), [3, 0, 0]);
  const done = await s.call(['erase', '--file', 'x', '--confirm'], list);
  assert.deepEqual(outcomes(done), outcomes(preview));
});
