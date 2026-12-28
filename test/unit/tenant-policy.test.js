// CFG-03: tenant policy.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { effectivePolicy, standardPolicy } from '../../config/tenant/tenant-policy.mjs';

const json = p => JSON.parse(readFileSync(new URL('../../config/tenant/' + p, import.meta.url), 'utf8'));
const schema = json('policy.schema.json'), example = json('policy.example.json');
const ALL_ON = { flashcards: true, diagnostic: true, achievements: true, roadmaps: true, coursePackages: true, exports: true };
const STANDARD = { features: ALL_ON, course: { passMarkPercent: 80, modulesInOrder: true } };
const make = x => ({ schema: 'olib-tenant-policy/1', tenantId: 'example-centre', revision: 1, ...x });
const run = (p, t = 'example-centre') => effectivePolicy(p, schema, t);
const refused = (p, t) => { const r = run(p, t); assert.equal(r.ok, false); assert.equal(r.revision, null); assert.deepEqual({ features: r.features, course: r.course }, STANDARD); return r.errors.map(e => e.code); };

describe('CFG-03: tenant policy', () => {
  it('the standard is today\'s behaviour, and an empty policy gives it', () => {
    assert.deepEqual(standardPolicy(schema), STANDARD);
    assert.deepEqual(run(make()), { ok: true, errors: [], revision: 1, ...STANDARD });
  });
  it('changes only what is set, without changing the input', () => {
    const before = structuredClone(example), r = run(example);
    assert.deepEqual(r.features, { ...ALL_ON, achievements: false });
    assert.deepEqual(r.course, { passMarkPercent: 70, modulesInOrder: true });
    assert.deepEqual(example, before);
  });
  it('keeps the pass mark in range', () => {
    for (const v of [60, 100]) assert.equal(run(make({ course: { passMarkPercent: v } })).course.passMarkPercent, v);
    for (const v of [59, 101, 70.5, '70']) refused(make({ course: { passMarkPercent: v } }));
  });
  it('backup, restore, deletion and accessibility cannot be switched off', () => {
    for (const k of ['backup', 'restore', 'deletion', 'accessibility']) assert.deepEqual(refused(make({ features: { [k]: false } })), ['unknown_field']);
  });
  it('a bad or foreign file changes nothing', () => {
    refused(null);
    refused(make({ extra: 1 }));
    refused(make({ schema: 'olib-tenant-policy/2' }));
    refused(make({ features: { flashcards: 'no' } }));
    assert.deepEqual(refused(example, 'other-tenant'), ['wrong_tenant']);
    refused(example, null);
    refused(example, '');
  });
  it('results are fresh copies', () => {
    run(make()).features.flashcards = false;
    assert.equal(run(make()).features.flashcards, true);
    assert.equal(standardPolicy(schema).features.flashcards, true);
  });
});
