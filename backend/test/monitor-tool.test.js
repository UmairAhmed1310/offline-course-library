// The operator command for usage, alerts and job records (API-10). Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { run, connectionFromEnv, USAGE } from '../ops/monitor.js';

const dir = new URL('../db/migrations/', import.meta.url);

async function setup() {
  const db = new PGlite();
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.up.sql')).sort()) await db.exec(readFileSync(new URL(f, dir), 'utf8'));
  const lines = [];
  const call = async (...argv) => {
    lines.length = 0;
    const code = await run(argv, { db, out: (l) => lines.push(l) });
    return { code, text: lines.join('\n') };
  };
  const jobs = async () => (await db.query('select job, ok from app.job_runs order by id')).rows.map((r) => [r.job, r.ok]);
  return { db, call, jobs };
}

test('a_fresh_database_alerts_until_backup_and_restore_drill_are_recorded', async () => {
  const s = await setup();
  const first = await s.call('check');
  assert.equal(first.code, 1);
  assert.match(first.text, /No successful backup is recorded/);
  assert.match(first.text, /No successful restore drill is recorded/);
  for (const job of ['backup', 'restore_drill']) assert.deepEqual(await s.call('record', job, 'ok'), { code: 0, text: `recorded: ${job} ok` });
  const after = await s.call('check');
  assert.equal(after.code, 0, after.text);
  assert.match(after.text, /Alerts: none/);
});

test('a_failed_run_alerts_until_a_later_one_succeeds', async () => {
  const s = await setup();
  for (const job of ['backup', 'restore_drill']) await s.call('record', job, 'ok');
  await s.call('record', 'retention_purge', 'failed');
  const bad = await s.call('check');
  assert.deepEqual([bad.code, /latest retention_purge run failed/.test(bad.text)], [1, true]);
  await s.call('record', 'retention_purge', 'ok');
  assert.equal((await s.call('check')).code, 0);
  assert.deepEqual((await s.jobs()).slice(2), [['retention_purge', false], ['retention_purge', true]]);
});

test('the_size_limit_can_be_set', async () => {
  const s = await setup();
  for (const job of ['backup', 'restore_drill']) await s.call('record', job, 'ok');
  const small = await s.call('check', '--db-limit-mb', '1');
  assert.deepEqual([small.code, /of its size limit/.test(small.text)], [1, true]);
  assert.equal((await s.call('check', '--db-limit-mb', '100000')).code, 0);
});

test('anything_else_is_refused_and_records_nothing', async () => {
  const s = await setup();
  for (const argv of [[], ['drop'], ['record'], ['record', 'backup'], ['record', 'other', 'ok'], ['record', 'backup', 'yes'], ['record', 'backup', 'ok', 'x'],
    ['check', 'x'], ['check', '--db-limit-mb'], ['check', '--db-limit-mb', '0'], ['check', '--db-limit-mb', '1.5']]) {
    assert.deepEqual(await s.call(...argv), { code: 2, text: USAGE }, argv.join(' '));
  }
  assert.deepEqual(await s.jobs(), []);
});

test('a_database_error_exits_2_without_its_message', async () => {
  const lines = [];
  const db = { transaction: async () => { throw Object.assign(new Error('secret detail'), { code: '42501' }); } };
  for (const argv of [['check'], ['record', 'backup', 'ok']]) assert.equal(await run(argv, { db, out: (l) => lines.push(l) }), 2);
  assert.deepEqual(lines, ['failed: 42501', 'failed: 42501']);
});

test('the_connection_needs_tls_away_from_this_machine', () => {
  const base = { PGDATABASE: 'd', PGUSER: 'u' };
  assert.equal(connectionFromEnv({ ...base, PGHOST: 'db.example.test' }).ssl, true);
  assert.equal(connectionFromEnv({ ...base, PGHOST: '127.0.0.1' }).ssl, undefined);
  assert.throws(() => connectionFromEnv(base), /PGHOST/);
});
