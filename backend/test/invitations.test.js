// Invitations (API-03): the database rules and the HTTP routes. Synthetic data and throwaway keys only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { createApiServer } from '../server/app.js';
import { CODE_LENGTH, codeHash, newCode } from '../server/invite-code.js';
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
  const list = (tenant = 'a') => `/v1/tenants/${fx.tenant[tenant]}/invitations`;
  const invite = (who, body = { role: 'learner' }, tenant = 'a') => call('POST', list(tenant), { sub: 'sub-' + who, body });
  const redeem = (sub, code, extra = {}) => call('POST', '/v1/invitations/redeem', { sub, body: { code }, ...extra });
  const count = async (sql, p) => Number((await one(`select count(*) as n from ${sql}`, p)).n);
  const users = () => count('app.users');
  const memberOf = (sub, tenant = 'a') => one(
    `select m.id, m.role, m.status from app.memberships m join app.users u on u.id = m.user_id
      where u.auth_subject = $1 and m.tenant_id = $2`, [sub, fx.tenant[tenant]]);
  return { db, fx, call, list, invite, redeem, one, count, users, memberOf, logs };
}

test('a_code_is_long_readable_and_forgiving_about_how_it_is_typed', () => {
  const seen = new Set();
  for (let i = 0; i < 200; i += 1) {
    const c = newCode();
    assert.match(c, /^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){3}$/);
    seen.add(c);
  }
  assert.equal(seen.size, 200);
  assert.equal(CODE_LENGTH, 20);
  const h = codeHash('01ABC-DEFGH-JKMNP-QRSTV');
  assert.equal(codeHash(' olabc defgh jkmnp qrstv '), h);
  assert.equal(codeHash('oIABCDEFGHJKMNPQRSTV'), h);
  for (const bad of [null, 5, '', 'ABC', 'U'.repeat(20), 'A'.repeat(21), 'A'.repeat(100)]) assert.equal(codeHash(bad), null, String(bad));
});

test('a_new_person_redeems_a_code_and_is_a_member_of_the_class', async (t) => {
  const { db, fx, invite, redeem, memberOf, count, users } = await setup(t);
  const made = await invite('admin', { role: 'learner', group_id: fx.group.a });
  assert.equal(made.status, 201);
  assert.deepEqual(Object.keys(made.json).sort(), ['code', 'expires_at', 'group_id', 'id', 'role']);
  const hours = (new Date(made.json.expires_at) - Date.now()) / 3600_000;
  assert.ok(hours > 71.9 && hours <= 72, 'three days by default');
  assert.equal(await count('app.invitations where code_hash = $1', [codeHash(made.json.code)]), 1);
  assert.equal(await count('app.invitations i where i::text like $1', ['%' + made.json.code.replaceAll('-', '') + '%']), 0);

  const before = await users();
  const r = await redeem('sub-new', made.json.code.toLowerCase().replaceAll('-', ' '));
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { tenant_id: fx.tenant.a, role: 'learner' });
  assert.equal(await users(), before + 1);
  const m = await memberOf('sub-new');
  assert.deepEqual([m.role, m.status], ['learner', 'active']);
  assert.equal(await count('app.group_members where group_id = $1 and membership_id = $2', [fx.group.a, m.id]), 1);
  const audit = (await db.query(`select action, actor_role, detail from app.audit_log where entity_type = 'invitation' order by id`)).rows;
  assert.deepEqual(audit.map((a) => [a.action, a.actor_role]), [['invitation.created', 'org_admin'], ['invitation.updated', 'system']]);
  assert.equal(audit[1].detail.new.redeemed_membership_id, m.id);
  assert.ok(!JSON.stringify(audit).includes(codeHash(made.json.code)), 'the hash is not copied to the audit log');
});

test('a_code_works_once_and_repeating_it_is_harmless_only_for_the_same_person', async (t) => {
  const { invite, redeem, memberOf, users } = await setup(t);
  const { code } = (await invite('admin')).json;
  assert.equal((await redeem('sub-first', code)).status, 200);
  const before = await users();
  const again = await redeem('sub-first', code);
  assert.equal(again.status, 200);
  assert.equal(await users(), before);
  const second = await redeem('sub-second', code);
  assert.equal(second.status, 404);
  assert.deepEqual(second.json, { error: 'invalid_code' });
  assert.equal(await users(), before, 'a refused code creates no user');
  assert.equal(await memberOf('sub-second'), undefined);
});

