// The adapter and the whole HTTP layer on a real Postgres. Run through ../postgres-integration.sh.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, connect } from 'node:net';
import pg from 'pg';
import { openDatabase } from '../../server/pg.js';
import { createApiServer } from '../../server/app.js';
import { dbTake } from '../../limits/limits.js';
import { verifyJwt } from '../../auth/jwt.js';
import { makeKey, jwksOf, signJwt, ISS, AUD } from '../auth-helpers.js';
import { createServer as createHttp } from 'node:http';
import { start } from '../../server/start.js';

const host = process.env.OLIB_PG_HOST;
const as = (user) => ({ host, database: 'postgres', user });
const logins = () => ({ identity: as('olib_identity'), request: as('olib_request'), limiter: as('olib_limiter') });
const owner = new pg.Pool({ host, database: 'postgres', user: 'postgres' });
const key = makeKey('ES256');
const fx = {};
let db; let server; let base;

before(async () => {
  const one = async (sql, p) => (await owner.query(sql, p)).rows[0].id;
  fx.tenant = await one(`insert into app.tenants (slug, name) values ('tenant-a', 'A') returning id`);
  for (const [k, role] of [['admin', 'org_admin'], ['learner', 'learner']]) {
    const user = await one(`insert into app.users (auth_issuer, auth_subject) values ($1, $2) returning id`, [ISS, 'sub-' + k]);
    fx[k] = await one(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, $3) returning id`, [fx.tenant, user, role]);
  }
  db = await openDatabase(logins());
  server = createApiServer({ db, verify: (x) => verifyJwt(x, { jwks: jwksOf(key), issuer: ISS, audience: AUD }), allowedIssuers: [ISS], addressSecret: randomBytes(32).toString('hex') });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}/v1/tenants/${fx.tenant}`;
});
after(async () => { server.closeAllConnections(); server.close(); await db.close(); await owner.end(); });

const call = async (who, path, events) => {
  const now = Math.floor(Date.now() / 1000);
  const jwt = signJwt(key, { iss: ISS, aud: AUD, sub: 'sub-' + who, iat: now - 10, exp: now + 600 });
  const res = await fetch(base + path, {
    method: events ? 'POST' : 'GET', body: events && JSON.stringify({ events }),
    headers: { authorization: ['Bearer', jwt].join(' '), 'content-type': 'application/json' },
  });
  return { status: res.status, text: await res.text() };
};
const event = (n) => ({ event_id: randomUUID(), device_id: 'dev', device_sequence: n, event_type: 'lesson_completed', course_id: 'course-1', item_id: 'l1', occurred_at: new Date().toISOString(), schema_version: 1 });
const count = async (sql) => Number((await owner.query(`select count(*) as n from ${sql}`)).rows[0].n);

test('the_same_batch_sent_at_once_is_stored_once', async () => {
  const batch = [event(1), event(2), event(3)];
  const replies = await Promise.all(Array.from({ length: 5 }, () => call('learner', '/events/batches', batch)));
  assert.deepEqual(replies.map((r) => r.status), [200, 200, 200, 200, 200]);
  assert.equal(replies.reduce((n, r) => n + JSON.parse(r.text).accepted, 0), 3);
  assert.equal(await count('app.events'), 3);
});

test('an_export_comes_through_a_real_cursor_and_is_audited', async () => {
  const r = await call('admin', '/export');
  assert.equal(r.status, 200);
  const lines = r.text.trimEnd().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.at(-1).records, lines.length - 2);
  assert.equal(await count(`app.audit_log where action = 'export.requested'`), 1);
});

test('a_rate_limit_counts_exactly_under_concurrency', async () => {
  await owner.query(`update app.rate_limits set max_hits = 5, window_seconds = 86400 where name = 'member_request'`);
  const take = dbTake(db.limiter);
  const results = await Promise.all(Array.from({ length: 20 }, () => take('member_request', fx.admin)));
  assert.equal(results.filter((x) => x.allowed).length, 5);
});

