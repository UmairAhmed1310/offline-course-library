// The class, assignment and report routes against a real Postgres and the real adapter, where types and error
// details differ from PGlite. Run through ../postgres-integration.sh.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { openDatabase } from '../../server/pg.js';
import { createApiServer } from '../../server/app.js';
import { verifyJwt } from '../../auth/jwt.js';
import { makeKey, jwksOf, signJwt, ISS, AUD } from '../auth-helpers.js';
import { HASH, publish, grant } from '../release-fixtures.js';

const host = process.env.OLIB_PG_HOST;
const owner = new pg.Pool({ host, database: 'postgres', user: 'postgres' });
const key = makeKey('ES256');
const login = (user) => ({ host, database: 'postgres', user });
after(async () => { await owner.end(); });

test('classes_members_assignments_and_reports_over_http', async (t) => {
  const one = async (sql, p) => (await owner.query(sql, p)).rows[0].id;
  const tenant = await one(`insert into app.tenants (slug, name) values ('tenant-routes', 'R') returning id`);
  const member = {};
  for (const [k, role] of [['boss', 'org_owner'], ['pupil', 'learner']]) {
    const user = await one(`insert into app.users (auth_issuer, auth_subject) values ($1, $2) returning id`, [ISS, 'routes-' + k]);
    member[k] = await one(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, $3) returning id`, [tenant, user, role]);
  }
  const db = await openDatabase({ identity: login('olib_identity'), request: login('olib_request'), limiter: login('olib_limiter') });
  const server = createApiServer({ db, verify: (x) => verifyJwt(x, { jwks: jwksOf(key), issuer: ISS, audience: AUD }), allowedIssuers: [ISS], addressSecret: randomBytes(32).toString('hex') });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(async () => { server.closeAllConnections(); server.close(); await db.close(); });
  const call = async (who, path, body) => {
    const now = Math.floor(Date.now() / 1000);
    const jwt = signJwt(key, { iss: ISS, aud: AUD, sub: 'routes-' + who, iat: now - 10, exp: now + 600 });
    const res = await fetch(`http://127.0.0.1:${server.address().port}/v1/tenants/${tenant}${path}`, {
      method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
      headers: { authorization: ['Bearer', jwt].join(' '), 'content-type': 'application/json' },
    });
    return { status: res.status, json: await res.json() };
  };
  // The release to be assigned, put in the registry by the database owner.
  const query = (sql, p) => owner.query(sql, p);
  await publish(query, 'algebra', { sequence: 9007199254740991 });
  await grant(query, tenant, 'algebra');
  // Few calls on purpose: another test file lowers the per-member limit while this one runs.
  const made = await call('boss', '/groups', { kind: 'class', name: 'One' });
  assert.equal(made.status, 201);
  assert.equal((await call('boss', `/groups/${made.json.id}/members`, { membership_id: member.pupil })).status, 200);
  const release = { course_id: 'algebra', course_version: '1.0', release_sequence: 9007199254740991, package_hash: HASH, group_id: made.json.id, due_at: '2027-01-31T17:00:00+05:00' };
  const given = await call('boss', '/assignments', release);
  assert.deepEqual([given.status, given.json.release_sequence, given.json.due_at], [201, 9007199254740991, '2027-01-31T12:00:00.000Z']);
  const again = await call('boss', '/assignments', release);
  const unpublished = await call('boss', '/assignments', { ...release, course_id: 'history' });
  assert.deepEqual([unpublished.status, unpublished.json.error], [409, 'release_not_available']);
  assert.deepEqual([again.status, again.json.error], [409, 'already_assigned']);
  const mine = await call('pupil', '/me/assignments');
  assert.deepEqual(mine.json.assignments.map((a) => [a.course_id, a.release_sequence]), [['algebra', 9007199254740991]]);
  const report = await call('boss', '/reports/completion');
  assert.deepEqual(report.json.rows.map((r) => [r.status, r.items_done, r.items_total]), [['not_started', 0, null]]);
  const health = await call('boss', '/reports/sync-health');
  assert.deepEqual(health.json.rows.map((r) => [r.membership_id, r.last_synced_at, r.events_7d]), [[member.pupil, null, 0]]);
  const scores = await call('boss', `/reports/assignments/${given.json.id}/assessment`);
  assert.deepEqual([scores.status, scores.json], [200, { rows: [], next: null }]);
  const last = await call('boss', `/members/${member.boss}`, { role: 'learner' });
  assert.deepEqual([last.status, last.json.error], [409, 'last_owner']);
  // Package registry (API-05): the real request login may read the two tables; algebra is granted above.
  const releases = await call('boss', '/releases');
  assert.deepEqual([releases.status, releases.json.releases.map((r) => [r.course_id, r.sequence])], [200, [['algebra', 9007199254740991]]]);
  const none = await call('pupil', '/releases/algebra/1');
  assert.deepEqual([none.status, none.json.error], [404, 'not_found']);
  const log = (await call('boss', '/audit')).json.entries;
  assert.ok(log.length > 1 && log.every((e) => typeof e.id === 'string' && !JSON.stringify(e.detail).includes('user_id')));
  const older = await call('boss', `/audit?before=${log[0].id}`);
  assert.deepEqual(older.json.entries.map((e) => e.id), log.slice(1).map((e) => e.id));
});