test('two_people_with_one_code_at_once_get_one_membership', async (t) => {
  const { invite, redeem, count } = await setup(t);
  const { code } = (await invite('admin')).json;
  const before = await count('app.memberships');
  const replies = await Promise.all([redeem('sub-x', code), redeem('sub-y', code)]);
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 404]);
  assert.equal(await count('app.memberships'), before + 1);
});

test('expired_revoked_and_unknown_codes_give_the_same_answer_and_create_nothing', async (t) => {
  const { db, call, list, invite, redeem, users, logs } = await setup(t);
  const expired = (await invite('admin')).json;
  await db.query(`update app.invitations set created_at = now() - interval '5 days', expires_at = now() - interval '1 hour' where id = $1`, [expired.id]);
  const revoked = (await invite('admin')).json;
  const r = await call('POST', `${list()}/${revoked.id}/revoke`, { sub: 'sub-admin' });
  assert.deepEqual([r.status, r.json], [200, { revoked: true }]);
  assert.equal((await call('POST', `${list()}/${revoked.id}/revoke`, { sub: 'sub-admin' })).status, 200);
  const before = await users();
  for (const code of [expired.code, revoked.code, newCode(), 'nonsense']) {
    const x = await redeem('sub-new', code);
    assert.deepEqual([x.status, x.json], [404, { error: 'invalid_code' }]);
  }
  assert.equal(await users(), before);
  assert.deepEqual(logs, []);
});

test('a_code_stops_working_while_its_creator_tenant_or_class_is_not_good', async (t) => {
  const { db, fx, invite, redeem } = await setup(t);
  const cases = [
    [`update app.users set status = 'disabled' where id = $1`, () => [fx.user.admin], `update app.users set status = 'active' where id = $1`],
    [`update app.tenants set status = 'suspended' where id = $1`, () => [fx.tenant.a], `update app.tenants set status = 'active' where id = $1`],
    [`update app.groups set status = 'archived' where id = $1`, () => [fx.group.a], `update app.groups set status = 'active' where id = $1`],
  ];
  const { code } = (await invite('admin', { role: 'learner', group_id: fx.group.a })).json;
  for (const [spoil, params, repair] of cases) {
    await db.query(spoil, params());
    assert.equal((await redeem('sub-new', code)).status, 404, spoil);
    await db.query(repair, params());
  }
  assert.equal((await redeem('sub-new', code)).status, 200, 'and works again when all is well');
});

test('a_change_to_the_creators_role_or_status_voids_their_codes_for_good', async (t) => {
  const { db, fx, invite, redeem } = await setup(t);
  for (const [column, spoil, repair] of [['status', 'suspended', 'active'], ['role', 'instructor', 'org_admin'], ['status', 'removed', 'active']]) {
    const { code } = (await invite('admin')).json;
    await db.query(`update app.memberships set ${column} = $2 where id = $1`, [fx.member.admin, spoil]);
    assert.equal((await redeem('sub-new', code)).status, 404, spoil);
    await db.query(`update app.memberships set ${column} = $2 where id = $1`, [fx.member.admin, repair]);
    assert.equal((await redeem('sub-new', code)).status, 404, 'restored after ' + spoil);
  }
  assert.equal((await redeem('sub-new', (await invite('admin')).json.code)).status, 200, 'a new code works');
});

test('an_admin_invitation_needs_an_owner_and_an_owner_can_never_be_invited', async (t) => {
  const { db, fx, invite, redeem, memberOf } = await setup(t);
  assert.equal((await invite('admin', { role: 'org_admin' })).status, 403);
  for (const role of ['org_owner', 'integration', 'boss']) assert.equal((await invite('owner', { role })).status, 400, role);
  const made = await invite('owner', { role: 'org_admin' });
  assert.equal(made.status, 201);
  // The owner is demoted to admin: an admin invitation of theirs dies with the right to make it.
  await db.query(`insert into app.users (auth_issuer, auth_subject) values ($1, 'sub-owner2')`, [ISS]);
  await db.query(`insert into app.memberships (tenant_id, user_id, role) select $1, id, 'org_owner' from app.users where auth_subject = 'sub-owner2'`, [fx.tenant.a]);
  await db.query(`update app.memberships set role = 'org_admin' where id = $1`, [fx.member.owner]);
  assert.equal((await redeem('sub-new', made.json.code)).status, 404);
  await db.query(`update app.memberships set role = 'org_owner' where id = $1`, [fx.member.owner]);
  assert.equal((await redeem('sub-new', (await invite('owner', { role: 'org_admin' })).json.code)).status, 200);
  assert.equal((await memberOf('sub-new')).role, 'org_admin');
});

