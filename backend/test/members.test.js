// Member and class routes (API-02, API-04) and the rules of migration 0017. Synthetic data and throwaway keys only.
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

test('admins_list_ids_roles_and_classes_of_their_own_organisation_only', async (t) => {
  const { fx, get, post, db } = await setup(t);
  await post('admin', `/groups/${fx.group.a}/members`, { membership_id: fx.member.learner });
  const r = await get('admin', '/members');
  assert.equal(r.status, 200);
  assert.equal(r.json.next, null);
  assert.deepEqual(r.json.members.map((m) => m.id), [fx.member.owner, fx.member.admin, fx.member.teacher, fx.member.learner].sort());
  const learner = r.json.members.find((m) => m.id === fx.member.learner);
  assert.deepEqual(Object.keys(learner).sort(), ['created_at', 'group_ids', 'id', 'role', 'status']);
  assert.deepEqual(learner.group_ids, [fx.group.a]);
  assert.deepEqual(status(await get('learner', '/members')), [403, 'forbidden']);
  assert.deepEqual(status(await get('learner', '/groups')), [403, 'forbidden']);
  assert.equal((await get('admin', '/members', 'b')).status, 403);
  assert.equal((await get('admin', '/members?after=nope')).status, 400);
  await db.query(`insert into app.users (auth_issuer, auth_subject) select $1, 'many-' || n from generate_series(1, 500) n`, [ISS]);
  await db.query(`insert into app.memberships (tenant_id, user_id, role) select $1, id, 'learner' from app.users where auth_subject like 'many-%'`, [fx.tenant.a]);
  const first = (await get('admin', '/members')).json;
  assert.equal(first.members.length, 500);
  assert.equal(first.next, first.members[499].id);
  const rest = (await get('admin', `/members?after=${first.next}`)).json;
  assert.deepEqual([rest.members.length, rest.next], [4, null]);
  assert.equal(new Set([...first.members, ...rest.members].map((m) => m.id)).size, 504);
});

test('an_instructor_sees_only_their_own_classes_and_changes_nothing', async (t) => {
  const { fx, get, post, set } = await setup(t);
  const other = (await post('admin', '/groups', { kind: 'class', name: 'Other' })).json;
  await post('admin', `/groups/${fx.group.a}/members`, { membership_id: fx.member.teacher });
  await post('admin', `/groups/${fx.group.a}/members`, { membership_id: fx.member.learner });
  await post('admin', `/groups/${other.id}/members`, { membership_id: fx.member.admin });
  assert.deepEqual((await get('teacher', '/groups')).json.groups.map((g) => g.id), [fx.group.a]);
  const seen = (await get('teacher', '/members')).json.members;
  assert.deepEqual(seen.map((m) => m.id).sort(), [fx.member.teacher, fx.member.learner].sort());
  for (const r of [
    await set('teacher', { status: 'suspended' }, 'learner'),
    await post('teacher', '/groups', { kind: 'class', name: 'New' }),
    await post('teacher', `/groups/${fx.group.a}`, { name: 'New' }),
    await post('teacher', `/groups/${fx.group.a}/members`, { membership_id: fx.member.admin }),
    await post('teacher', `/groups/${fx.group.a}/members/${fx.member.learner}/remove`, {}),
    await set('learner', { role: 'org_admin' }, 'learner'),
    await set('learner', { status: 'suspended' }, 'teacher'), // one a learner cannot even see
  ]) assert.deepEqual(status(r), [403, 'forbidden']);
});

test('an_admin_changes_learners_and_instructors_but_never_admins_or_owners', async (t) => {
  const { set, row, post, fx, one, db } = await setup(t);
  const r = await set('admin', { role: 'instructor' }, 'learner');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { id: fx.member.learner, role: 'instructor', status: 'active' });
  assert.equal((await set('admin', { status: 'suspended' }, 'teacher')).status, 200);
  assert.deepEqual(await row('teacher'), { role: 'instructor', status: 'suspended' });
  assert.equal((await set('admin', { role: 'org_admin' }, 'learner')).status, 403);
  for (const body of [{ role: 'learner' }, { status: 'suspended' }]) assert.equal((await set('admin', body, 'admin')).status, 403);
  for (const body of [{ role: 'org_admin' }, { status: 'suspended' }]) assert.equal((await set('admin', body, 'owner')).status, 403);
  assert.equal((await set('admin', { role: 'org_owner' }, 'learner')).status, 403);
  assert.deepEqual(await row('admin'), { role: 'org_admin', status: 'active' });
  assert.deepEqual(await row('owner'), { role: 'org_owner', status: 'active' });
  assert.deepEqual(await row('learner'), { role: 'instructor', status: 'active' });
  const audit = await one(`select actor_role from app.audit_log where action = 'membership.updated' and entity_id = $1`, [fx.member.teacher]);
  assert.equal(audit.actor_role, 'org_admin');
});

