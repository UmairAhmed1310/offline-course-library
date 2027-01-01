// API-20: docs/api/sync-reasons.json must say what the server really does.
// PGlite only, not a real Postgres. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { freshDb, asMember } from './helpers.js';

const read = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
const table = JSON.parse(read('docs/api/sync-reasons.json'));
const openapi = JSON.parse(read('docs/api/openapi.json'));
const app = read('backend/server/app.js');
const sql = read('backend/db/migrations/0003_events.up.sql');
const codes = table.events.map((e) => e.code);
const sorted = (list) => [...new Set(list)].sort();

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const good = (n) => ({ event_id: uuid(n), device_id: 'dev-1', device_sequence: n, event_type: 'activity_completed', course_id: 'c', occurred_at: new Date().toISOString(), schema_version: 1 });
const ingest = (db, user, tenant, events) =>
  asMember(db, user, tenant, async (tx) => (await tx.query('select app.ingest_events($1::jsonb) r', [JSON.stringify({ events })])).rows[0].r);

// One event that earns each reason.
const EARNS = {
  not_an_object: 'text', unknown_field: { extra: 1 }, invalid_event_id: { event_id: 7 }, unsupported_schema_version: { schema_version: 2 },
  invalid_device_id: { device_id: '' }, invalid_device_sequence: { device_sequence: -1 }, invalid_course_id: { course_id: '' },
  invalid_event_type: { event_type: 'course_reset' }, invalid_package_hash: { package_hash: 'x' }, invalid_item_id: { item_id: '' },
  invalid_outcome: { outcome: 'ok' }, invalid_mode: { mode: 'exam' }, invalid_occurred_at: { occurred_at: 5 },
  occurred_at_out_of_range: { occurred_at: '2019-01-01T00:00:00.000Z' }, invalid_event: { event_id: 'abc' },
  conflict: { device_sequence: 1 }, // the sequence number of the event stored first
  'forbidden_field:tenant_id': { tenant_id: 'x' }, 'forbidden_field:learner_id': { learner_id: 'x' },
  'forbidden_field:membership_id': { membership_id: 'x' }, 'forbidden_field:user_id': { user_id: 'x' }, 'forbidden_field:role': { role: 'x' },
};

test('the table, the API description and the server name the same event reasons', () => {
  assert.equal(codes.length, new Set(codes).size, 'a code is listed twice');
  assert.deepEqual(sorted(codes), sorted(openapi.components.schemas.EventResult.properties.reason.enum.filter((r) => r !== null)));
  const named = [...(sql + app).matchAll(/(?:v_reason := (?:coalesce\(v_reason, )?|\.reason = )'([a-z_]+)'/g)].map((m) => m[1]);
  assert.deepEqual(sorted(named), sorted(codes.filter((c) => !c.startsWith('forbidden_field:'))));
});

test('the server gives every listed reason, and no other', async () => {
  assert.deepEqual(sorted(Object.keys(EARNS)), sorted(codes));
  const { db, t, u } = await freshDb();
  assert.equal((await ingest(db, u.u2, t['tenant-a'], [good(1)])).results[0].status, 'accepted');
  let n = 1;
  for (const [code, over] of Object.entries(EARNS)) {
    const e = typeof over === 'string' ? over : { ...good(++n), ...over };
    const [r] = (await ingest(db, u.u2, t['tenant-a'], [e])).results;
    assert.deepEqual([r.status, r.reason], ['rejected', code], code);
  }
  assert.equal(Number((await db.query('select count(*) c from app.events')).rows[0].c), 1, 'a rejected event was stored');
});

test('the three statuses are exactly those listed, and a changed resend keeps the first event', async () => {
  const { db, t, u } = await freshDb();
  const first = (await ingest(db, u.u2, t['tenant-a'], [good(1)])).results[0];
  const again = (await ingest(db, u.u2, t['tenant-a'], [{ ...good(1), course_id: 'changed' }])).results[0];
  const no = (await ingest(db, u.u2, t['tenant-a'], ['x'])).results[0];
  assert.deepEqual([first.status, again.status, no.status], table.event_statuses);
  assert.equal((await db.query('select course_id from app.events')).rows[0].course_id, 'c');
});

test('old releases and courses without a grant or assignment are accepted, as the contract says', async () => {
  const { db, t, u } = await freshDb();
  const e = { ...good(1), course_id: 'never-granted-or-assigned', package_hash: 'sha256:' + 'a'.repeat(64) };
  assert.equal((await ingest(db, u.u2, t['tenant-a'], [e])).results[0].status, 'accepted');
});

test('every failure status the sync route can send is listed and described', () => {
  // Read from app.js. 409, 410 and invalid_code belong to other routes.
  const inApp = [...app.matchAll(/(?:new Refusal\(|send\(res, )(\d{3}), (?:\{ error: )?'([a-z_]+)'/g)]
    .map((m) => [Number(m[1]), m[2]])
    .filter(([s, c]) => s >= 400 && s !== 409 && s !== 410 && c !== 'invalid_code');
  inApp.push([429, 'rate_limited']); // built by limits.js
  const listed = table.requests.map((r) => `${r.status} ${r.error}`);
  assert.deepEqual(sorted(listed), sorted(inApp.map(([s, c]) => `${s} ${c}`)));
  const described = Object.keys(openapi.paths['/v1/tenants/{tenantId}/events/batches'].post.responses).filter((s) => s !== '200');
  assert.deepEqual(sorted(described.concat('405')), sorted(table.requests.map((r) => String(r.status))));
});

test('each failure has one of the five actions, and the document names them', () => {
  const doc = read('docs/SYNC-CONTRACT.md');
  const want = { 400: 'stop', 401: 'sign_in', 403: 'stop', 404: 'stop', 405: 'stop', 413: 'split', 415: 'stop', 429: 'wait', 500: 'retry', 503: 'retry' };
  assert.deepEqual(Object.fromEntries(table.requests.map((r) => [r.status, r.action])), want);
  for (const [status, action] of Object.entries(want)) {
    const row = doc.split('\n').find((l) => l.startsWith(`| \`${action}\` |`));
    assert.ok(row?.includes(`\`${status}\``), `${status} is not in the ${action} row`);
  }
});

test('the texts for people name no field, id, code or other person', () => {
  for (const row of [...table.events, ...table.requests]) {
    assert.ok(row.learner.length > 0 && row.learner.length <= 160, row.code ?? row.error);
    assert.doesNotMatch(row.learner, /_|\b(tenant|membership|uuid|sql|token|another (user|learner))\b/i);
  }
});

test('the client on main refuses with no code the table does not know', () => {
  const src = read('index.html');
  const body = src.slice(src.indexOf('function evCheck('), src.indexOf('const evItemId='));
  const client = [...body.matchAll(/return'([a-z_]+)(:?)'/g)].filter((m) => !m[2]).map((m) => m[1]);
  assert.ok(client.length > 10, 'evCheck was not read');
  for (const code of client) assert.ok(codes.includes(code), code);
});