test('only_admins_of_that_tenant_make_see_and_revoke_invitations', async (t) => {
  const { fx, call, list, invite } = await setup(t);
  const made = (await invite('admin')).json;
  for (const who of ['teacher', 'learner', 'other']) {
    assert.equal((await invite(who)).status, 403, who);
    assert.equal((await call('GET', list(), { sub: 'sub-' + who })).status, 403, who);
    assert.equal((await call('POST', `${list()}/${made.id}/revoke`, { sub: 'sub-' + who })).status, 403, who);
  }
  // Another tenant's admin, through their own tenant path, cannot reach it or use this tenant's class.
  assert.equal((await call('POST', `${list('b')}/${made.id}/revoke`, { sub: 'sub-other' })).status, 404);
  assert.deepEqual((await call('GET', list('b'), { sub: 'sub-other' })).json, { invitations: [] });
  assert.equal((await invite('other', { role: 'learner', group_id: fx.group.a }, 'b')).status, 400);
  const mine = await call('GET', list(), { sub: 'sub-admin' });
  assert.equal(mine.json.invitations.length, 1);
  assert.equal(mine.json.invitations[0].revoked_at, null);
  assert.ok(!mine.text.includes('code'), 'neither the code nor its hash is listed');
});

test('a_used_invitation_cannot_be_revoked', async (t) => {
  const { call, list, invite, redeem } = await setup(t);
  const made = (await invite('admin')).json;
  await redeem('sub-new', made.code);
  assert.equal((await call('POST', `${list()}/${made.id}/revoke`, { sub: 'sub-admin' })).status, 404);
});

test('a_code_never_changes_a_membership_that_already_exists', async (t) => {
  const { db, fx, invite, redeem, memberOf, count } = await setup(t);
  const { code } = (await invite('admin', { role: 'instructor', group_id: fx.group.a })).json;
  for (const status of ['active', 'suspended', 'removed']) {
    await db.query('update app.memberships set status = $2 where id = $1', [fx.member.learner, status]);
    const r = await redeem('sub-learner', code);
    assert.deepEqual([r.status, r.json], [409, { error: 'already_member' }], status);
    const m = await memberOf('sub-learner');
    assert.deepEqual([m.role, m.status], ['learner', status]);
  }
  assert.equal(await count('app.group_members'), 0);
  assert.equal((await redeem('sub-new', code)).status, 200, 'the code was not used up');
});

test('a_person_of_one_tenant_can_join_another_with_the_same_identity', async (t) => {
  const { fx, invite, redeem, users, memberOf } = await setup(t);
  const { code } = (await invite('other', { role: 'learner' }, 'b')).json;
  const before = await users();
  const r = await redeem('sub-learner', code);
  assert.deepEqual(r.json, { tenant_id: fx.tenant.b, role: 'learner' });
  assert.equal(await users(), before);
  assert.ok(await memberOf('sub-learner', 'b'));
});

test('a_disabled_user_cannot_join', async (t) => {
  const { db, fx, invite, redeem, memberOf } = await setup(t);
  const { code } = (await invite('other', { role: 'learner' }, 'b')).json;
  await db.query(`update app.users set status = 'disabled' where id = $1`, [fx.user.learner]);
  assert.equal((await redeem('sub-learner', code)).status, 403);
  assert.equal(await memberOf('sub-learner', 'b'), undefined);
});

