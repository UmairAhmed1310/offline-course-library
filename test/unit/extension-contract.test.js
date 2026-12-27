// CFG-05: extension contract olib-extension/1.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CATEGORY, TRANSITIONS, validateManifest, checkActivation, grantedPermissions, canTransition, diagnosticRecord, compareVersions, assertSupported } from '../../config/extensions/extension-contract.mjs';

const read = p => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
const schema = JSON.parse(read('config/extensions/extension.schema.json'));
const example = JSON.parse(read('config/extensions/example.json'));
const doc = read('docs/EXTENSION-CONTRACT.md');
const make = (change = () => {}) => { const m = structuredClone(example); change(m); return m; };
const codes = m => validateManifest(m, schema).errors.map(e => `${e.path}:${e.code}`);
const net = m => { m.category = 'adapter'; m.entry_points = [{ type: 'export-adapter', name: 'x' }]; m.permissions = ['network.request']; m.data_access = []; m.network_access = { required: true, destinations: ['api.example.org'] }; };
const facts = (x = {}) => ({ hostApiVersion: '1.2.0', artifactDigest: '0'.repeat(64), approvedDigest: '0'.repeat(64), state: 'approved', tenantEnabled: true, approved: [], ...x });
const why = (f, m = example) => checkActivation(m, schema, f).reason;

describe('CFG-05: manifest', () => {
  it('accepts the example and a network adapter', () => {
    assert.deepEqual(validateManifest(example, schema), { ok: true, errors: [] });
    assert.deepEqual(codes(make(net)), []);
  });
  it('requires every field', () => {
    for (const k of Object.keys(example)) assert.ok(codes(make(m => delete m[k])).includes(`$.${k}:missing`), k);
  });
  it('refuses unknown fields, including self-granted approval, at every level', () => {
    for (const k of ['approved', 'granted_permissions', 'script', 'code']) assert.deepEqual(codes(make(m => { m[k] = 1; })), [`$.${k}:unknown_field`]);
    assert.deepEqual(codes(make(m => { m.entry_points[0].src = 'x.js'; })), ['$.entry_points[0].src:unknown_field']);
    assert.deepEqual(codes(JSON.parse(JSON.stringify(example).replace('{', '{"__proto__":{},'))), ['$.__proto__:unknown_field']);
  });
  it('never repeats a given value', () => {
    const out = JSON.stringify(validateManifest(make(m => { m.name = '<zzmarker>'; m['zz marker !'] = 'zzmarker'; }), schema));
    assert.ok(!out.includes('zzmarker') && !out.includes('zz marker'));
  });
  it('refuses prohibited and unknown permissions', () => {
    for (const p of ['tenant.settings.write', 'learner.record.read', 'learner.record.write', 'admin']) assert.ok(codes(make(m => m.permissions.push(p))).includes('$.permissions[2]:not_allowed'), p);
  });
  it('limits permissions and entry points to the category', () => {
    assert.ok(codes(make(m => m.permissions.push('file.export'))).includes('$.permissions[2]:not_for_category'));
    assert.ok(codes(make(m => { m.entry_points[0].type = 'export-adapter'; })).includes('$.entry_points[0].type:not_for_category'));
    assert.ok(!CATEGORY.renderer.permissions.includes('network.request') && !CATEGORY.workflow.permissions.includes('network.request'));
  });
  it('data_access and permissions must match both ways', () => {
    assert.deepEqual(codes(make(m => m.data_access.pop())), ['$.data_access:missing_for_permission']);
    assert.deepEqual(codes(make(m => m.data_access.push({ category: 'report-data', purpose: 'p', operations: ['read'] }))), ['$.data_access:without_permission']);
  });
  it('network declaration must be consistent', () => {
    for (const change of [m => { m.network_access.required = false; }, m => { m.network_access.destinations = []; }, m => { m.permissions = []; }]) {
      assert.deepEqual(codes(make(x => { net(x); change(x); })), ['$.network_access:inconsistent']);
    }
    assert.deepEqual(codes(make(m => { m.network_access.destinations = ['api.example.org']; })), ['$.network_access:inconsistent']);
  });
  it('destinations are plain host names', () => {
    for (const d of ['https://a.example.org', '*.example.org', 'localhost', '10.0.0.1', 'a.example.org/x', 'A.example.org']) {
      assert.ok(codes(make(m => { net(m); m.network_access.destinations = [d]; })).includes('$.network_access.destinations[0]:format'), d);
    }
  });
  it('versions, identifiers, digest and host range', () => {
    for (const v of ['1.0', '01.0.0', '1.x', 'v1.0.0', '1.0.0\n']) assert.ok(codes(make(m => { m.version = v; })).includes('$.version:format'), v);
    for (const id of ['single', 'Org.x', 'org..x', 'org.x ']) assert.ok(codes(make(m => { m.id = id; })).includes('$.id:format'), id);
    assert.ok(codes(make(m => { m.integrity.digest = 'abc'; })).includes('$.integrity.digest:format'));
    for (const v of ['1.0.0', '0.9.0']) assert.deepEqual(codes(make(m => { m.host_api.below_version = v; })), ['$.host_api:empty_range']);
    assert.equal(compareVersions('1.10.0', '1.9.0'), 1);
  });
  it('dependencies: no self, no duplicates, no ranges', () => {
    const d = { id: 'org.example.base', version: '1.0.0' };
    assert.deepEqual(codes(make(m => { m.dependencies = [d]; })), []);
    assert.deepEqual(codes(make(m => { m.dependencies = [{ ...d, id: m.id }]; })), ['$.dependencies:self_dependency']);
    assert.deepEqual(codes(make(m => { m.dependencies = [d, { ...d, version: '2.0.0' }]; })), ['$.dependencies:duplicate']);
    assert.deepEqual(codes(make(m => { m.dependencies = [d, { version: '1.0.0', id: d.id }]; })), ['$.dependencies:duplicate']);
    assert.ok(codes(make(m => { m.dependencies = [{ ...d, version: '^1.0.0' }]; })).includes('$.dependencies[0].version:format'));
    assert.ok(codes(make(m => m.data_access.push({ operations: ['read'], purpose: m.data_access[0].purpose, category: 'course-content' }))).includes('$.data_access:duplicate'));
  });
  it('bad input never throws, and errors are capped', () => {
    for (const v of [null, undefined, 1, 'x', [], new Map(), new Date()]) assert.equal(validateManifest(v, schema).ok, false);
    const many = make(m => { for (let i = 0; i < 500; i++) m['k' + i] = 1; });
    assert.equal(validateManifest(many, schema).errors.length, 50);
  });
  it('a schema the checker cannot fully enforce is an error', () => {
    assert.throws(() => assertSupported({ type: 'string', format: 'uri' }));
    assert.throws(() => assertSupported({ type: 'object', properties: {} }));
    assert.throws(() => assertSupported({ type: 'string', enum: ['a'], maxItems: 1 }));
  });
});

