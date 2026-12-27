// The adapter's own rules, with a stand-in pool. The real database is in test/postgres/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, poolConfig, runTransaction } from '../server/pg.js';

const fakePool = (answers = {}) => {
  const seen = [];
  const client = {
    on() {}, removeListener() {},
    release(broken) { seen.push(broken ? 'release:broken' : 'release'); },
    async query(sql) {
      seen.push(sql);
      const a = answers[sql];
      if (a instanceof Error) throw a;
      return a ?? { command: sql.toUpperCase(), rows: [] };
    },
  };
  return { seen, connect: async () => client };
};

test('it_resolves_only_when_the_server_says_commit', async () => {
  const good = fakePool();
  assert.equal(await runTransaction(good, async () => 7), 7);
  assert.deepEqual(good.seen, ['begin', 'commit', 'release']);
  const bad = fakePool({ commit: { command: 'ROLLBACK' } });
  await assert.rejects(runTransaction(bad, async () => 7), /not_committed/);
});

test('an_error_rolls_back_and_keeps_its_code', async () => {
  const pool = fakePool();
  await assert.rejects(runTransaction(pool, async () => { throw Object.assign(new Error('no'), { code: '42501' }); }), { code: '42501' });
  assert.deepEqual(pool.seen, ['begin', 'rollback', 'release']);
});

test('a_connection_that_cannot_roll_back_is_thrown_away', async () => {
  const pool = fakePool({ rollback: new Error('gone') });
  await assert.rejects(runTransaction(pool, async () => { throw new Error('x'); }), { code: 'db_unavailable' });
  assert.equal(pool.seen.at(-1), 'release:broken');
});

test('no_connection_is_reported_as_unavailable', async () => {
  await assert.rejects(runTransaction({ connect: async () => { throw new Error('timeout'); } }, async () => 1), { code: 'db_unavailable' });
});

test('a_remote_database_needs_verified_tls', () => {
  const remote = { host: 'db.example.test', user: 'olib_api', database: 'olib' };
  for (const ssl of [undefined, false, { rejectUnauthorized: false }, { checkServerIdentity: () => undefined }]) {
    assert.throws(() => poolConfig({ ...remote, ssl }), /tls_required/);
  }
  for (const ssl of ['require', 'no-verify', new (class Options {})()]) {
    assert.throws(() => poolConfig({ ...remote, ssl }), /bad_config/);
    assert.throws(() => poolConfig({ ...remote, host: 'localhost', ssl }), /bad_config/);
  }
  for (const ssl of [true, {}, { rejectUnauthorized: 0 }]) assert.equal(poolConfig({ ...remote, ssl }).ssl.rejectUnauthorized, true);
  const c = poolConfig({ ...remote, ssl: true });
  assert.deepEqual([c.statement_timeout, c.query_timeout, c.keepAlive], [15_000, 20_000, true]);
  assert.throws(() => poolConfig({ ...remote, ssl: true, stream: () => {} }), /bad_config/);
  assert.ok(poolConfig({ ...remote, host: '/var/run/postgresql' }));
  assert.throws(() => poolConfig({ ...remote, ssl: true, connectionString: 'postgres://x' }), /bad_config/);
  assert.throws(() => poolConfig({ host: 'localhost' }), /bad_config/);
});

test('a_stopping_server_is_unavailable_and_the_connection_is_thrown_away', async () => {
  const pool = fakePool();
  await assert.rejects(runTransaction(pool, async () => { throw Object.assign(new Error('admin'), { code: '57P01' }); }), { code: 'db_unavailable' });
  assert.equal(pool.seen.at(-1), 'release:broken');
});

test('an_unanswered_commit_is_never_success', async () => {
  const pool = fakePool({ commit: new Error('Query read timeout') });
  await assert.rejects(runTransaction(pool, async () => 7), { code: 'db_unavailable' });
  assert.deepEqual(pool.seen, ['begin', 'commit', 'release:broken']);
});

test('the_adapter_takes_exactly_one_connection_for_each_of_the_three_roles', async () => {
  const c = { host: 'localhost', user: 'u', database: 'olib' };
  for (const bad of [undefined, c, { identity: c, request: c }, { identity: c, request: c, limiter: c, owner: c }, { identity: c, request: c, other: c }]) {
    await assert.rejects(openDatabase(bad), /bad_config/);
  }
  // A bad third connection is refused before anything is opened.
  await assert.rejects(openDatabase({ identity: c, request: c, limiter: { ...c, host: 'db.example.test' } }), /tls_required/);
});
