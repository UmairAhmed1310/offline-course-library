// Course assignment routes (API-06). Synthetic data and throwaway keys only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { createApiServer } from '../server/app.js';
import { verifyJwt } from '../auth/jwt.js';
import { makeKey, jwksOf, signJwt, ISS, AUD } from './auth-helpers.js';
import { HASH, publish, grant } from './release-fixtures.js';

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
const release = (course = 'algebra', over = {}) => ({ course_id: course, course_version: '1.0', release_sequence: 1, package_hash: HASH, ...over });

async function school(t) {
  const s = await setup(t);
  const { db, fx, post } = s;
  const query = (sql, p) => db.query(sql, p);
  for (const [sequence, version] of [[1, '1.0'], [2, '2.0'], [9007199254740991, '1.0']]) await publish(query, 'algebra', { sequence, version });
  for (const course of ['secret-course', 'physics']) await publish(query, course);
  for (const course of ['algebra', 'secret-course', 'physics']) await grant(query, fx.tenant.a, course);
  await post('admin', `/groups/${fx.group.a}/members`, { membership_id: fx.member.learner });
  const give = (target, over = {}, who = 'admin', course = 'algebra') => post(who, '/assignments', { ...release(course), ...target, ...over });
  const mine = async (who, tenant) => (await s.get(who, '/me/assignments', tenant)).json.assignments;
  return { ...s, give, mine };
}

test('an_admin_assigns_a_release_and_the_learner_finds_it', async (t) => {
  const { fx, give, mine, get } = await school(t);
  const made = await give({ group_id: fx.group.a }, { due_at: '2027-01-31T17:00:00+05:00', release_sequence: 9007199254740991 });
  assert.equal(made.status, 201);
  assert.deepEqual(Object.keys(made.json).sort(), ['course_id', 'course_version', 'created_at', 'due_at', 'group_id', 'id', 'membership_id', 'package_hash', 'release_sequence', 'status']);
  assert.deepEqual([made.json.release_sequence, made.json.due_at, made.json.status, made.json.membership_id], [9007199254740991, '2027-01-31T12:00:00.000Z', 'active', null]);
  assert.equal((await give({ membership_id: fx.member.teacher }, {}, 'owner', 'physics')).status, 201);
  assert.deepEqual((await mine('learner')).map((a) => a.course_id), ['algebra']);
  assert.deepEqual((await mine('teacher')).map((a) => a.course_id), ['physics']);
  assert.deepEqual(await mine('admin'), []);
  const all = (await get('admin', '/assignments')).json;
  assert.deepEqual([all.assignments.length, all.next], [2, null]);
});

test('only_admins_assign_and_change_and_an_instructor_sees_their_classes', async (t) => {
  const { fx, db, give, get, post } = await school(t);
  const a = (await give({ group_id: fx.group.a })).json;
  await give({ membership_id: fx.member.admin }, {}, 'admin', 'secret-course');
  assert.deepEqual((await get('teacher', '/assignments')).json.assignments, []);
  await post('admin', `/groups/${fx.group.a}/members`, { membership_id: fx.member.teacher });
  assert.deepEqual((await get('teacher', '/assignments')).json.assignments.map((x) => x.id), [a.id]);
  for (const r of [
    await give({ group_id: fx.group.a }, {}, 'teacher', 'other'),
    await give({ membership_id: fx.member.learner }, {}, 'learner', 'other'),
    await post('teacher', `/assignments/${a.id}`, { status: 'cancelled' }),
    await post('learner', `/assignments/${a.id}`, { due_at: null }),
    await get('learner', '/assignments'),
    await give({ group_id: fx.group.b }, {}, 'learner', 'other'), // refused before the target is looked for
    await give({ group_id: fx.group.b }, {}, 'teacher', 'other'),
  ]) assert.deepEqual(status(r), [403, 'forbidden']);
  assert.equal((await get('admin', '/assignments', 'b')).status, 403);
  assert.equal((await get('admin', '/me/assignments', 'b')).status, 403);
  assert.equal(Number((await db.query(`select count(*) n from app.assignments where status = 'active'`)).rows[0].n), 2);
});

test('targets_must_be_usable_and_of_this_organisation', async (t) => {
  const { fx, db, give, post, set } = await school(t);
  await set('admin', { status: 'suspended' }, 'teacher');
  const old = (await post('admin', '/groups', { kind: 'class', name: 'Old' })).json;
  await post('admin', `/groups/${old.id}`, { status: 'archived' });
  for (const target of [{ group_id: fx.group.b }, { group_id: old.id }, { group_id: randomUUID() }, { membership_id: fx.member.other }, { membership_id: fx.member.teacher }, { membership_id: randomUUID() }]) {
    assert.deepEqual(status(await give(target)), [404, 'not_found'], JSON.stringify(target));
  }
  await db.query(`update app.memberships set role = 'integration' where id = $1`, [fx.member.learner]);
  assert.equal((await give({ membership_id: fx.member.learner })).status, 404);
  assert.equal(Number((await db.query('select count(*) n from app.assignments')).rows[0].n), 0);
});

