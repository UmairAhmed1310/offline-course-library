// Redeeming on a real Postgres with separate connections. Run through ../postgres-integration.sh.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { codeHash, newCode } from '../../server/invite-code.js';

const host = process.env.OLIB_PG_HOST;
const owner = new pg.Pool({ host, database: 'postgres', user: 'postgres' });
const identity = new pg.Pool({ host, database: 'postgres', user: 'olib_identity', max: 8 });
after(async () => { await identity.end(); await owner.end(); });

const redeem = async (subject, hash) => {
  const c = await identity.connect();
  try {
    await c.query('begin');
    await c.query('set local role app_identity');
    await c.query('select app.redeem_invitation($1, $2, $3)', ['https://idp.example.test', subject, hash]);
    await c.query('commit');
    return 'joined';
  } catch (e) {
    await c.query('rollback');
    return e.message;
  } finally {
    c.release();
  }
};

test('many_people_redeeming_one_code_at_once_get_one_membership', async () => {
  const one = async (sql, p) => (await owner.query(sql, p)).rows[0].id;
  const tenant = await one(`insert into app.tenants (slug, name) values ('tenant-invite', 'I') returning id`);
  const user = await one(`insert into app.users (auth_issuer, auth_subject) values ('https://idp.example.test', 'invite-admin') returning id`);
  const admin = await one(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, 'org_admin') returning id`, [tenant, user]);
  for (let round = 0; round < 10; round += 1) {
    const hash = codeHash(newCode());
    await owner.query(`insert into app.invitations (tenant_id, code_hash, role, created_by, expires_at) values ($1, $2, 'learner', $3, now() + interval '1 hour')`, [tenant, hash, admin]);
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => redeem(`racer-${round}-${i}`, hash)));
    assert.deepEqual(results.sort(), ['invalid_code', 'invalid_code', 'invalid_code', 'invalid_code', 'invalid_code', 'joined'], `round ${round}`);
  }
  assert.equal(Number((await owner.query('select count(*) as n from app.memberships where tenant_id = $1', [tenant])).rows[0].n), 11);
});