test('nothing_of_a_request_stays_on_a_pooled_connection', async () => {
  const single = await openDatabase(logins(), { max: 1 });
  try {
    const user = (await owner.query(`select user_id from app.memberships where id = $1`, [fx.learner])).rows[0].user_id;
    await single.request.transaction(async (tx) => {
      await tx.exec('set local role app_request');
      await tx.query('select app.begin_request($1, $2)', [user, fx.tenant]);
    });
    await single.request.transaction(async (tx) => {
      assert.equal((await tx.query('select current_user as u')).rows[0].u, 'olib_request');
      await tx.exec('set local role app_request');
      assert.equal((await tx.query('select count(*)::int as n from app.memberships')).rows[0].n, 0);
    });
  } finally { await single.close(); }
});

test('a_swallowed_statement_error_is_not_reported_as_saved', async () => {
  await assert.rejects(db.request.transaction(async (tx) => { await tx.query('select 1/0').catch(() => {}); return 'ok'; }), /not_committed/);
});

test('a_slow_statement_and_a_dropped_connection_end_cleanly', async () => {
  const quick = await openDatabase(logins(), { max: 1, statementTimeoutMs: 200 });
  try {
    await assert.rejects(quick.request.transaction((tx) => tx.query('select pg_sleep(5)')), { code: '57014' });
    await assert.rejects(quick.request.transaction(async (tx) => {
      const pid = (await tx.query('select pg_backend_pid() as p')).rows[0].p;
      await owner.query('select pg_terminate_backend($1)', [pid]);
      await new Promise((r) => setTimeout(r, 200));
      return tx.query('select 1');
    }), { code: 'db_unavailable' });
    assert.equal(await quick.request.transaction(async (tx) => (await tx.query('select 1 as n')).rows[0].n), 1); // the pool recovers
  } finally { await quick.close(); }
});

test('a_powerful_or_wrong_login_is_refused_at_start', async () => {
  const slots = ['identity', 'request', 'limiter'];
  // Every one of the three logins is checked: put the login under test in each place in turn.
  const open = (slot, user) => openDatabase({ ...logins(), [slot]: as(user) });
  for (const slot of slots) {
    await assert.rejects(open(slot, 'postgres'), /unsafe_database_login/, slot);
    // Another slot's login has a role that does not belong here.
    for (const other of slots.filter((x) => x !== slot)) {
      await assert.rejects(open(slot, `olib_${other}`), /unsafe_database_login/, `${other} as ${slot}`);
    }
  }
  const make = async (name, attributes, ...then) => {
    await owner.query(`create role ${name} login ${attributes}`);
    for (const sql of then) await owner.query(sql);
    return open('request', name);
  };
  const member = (name) => `grant app_request to ${name}`;
  await owner.query('create role olib_table_owner nologin; create table public.owned (n int); alter table public.owned owner to olib_table_owner');
  const unsafe = {
    olib_inherits: ['inherit', member('olib_inherits')],
    olib_bypass: ['noinherit bypassrls', member('olib_bypass')],
    olib_createrole: ['noinherit createrole', member('olib_createrole')],
    olib_createdb: ['noinherit createdb', member('olib_createdb')],
    olib_replica: ['noinherit replication', member('olib_replica')],
    olib_both: ['noinherit', 'grant app_identity, app_request to olib_both'],
    olib_limit_too: ['noinherit', 'grant app_request, app_limiter to olib_limit_too'],
    olib_reader: ['noinherit', member('olib_reader'), 'grant pg_read_all_data to olib_reader'],
    olib_program: ['noinherit', member('olib_program'), 'grant pg_execute_server_program to olib_program'],
    olib_monitor: ['noinherit', member('olib_monitor'), 'grant app_monitor to olib_monitor'],
    olib_owner_member: ['noinherit', member('olib_owner_member'), 'grant olib_table_owner to olib_owner_member'],
    olib_admin: ['noinherit', 'grant app_request to olib_admin with admin option'],
    olib_owns: ['noinherit', member('olib_owns'), 'create table public.mine (n int)', 'alter table public.mine owner to olib_owns'],
    olib_granted: ['noinherit', member('olib_granted'), 'grant select on app.tenants to olib_granted'],
    olib_creates: ['noinherit', member('olib_creates'), 'grant create on database postgres to olib_creates'],
    olib_switched: ['noinherit', member('olib_switched'), 'alter role olib_switched set role app_request'],
  };
  for (const [name, [attributes, ...then]] of Object.entries(unsafe)) {
    await assert.rejects(make(name, attributes, ...then), /unsafe_database_login/, name);
  }
  await assert.rejects(make('olib_none', 'noinherit'), /login_missing_role/);
  await assert.rejects(make('olib_no_set', 'noinherit', 'grant app_request to olib_no_set with set false'), /login_missing_role/);
  // A grant to connect, as hosted providers make, is not a reason to refuse.
  await (await make('olib_ok', 'noinherit', member('olib_ok'), 'grant connect on database postgres to olib_ok')).close();
});

