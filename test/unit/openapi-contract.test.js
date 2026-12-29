import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
const doc = JSON.parse(read('docs/api/openapi.json'));
const S = doc.components.schemas;
const events = read('backend/db/migrations/0003_events.up.sql');
const assign = read('backend/db/migrations/0006_assignments.up.sql');
const report = read('backend/db/migrations/0007_reporting.up.sql');
const partner = read('backend/db/migrations/0015_partner_reports.up.sql');
const ops = Object.entries(doc.paths).flatMap(([path, m]) => Object.entries(m).map(([method, o]) => ({ path, method, ...o })));
const quoted = (s) => [...s.matchAll(/'([^']*)'/g)].map((m) => m[1]);
const same = (a, b) => assert.deepEqual([...a].sort(), [...b].sort());
const list = (name) => quoted(events.match(new RegExp(name + '\\s+constant text\\[\\] := array\\[([\\s\\S]*?)\\];'))[1]);
const check = (col) => quoted(events.match(new RegExp(col + ' in \\(([^)]*)\\)'))[1]);

test('event fields are exactly the ingest allow-list', () => {
  same(Object.keys(S.Event.properties), list('c_allowed'));
  assert.equal(S.Event.additionalProperties, false);
});

test('event allowed values match the table checks', () => {
  for (const col of ['event_type', 'outcome', 'mode']) same(S.Event.properties[col].enum, check(col));
});

test('rejection reasons match the ingest function', () => {
  const plain = [...events.matchAll(/v_reason := (?:coalesce\(v_reason, )?'([a-z_]+)'/g)].map((m) => m[1]);
  const expected = new Set([...plain, ...list('c_forbidden').map((f) => 'forbidden_field:' + f)]);
  same(S.EventResult.properties.reason.enum.filter((r) => r !== null), expected);
});

test('batch limit matches', () => {
  assert.equal(S.EventBatch.properties.events.maxItems, Number(events.match(/c_max_events constant int := (\d+)/)[1]));
});

test('new assignment fields are exactly the columns the request role may insert', () => {
  const cols = assign.match(/grant insert \(([^)]*)\) on app\.assignments/)[1].split(',').map((c) => c.trim());
  same(Object.keys(S.NewAssignment.properties), cols.filter((c) => c !== 'tenant_id'));
  same(S.NewAssignment.oneOf.flatMap((o) => o.required), ['group_id', 'membership_id']);
});

test('assignment response has every table column', () => {
  const body = assign.match(/create table app\.assignments \(\n([\s\S]*?)\n\);/)[1];
  const cols = [...body.matchAll(/^ {2}(?!primary|check|foreign|unique)([a-z_]+)\s/gm)].map((m) => m[1]);
  same(Object.keys(S.Assignment.properties), cols);
});

test('report rows match the function columns', () => {
  const pairs = { report_completion: 'Completion', report_module_progress: 'ModuleProgress', report_assessment: 'AssessmentItem', report_sync_health: 'SyncHealth' };
  for (const [fn, name] of Object.entries(pairs)) {
    const cols = report.match(new RegExp('function app\\.' + fn + '\\([^)]*\\)\\s+returns table \\(([\\s\\S]*?)\\)\\s+language'))[1];
    same(Object.keys(S[name].properties), cols.split(',').map((c) => c.trim().split(/\s+/)[0]));
  }
});

test('every operation is versioned, tenant scoped, authenticated and has the common errors', () => {
  assert.deepEqual(doc.security, [{ userToken: [] }]);
  assert.equal(new Set(ops.map((o) => o.operationId)).size, ops.length);
  for (const o of ops) {
    assert.ok(o.path.startsWith('/v1/tenants/{tenantId}/'), o.path);
    assert.equal(o.security, undefined, o.operationId + ' must not override security');
    for (const c of ['400', '401', '403', '429']) assert.ok(o.responses[c], o.operationId + ' ' + c);
    const declared = o.parameters.filter((p) => p.in === 'path').map((p) => p.name);
    same(declared, [...o.path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]));
  }
});

test('roles: partners read reports only, writes are admin only, reports are staff only', () => {
  for (const o of ops) {
    assert.equal(o['x-roles'].includes('integration'), o.path.includes('/reports/'), o.operationId);
    if (o.path.includes('/reports/')) {
      same(o['x-roles'], ['org_owner', 'org_admin', 'instructor', 'integration']);
      assert.equal(o.method, 'get');
      assert.ok(partner.includes('function ' + o['x-database-partner'] + '('), o.operationId);
    }
    if (/\/assignments(\/\{assignmentId\}\/cancel)?$/.test(o.path) && o.method === 'post') same(o['x-roles'], ['org_owner', 'org_admin']);
  }
});

test('all schema references resolve', () => {
  for (const m of JSON.stringify(doc).matchAll(/"#\/components\/schemas\/(\w+)"/g)) assert.ok(S[m[1]], m[1]);
});

test('the document says it is a draft that nothing implements', () => {
  assert.match(doc.info.description, /No server implements this/);
});
