// API-03 tests: token -> user -> request context, against the database. Threat IDs: TI-1, AU-4, AU-5.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, as, asMember, errorOf } from './helpers.js';
import { verifyJwt } from '../auth/jwt.js';
import { resolveUser, authenticate } from '../auth/identity.js';
import { makeKey, jwksOf, signJwt, claims, ISS, AUD, NOW } from './auth-helpers.js';

const key = makeKey('RS256', 'k1');
const verifyOpts = { jwks: jwksOf(key), issuer: ISS, audience: AUD, now: NOW };
const verify = (t) => verifyJwt(t, verifyOpts);
const ALLOWED = [ISS, 'https://other-idp.example.test'];

// Run `fn(run)` in one transaction as app_identity, where run(sql, params) returns rows.
const identity = (db, fn) => as(db, 'app_identity', undefined, (tx) => fn(async (sql, params) => (await tx.query(sql, params)).rows));
const count = async (db) => Number((await db.query(`select count(*) c from app.users`)).rows[0].c);

test('first_sign_in_creates_the_user_once_and_later_sign_ins_reuse_it', async () => {
  const { db } = await freshDb();
  const before = await count(db);
  const c = claims({ sub: 'new-person' });
  const id1 = await identity(db, (run) => resolveUser(run, c, { allowedIssuers: ALLOWED }));
  const id2 = await identity(db, (run) => resolveUser(run, c, { allowedIssuers: ALLOWED }));
  assert.equal(id1, id2);
  assert.equal(await count(db), before + 1);
});

test('two_first_requests_at_the_same_time_still_make_one_user', async () => {
  const { db } = await freshDb();
  const before = await count(db);
  const c = claims({ sub: 'racer' });
  const ids = await Promise.all([1, 2, 3].map(() => identity(db, (run) => resolveUser(run, c, { allowedIssuers: ALLOWED }))));
  assert.equal(new Set(ids).size, 1);
  assert.equal(await count(db), before + 1);
});

test('no_automatic_linking: the same subject from another issuer is a different user (AU-4)', async () => {
  const { db } = await freshDb();
  const a = await identity(db, (run) => resolveUser(run, claims({ sub: 'same' }), { allowedIssuers: ALLOWED }));
  const b = await identity(db, (run) => resolveUser(run, claims({ sub: 'same', iss: 'https://other-idp.example.test' }), { allowedIssuers: ALLOWED }));
  assert.notEqual(a, b);
});

test('issuer_must_be_on_the_allow_list_and_email_must_not_be_unverified', async () => {
  const { db } = await freshDb();
  const before = await count(db);
  const e1 = await errorOf(() => identity(db, (run) => resolveUser(run, claims({ iss: 'https://evil.example.test' }), { allowedIssuers: ALLOWED })));
  assert.match(e1 ?? '', /issuer_not_allowed/);
  const e2 = await errorOf(() => identity(db, (run) => resolveUser(run, claims({ sub: 'unverified', email_verified: false }), { allowedIssuers: ALLOWED })));
  assert.match(e2 ?? '', /email_not_verified/);
  const e3 = await errorOf(() => identity(db, (run) => resolveUser(run, claims({ sub: 'nobody' }), { allowedIssuers: ALLOWED, createIfMissing: false })));
  assert.match(e3 ?? '', /unknown_user/);
  assert.equal(await count(db), before, 'nothing was created');
});

test('disabled_user_cannot_authenticate', async () => {
  const { db } = await freshDb();
  await identity(db, (run) => resolveUser(run, claims({ sub: 'soon-disabled' }), { allowedIssuers: ALLOWED }));
  await db.query(`update app.users set status = 'disabled' where auth_subject = 'soon-disabled'`);
  const err = await errorOf(() => identity(db, (run) => resolveUser(run, claims({ sub: 'soon-disabled' }), { allowedIssuers: ALLOWED })));
  assert.match(err ?? '', /user_disabled/);
});