describe('CFG-05: activation and grants fail closed', () => {
  it('allows only when every host fact agrees', () => {
    assert.deepEqual(checkActivation(example, schema, facts()), { ok: true, reason: '' });
    assert.equal(why(facts({ state: 'deprecated' })), '');
    assert.equal(why(undefined), 'host_version_unknown');
  });
  it('gives a reason for each refusal', () => {
    for (const v of ['0.9.9', '2.0.0', '3.0.0']) assert.equal(why(facts({ hostApiVersion: v })), 'host_incompatible');
    assert.equal(why(facts({ hostApiVersion: '1.x' })), 'host_version_unknown');
    for (const state of ['draft', 'submitted', 'suspended', 'revoked', 'removed', 'rejected', undefined]) assert.equal(why(facts({ state })), 'not_approved');
    for (const tenantEnabled of [false, undefined, 'true', 1]) assert.equal(why(facts({ tenantEnabled })), 'not_enabled_for_tenant');
    assert.equal(why(facts({ artifactDigest: '1'.repeat(64) })), 'integrity');
    assert.equal(why(facts({ approvedDigest: '1'.repeat(64) })), 'integrity');
    assert.equal(why(facts(), make(m => { m.extra = 1; })), 'invalid_manifest');
  });
  it('needs every dependency at the exact version', () => {
    const m = make(x => { x.dependencies = [{ id: 'org.example.base', version: '1.0.0' }]; });
    assert.equal(why(facts(), m), 'dependency');
    assert.equal(why(facts({ approved: [null, { id: 'org.example.base', version: '1.0.1' }] }), m), 'dependency');
    assert.equal(why(facts({ approved: [{ id: 'org.example.base', version: '1.0.0' }] }), m), '');
  });
  it('grants only the overlap of requested, approved and enabled', () => {
    const all = [...example.permissions, 'file.export'];
    assert.deepEqual(grantedPermissions(example, schema, all, all), example.permissions);
    assert.deepEqual(grantedPermissions(example, schema, all, ['activity.read']), ['activity.read']);
    assert.deepEqual(grantedPermissions(example, schema, ['activity.read'], all), ['activity.read']);
    assert.deepEqual(grantedPermissions(example, schema, undefined, all), []);
    assert.deepEqual(grantedPermissions(example, schema, all, 'activity.read'), []);
    assert.deepEqual(grantedPermissions(make(m => { m.extra = 1; }), schema, all, all), []);
  });
  it('a revoked release never comes back', () => {
    assert.deepEqual(TRANSITIONS.revoked, ['removed']);
    assert.ok(canTransition('submitted', 'approved') && canTransition('suspended', 'approved'));
    for (const [a, b] of [['draft', 'approved'], ['revoked', 'approved'], ['removed', 'draft'], ['rejected', 'submitted'], ['__proto__', 'approved'], [undefined, 'draft']]) assert.equal(canTransition(a, b), false);
  });
  it('the diagram in the document lists exactly these transitions', () => {
    const drawn = [...doc.matchAll(/^\s{2}(\w+) --> (\w+)$/gm)].map(m => `${m[1]}>${m[2]}`).sort();
    assert.deepEqual(drawn, Object.entries(TRANSITIONS).flatMap(([a, list]) => list.map(b => `${a}>${b}`)).sort());
  });
});

describe('CFG-05: diagnostics', () => {
  it('keeps only listed fields in a narrow format', () => {
    const good = { extensionId: 'org.example.x', version: '1.0.0', errorCode: 'timed_out', durationMs: 5, fallbackUsed: true };
    assert.deepEqual(diagnosticRecord({ ...good, token: 'abc', learner: 'x', message: 'y', tenantId: 't' }), good);
    assert.deepEqual(diagnosticRecord({ errorCode: 'Bad thing: abc', correlationId: 'person@example.org', durationMs: -1, fallbackUsed: 'yes' }), {});
    assert.deepEqual(diagnosticRecord(null), {});
  });
});