test('redeeming_needs_a_verified_identity_and_a_small_json_body', async (t) => {
  const { call, invite, redeem, users } = await setup(t);
  const { code } = (await invite('admin')).json;
  const before = await users();
  assert.equal((await redeem(undefined, code)).status, 401);
  assert.equal((await redeem('sub-new', code, { claims: { exp: 1 } })).status, 401);
  assert.equal((await redeem('sub-new', code, { claims: { email_verified: false } })).status, 401);
  assert.equal((await redeem('sub-new', code, { claims: { iss: 'https://other.example.test' } })).status, 401);
  const path = '/v1/invitations/redeem';
  for (const body of ['[]', 'null', '{', JSON.stringify({ code, role: 'org_owner' })]) {
    assert.equal((await call('POST', path, { sub: 'sub-new', body })).status, 400, body);
  }
  assert.equal((await call('POST', path, { sub: 'sub-new', body: JSON.stringify({ code: 'A'.repeat(2000) }) })).status, 413);
  assert.equal((await call('POST', path, { sub: 'sub-new', body: { code }, headers: { 'content-type': 'text/plain' } })).status, 415);
  const get = await call('GET', path, { sub: 'sub-new' });
  assert.deepEqual([get.status, get.headers.get('allow')], [405, 'POST']);
  assert.equal(await users(), before);
});