test('an_owner_makes_and_changes_admins_and_the_last_owner_stays', async (t) => {
  const { set, row } = await setup(t);
  assert.equal((await set('owner', { role: 'org_admin' }, 'teacher')).status, 200);
  assert.equal((await set('owner', { status: 'suspended' }, 'admin')).status, 200);
  // A second owner who is switched off does not count.
  assert.equal((await set('owner', { role: 'org_owner' }, 'admin')).status, 200);
  for (const body of [{ role: 'org_admin' }, { status: 'suspended' }, { status: 'removed' }]) {
    assert.deepEqual(status(await set('owner', body, 'owner')), [409, 'last_owner']);
  }
  assert.equal((await set('owner', { role: 'org_owner', status: 'active' }, 'owner')).status, 200, 'no change is allowed');
  assert.equal((await set('owner', { role: 'org_owner' }, 'teacher')).status, 200);
  assert.equal((await set('owner', { role: 'learner' }, 'owner')).status, 200);
  assert.deepEqual(await row('owner'), { role: 'learner', status: 'active' });
  assert.deepEqual(status(await set('teacher', { status: 'removed' }, 'teacher')), [409, 'last_owner']);
});

test('the_database_itself_stops_an_admin_adding_an_admin', async (t) => {
  const { db, fx } = await setup(t);
  const add = async (who, subject) => {
    const user = (await db.query(`insert into app.users (auth_issuer, auth_subject) values ($1, $2) returning id`, [ISS, subject])).rows[0].id;
    return db.transaction(async (tx) => {
      await tx.exec('set local role app_request');
      await tx.query('select app.begin_request($1, $2)', [fx.user[who], fx.tenant.a]);
      await tx.query(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, 'org_admin')`, [fx.tenant.a, user]);
    });
  };
  await assert.rejects(add('admin', 'x1'), /only an owner makes an admin/);
  await add('owner', 'x2');
  // A login that inherits the request role, without SET ROLE, is held to the same rules.
  await db.exec('create role inh login in role app_request');
  await assert.rejects(db.transaction(async (tx) => {
    await tx.exec('set local role inh');
    await tx.query('select app.begin_request($1, $2)', [fx.user.admin, fx.tenant.a]);
    await tx.query(`update app.memberships set status = 'suspended' where id = $1`, [fx.member.admin]);
  }), /only an owner makes or changes an admin/);
});

test('integration_and_erased_members_are_left_alone', async (t) => {
  const { set, row, db, fx } = await setup(t);
  await db.query(`update app.memberships set role = 'integration' where id = $1`, [fx.member.learner]);
  assert.equal((await set('owner', { role: 'learner' }, 'learner')).status, 403);
  assert.equal((await set('owner', { role: 'integration' }, 'teacher')).status, 400);
  assert.equal((await set('owner', { status: 'suspended' }, 'learner')).status, 200, 'it can still be switched off');
  await db.query(`update app.memberships set status = 'erased' where id = $1`, [fx.member.teacher]);
  assert.equal((await set('owner', { status: 'active' }, 'teacher')).status, 403);
  assert.deepEqual(await row('teacher'), { role: 'instructor', status: 'erased' });
});

test('bad_member_changes_are_refused', async (t) => {
  const { set, post, fx } = await setup(t);
  for (const body of [{}, { role: null }, { role: 'boss' }, { status: 'erased' }, { status: 'invited' }, { role: ['learner'] }, { user_id: fx.user.owner }, { status: 'active', tenant_id: fx.tenant.b }]) {
    assert.deepEqual(status(await set('owner', body, 'learner')), [400, 'bad_request'], JSON.stringify(body));
  }
  for (const id of [randomUUID(), fx.member.other]) assert.deepEqual(status(await post('owner', `/members/${id}`, { status: 'suspended' })), [404, 'not_found']);
});

test('classes_are_made_renamed_and_archived', async (t) => {
  const { fx, get, post } = await setup(t);
  const made = await post('admin', '/groups', { kind: 'class', name: '  Morning  ' });
  assert.equal(made.status, 201);
  assert.deepEqual([made.json.kind, made.json.name, made.json.status], ['class', 'Morning', 'active']);
  assert.deepEqual(status(await post('admin', '/groups', { kind: 'class', name: 'Morning' })), [409, 'name_taken']);
  assert.equal((await post('admin', '/groups', { kind: 'group', name: 'Morning' })).status, 201);
  for (const body of [{}, { kind: 'room', name: 'x' }, { kind: 'class', name: '   ' }, { kind: 'class', name: 'x'.repeat(201) }, { kind: 'class', name: 'a\u0000b' }, { kind: 'class', name: '\ud800' }, { kind: 'class', name: 5 }, { kind: 'class', name: 'x', tenant_id: fx.tenant.b }]) {
    assert.deepEqual(status(await post('admin', '/groups', body)), [400, 'bad_request'], JSON.stringify(body));
  }
  assert.equal((await post('admin', '/groups', { kind: 'class', name: 'x'.repeat(200) })).status, 201);
  const renamed = await post('admin', `/groups/${made.json.id}`, { name: ' Evening ', status: 'archived' });
  assert.deepEqual([renamed.status, renamed.json.name, renamed.json.status], [200, 'Evening', 'archived']);
  assert.deepEqual(status(await post('admin', `/groups/${made.json.id}`, { name: 'Class' })), [409, 'name_taken']);
  for (const body of [{}, { status: 'deleted' }, { name: '' }, { kind: 'group' }]) assert.equal((await post('admin', `/groups/${made.json.id}`, body)).status, 400);
  for (const id of [randomUUID(), fx.group.b]) assert.equal((await post('admin', `/groups/${id}`, { name: 'Mine' })).status, 404);
  assert.equal((await get('admin', '/groups')).json.groups.length, 4);
});

test('only_active_members_join_active_classes_of_the_same_organisation', async (t) => {
  const { fx, post, set, one } = await setup(t);
  const add = (group, member) => post('admin', `/groups/${group}/members`, { membership_id: member });
  const n = async () => Number((await one('select count(*) as n from app.group_members')).n);
  assert.deepEqual((await add(fx.group.a, fx.member.learner)).json, { added: true });
  assert.equal((await add(fx.group.a, fx.member.learner)).status, 200);
  assert.equal(await n(), 1);
  for (const [g, m] of [[fx.group.b, fx.member.learner], [fx.group.a, fx.member.other], [fx.group.b, fx.member.other], [randomUUID(), fx.member.learner], [fx.group.a, randomUUID()]]) {
    assert.deepEqual(status(await add(g, m)), [404, 'not_found']);
  }
  for (const body of [{}, { membership_id: 'x' }, { membership_id: 5 }]) assert.equal((await post('admin', `/groups/${fx.group.a}/members`, body)).status, 400);
  await set('admin', { status: 'suspended' }, 'teacher');
  assert.equal((await add(fx.group.a, fx.member.teacher)).status, 404);
  const archived = (await post('admin', '/groups', { kind: 'class', name: 'Old' })).json;
  await post('admin', `/groups/${archived.id}`, { status: 'archived' });
  assert.equal((await add(archived.id, fx.member.learner)).status, 404);
  assert.equal(await n(), 1);
  const gone = await post('admin', `/groups/${fx.group.a}/members/${fx.member.learner}/remove`, {});
  assert.deepEqual([gone.status, gone.json], [200, { removed: true }]);
  assert.equal(await n(), 0);
  assert.equal((await post('admin', `/groups/${fx.group.a}/members/${fx.member.learner}/remove`, {})).status, 404);
});

test('rolling_back_0017_removes_the_rules_and_it_can_be_applied_again', async (t) => {
  const { db } = await setup(t);
  const has = async () => (await db.query(`select 1 from pg_trigger where tgname = 'memberships_rules'`)).rows.length;
  await db.exec(read('0017_membership_guards.down.sql'));
  assert.equal(await has(), 0);
  await db.exec(read('0017_membership_guards.up.sql'));
  assert.equal(await has(), 1);
});
