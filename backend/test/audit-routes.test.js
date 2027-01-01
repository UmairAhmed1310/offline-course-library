// Audit log route (API-09). Synthetic data and throwaway keys only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { createApiServer } from '../server/app.js';
import { verifyJwt } from '../auth/jwt.js';
import { makeKey, jwksOf, signJwt, ISS, AUD } from './auth-helpers.js';

const dir = new URL('../db/migrations/', import.meta.url);
const read = (f) => readFileSync(new URL(f, dir), 'utf8');
const ups = readdirSync(dir).filter((f) => f.endsWith('.up.sql')).sort();
const key = makeKey('ES256');
const ORIGIN = 'https://app.example.test';
const bearer = (sub, over = {}) => {
  const now = Math.floor(Date.now() / 1000);
  return ['Bearer', signJwt(key, { iss: ISS, aud: AUD, sub, iat: now - 10, exp: now + 600, ...over })].join(' ');
};

async function database() {
  const db = new PGlite();
  for (const f of ups) await db.exec(read(f));
  return db;
}

async function setup(t) {
  const db = await database();
  const one = async (sql, p) => (await db.query(sql, p)).rows[0];
  const fx = { tenant: {}, member: {}, user: {}, group: {} };
  for (const k of ['a', 'b']) {
    fx.tenant[k] = (await one(`insert into app.tenants (slug, name) values ($1, $1) returning id`, ['tenant-' + k])).id;
    fx.group[k] = (await one(`insert into app.groups (tenant_id, kind, name) values ($1, 'class', 'Class') returning id`, [fx.tenant[k]])).id;
  }
  for (const [k, tenant, role] of [['owner', 'a', 'org_owner'], ['admin', 'a', 'org_admin'], ['teacher', 'a', 'instructor'], ['learner', 'a', 'learner'], ['other', 'b', 'org_admin']]) {
    fx.user[k] = (await one(`insert into app.users (auth_issuer, auth_subject) values ($1, $2) returning id`, [ISS, 'sub-' + k])).id;
    fx.member[k] = (await one(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, $3) returning id`, [fx.tenant[tenant], fx.user[k], role])).id;
  }
  const logs = [];
  const server = createApiServer({
    db: { identity: db, request: db, limiter: db },
    verify: (x) => verifyJwt(x, { jwks: jwksOf(key), issuer: ISS, audience: AUD }),
    allowedIssuers: [ISS], allowedOrigins: [ORIGIN], addressSecret: randomBytes(32).toString('hex'), log: (e) => logs.push(e),
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(async () => { server.closeAllConnections(); server.close(); await db.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { sub, claims, body, headers = {} } = {}) => {
    const res = await fetch(base + path, {
      method,
      body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body),
      headers: { ...(sub ? { authorization: bearer(sub, claims) } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, json: text ? JSON.parse(text) : null };
  };
  const url = (path, tenant = 'a') => `/v1/tenants/${fx.tenant[tenant]}${path}`;
  const get = (who, path, tenant) => call('GET', url(path, tenant), { sub: 'sub-' + who });
  const post = (who, path, body, tenant) => call('POST', url(path, tenant), { sub: 'sub-' + who, body });
  const row = (who) => one('select role, status from app.memberships where id = $1', [fx.member[who]]);
  const set = (who, body, target) => post(who, `/members/${fx.member[target]}`, body);
  return { db, fx, call, url, get, post, set, row, one };
}

const status = (r) => [r.status, r.json?.error];
const count = async (s, tenant) => Number((await s.one('select count(*) n from app.audit_log where tenant_id = $1', [s.fx.tenant[tenant]])).n);

test('only_owners_and_admins_read_the_log_and_only_of_their_own_organisation', async (t) => {
  const s = await setup(t);
  for (const who of ['owner', 'admin']) assert.equal((await s.get(who, '/audit')).status, 200, who);
  for (const who of ['teacher', 'learner', 'other']) assert.deepEqual(status(await s.get(who, '/audit')), [403, 'forbidden'], who);
  assert.equal((await s.call('GET', s.url('/audit'))).status, 401);
  assert.deepEqual(status(await s.post('admin', '/audit', {})), [405, 'method_not_allowed']);
  const a = (await s.get('admin', '/audit')).json.entries;
  const b = (await s.get('other', '/audit', 'b')).json.entries;
  assert.equal(a.length, await count(s, 'a'));
  assert.equal(b.length, await count(s, 'b'));
  assert.ok(a.length > 0 && b.length > 0);
  assert.equal(a.filter((x) => b.some((y) => y.id === x.id)).length, 0);
});

test('a_role_change_shows_who_did_it_newest_first_and_holds_no_identity', async (t) => {
  const s = await setup(t);
  assert.equal((await s.set('owner', { role: 'instructor' }, 'learner')).status, 200);
  const { entries, next } = (await s.get('admin', '/audit')).json;
  assert.equal(next, null);
  const [last] = entries;
  assert.deepEqual(Object.keys(last).sort(), ['action', 'actor_membership_id', 'actor_role', 'detail', 'entity_id', 'entity_type', 'id', 'occurred_at']);
  assert.equal(typeof last.id, 'string');
  assert.deepEqual([last.action, last.actor_membership_id, last.actor_role, last.entity_id], ['membership.updated', s.fx.member.owner, 'org_owner', s.fx.member.learner]);
  assert.deepEqual([last.detail.old.role, last.detail.new.role], ['learner', 'instructor']);
  const times = entries.map((e) => Date.parse(e.occurred_at));
  assert.deepEqual(times, [...times].sort((x, y) => y - x));
  const text = JSON.stringify(entries);
  for (const secret of ['sub-', ISS, 'user_id', ...Object.values(s.fx.user)]) assert.ok(!text.includes(secret), secret);
  // The stored record is unchanged: only the answer leaves the user id out.
  assert.equal((await s.one(`select detail #>> '{new,user_id}' as u from app.audit_log where action = 'membership.created' and entity_id = $1`, [s.fx.member.learner])).u, s.fx.user.learner);
});

test('pages_of_500_cover_every_entry_once_even_when_times_are_equal', async (t) => {
  const s = await setup(t);
  // Three timestamps shared by many rows, inserted out of time order.
  await s.db.query(`insert into app.audit_log (tenant_id, occurred_at, actor_role, action, entity_type)
    select $1, timestamptz '2026-01-01' + (n % 3) * interval '1 day', 'system', 'test.event', 'test' from generate_series(1, 1200) n`, [s.fx.tenant.a]);
  const seen = [];
  let before = null;
  let pages = 0;
  do {
    const r = (await s.get('admin', '/audit' + (before ? `?before=${before}` : ''))).json;
    assert.ok(r.entries.length <= 500);
    seen.push(...r.entries);
    before = r.next;
    pages++;
  } while (before);
  assert.equal(pages, 3);
  assert.equal(seen.length, await count(s, 'a'));
  assert.equal(new Set(seen.map((e) => e.id)).size, seen.length);
  const want = (await s.db.query('select id::text as id from app.audit_log where tenant_id = $1 order by occurred_at desc, app.audit_log.id desc', [s.fx.tenant.a])).rows;
  assert.deepEqual(seen.map((e) => e.id), want.map((r) => r.id));
});

test('a_bad_cursor_is_refused_and_an_unknown_or_foreign_one_shows_nothing', async (t) => {
  const s = await setup(t);
  for (const v of ['', '0', '-1', 'abc', '1.5', '01', '9'.repeat(19)]) assert.deepEqual(status(await s.get('admin', '/audit?before=' + v)), [400, 'bad_request'], v);
  const foreign = (await s.one('select max(id)::text id from app.audit_log where tenant_id = $1', [s.fx.tenant.b])).id;
  for (const v of [foreign, '999999999']) {
    const r = await s.get('admin', '/audit?before=' + v);
    assert.deepEqual([r.status, r.json.entries, r.json.next], [200, [], null], v);
  }
});
