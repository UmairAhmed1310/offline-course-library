// The start script: settings, key set, database, listening. The database is a stand-in here; a real
// one is used in test/postgres/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StartError, clearOldExports, connectionFrom, readSettings, start } from '../server/start.js';
import { makeKey, jwksOf, signJwt } from './auth-helpers.js';

const secret = () => randomBytes(24).toString('hex');
const dbUrl = (user, pw, rest = '@localhost:5432/olib') => ['postgres', '://', user, ':', pw].join('') + rest;
const env = (over = {}) => ({
  OLIB_ENV: 'local', OLIB_CONFIG_VERSION: '1',
  OLIB_AUTH_ISSUER_URL: 'https://idp.example.test/auth/v1', OLIB_AUTH_JWKS_URL: 'https://idp.example.test/auth/v1/keys', OLIB_AUTH_AUDIENCE: 'olib-api',
  OLIB_SECRET_DB_IDENTITY_URL: dbUrl('olib_identity', secret()), OLIB_SECRET_DB_REQUEST_URL: dbUrl('olib_request', secret()), OLIB_SECRET_DB_LIMITER_URL: dbUrl('olib_limiter', secret()),
  OLIB_SECRET_ADDRESS_KEY: secret(), PATH: '/usr/bin', ...over,
});
const problems = (fn) => { try { fn(); } catch (e) { assert.ok(e instanceof StartError); return e.problems; } return []; };
const key = makeKey('ES256');
const goodFetch = async () => new Response(JSON.stringify(jwksOf(key)));
const stubDb = () => {
  const seen = { closed: 0 };
  const tx = { exec: async () => {}, query: async () => ({ rows: [] }) };
  const one = { transaction: async (fn) => fn(tx) };
  seen.connect = async (connections) => { seen.connections = connections; return { identity: one, request: one, limiter: one, close: async () => { seen.closed += 1; } }; };
  return seen;
};

test('each_role_gets_its_own_connection', () => {
  const s = readSettings(env());
  assert.deepEqual(Object.values(s.connections).map((c) => c.user), ['olib_identity', 'olib_request', 'olib_limiter']);
  assert.deepEqual([s.host, s.port, s.issuer], ['127.0.0.1', 8787, 'https://idp.example.test/auth/v1']);
  assert.equal(s.connections.identity.ssl, undefined);
});

test('every_required_setting_is_named_when_missing', () => {
  for (const name of ['OLIB_AUTH_ISSUER_URL', 'OLIB_AUTH_JWKS_URL', 'OLIB_AUTH_AUDIENCE', 'OLIB_SECRET_DB_IDENTITY_URL', 'OLIB_SECRET_DB_REQUEST_URL', 'OLIB_SECRET_DB_LIMITER_URL', 'OLIB_SECRET_ADDRESS_KEY']) {
    const e = env(); delete e[name];
    assert.ok(problems(() => readSettings(e)).includes(`${name}: missing`), name);
  }
});

test('the_owner_connection_and_signing_keys_are_refused', () => {
  assert.deepEqual(problems(() => readSettings(env({ OLIB_SECRET_DATABASE_URL: dbUrl('postgres', secret()) }))), ['OLIB_SECRET_DATABASE_URL: not_for_the_server']);
  assert.ok(problems(() => readSettings(env({ OLIB_PACKAGE_SIGNING_KEY: 'x' }))).includes('OLIB_PACKAGE_SIGNING_KEY: forbidden_variable'));
});

test('production_needs_https_and_a_remote_database_with_tls', () => {
  const pw = secret();
  const remote = dbUrl('olib_request', pw, '@db.example.test/olib?sslmode=require');
  const e = env({ OLIB_ENV: 'production', OLIB_SECRET_DB_IDENTITY_URL: remote, OLIB_SECRET_DB_REQUEST_URL: remote, OLIB_SECRET_DB_LIMITER_URL: remote, OLIB_API_ALLOWED_ORIGINS: 'https://app.example.test' });
  assert.equal(readSettings(e).connections.request.ssl, true);
  assert.ok(problems(() => readSettings({ ...e, OLIB_AUTH_JWKS_URL: 'http://localhost/keys' })).length);
  const plain = problems(() => readSettings({ ...e, OLIB_SECRET_DB_REQUEST_URL: dbUrl('olib_request', pw, '@db.example.test/olib') }));
  assert.ok(plain.length);
  assert.ok(!JSON.stringify(plain).includes(pw));
});

test('the_key_set_address_is_used_as_written', () => {
  const url = 'https://idp.example.test/keys/';
  assert.equal(readSettings(env({ OLIB_AUTH_JWKS_URL: url })).jwksUrl, url);
});