test('no_login_can_act_as_another_role', async () => {
  for (const [slot, role] of [['identity', 'app_request'], ['request', 'app_identity'], ['limiter', 'app_request']]) {
    await assert.rejects(db[slot].transaction((tx) => tx.exec(`set local role ${role}`)), { code: '42501' }, `${slot} -> ${role}`);
  }
});

// A stand-in for a network that stops carrying data without closing anything.
test('a_silent_network_stall_ends_in_an_error', async () => {
  let stalled = false;
  const sockets = [];
  const port = Number((await owner.query('show port')).rows[0].port);
  const proxy = createServer((near) => {
    const far = connect(`${host}/.s.PGSQL.${port}`);
    sockets.push(near, far);
    near.on('data', (d) => { if (!stalled) far.write(d); });
    far.on('data', (d) => { if (!stalled) near.write(d); });
    for (const s of [near, far]) s.on('error', () => {});
  });
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  const through = await openDatabase(Object.fromEntries(Object.entries(logins()).map(([k, v]) => [k, { ...v, host: '127.0.0.1', port: proxy.address().port }])), { max: 1, statementTimeoutMs: 300, networkGraceMs: 300 });
  try {
    await assert.rejects(through.request.transaction(async (tx) => { stalled = true; return tx.query('select 1'); }), { code: 'db_unavailable' });
    stalled = false;
    assert.equal(await through.request.transaction(async (tx) => (await tx.query('select 1 as n')).rows[0].n), 1);
  } finally {
    await through.close();
    for (const s of sockets) s.destroy();
    proxy.close();
  }
});

test('the_start_script_serves_a_real_sync_with_downloaded_keys_and_the_three_logins', async () => {
  const provider = createHttp((req, res) => res.end(JSON.stringify(jwksOf(key))));
  const port = Number((await owner.query('show port')).rows[0].port);
  const sockets = [];
  const proxy = createServer((near) => {
    const far = connect(`${host}/.s.PGSQL.${port}`);
    sockets.push(near, far);
    near.pipe(far).pipe(near);
    for (const s of [near, far]) s.on('error', () => {});
  });
  await new Promise((r) => provider.listen(0, '127.0.0.1', r));
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  // The cluster trusts local connections: the password only has to satisfy the settings check.
  const url = (user) => ['postgres', '://', user, ':', randomBytes(16).toString('hex'), '@127.0.0.1:', proxy.address().port, '/postgres'].join('');
  const env = {
    OLIB_ENV: 'local', OLIB_CONFIG_VERSION: '1', OLIB_AUTH_ISSUER_URL: ISS, OLIB_AUTH_AUDIENCE: AUD,
    OLIB_AUTH_JWKS_URL: `http://127.0.0.1:${provider.address().port}/keys`, OLIB_SECRET_ADDRESS_KEY: randomBytes(32).toString('hex'),
    OLIB_SECRET_DB_IDENTITY_URL: url('olib_identity'), OLIB_SECRET_DB_REQUEST_URL: url('olib_request'), OLIB_SECRET_DB_LIMITER_URL: url('olib_limiter'),
  };
  await owner.query(`update app.rate_limits set max_hits = 1000, window_seconds = 60 where name = 'member_request'`);
  const app = await start({ env, port: 0 });
  try {
    const now = Math.floor(Date.now() / 1000);
    const jwt = signJwt(key, { iss: ISS, aud: AUD, sub: 'sub-learner', iat: now - 10, exp: now + 600 });
    const res = await fetch(`http://127.0.0.1:${app.server.address().port}/v1/tenants/${fx.tenant}/events/batches`, {
      method: 'POST', body: JSON.stringify({ events: [event(10)] }),
      headers: { authorization: ['Bearer', jwt].join(' '), 'content-type': 'application/json' },
    });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).accepted, 1);
  } finally {
    await app.close();
    for (const s of sockets) s.destroy();
    proxy.close();
    provider.closeAllConnections();
    provider.close();
  }
});
