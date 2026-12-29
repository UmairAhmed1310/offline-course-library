// CFG-06: integration adapter framework, with a fictional connector. No network.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { connectorProblems, connectionProblems, mapRecord, withRetry, healthStatus, invoke, Retryable } from '../../config/integrations/adapter.mjs';

const schema = JSON.parse(readFileSync(new URL('../../config/extensions/extension.schema.json', import.meta.url), 'utf8'));
const base = JSON.parse(readFileSync(new URL('../../config/extensions/example.json', import.meta.url), 'utf8'));
const manifest = { ...base, id: 'org.example.roster', category: 'adapter', entry_points: [{ type: 'export-adapter', name: 'roster' }],
  permissions: ['report.export', 'network.request'], data_access: [{ category: 'report-data', purpose: 'Send completion', operations: ['export'] }],
  network_access: { required: true, destinations: ['api.example.org'] } };
const noSleep = async () => {};
function setup(run = async () => 'sent') {
  const calls = [], logs = [];
  const connector = { manifest, fields: ['courseId', 'percent', 'done'], operations: { send: { idempotent: true }, create: { idempotent: false } },
    run: async (...a) => { calls.push(a); return run(...a); }, health: async () => true };
  const conn = { schema: 'olib-connection/1', tenantId: 'example-centre', adapterId: manifest.id, adapterVersion: '1.0.0', enabled: true,
    destination: 'api.example.org', mapping: { courseId: 'course_code', percent: 'score' }, secretRefs: { token: 'EXAMPLE_TOKEN_REF' } };
  const d = '0'.repeat(64);
  const host = { schema, facts: { hostApiVersion: '1.0.0', artifactDigest: d, approvedDigest: d, state: 'approved', tenantEnabled: true, approved: [] },
    approvedPermissions: [...manifest.permissions], enabledPermissions: [...manifest.permissions],
    resolveSecret: async () => ['made', 'up'].join('-'), log: r => logs.push(r), retry: { sleep: noSleep, timeoutMs: 20 } };
  const go = (op = 'send', rec = { courseId: 'c1', percent: 80, name: 'private' }, t = 'example-centre') => invoke(connector, conn, t, op, rec, host);
  return { connector, conn, host, calls, logs, go };
}

describe('CFG-06: a connection', () => {
  it('a good connector and connection have no problems', () => {
    const s = setup();
    assert.deepEqual(connectorProblems(s.connector, schema), []);
    assert.deepEqual(connectionProblems(s.conn, s.connector), []);
  });
  it('refuses bad connectors', () => {
    const c = setup().connector;
    for (const [x, code] of [[{ manifest: base }, 'bad_manifest'], [{ fields: ['__proto__'] }, 'bad_fields'], [{ operations: {} }, 'bad_operations'],
      [{ operations: { send: {} } }, 'bad_operations'], [{ run: 1 }, 'no_run'], [{ health: 1 }, 'no_health']]) assert.deepEqual(connectorProblems({ ...c, ...x }, schema), [code]);
  });
  it('refuses bad settings', () => {
    const { conn, connector } = setup();
    for (const [x, code] of [[{ tenantId: 'X' }, 'bad_tenant'], [{ adapterVersion: '2.0.0' }, 'wrong_adapter'], [{ enabled: 'yes' }, 'bad_enabled'],
      [{ destination: 'evil.example.net' }, 'destination_not_declared'], [{ mapping: { name: 'n' } }, 'bad_mapping'], [{ mapping: { courseId: 'a', percent: 'a' } }, 'bad_mapping'],
      [{ mapping: { courseId: 'constructor' } }, 'bad_mapping'], [{ secretRefs: { token: 'abc-123' } }, 'bad_secret_refs']]) assert.deepEqual(connectionProblems({ ...conn, ...x }, connector), [code]);
    assert.deepEqual(connectionProblems({ ...conn, password: 'x' }, connector), ['bad_connection']);
  });
  it('sends only mapped, simple fields', () => {
    assert.deepEqual(mapRecord({ a: 1, b: 'x', secret: 's', o: {}, n: NaN }, { a: 'A', o: 'O', n: 'N', missing: 'M' }), { A: 1 });
  });
});

