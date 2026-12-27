// CFG-09: ownership register and build gate.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { componentProblems, mayStartBuild, CLASSES } from '../../config/ip/ip-gate.mjs';

const TODAY = '2026-12-26';
const example = JSON.parse(readFileSync(new URL('../../config/ip/example.json', import.meta.url), 'utf8'));
const yes = (role, x = {}) => ({ role, date: TODAY, revision: 1, ...x });
const comp = (x = {}) => ({ id: 'c1', deliverable: 'd1', classification: 'background', customerData: false, customerFunded: false,
  reuseAllowed: false, revision: 1, status: 'approved', proposedBy: 'developer', evidence: 'ref-1', approvals: [yes('owner')], ...x });
const p = x => componentProblems(comp(x), TODAY);
const reg = (...components) => ({ schema: 'olib-ip-register/1', components });
const gate = (r, d = 'd1') => mayStartBuild(r, d, TODAY);

describe('CFG-09: a component', () => {
  it('a complete approved one passes', () => { assert.deepEqual(p(), []); assert.equal(CLASSES.length, 4); });
  it('every required field is needed, and unknown ones are refused', () => {
    for (const k of Object.keys(comp())) { const c = comp(); delete c[k]; assert.ok(componentProblems(c, TODAY).includes(`bad_${k}`), k); }
    assert.deepEqual(p({ note: 'x' }), ['unknown_field']);
  });
  it('refuses unknown classes and statuses, and names or e-mail addresses as references', () => {
    assert.deepEqual(p({ classification: 'ours' }), ['bad_classification']);
    assert.deepEqual(p({ status: 'ok' }), ['bad_status']);
    for (const v of ['A Person', 'a@example.org', '']) assert.deepEqual(p({ evidence: v }), ['bad_evidence']);
    assert.deepEqual(p({ agreement: 'A Person' }), ['bad_agreement']);
    assert.deepEqual(p({ approvals: [yes('owner', { name: 'x' })] }), ['bad_approvals']);
    assert.deepEqual(p({ approvals: [yes('developer')] }), ['bad_approvals']);
  });
  it('only the approved status passes', () => {
    for (const status of ['pending', 'rejected', 'review-required']) assert.deepEqual(p({ status }), ['not_approved']);
  });
  it('needs the right papers for each class', () => {
    assert.deepEqual(p({ classification: 'third-party', approvals: [yes('owner'), yes('security-reviewer')] }), ['needs_licence', 'needs_source']);
    assert.deepEqual(p({ classification: 'customer-owned' }), ['needs_agreement']);
    assert.deepEqual(p({ classification: 'reusable', reuseAllowed: true }), []);
    assert.deepEqual(p({ classification: 'reusable' }), ['reusable_without_reuse']);
    assert.deepEqual(p({ classification: 'reusable', reuseAllowed: true, customerFunded: true }), ['needs_agreement', 'needs_reuseBasis']);
    assert.deepEqual(p({ classification: 'customer-owned', agreement: 'sow', reuseAllowed: true }), ['needs_reuseBasis']);
    assert.deepEqual(p({ classification: 'customer-owned', agreement: 'sow', reuseAllowed: true, reuseBasis: 'clause-2' }), []);
  });
  it('needs the owner, and the security reviewer for customer data or third-party material', () => {
    assert.deepEqual(p({ approvals: [] }), ['needs_owner_approval']);
    assert.deepEqual(p({ customerData: true }), ['needs_security_approval']);
    assert.deepEqual(p({ classification: 'third-party', licence: 'MIT', source: 's' }), ['needs_security_approval']);
    assert.deepEqual(p({ customerData: true, approvals: [yes('security-reviewer')] }), ['needs_owner_approval']);
  });
  it('an old, future or self approval does not count', () => {
    assert.deepEqual(p({ revision: 2 }), ['needs_owner_approval']);
    assert.deepEqual(p({ approvals: [yes('owner', { date: '2026-12-27' })] }), ['needs_owner_approval']);
    assert.deepEqual(p({ proposedBy: 'owner' }), ['needs_owner_approval']);
  });
  it('dates must be real, and a passed review date blocks', () => {
    assert.deepEqual(p({ reviewBy: TODAY }), []);
    assert.deepEqual(p({ reviewBy: '2026-12-25' }), ['expired']);
    assert.deepEqual(p({ reviewBy: '2027-02-30' }), ['bad_reviewBy']);
    assert.deepEqual(componentProblems(comp(), 'today'), ['bad_today']);
    assert.deepEqual(componentProblems(null, TODAY), ['not_a_component']);
  });
});

describe('CFG-09: the gate', () => {
  it('opens only when every component of the deliverable passes', () => {
    assert.equal(gate(reg(comp())).ok, true);
    const r = gate(reg(comp(), comp({ id: 'c2', status: 'pending' })));
    assert.deepEqual(r, { ok: false, reason: 'blocked', problems: [{ id: 'c2', problems: ['not_approved'] }] });
    assert.equal(gate(reg(comp(), comp({ id: 'c2', deliverable: 'other', status: 'pending' }))).ok, true);
  });
  it('fails closed', () => {
    assert.equal(gate(reg()).reason, 'not_classified');
    assert.equal(gate(reg(comp()), 'unknown').reason, 'not_classified');
    for (const r of [null, {}, { ...reg(comp()), schema: 'olib-ip-register/2' }, { ...reg(comp()), x: 1 }, reg(comp(), null), reg(comp(), comp({ id: 'c2', deliverable: undefined }))]) assert.equal(gate(r).reason, 'bad_register');
    assert.equal(gate(reg(comp(), comp())).reason, 'duplicate_id');
    assert.equal(gate(reg(...Array.from({ length: 201 }, (_, i) => comp({ id: 'c' + i })))).reason, 'bad_register');
  });
  it('the fictional example is blocked until the library is approved', () => {
    assert.deepEqual(gate(example, 'example-report').problems.map(x => x.id), ['example-chart-library']);
  });
  it('the command exits 0 only when work may start', () => {
    const script = fileURLToPath(new URL('../../config/ip/ip-gate.mjs', import.meta.url));
    const file = join(mkdtempSync(join(tmpdir(), 'ip-')), 'r.json');
    const run = (content, d = 'd1') => { writeFileSync(file, content); return spawnSync(process.execPath, [script, file, d]).status; };
    assert.equal(run(JSON.stringify(reg(comp({ approvals: [yes('owner', { date: '2026-01-01' })] })))), 0);
    assert.equal(run(JSON.stringify(reg(comp({ status: 'pending' })))), 1);
    assert.equal(run('not json'), 1);
  });
});
