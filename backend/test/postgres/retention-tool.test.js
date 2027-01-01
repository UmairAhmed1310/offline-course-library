// The operator command run as a real process, with its own login, against a real Postgres.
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
const tool = fileURLToPath(new URL('../../ops/retention.js', import.meta.url));
const command = (user, args) => new Promise((resolve) => {
  execFile(process.execPath, [tool, ...args], { env: { PATH: process.env.PATH, PGHOST: host, PGDATABASE: 'postgres', PGUSER: user } },
    (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stderr, lines: stdout.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) }));
});

test('the_command_previews_and_erases_with_its_own_login_only', async () => {
  await owner.query(readFileSync(new URL('../../ops/login-role.sql', import.meta.url), 'utf8'));
  const one = async (sql, p) => (await owner.query(sql, p)).rows[0].id;
  const tenant = await one(`insert into app.tenants (slug, name) values ('tenant-erase', 'E') returning id`);
  const user = await one(`insert into app.users (auth_issuer, auth_subject) values ('https://issuer.example.test', 'erase-1') returning id`);
  const member = await one(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, 'learner') returning id`, [tenant, user]);
  const status = async () => (await owner.query('select status from app.memberships where id = $1', [member])).rows[0].status;
  const args = ['erase', '--tenant', tenant, '--member', member];

  for (const login of ['postgres', 'olib_request']) {
    const refused = await command(login, [...args, '--confirm']);
    assert.equal(refused.code, 2, login + refused.stderr);
    assert.match(refused.stderr, /cannot start/);
  }
  assert.equal(await status(), 'active');

  const preview = await command('olib_retention', args);
  assert.deepEqual([preview.code, preview.lines[0]?.mode, await status()], [0, 'preview_nothing_changed', 'active'], preview.stderr);
  const done = await command('olib_retention', [...args, '--confirm']);
  assert.deepEqual([done.code, done.lines[0]?.mode, await status()], [0, 'done', 'erased'], done.stderr);
  const purge = await command('olib_retention', ['purge']);
  assert.equal(purge.code, 0, purge.stderr);
});