test('a_database_url_cannot_switch_checks_off', () => {
  const at = (rest) => connectionFrom(dbUrl('u', 'p%40ss', rest), 'NAME', 'CA');
  assert.deepEqual(at('@db.example.test:6000/olib%201?sslmode=verify-full'), { host: 'db.example.test', port: 6000, database: 'olib 1', user: 'u', password: 'p@ss', ssl: { ca: 'CA' } });
  assert.equal(at('@[::1]/olib').host, '::1');
  assert.equal(at('@localhost/olib?sslmode=disable').ssl, undefined);
  for (const rest of ['@h/db?sslmode=no-verify', '@h/db?sslmode=prefer', '@h/db?sslmode=require&host=evil', '@h/db?options=x', '@h/db#x']) assert.throws(() => at(rest), StartError, rest);
});

test('a_certificate_file_is_read_and_a_missing_one_stops_the_start', () => {
  const e = env({ OLIB_API_DB_CA_FILE: '/etc/olib/ca.pem', OLIB_SECRET_DB_IDENTITY_URL: dbUrl('a', secret(), '@localhost/olib?sslmode=require') });
  assert.deepEqual(readSettings(e, { readFile: () => 'PEM' }).connections.identity.ssl, { ca: 'PEM' });
  assert.deepEqual(problems(() => readSettings(e, { readFile: () => { throw new Error('no'); } })), ['OLIB_API_DB_CA_FILE: cannot read the file']);
});

test('it_listens_checks_tokens_with_the_downloaded_keys_and_closes_once', async () => {
  const db = stubDb();
  const lookups = [];
  const connect = async (connections) => {
    const made = await db.connect(connections);
    made.identity = { transaction: async (fn) => fn({ exec: async () => {}, query: async (sql, params) => { lookups.push(params); return { rows: [] }; } }) };
    return made;
  };
  const app = await start({ env: env(), connect, fetch: goodFetch, port: 0 });
  try {
    assert.equal(app.server.address().address, '127.0.0.1');
    const url = `http://127.0.0.1:${app.server.address().port}/v1/tenants/00000000-0000-4000-8000-000000000000/export`;
    const ask = async (signer) => {
      const now = Math.floor(Date.now() / 1000);
      const token = signJwt(signer, { iss: 'https://idp.example.test/auth/v1', aud: 'olib-api', sub: 's', iat: now - 5, exp: now + 600 });
      return (await fetch(url, { headers: { authorization: ['Bearer', token].join(' ') } })).status;
    };
    await ask(makeKey('ES256')); // signed by someone else: never reaches the user lookup
    assert.equal(lookups.length, 0);
    await ask(key); // a good token: looked up (the stand-in has no users, so it is still refused)
    assert.equal(lookups.length, 1);
  } finally {
    await Promise.all([app.close(), app.close()]);
  }
  assert.equal(db.closed, 1);
});

test('it_does_not_start_without_keys_and_does_not_open_the_database', async () => {
  const db = stubDb();
  await assert.rejects(start({ env: env(), connect: db.connect, fetch: async () => new Response('', { status: 500 }), port: 0 }), { name: 'StartError' });
  assert.equal(db.connections, undefined);
});

test('the_database_is_closed_if_listening_fails', async () => {
  const first = stubDb();
  const app = await start({ env: env(), connect: first.connect, fetch: goodFetch, port: 0 });
  const second = stubDb();
  try {
    await assert.rejects(start({ env: env(), connect: second.connect, fetch: goodFetch, port: app.server.address().port }), { code: 'EADDRINUSE' });
    assert.equal(second.closed, 1);
  } finally { await app.close(); }
});

test('the_command_fails_with_names_only', () => {
  const marker = 'ZZ' + secret();
  const run = spawnSync(process.execPath, [fileURLToPath(new URL('../server/start.js', import.meta.url))], {
    env: { PATH: process.env.PATH, OLIB_ENV: 'local', OLIB_CONFIG_VERSION: '1', OLIB_SECRET_DB_IDENTITY_URL: marker, OLIB_SECRET_ADDRESS_KEY: marker }, encoding: 'utf8', timeout: 20_000,
  });
  assert.equal(run.status, 1);
  assert.match(run.stdout, /start_failed.*OLIB_SECRET_DB_IDENTITY_URL/);
  assert.ok(!(run.stdout + run.stderr).includes(marker.slice(0, 16)));
});

test('only_old_export_folders_are_cleared', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'olib-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const old = new Date(Date.now() - 2 * 3_600_000);
  for (const name of ['olib-export-old', 'olib-export-new', 'other-old']) {
    await mkdir(join(dir, name));
    await writeFile(join(dir, name, 'export.jsonl'), 'x');
    if (name.endsWith('old')) await utimes(join(dir, name), old, old);
  }
  assert.equal(await clearOldExports(dir), 1);
  assert.deepEqual((await readdir(dir)).sort(), ['olib-export-new', 'other-old']);
});