test('bad_assignments_are_refused', async (t) => {
  const { fx, give } = await school(t);
  const g = { group_id: fx.group.a };
  for (const over of [{ course_id: 'Algebra' }, { course_id: 'a'.repeat(64) }, { course_id: 5 }, { course_version: '1' }, { course_version: '1x0' }, { release_sequence: 0 }, { release_sequence: 1.5 }, { release_sequence: '1' }, { release_sequence: 9007199254740992 },
    { package_hash: 'a'.repeat(64) }, { due_at: '2027-01-31' }, { due_at: '2027-01-31T10:00:00' }, { due_at: '2027-02-30T10:00:00Z' }, { due_at: 'infinity' }, { due_at: '9999-12-31T23:00:00-05:00' }, { due_at: '0001-01-01T00:00:00+05:00' }, { due_at: 5 }, { membership_id: fx.member.learner }, { group_id: null }, { group_id: 'x' }, { status: 'cancelled' }, { tenant_id: fx.tenant.b }, { course_id: undefined }]) {
    assert.deepEqual(status(await give(g, over)), [400, 'bad_request'], JSON.stringify(over));
  }
});

test('one_active_assignment_of_a_course_per_target_then_cancel_and_assign_again', async (t) => {
  const { fx, give, mine, post } = await school(t);
  const g = { group_id: fx.group.a };
  const first = (await give(g)).json;
  assert.deepEqual(status(await give(g, { course_version: '2.0', release_sequence: 2 })), [409, 'already_assigned']);
  const direct = { membership_id: fx.member.learner };
  assert.equal((await give(direct)).status, 201);
  assert.deepEqual(status(await give(direct)), [409, 'already_assigned']);
  const url = `/assignments/${first.id}`;
  const due = await post('admin', url, { due_at: '2027-03-01T00:00:00Z' });
  assert.deepEqual([due.status, due.json.due_at, due.json.status], [200, '2027-03-01T00:00:00.000Z', 'active']);
  assert.equal((await post('admin', url, { due_at: null })).json.due_at, null);
  for (const body of [{}, { status: 'active' }, { status: null }, { due_at: 'soon' }, { course_version: '2.0' }]) assert.equal((await post('admin', url, body)).status, 400, JSON.stringify(body));
  assert.equal((await post('admin', url, { status: 'cancelled' })).json.status, 'cancelled');
  for (const body of [{ status: 'cancelled' }, { due_at: null }]) assert.deepEqual(status(await post('admin', url, body)), [409, 'cancelled']);
  assert.deepEqual(status(await post('admin', `/assignments/${randomUUID()}`, { status: 'cancelled' })), [404, 'not_found']);
  assert.equal((await give(g, { course_version: '2.0', release_sequence: 2 })).status, 201);
  assert.deepEqual((await mine('learner')).map((a) => a.release_sequence), [2, 1]);
});

test('the_list_is_given_500_at_a_time', async (t) => {
  const { fx, db, get } = await school(t);
  await db.query(`insert into app.assignments (tenant_id, course_id, course_version, release_sequence, package_hash, group_id)
    select $1, 'c' || n, '1.0', 1, $2, $3 from generate_series(1, 501) n`, [fx.tenant.a, HASH, fx.group.a]);
  const first = (await get('admin', '/assignments')).json;
  assert.equal(first.assignments.length, 500);
  const rest = (await get('admin', `/assignments?after=${first.next}`)).json;
  assert.deepEqual([rest.assignments.length, rest.next], [1, null]);
  assert.equal((await get('admin', '/assignments?after=x')).status, 400);
});

test('only_a_current_release_of_a_granted_course_can_be_assigned', async (t) => {
  const { fx, db, give, post } = await school(t);
  const query = (sql, p) => db.query(sql, p);
  const g = { group_id: fx.group.a };
  const no = [409, 'release_not_available'];
  await publish(query, 'geometry');
  assert.deepEqual(status(await give(g, {}, 'admin', 'geometry')), no); // published, not granted
  await grant(query, fx.tenant.a, 'geometry');
  for (const over of [{ release_sequence: 2 }, { course_version: '1.1' }, { package_hash: 'sha256:' + 'c'.repeat(64) }]) {
    assert.deepEqual(status(await give(g, over, 'admin', 'geometry')), no, JSON.stringify(over));
  }
  assert.deepEqual(status(await give(g, {}, 'admin', 'history')), no); // never published
  const made = await give(g, {}, 'admin', 'geometry');
  assert.equal(made.status, 201, made.text);

  await publish(query, 'geometry', { sequence: 2, status: 'withdrawn' });
  const direct = { membership_id: fx.member.learner };
  for (const release_sequence of [1, 2]) assert.deepEqual(status(await give(direct, { release_sequence }, 'admin', 'geometry')), no, String(release_sequence));
  await publish(query, 'geometry', { sequence: 3 });
  assert.equal((await give(direct, { release_sequence: 3 }, 'admin', 'geometry')).status, 201);

  await db.query(`update app.course_entitlements set revoked_at = now() where course_id = 'geometry'`);
  assert.deepEqual(status(await give({ membership_id: fx.member.admin }, { release_sequence: 3 }, 'admin', 'geometry')), no);
  // What was assigned before can still be changed and cancelled.
  assert.equal((await post('admin', `/assignments/${made.json.id}`, { status: 'cancelled' })).json.status, 'cancelled');
});

test('the_owner_can_restore_old_assignments_and_the_check_rolls_back', async (t) => {
  const { fx, db, give } = await school(t);
  const old = `insert into app.assignments (tenant_id, course_id, course_version, release_sequence, package_hash, group_id) values ($1, 'gone', '1.0', 7, $2, $3)`;
  await db.query(old, [fx.tenant.a, HASH, fx.group.a]);
  await db.exec(read('0019_assignment_release_check.down.sql'));
  assert.equal((await give({ group_id: fx.group.a }, {}, 'admin', 'history')).status, 201);
  await db.exec(read('0019_assignment_release_check.up.sql'));
  assert.equal((await give({ membership_id: fx.member.learner }, {}, 'admin', 'history')).status, 409);
});