test('no_email_or_name_is_stored', async () => {
  const { db } = await freshDb();
  await identity(db, (run) => resolveUser(run, claims({ sub: 'p1', email: 'person@example.test', name: 'A Person', email_verified: true }), { allowedIssuers: ALLOWED }));
  const cols = (await db.query(`select column_name from information_schema.columns where table_schema = 'app' and table_name = 'users' order by 1`)).rows.map((r) => r.column_name);
  assert.deepEqual(cols, ['auth_issuer', 'auth_subject', 'created_at', 'id', 'kind', 'status']);
  const dump = JSON.stringify((await db.query(`select * from app.users`)).rows);
  assert.ok(!dump.includes('person@example.test') && !dump.includes('A Person'));
});

// Full path: token -> user -> begin_request -> data.
const full = (db, token, tenantId, fn) => asMember2(db, token, tenantId, fn);
async function asMember2(db, token, tenantId, fn) {
  const { userId } = await authenticate(token, { verify, run: (sql, p) => identity(db, (run) => run(sql, p)), allowedIssuers: ALLOWED });
  return asMember(db, userId, tenantId, fn);
}

test('end_to_end: a known member authenticates and sees only their tenant (TI-1)', async () => {
  const { db, t, u } = await freshDb();
  // Link the fixture user u2 (member of tenant A) to a token subject.
  await db.query(`update app.users set auth_issuer = $1, auth_subject = 'learner-a' where id = $2`, [ISS, u.u2]);
  const token = signJwt(key, claims({ sub: 'learner-a' }));
  await full(db, token, t['tenant-a'], async (tx) => {
    const rows = (await tx.query(`select tenant_id from app.memberships`)).rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].tenant_id, t['tenant-a']);
  });
});

test('end_to_end: asking for a tenant you are not a member of fails, whatever the token says (TI-1)', async () => {
  const { db, t, u } = await freshDb();
  await db.query(`update app.users set auth_issuer = $1, auth_subject = 'learner-a' where id = $2`, [ISS, u.u2]);
  // The token even claims tenant B in extra fields. They are ignored.
  const token = signJwt(key, claims({ sub: 'learner-a', tenant_id: t['tenant-b'], app_metadata: { tenant_id: t['tenant-b'], role: 'org_admin' }, role: 'org_admin' }));
  const err = await errorOf(() => full(db, token, t['tenant-b'], async () => {}));
  assert.match(err ?? '', /no active membership/);
  // In their own tenant the claimed admin role is not used: the role comes from the membership.
  await full(db, token, t['tenant-a'], async (tx) => {
    assert.equal((await tx.query(`select current_setting('app.member_role') r`)).rows[0].r, 'learner');
  });
});

test('end_to_end: a brand-new person with a valid token has an account but no access', async () => {
  const { db, t } = await freshDb();
  const token = signJwt(key, claims({ sub: 'stranger' }));
  const err = await errorOf(() => full(db, token, t['tenant-a'], async () => {}));
  assert.match(err ?? '', /no active membership/);
});

test('end_to_end: an invalid or expired token never reaches the database (AU-3)', async () => {
  const { db, t } = await freshDb();
  const before = await count(db);
  for (const token of [signJwt(key, claims({ sub: 'ghost', exp: NOW - 1000 })), signJwt(makeKey('RS256', 'k1'), claims({ sub: 'ghost' })), 'garbage']) {
    const err = await errorOf(() => full(db, token, t['tenant-a'], async () => {}));
    assert.ok(err, 'must fail');
  }
  assert.equal(await count(db), before, 'no user row was created by a bad token');
});

test('end_to_end: removing the membership takes effect on the next request even with a valid token (AU-5)', async () => {
  const { db, t, u } = await freshDb();
  await db.query(`update app.users set auth_issuer = $1, auth_subject = 'learner-a' where id = $2`, [ISS, u.u2]);
  const token = signJwt(key, claims({ sub: 'learner-a' }));
  await full(db, token, t['tenant-a'], async () => {});
  await db.query(`update app.memberships set status = 'removed' where user_id = $1`, [u.u2]);
  const err = await errorOf(() => full(db, token, t['tenant-a'], async () => {}));
  assert.match(err ?? '', /no active membership/);
});
