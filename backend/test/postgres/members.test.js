// Two owners stepping down or being erased at once, on a real Postgres. Run through ../postgres-integration.sh.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';

const host = process.env.OLIB_PG_HOST;
const owner = new pg.Pool({ host, database: 'postgres', user: 'postgres' });
const request = new pg.Pool({ host, database: 'postgres', user: 'olib_request', max: 4 });
after(async () => { await request.end(); await owner.end(); });

const demote = async (tenant, userId, membership) => {
  const c = await request.connect();
  try {
    await c.query('begin');
    await c.query('set local role app_request');
    await c.query('select app.begin_request($1, $2)', [userId, tenant]);
    const { rowCount } = await c.query(`update app.memberships set role = 'learner' where id = $1`, [membership]);
    await c.query('select pg_sleep(0.05)');
    await c.query('commit');
    return rowCount ? 'demoted' : 'unchanged';
  } catch (e) {
    await c.query('rollback');
    return e.code;
  } finally {
    c.release();
  }
};

test('two_owners_demoting_each_other_at_once_leave_one_owner', async () => {
  const one = async (sql, p) => (await owner.query(sql, p)).rows[0].id;
  for (let round = 0; round < 10; round += 1) {
    const tenant = await one(`insert into app.tenants (slug, name) values ($1, 'O') returning id`, ['tenant-owners-' + round]);
    const owners = [];
    for (const k of ['x', 'y']) {
      const user = await one(`insert into app.users (auth_issuer, auth_subject) values ('https://idp.example.test', $1) returning id`, [`owner-${round}-${k}`]);
      owners.push({ user, member: await one(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, 'org_owner') returning id`, [tenant, user]) });
    }
    const [x, y] = owners;
    const results = await Promise.all([demote(tenant, x.user, y.member), demote(tenant, y.user, x.member)]);
    const left = (await owner.query(`select count(*)::int as n from app.memberships where tenant_id = $1 and role = 'org_owner' and status = 'active'`, [tenant])).rows[0].n;
    assert.equal(left, 1, `round ${round}: ${results}`);
    assert.equal(results.filter((r) => r === 'demoted').length, 1, `round ${round}: ${results}`);
  }
});

// Runs both at once, each holding its transaction open a moment after the change.
const erase = async (tenant, membership) => {
  const c = await owner.connect();
  try {
    await c.query('begin');
    await c.query('set local role app_retention');
    await c.query('select app.erase_member($1, $2)', [tenant, membership]);
    await c.query('select pg_sleep(0.05)');
    await c.query('commit');
    return 'erased';
  } catch (e) {
    await c.query('rollback');
    return e.code;
  } finally {
    c.release();
  }
};

test('erasing_an_owner_while_the_other_steps_down_or_is_erased_leaves_one_owner', async () => {
  const one = async (sql, p) => (await owner.query(sql, p)).rows[0].id;
  for (let round = 0; round < 20; round += 1) {
    const tenant = await one(`insert into app.tenants (slug, name) values ($1, 'E') returning id`, ['tenant-erase-' + round]);
    const owners = [];
    for (const k of ['x', 'y']) {
      const user = await one(`insert into app.users (auth_issuer, auth_subject) values ('https://idp.example.test', $1) returning id`, [`erase-${round}-${k}`]);
      owners.push({ user, member: await one(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, 'org_owner') returning id`, [tenant, user]) });
    }
    const [x, y] = owners;
    const results = await Promise.all([erase(tenant, x.member), round % 2 ? erase(tenant, y.member) : demote(tenant, y.user, y.member)]);
    const left = (await owner.query(`select count(*)::int as n from app.memberships where tenant_id = $1 and role = 'org_owner' and status = 'active'`, [tenant])).rows[0].n;
    assert.equal(left, 1, `round ${round}: ${results}`);
  }
});