describe('CFG-06: invoke', () => {
  it('passes mapped data and secrets, and logs no values', async () => {
    const s = setup();
    assert.deepEqual(await s.go(), { ok: true, value: 'sent', attempts: 1 });
    assert.deepEqual(s.calls[0][1], { course_code: 'c1', score: 80 });
    assert.equal(s.calls[0][2].secrets.token, 'made-up');
    assert.deepEqual(Object.keys(s.logs[0]).sort(), ['at', 'extensionId', 'operation', 'version']);
  });
  it('calls nothing when any check fails', async () => {
    const cases = [
      [s => s.go('send', {}, 'other-tenant'), 'wrong_tenant'],
      [s => { s.conn.enabled = false; return s.go(); }, 'disabled'],
      [s => { s.host.facts.state = 'revoked'; return s.go(); }, 'not_approved'],
      [s => { s.host.enabledPermissions = ['report.export']; return s.go(); }, 'permission_not_granted'],
      [s => s.go('delete'), 'unknown_operation'],
      [s => s.go('toString'), 'unknown_operation'],
      [s => { s.host.resolveSecret = async () => ''; return s.go(); }, 'secret_missing'],
      [s => { s.host.resolveSecret = async () => { throw new Error('vault'); }; return s.go(); }, 'secret_missing'],
      [s => { s.conn.destination = 'x.example.net'; return s.go(); }, 'bad_connection'],
      [s => { s.connector.run = null; return s.go(); }, 'bad_connector'],
    ];
    for (const [act, code] of cases) { const s = setup(); assert.equal((await act(s)).code, code, code); assert.equal(s.calls.length, 0, code); }
  });
  it('never returns or logs an error message, and survives a broken log', async () => {
    const s = setup(async () => { throw new Error('zzsecret'); });
    const r = await s.go();
    assert.deepEqual(r, { ok: false, code: 'failed', attempts: 1 });
    assert.ok(!JSON.stringify([r, s.logs]).includes('zzsecret'));
    s.host.log = () => { throw new Error('full'); };
    assert.equal((await s.go()).code, 'failed');
  });
});

describe('CFG-06: retries and health', () => {
  const busy = () => { throw new Retryable('busy'); };
  it('retries an idempotent operation with growing delays, up to a limit', async () => {
    const waits = [];
    const r = await withRetry(busy, { idempotent: true, sleep: async ms => waits.push(ms) });
    assert.deepEqual(r, { ok: false, code: 'unavailable', attempts: 3 });
    assert.deepEqual(waits, [500, 1000]);
    assert.equal((await withRetry(busy, { idempotent: true, attempts: 99, sleep: noSleep })).attempts, 5);
    let n = 0;
    assert.deepEqual(await withRetry(() => (++n < 2 ? busy() : 'ok'), { idempotent: true, sleep: noSleep }), { ok: true, value: 'ok', attempts: 2 });
  });
  it('never repeats a non-idempotent operation', async () => {
    const s = setup(async () => busy());
    assert.deepEqual(await s.go('create'), { ok: false, code: 'outcome_unknown', attempts: 1 });
    assert.equal(s.calls.length, 1);
  });
  it('times out and tells the connector to stop', async () => {
    let signal;
    const r = await withRetry(sig => { signal = sig; return new Promise(() => {}); }, { idempotent: false, timeoutMs: 10 });
    assert.equal(r.code, 'outcome_unknown');
    assert.equal(signal.aborted, true);
  });
  it('reports health from recent results', () => {
    assert.equal(healthStatus([]), 'unknown');
    assert.equal(healthStatus([true, true]), 'healthy');
    assert.equal(healthStatus([false, false]), 'degraded');
    assert.equal(healthStatus([true, false, false]), 'degraded');
    assert.equal(healthStatus([true, false, false, false]), 'down');
    assert.equal(healthStatus([false, ...Array(10).fill(true)]), 'healthy');
  });
});
