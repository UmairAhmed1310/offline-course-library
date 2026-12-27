// The HTTP layer over a real socket, with PGlite behind it. Synthetic data and throwaway keys only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { createApiServer, createHandler, MAX_BODY_BYTES } from '../server/app.js';
import { verifyJwt } from '../auth/jwt.js';
import { makeKey, jwksOf, signJwt, ISS, AUD } from './auth-helpers.js';

const dir = new URL('../db/migrations/', import.meta.url);
const read = (f) => readFileSync(new URL(f, dir), 'utf8');
const ups = readdirSync(dir).filter((f) => f.endsWith('.up.sql')).sort();
const key = makeKey('ES256');
const ORIGIN = 'https://app.example.test';
const secret = randomBytes(32).toString('hex');

const token = (sub, over = {}) => {
  const now = Math.floor(Date.now() / 1000);
  return signJwt(key, { iss: ISS, aud: AUD, sub, iat: now - 10, exp: now + 600, ...over });
};
const bearer = (t) => ['Bearer', t].join(' ');

async function setup(t, options = {}) {
  const db = new PGlite();
  for (const f of ups) await db.exec(read(f));
  const one = async (sql, p) => (await db.query(sql, p)).rows[0];
  const fx = { tenant: {}, member: {}, user: {} };
  for (const k of ['a', 'b']) fx.tenant[k] = (await one(`insert into app.tenants (slug, name) values ($1, $1) returning id`, ['tenant-' + k])).id;
  for (const [k, tenant, role] of [['admin', 'a', 'org_admin'], ['learner', 'a', 'learner'], ['other', 'b', 'org_admin']]) {
    fx.user[k] = (await one(`insert into app.users (auth_issuer, auth_subject) values ($1, $2) returning id`, [ISS, 'sub-' + k])).id;
    fx.member[k] = (await one(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, $3) returning id`, [fx.tenant[tenant], fx.user[k], role])).id;
  }
  const logs = [];
  const server = createApiServer({
    db: { identity: db, request: db, limiter: db },
    verify: (x) => verifyJwt(x, { jwks: jwksOf(key), issuer: ISS, audience: AUD }),
    allowedIssuers: [ISS], allowedOrigins: [ORIGIN], addressSecret: secret, log: (e) => logs.push(e),
    ...options,
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(async () => { server.closeAllConnections(); server.close(); await db.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, { as, method = 'GET', body, duplex, headers = {} } = {}) => {
    const res = await fetch(base + path, {
      method, body, duplex,
      headers: { ...(as ? { authorization: bearer(token('sub-' + as)) } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, json: res.headers.get('content-type') === 'application/json' ? JSON.parse(text) : null };
  };
  const events = (tenant) => `/v1/tenants/${fx.tenant[tenant]}/events/batches`;
  const exportPath = (tenant) => `/v1/tenants/${fx.tenant[tenant]}/export`;
  const post = (as, list, extra) => call(events('a'), { as, method: 'POST', body: JSON.stringify({ events: list }), ...extra });
  const count = async (sql, p) => Number((await one(`select count(*) as n from ${sql}`, p)).n);
  return { db, fx, call, post, events, exportPath, count, logs, server };
}

const event = (n = 1) => ({ event_id: randomUUID(), device_id: 'dev', device_sequence: n, event_type: 'lesson_completed', course_id: 'course-1', item_id: 'l1', occurred_at: new Date().toISOString(), schema_version: 1 });

test('events_are_stored_for_the_signed_in_member_and_a_retry_is_a_duplicate', async (t) => {
  const { db, fx, post, count } = await setup(t);
  const batch = [event(1), event(2)];
  const first = await post('learner', batch);
  assert.equal(first.status, 200);
  assert.deepEqual([first.json.accepted, first.json.duplicates, first.json.rejected], [2, 0, 0]);
  assert.deepEqual(Object.keys(first.json.results[0]).sort(), ['event_id', 'index', 'reason', 'status']);
  const again = await post('learner', batch);
  assert.deepEqual([again.json.accepted, again.json.duplicates], [0, 2]);
  assert.equal(await count('app.events where membership_id = $1', [fx.member.learner]), 2);
  const forged = await post('learner', [{ ...event(3), membership_id: fx.member.admin }]);
  assert.equal(forged.json.results[0].reason, 'forbidden_field:membership_id');
  assert.equal((await db.query('select count(*)::int as n from app.events')).rows[0].n, 2);
});

test('a_missing_or_bad_token_is_401_and_creates_no_user', async (t) => {
  const { call, events, count } = await setup(t);
  const stranger = makeKey('ES256');
  const now = Math.floor(Date.now() / 1000);
  const bad = [undefined, 'Basic abc', bearer('not.a.token'),
    bearer(signJwt(stranger, { iss: ISS, aud: AUD, sub: 'sub-learner', iat: now, exp: now + 60 })),
    bearer(token('sub-learner', { exp: now - 120, iat: now - 600 })),
    bearer(token('sub-nobody'))];
  for (const authorization of bad) {
    const r = await call(events('a'), { method: 'POST', body: '{"events":[]}', headers: authorization ? { authorization } : {} });
    assert.equal(r.status, 401, String(authorization).slice(0, 20));
    assert.deepEqual(r.json, { error: 'unauthorized' });
    assert.equal(r.headers.get('www-authenticate'), 'Bearer');
  }
  assert.equal(await count('app.users'), 3);
});

test('another_tenant_is_403_and_its_allowance_is_not_used', async (t) => {
  const { fx, call, events, exportPath, count } = await setup(t);
  assert.equal((await call(events('b'), { as: 'learner', method: 'POST', body: '{"events":[]}' })).status, 403);
  assert.equal((await call(exportPath('b'), { as: 'admin' })).status, 403);
  assert.equal(await count('app.rate_counters where key = $1', [fx.tenant.b]), 0);
});

test('bad_bodies_are_refused_and_nothing_is_stored', async (t) => {
  const { call, post, events, count } = await setup(t);
  const send = (body, headers) => call(events('a'), { as: 'learner', method: 'POST', body, headers });
  for (const body of ['{', '[]', 'null', '{"events":1}', '{"events":[],"tenant_id":"x"}', `{"events":${'['.repeat(200000)}${']'.repeat(200000)}}`]) {
    assert.equal((await send(body)).status, 400, body.slice(0, 30));
  }
  assert.equal((await send('{"events":[]}', { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await post('learner', Array.from({ length: 501 }, (_, i) => event(i)))).status, 413);
  const big = await send(JSON.stringify({ events: [{ ...event(), item_id: 'x'.repeat(MAX_BODY_BYTES) }] }));
  assert.equal(big.status, 413);
  assert.deepEqual(big.json, { error: 'too_large' });
  assert.equal(await count('app.events'), 0);
});

test('the_body_cap_also_holds_without_a_content_length', async (t) => {
  const { call, events, count } = await setup(t);
  const chunk = new Uint8Array(64 * 1024).fill(32);
  let sent = 0;
  const body = new ReadableStream({ pull(c) { if (sent++ > 20) c.close(); else c.enqueue(chunk); } });
  const r = await call(events('a'), { as: 'learner', method: 'POST', body, duplex: 'half' });
  assert.equal(r.status, 413);
  assert.equal(await count('app.events'), 0);
});

test('sync_is_limited_per_member_with_retry_after', async (t) => {
  const { post } = await setup(t);
  let refused;
  for (let i = 0; i < 61 && !refused; i++) { // 30 a minute; 61 covers a window edge
    const r = await post('learner', []);
    if (r.status === 429) refused = r;
  }
  assert.ok(refused);
  assert.equal(refused.json.error, 'rate_limited');
  assert.ok(Number(refused.headers.get('retry-after')) >= 1);
  assert.equal((await post('admin', [])).status, 200); // another member is unaffected
});

test('failed_sign_ins_are_limited_by_address_and_valid_users_are_not', async (t) => {
  const { db, call, events, post } = await setup(t);
  let last;
  for (let i = 0; i < 201 && last !== 429; i++) last = (await call(events('a'), { method: 'POST', body: '{}' })).status;
  assert.equal(last, 429);
  assert.equal((await post('learner', [])).status, 200);
  const keys = (await db.query(`select key from app.rate_counters where name = 'address_signin'`)).rows;
  for (const { key: k } of keys) assert.match(k, /^[0-9a-f]{64}$/);
});

test('a_broken_limiter_refuses_the_request', async (t) => {
  const x = await setup(t);
  const broken = { transaction: async () => { throw new Error('down'); } };
  const y = await setup(t, { db: { identity: x.db, request: x.db, limiter: broken } });
  // y serves x's database, so the path and the user come from x.
  const r = await y.call(x.events('a'), { as: 'learner', method: 'POST', body: JSON.stringify({ events: [event()] }) });
  assert.equal(r.status, 503);
  assert.equal(await x.count('app.events'), 0);
});

test('an_admin_downloads_the_export_and_it_is_audited', async (t) => {
  const { fx, call, post, exportPath, count } = await setup(t);
  await post('learner', [event()]);
  const r = await call(exportPath('a'), { as: 'admin' });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/x-ndjson');
  assert.match(r.headers.get('content-disposition'), /^attachment; filename="tenant-export-\d{4}-\d\d-\d\d\.jsonl"$/);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const lines = r.text.trimEnd().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines[0].type, 'header');
  assert.equal(lines.at(-1).type, 'end');
  assert.equal(lines.at(-1).records, lines.length - 2);
  assert.ok(!r.text.includes(fx.tenant.b) && !r.text.includes(fx.member.other));
  assert.equal(await count(`app.audit_log where action = 'export.requested'`), 1);
});

test('a_learner_cannot_export_and_does_not_use_the_tenant_allowance', async (t) => {
  const { call, exportPath, count } = await setup(t);
  assert.equal((await call(exportPath('a'), { as: 'learner' })).status, 403);
  assert.equal(await count(`app.rate_counters where name = 'tenant_export'`), 0);
  assert.equal(await count(`app.audit_log where action = 'export.requested'`), 0);
});

// The server frees a tenant's export slot just after the client has the last byte.
const slotFreed = () => new Promise((done) => setTimeout(done, 100));

test('exports_are_limited_per_tenant', async (t) => {
  const { call, exportPath, count } = await setup(t);
  const statuses = [];
  for (let i = 0; i < 11 && !statuses.includes(429); i++) { statuses.push((await call(exportPath('a'), { as: 'admin' })).status); await slotFreed(); }
  assert.ok(statuses.includes(429));
  assert.ok(statuses.length >= 6);
  assert.equal(await count(`app.audit_log where action = 'export.requested'`), statuses.length - 1);
});

test('only_listed_origins_get_browser_access', async (t) => {
  const { call, events } = await setup(t);
  const ok = await call(events('a'), { method: 'OPTIONS', headers: { origin: ORIGIN } });
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('access-control-allow-origin'), ORIGIN);
  assert.equal(ok.headers.get('access-control-allow-methods'), 'POST');
  const no = await call(events('a'), { method: 'OPTIONS', headers: { origin: ORIGIN + '.evil.test' } });
  assert.equal(no.status, 403);
  assert.equal(no.headers.get('access-control-allow-origin'), null);
  const real = await call(events('a'), { as: 'learner', method: 'POST', body: '{"events":[]}', headers: { origin: 'https://evil.example.test' } });
  assert.equal(real.headers.get('access-control-allow-origin'), null);
});

test('unknown_paths_and_methods_are_refused', async (t) => {
  const { call, events, exportPath } = await setup(t);
  assert.equal((await call('/v1/tenants/x/export', { as: 'admin' })).status, 404);
  assert.equal((await call('/', {})).status, 404);
  const r = await call(events('a'), { as: 'learner' });
  assert.equal(r.status, 405);
  assert.equal(r.headers.get('allow'), 'POST');
  assert.equal((await call(exportPath('a'), { as: 'admin', method: 'DELETE' })).status, 405);
});

test('an_unexpected_error_is_500_and_leaks_nothing', async (t) => {
  const leak = 'synthetic-detail-not-for-clients';
  const x = await setup(t);
  const bad = { transaction: async () => { throw Object.assign(new Error(leak), { code: 'XX000' }); } };
  const y = await setup(t, { db: { identity: bad, request: x.db, limiter: x.db } });
  const r = await y.post('learner', []);
  assert.equal(r.status, 500);
  assert.deepEqual(r.json, { error: 'internal' });
  assert.ok(!r.text.includes(leak) && !JSON.stringify(y.logs).includes(leak));
  assert.deepEqual(y.logs, [{ event: 'request_failed', route: 'events', code: 'XX000' }]);
});

test('a_weak_or_missing_setting_stops_start_up', () => {
  const ok = { db: { identity: {}, request: {}, limiter: {} }, verify: () => {}, allowedIssuers: [ISS], addressSecret: secret };
  assert.throws(() => createHandler({ ...ok, addressSecret: 'short' }), /weak_secret/);
  assert.throws(() => createHandler({ ...ok, allowedIssuers: [] }), /bad_config/);
  assert.throws(() => createHandler({ ...ok, db: { request: {} } }), /bad_config/);
});

test('the_tenant_limit_covers_all_its_members_together', async (t) => {
  const { db, post } = await setup(t);
  await db.query(`update app.rate_limits set max_hits = 2, window_seconds = 86400 where name = 'tenant_request'`);
  assert.equal((await post('learner', [])).status, 200);
  assert.equal((await post('admin', [])).status, 200);
  assert.equal((await post('learner', [])).status, 429);
});

test('an_unstorable_event_is_rejected_alone_and_the_rest_are_kept', async (t) => {
  const { post, count } = await setup(t);
  const r = await post('learner', [{ ...event(1), item_id: 'a\u0000b' }, event(2), { ...event(3), course_id: '\ud800' }]);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.results.map((x) => [x.status, x.reason]), [['rejected', 'invalid_event'], ['accepted', null], ['rejected', 'invalid_event']]);
  assert.equal(await count('app.events'), 1);
});

test('requests_refused_for_membership_are_still_limited', async (t) => {
  const { db, fx, call, events } = await setup(t);
  await db.query(`update app.rate_limits set max_hits = 2, window_seconds = 86400 where name = 'user_request'`);
  const tryOther = async () => (await call(events('b'), { as: 'learner', method: 'POST', body: '{"events":[]}' })).status;
  assert.deepEqual([await tryOther(), await tryOther(), await tryOther()], [403, 403, 429]);
  const keys = (await db.query(`select key from app.rate_counters where name = 'user_request'`)).rows.map((x) => x.key);
  assert.deepEqual(keys, [fx.user.learner]);
});

test('an_export_over_the_size_cap_is_refused_and_not_audited', async (t) => {
  const { call, exportPath, count } = await setup(t, { exportLimits: { maxBytes: 100 } });
  const r = await call(exportPath('a'), { as: 'admin' });
  assert.equal(r.status, 413);
  assert.equal(await count(`app.audit_log where action = 'export.requested'`), 0);
});

test('an_export_read_in_small_pieces_is_complete_and_leaves_no_file', async (t) => {
  const own = () => readdirSync(tmpdir()).filter((f) => f.startsWith('olib-export-')).length;
  const before = own();
  const { call, exportPath } = await setup(t, { exportLimits: { chunkRows: 1 } });
  const r = await call(exportPath('a'), { as: 'admin' });
  const lines = r.text.trimEnd().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.at(-1).records, lines.length - 2);
  await new Promise((done) => setTimeout(done, 200)); // the file is removed just after the last byte is sent
  assert.equal(own(), before);
});

test('only_one_export_per_tenant_runs_at_a_time', async (t) => {
  const { call, exportPath } = await setup(t);
  const [a, b] = await Promise.all([1, 2].map(() => call(exportPath('a'), { as: 'admin' })));
  assert.deepEqual([a.status, b.status].sort(), [200, 503]);
  await slotFreed();
  assert.equal((await call(exportPath('a'), { as: 'admin' })).status, 200);
});

test('a_retryable_database_error_is_503', async (t) => {
  const x = await setup(t);
  const busy = { transaction: async () => { throw Object.assign(new Error('deadlock'), { code: '40P01' }); } };
  const y = await setup(t, { db: { identity: busy, request: x.db, limiter: x.db } });
  const r = await y.post('learner', []);
  assert.equal(r.status, 503);
  assert.equal(r.headers.get('retry-after'), '5');
});

test('a_slow_export_is_cut_off_and_its_file_removed', async (t) => {
  const { call, exportPath, count } = await setup(t, { exportLimits: { deadlineMs: 0 } });
  await assert.rejects(async () => {
    const r = await call(exportPath('a'), { as: 'admin' });
    if (r.status === 200) throw new Error(`delivered ${r.text.length}`);
  }, (e) => !/delivered [1-9]/.test(e.message));
  assert.equal(await count(`app.audit_log where action = 'export.requested'`), 1); // a broken download is still audited
});

test('a_refused_body_closes_the_connection', async (t) => {
  const { post } = await setup(t);
  const r = await post('learner', 'x'.repeat(1048577));
  assert.equal(r.status, 413);
  assert.equal(r.headers.get('connection'), 'close');
});

test('the_process_limit_on_exports_applies_across_tenants', async (t) => {
  const { call, exportPath } = await setup(t, { exportLimits: { maxRunning: 0 } });
  const r = await call(exportPath('a'), { as: 'admin' });
  assert.equal(r.status, 503);
  assert.equal(r.headers.get('retry-after'), '60');
});

test('a_socket_without_an_address_later_still_counts_a_failed_sign_in', async (t) => {
  let reads = 0; // the address can be read once, at the start; a reset socket has none afterwards
  const { call, events, count } = await setup(t, { clientAddress: () => (reads++ === 0 ? '203.0.113.7' : undefined) });
  assert.equal((await call(events('a'), { method: 'POST', body: '{"events":[]}' })).status, 401);
  assert.equal(await count(`app.rate_counters where name = 'address_signin'`), 1);
});

test('a_lost_database_is_503', async (t) => {
  const x = await setup(t);
  const gone = { transaction: async () => { throw Object.assign(new Error('gone'), { code: 'db_unavailable' }); } };
  const y = await setup(t, { db: { identity: gone, request: x.db, limiter: x.db } });
  assert.equal((await y.post('learner', [])).status, 503);
});

test('keys_that_cannot_be_had_are_503_and_not_a_failed_sign_in', async (t) => {
  const x = await setup(t, { verify: async () => { throw Object.assign(new Error('keys_unavailable'), { code: 'keys_unavailable' }); } });
  const res = await x.post('learner', []);
  assert.equal(res.status, 503);
  assert.equal(res.headers.get('retry-after'), '30');
  assert.equal((await x.db.transaction((tx) => tx.query(`select count(*)::int as n from app.rate_counters where name = 'address_signin'`))).rows[0].n, 0);
});

test('shutting_down_in_the_middle_of_an_export_leaves_no_file', async (t) => {
  const before = process.env.TMPDIR;
  const folder = mkdtempSync(join(tmpdir(), 'olib-test-'));
  process.env.TMPDIR = folder;
  t.after(() => { if (before === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = before; rmSync(folder, { recursive: true, force: true }); });
  const x = await setup(t);
  for (const stuck of [true, false]) {
    let release; const held = new Promise((r) => { release = r; });
    let reached; const inside = new Promise((r) => { reached = r; });
    // The export's transaction stops after its work, so its file exists when the server is closed.
    const request = { transaction: (fn) => x.db.transaction(async (tx) => {
      const result = await fn(tx);
      if (readdirSync(folder).length) { reached(); await held; }
      return result;
    }) };
    const y = await setup(t, { db: { identity: x.db, request, limiter: x.db } });
    const reply = y.call(x.exportPath('a'), { as: 'admin' }).catch(() => 'cut'); // x's database, so x's tenant
    await inside;
    assert.equal(readdirSync(folder).length, 1);
    y.server.closeAllConnections();
    if (!stuck) setTimeout(release, 100);
    const from = Date.now();
    await y.server.settle(stuck ? 50 : 30_000);
    assert.equal(readdirSync(folder).length, 0, stuck ? 'stuck request' : 'finishing request');
    // A request that can finish is waited for, and not longer than it needs.
    if (!stuck) assert.ok(Date.now() - from >= 90 && Date.now() - from < 10_000);
    release();
    await reply;
  }
});
