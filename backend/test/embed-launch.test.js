// INT-01 one-time launch codes. PGlite only; synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, as, asMember, asAdmin, errorOf } from './helpers.js';
import { issueLaunch, redeemLaunch } from '../auth/launch.js';

const ORIGIN = 'https://portal.example.test';
const q = (tx) => async (sql, p) => (await tx.query(sql, p)).rows;

async function setup() {
  const fx = await freshDb();
  const { db, t } = fx;
  const svc = (await db.query(`insert into app.users (auth_issuer, auth_subject, kind) values ('https://idp.example.test', 'svc', 'service') returning id`)).rows[0].id;
  await db.query(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, 'integration')`, [t['tenant-a'], svc]);
  const issue = (over = {}, user = svc) => asMember(db, user, t['tenant-a'], (tx) =>
    issueLaunch(q(tx), { membershipId: fx.m.a_learner, parentOrigin: ORIGIN, allowedOrigins: [ORIGIN], ...over }));
  const redeem = (code) => as(db, 'app_identity', undefined, (tx) => redeemLaunch(q(tx), code));
  return { ...fx, svc, issue, redeem };
}
const fails = async (fn, re) => assert.match((await errorOf(fn)) ?? 'no error', re);

test('a code redeems once, to the learner and tenant it was issued for', async () => {
  const { t, u, issue, redeem } = await setup();
  const { code } = await issue({ courseId: 'c-1' });
  assert.deepEqual(await redeem(code), { userId: u.u2, tenantId: t['tenant-a'], parentOrigin: ORIGIN, courseId: 'c-1' });
  await fails(() => redeem(code), /launch_invalid/);
});

test('two simultaneous redemptions give one success', async () => {
  const { issue, redeem } = await setup();
  const { code } = await issue();
  const r = await Promise.allSettled([redeem(code), redeem(code)]);
  assert.deepEqual(r.map((x) => x.status).sort(), ['fulfilled', 'rejected']);
});

test('only the hash is stored; codes differ', async () => {
  const { db, issue } = await setup();
  const a = (await issue()).code; const b = (await issue()).code;
  assert.notEqual(a, b);
  const all = JSON.stringify((await db.query('select * from app.embed_launches')).rows);
  assert.ok(!all.includes(a) && !all.includes(b));
});

test('expired, unknown and malformed codes are refused', async () => {
  const { db, issue, redeem } = await setup();
  const { code } = await issue();
  await db.query(`update app.embed_launches set created_at = now() - interval '2 minutes', expires_at = now() - interval '1 second'`);
  for (const c of [code, 'A'.repeat(43), '', null, 'x'.repeat(5000)]) await fails(() => redeem(c), /launch_invalid/);
});

test('lifetime is 60 s by default, limited to 10..300 s', async () => {
  const { db, issue } = await setup();
  await issue();
  const s = (await db.query(`select extract(epoch from expires_at - created_at)::int s from app.embed_launches`)).rows[0].s;
  assert.equal(s, 60);
  for (const ttlSec of [9, 301, null]) await fails(() => issue({ ttlSec }), /bad ttl/);
});

test('origin must be on the tenant list and be an exact https origin', async () => {
  const { issue } = await setup();
  await fails(() => issue({ parentOrigin: 'https://evil.example.test' }), /origin_not_allowed/);
  await fails(() => issue({ allowedOrigins: undefined }), /origin_not_allowed/);
  for (const o of ['http://portal.example.test', 'https://*.example.test', 'https://portal.example.test/x']) {
    await fails(() => issue({ parentOrigin: o, allowedOrigins: [o] }), /check constraint/);
  }
});

test('only integration or admin may issue', async () => {
  const { u, svc, issue } = await setup();
  await issue({}, svc);
  await issue({}, u.u1);
  for (const user of [u.u2, u.u5]) await fails(() => issue({}, user), /launch not allowed/);
});

test('target must be an active learner of the same tenant (never staff)', async () => {
  const { db, m, issue } = await setup();
  for (const id of [m.a_admin, m.a_instructor, m.b_learner]) await fails(() => issue({ membershipId: id }), /launch not allowed/);
  await db.query(`update app.memberships set status = 'suspended' where id = $1`, [m.a_learner]);
  await fails(() => issue(), /launch not allowed/);
});

test('access removed or role raised after issue blocks redemption', async () => {
  for (const change of [
    (f) => f.db.query(`update app.memberships set status = 'removed' where id = $1`, [f.m.a_learner]),
    (f) => f.db.query(`update app.memberships set role = 'org_admin' where id = $1`, [f.m.a_learner]),
    (f) => f.db.query(`update app.users set status = 'disabled' where id = $1`, [f.u.u2]),
    (f) => f.db.query(`update app.tenants set status = 'suspended' where id = $1`, [f.t['tenant-a']]),
  ]) {
    const f = await setup();
    const { code } = await f.issue();
    await change(f);
    await fails(() => f.redeem(code), /launch_invalid/);
  }
});

test('no role can touch the table directly or call the wrong function', async () => {
  const { db, t } = await setup();
  for (const role of ['app_request', 'app_identity']) {
    await fails(() => as(db, role, t['tenant-a'], (tx) => tx.query('select * from app.embed_launches')), /permission denied/);
  }
  await fails(() => as(db, 'app_request', t['tenant-a'], (tx) => tx.query(`select * from app.redeem_embed_launch('x')`)), /permission denied/);
  await fails(() => as(db, 'app_identity', t['tenant-a'], (tx) => tx.query(`select app.create_embed_launch('x', null, 'x', null, 60)`)), /permission denied/);
});

test('old rows are cleared on the next issue; rollback removes only this feature', async () => {
  const { db, issue } = await setup();
  await issue();
  await db.query(`update app.embed_launches set created_at = now() - interval '2 days', expires_at = now() - interval '2 days'`);
  await issue();
  assert.equal((await db.query('select count(*)::int n from app.embed_launches')).rows[0].n, 1);
  await db.exec(readFileSync(new URL('../db/migrations/0013_embed_launch.down.sql', import.meta.url), 'utf8'));
  assert.equal((await db.query(`select to_regclass('app.embed_launches') r`)).rows[0].r, null);
  await asAdmin(db, 'a', async () => {});
});

test('erasing a learner removes their launch rows and leaves others', async () => {
  const { db, t, m, issue } = await setup();
  await issue();
  await issue({ membershipId: m.a_learner2 });
  await as(db, 'app_retention', undefined, (tx) => tx.query('select app.erase_member($1, $2)', [t['tenant-a'], m.a_learner]));
  const left = (await db.query('select membership_id from app.embed_launches')).rows.map((r) => r.membership_id);
  assert.deepEqual(left, [m.a_learner2]);
});
