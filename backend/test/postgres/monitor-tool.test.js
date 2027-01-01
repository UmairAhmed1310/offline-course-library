// The monitor command run as a real process, with its own login, against a real Postgres.
// Run through ../postgres-integration.sh.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const host = process.env.OLIB_PG_HOST;
const owner = new pg.Pool({ host, database: 'postgres', user: 'postgres' });
after(async () => { await owner.end(); });
const tool = fileURLToPath(new URL('../../ops/monitor.js', import.meta.url));
const command = (user, args) => new Promise((resolve) => {
  execFile(process.execPath, [tool, ...args], { env: { PATH: process.env.PATH, PGHOST: host, PGDATABASE: 'postgres', PGUSER: user } },
    (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
});

test('the_monitor_reads_and_records_with_its_own_login_only', async () => {
  await owner.query(readFileSync(new URL('../../ops/monitor-role.sql', import.meta.url), 'utf8'));
  for (const login of ['postgres', 'olib_request']) {
    const refused = await command(login, ['record', 'backup', 'ok']);
    assert.equal(refused.code, 2, login + refused.stderr);
    assert.match(refused.stderr, /cannot start/);
  }
  const recorded = await command('olib_ops_monitor', ['record', 'backup', 'ok']);
  assert.deepEqual([recorded.code, recorded.stdout], [0, 'recorded: backup ok\n'], recorded.stderr);
  const report = await command('olib_ops_monitor', ['check']);
  assert.ok(report.code === 0 || report.code === 1, report.stderr + report.stdout);
  assert.match(report.stdout, /Database size: \d/);
  assert.doesNotMatch(report.stdout, /No successful backup/);
});
