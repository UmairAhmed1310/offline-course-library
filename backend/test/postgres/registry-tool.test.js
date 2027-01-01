// The registry command run as a real process, with its own login, against a real Postgres.
// Run through ../postgres-integration.sh. Synthetic data and a throwaway key only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { signRelease } from '../../packages/sign.js';

const host = process.env.OLIB_PG_HOST;
const owner = new pg.Pool({ host, database: 'postgres', user: 'postgres' });
const folder = mkdtempSync(join(tmpdir(), 'olib-registry-pg-'));
after(async () => { rmSync(folder, { recursive: true, force: true }); await owner.end(); });
const tool = fileURLToPath(new URL('../../ops/registry.js', import.meta.url));
const command = (user, args) => new Promise((resolve) => {
  execFile(process.execPath, [tool, ...args], { env: { PATH: process.env.PATH, PGHOST: host, PGDATABASE: 'postgres', PGUSER: user } },
    (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
});

test('the_registry_publishes_and_grants_with_its_own_login_only', async () => {
  await owner.query(readFileSync(new URL('../../ops/publisher-role.sql', import.meta.url), 'utf8'));
  const tenant = (await owner.query(`insert into app.tenants (slug, name) values ('registry-pg', 'registry-pg') returning id`)).rows[0].id;
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const manifest = Buffer.from(JSON.stringify({ course_id: 'registry-course', course_version: '1.0' }));
  const envelope = signRelease({ course_id: 'registry-course', course_version: '1.0', sequence: 1, min_runtime: 1, issued_at: '2026-01-02T03:04:05Z' }, manifest, privateKey, 'pg-test');
  const files = ['release.json', 'manifest.json', 'keyring.json'].map((x) => join(folder, x));
  writeFileSync(files[0], JSON.stringify(envelope));
  writeFileSync(files[1], manifest);
  writeFileSync(files[2], JSON.stringify({ keys: [{ key_id: 'pg-test', status: 'active', public_jwk: publicKey.export({ format: 'jwk' }) }] }));

  for (const login of ['postgres', 'olib_request']) {
    const refused = await command(login, ['grant', tenant, 'registry-course']);
    assert.equal(refused.code, 2, login + refused.stderr);
    assert.match(refused.stderr, /cannot start/);
  }
  const published = await command('olib_ops_publisher', ['publish', ...files]);
  assert.equal(published.code, 0, published.stdout + published.stderr);
  assert.match(published.stdout, /^published: registry-course 1\.0 sequence 1 current sha256:/);
  assert.match((await command('olib_ops_publisher', ['publish', ...files])).stdout, /^already published/);
  const granted = await command('olib_ops_publisher', ['grant', tenant, 'registry-course']);
  assert.deepEqual([granted.code, granted.stdout], [0, 'granted: registry-course\n'], granted.stderr);
  const stored = (await owner.query('select manifest from app.releases where course_id = $1', ['registry-course'])).rows[0].manifest;
  assert.ok(stored.equals(manifest));
});