test('create_refuses_bad_values', async (t) => {
  const { invite } = await setup(t);
  for (const body of [{}, { role: 5 }, { role: 'learner', group_id: 'x' }, { role: 'learner', group_id: randomUUID() },
    { role: 'learner', expires_in_hours: 0 }, { role: 'learner', expires_in_hours: 337 }, { role: 'learner', expires_in_hours: '5' },
    { role: 'learner', email: 'x' }]) {
    assert.equal((await invite('admin', body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await invite('admin', { role: 'learner', expires_in_hours: 336 })).status, 201);
});

test('refused_codes_are_limited_per_address_and_do_not_block_good_ones', async (t) => {
  const { db, invite, redeem } = await setup(t);
  await db.query(`update app.rate_limits set max_hits = 2 where name = 'address_invite'`);
  const { code } = (await invite('admin')).json;
  assert.equal((await redeem('sub-a', newCode())).status, 404);
  assert.equal((await redeem('sub-b', 'nonsense')).status, 404);
  const r = await redeem('sub-c', newCode());
  assert.equal(r.status, 429);
  assert.ok(r.headers.get('retry-after'));
  assert.equal((await redeem('sub-d', code)).status, 200);
});

test('every_attempt_is_limited_per_identity', async (t) => {
  const { db, invite, redeem } = await setup(t);
  await db.query(`update app.rate_limits set max_hits = 2 where name = 'identity_invite'`);
  const { code } = (await invite('admin')).json;
  await redeem('sub-new', newCode());
  await redeem('sub-new', newCode());
  assert.equal((await redeem('sub-new', code)).status, 429);
  assert.equal((await redeem('sub-other-person', code)).status, 200);
});

test('open_invitations_are_listed_first', async (t) => {
  const { db, fx, call, list, invite } = await setup(t);
  const open = (await invite('admin')).json;
  await db.query(`insert into app.invitations (tenant_id, code_hash, role, created_by, created_at, expires_at, revoked_at)
    select $1, lpad(to_hex(g), 64, '0'), 'learner', $2, now() + interval '1 second', now() + interval '1 hour', now() from generate_series(1, 1000) g`, [fx.tenant.a, fx.member.admin]);
  const r = await call('GET', list(), { sub: 'sub-admin' });
  assert.equal(r.json.invitations.length, 1000);
  assert.equal(r.json.invitations[0].id, open.id);
});

test('open_invitations_are_capped_per_tenant', async (t) => {
  const { db, fx, invite } = await setup(t);
  await db.query(`insert into app.invitations (tenant_id, code_hash, role, created_by, expires_at)
    select $1, lpad(to_hex(g), 64, '0'), 'learner', $2, now() + interval '1 hour' from generate_series(1, 500) g`, [fx.tenant.a, fx.member.admin]);
  const r = await invite('admin');
  assert.deepEqual([r.status, r.json], [409, { error: 'too_many' }]);
});

test('preflight_lists_both_methods', async (t) => {
  const { call, list } = await setup(t);
  const r = await call('OPTIONS', list(), { headers: { origin: ORIGIN } });
  assert.deepEqual([r.status, r.headers.get('access-control-allow-methods')], [204, 'POST, GET']);
});

test('schema_audit_the_new_table_and_functions', async () => {
  const db = await database();
  const rows = async (sql) => (await db.query(sql)).rows;
  assert.deepEqual(await rows(`select relrowsecurity a, relforcerowsecurity b from pg_class where oid = 'app.invitations'::regclass`), [{ a: true, b: true }]);
  assert.deepEqual(await rows(`select p.proname, r.rolname as owner, p.prosecdef, has_function_privilege('public', p.oid, 'execute') as pub,
      has_function_privilege('app_identity', p.oid, 'execute') as identity, has_function_privilege('app_request', p.oid, 'execute') as request
      from pg_proc p join pg_roles r on r.oid = p.proowner where p.proname in ('redeem_invitation', 'create_invitation') order by 1`)
    .then((r) => r.map((x) => [x.proname, x.prosecdef, x.pub, x.identity, x.request, x.prosecdef ? x.owner : null])), [
    ['create_invitation', false, false, false, true, null],
    ['redeem_invitation', true, false, true, false, 'app_inviter'],
  ]);
  assert.deepEqual(await rows(`select rolsuper, rolbypassrls, rolcanlogin, pg_has_role('app_identity', oid, 'member') as held_by_identity from pg_roles where rolname = 'app_inviter'`),
    [{ rolsuper: false, rolbypassrls: false, rolcanlogin: false, held_by_identity: false }]);
  assert.deepEqual(await rows(`select has_schema_privilege('app_inviter', 'app', 'create') as c`), [{ c: false }]);
  await db.close();
});

test('the_request_and_identity_roles_cannot_write_around_the_rules', async (t) => {
  const { db, fx, invite } = await setup(t);
  await invite('admin');
  const asRole = (role, user, sql, p) => db.transaction(async (tx) => {
    await tx.exec(`set local role ${role}`);
    if (user) await tx.query('select app.begin_request($1, $2)', [user, fx.tenant.a]);
    return tx.query(sql, p);
  });
  await assert.rejects(asRole('app_request', fx.user.admin, 'select code_hash from app.invitations'), /permission denied/);
  await assert.rejects(asRole('app_request', fx.user.admin, 'update app.invitations set expires_at = now()'), /permission denied/);
  await assert.rejects(asRole('app_request', fx.user.admin, 'update app.invitations set revoked_at = null'), /row-level security/);
  await assert.rejects(asRole('app_request', fx.user.admin, `insert into app.invitations (tenant_id, code_hash, role, created_by, expires_at)
    values ($1, $2, 'org_admin', $3, now() + interval '1 hour')`, [fx.tenant.a, 'a'.repeat(64), fx.member.admin]), /row-level security/);
  await assert.rejects(asRole('app_request', fx.user.admin, `insert into app.invitations (tenant_id, code_hash, role, created_by, expires_at)
    values ($1, $2, 'learner', $3, now() + interval '1 hour')`, [fx.tenant.a, 'a'.repeat(64), fx.member.owner]), /row-level security/);
  await assert.rejects(asRole('app_identity', null, 'select * from app.invitations'), /permission denied/);
  await assert.rejects(asRole('app_identity', null, 'insert into app.memberships (tenant_id, user_id, role) values ($1, $2, $3)', [fx.tenant.a, fx.user.other, 'learner']), /permission denied/);
});

test('rollback_removes_it_keeps_the_members_and_can_be_applied_again', async (t) => {
  const { db, invite, redeem, memberOf, count } = await setup(t);
  await redeem('sub-new', (await invite('admin')).json.code);
  await db.exec(read('0016_invitations.down.sql'));
  assert.ok(await memberOf('sub-new'));
  assert.equal(await count(`app.schema_migrations where version = '0016_invitations'`), 0);
  assert.equal(await count(`app.rate_limits where name = 'address_invite'`), 0);
  assert.equal(await count(`pg_class where relname = 'invitations'`), 0);
  await db.query(`insert into app.groups (tenant_id, kind, name) select id, 'group', 'after' from app.tenants limit 1`);
  await db.exec(read('0016_invitations.up.sql'));
  assert.equal((await invite('admin')).status, 201);
});
