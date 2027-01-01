// Staff report routes (API-08). Synthetic data and throwaway keys only.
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
  await publish(query, 'secret-course');
  for (const course of ['algebra', 'secret-course']) await grant(query, fx.tenant.a, course);
  await post('admin', `/groups/${fx.group.a}/members`, { membership_id: fx.member.learner });
  const give = (target, over = {}, who = 'admin', course = 'algebra') => post(who, '/assignments', { ...release(course), ...target, ...over });
  const mine = async (who, tenant) => (await s.get(who, '/me/assignments', tenant)).json.assignments;
  return { ...s, give, mine };
}

const DONE = [
  { event_type: 'lesson_completed', item_id: 'l1' },
  { event_type: 'assessment_completed', item_id: 'q1', outcome: 'correct', mode: 'assessment' },
];
const ITEMS = [{ item_id: 'l1', module_id: 'mod-1', kind: 'lesson' }, { item_id: 'q1', module_id: 'mod-2', kind: 'assessment' }];

// A class with one learner and one assignment, who has synced both items.
async function studied(t, { outline = true } = {}) {
  const s = await school(t);
  const { fx, db, give, post } = s;
  const id = (await give({ group_id: fx.group.a }, { due_at: '2027-01-31T00:00:00Z' })).json.id;
  if (outline) await db.query(`insert into app.release_outlines (tenant_id, package_hash, course_id, items) values ($1, $2, 'algebra', $3)`, [fx.tenant.a, HASH, JSON.stringify(ITEMS)]);
  let seq = 0;
  const events = DONE.map((e) => ({ event_id: randomUUID(), device_id: 'device-1', device_sequence: ++seq, course_id: 'algebra', package_hash: HASH, outcome: 'completed', occurred_at: new Date().toISOString(), schema_version: 1, ...e }));
  const sent = await post('learner', '/events/batches', { events });
  assert.equal(sent.json.rejected, 0, sent.text);
  return { ...s, id };
}
const paths = (id) => ['/reports/completion', `/reports/assignments/${id}/modules`, `/reports/assignments/${id}/assessment`, '/reports/sync-health'];

test('an_admin_reads_completion_modules_assessment_and_sync_health', async (t) => {
  const { fx, get, id } = await studied(t);
  const [done, modules, scores, health] = await Promise.all(paths(id).map(async (p) => (await get('admin', p)).json));
  assert.equal(done.next, null);
  assert.deepEqual(done.rows.map((r) => [r.assignment_id, r.membership_id, r.status, r.items_done, r.items_total, r.overdue]), [[id, fx.member.learner, 'completed', 2, 2, false]]);
  assert.equal(modules.outline, true);
  assert.deepEqual(modules.rows.map((r) => [r.module_id, r.items_done, r.items_total]), [['mod-1', 1, 1], ['mod-2', 1, 1]]);
  assert.deepEqual(scores.rows, [{ item_id: 'q1', learners: 1, attempts: 1, correct: 1, incorrect: 0, partial: 0 }]);
  assert.deepEqual(health.rows.map((r) => [r.membership_id, r.events_7d, r.devices_7d, typeof r.max_delay_seconds_7d]), [[fx.member.learner, 2, 1, 'number']]);
  assert.equal((await get('owner', `/reports/completion?assignment=${id}`)).json.rows.length, 1);
  assert.deepEqual((await get('admin', `/reports/completion?assignment=${randomUUID()}`)).json.rows, []);
});

test('without_an_outline_totals_are_unknown_and_the_answer_says_so', async (t) => {
  const { get, id } = await studied(t, { outline: false });
  const [done] = (await get('admin', '/reports/completion')).json.rows;
  assert.deepEqual([done.status, done.items_total, done.overdue], ['in_progress', null, null]);
  assert.deepEqual((await get('admin', `/reports/assignments/${id}/modules`)).json, { outline: false, rows: [], next: null });
});

test('only_staff_read_reports_and_an_instructor_only_their_classes', async (t) => {
  const { fx, get, post, give, id } = await studied(t);
  for (const p of paths(id)) {
    assert.deepEqual(status(await get('learner', p)), [403, 'forbidden'], p);
    assert.equal((await get('other', p)).status, 403, p);
  }
  // Another organisation's admin, asking in their own organisation for this assignment.
  for (const p of paths(id).slice(1, 3)) assert.deepEqual(status(await get('other', p, 'b')), [404, 'not_found'], p);
  assert.deepEqual((await get('other', `/reports/completion?assignment=${id}`, 'b')).json.rows, []);
  assert.deepEqual((await get('other', '/reports/sync-health', 'b')).json.rows, []);
  // Not yet in the class: the instructor sees nothing of it.
  assert.deepEqual((await get('teacher', '/reports/completion')).json.rows, []);
  assert.equal((await get('teacher', paths(id)[1])).status, 404);
  assert.equal((await get('teacher', paths(id)[2])).status, 404);
  assert.deepEqual((await get('teacher', '/reports/sync-health')).json.rows, []);
  await post('admin', `/groups/${fx.group.a}/members`, { membership_id: fx.member.teacher });
  const direct = (await give({ membership_id: fx.member.admin }, {}, 'admin', 'secret-course')).json.id;
  assert.deepEqual((await get('teacher', '/reports/completion')).json.rows.map((r) => r.assignment_id), [id]);
  assert.equal((await get('teacher', paths(id)[1])).json.rows.length, 2);
  assert.equal((await get('teacher', paths(direct)[2])).status, 404);
  // A learner is refused for their role, before anything says whether the assignment exists.
  for (const p of paths(direct).slice(1, 3)) assert.deepEqual(status(await get('learner', p)), [403, 'forbidden'], p);
});

test('bad_queries_and_cancelled_assignments', async (t) => {
  const { get, post, id } = await studied(t);
  for (const q of ['?offset=-1', '?offset=x', '?offset=1.5', '?offset=', '?offset=12345678', '?assignment=x', '?assignment=']) {
    assert.deepEqual(status(await get('admin', '/reports/completion' + q)), [400, 'bad_request'], q);
  }
  for (const p of paths(id).slice(1)) assert.equal((await get('admin', p + '?offset=x')).status, 400, p);
  assert.equal((await post('admin', '/reports/completion', {})).status, 405);
  await post('admin', `/assignments/${id}`, { status: 'cancelled' });
  for (const p of paths(id).slice(0, 3)) assert.deepEqual((await get('admin', p)).json.rows, [], p);
});

test('reports_are_given_500_rows_at_a_time', async (t) => {
  const { fx, db, give, get } = await school(t);
  await give({ group_id: fx.group.a });
  await db.query(`with u as (insert into app.users (auth_issuer, auth_subject) select $1, 'many-' || n from generate_series(1, 500) n returning id),
      m as (insert into app.memberships (tenant_id, user_id, role) select $2, id, 'learner' from u returning id)
    insert into app.group_members (tenant_id, group_id, membership_id) select $2, $3, id from m`, [ISS, fx.tenant.a, fx.group.a]);
  for (const p of ['/reports/completion', '/reports/sync-health']) {
    const first = (await get('admin', p)).json;
    assert.deepEqual([first.rows.length, first.next], [500, 500], p);
    const rest = (await get('admin', `${p}?offset=500`)).json;
    assert.deepEqual([rest.rows.length, rest.next], [1, null], p);
    assert.equal(new Set([...first.rows, ...rest.rows].map((r) => r.membership_id)).size, 501, p);
  }
});
