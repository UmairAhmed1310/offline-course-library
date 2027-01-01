import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateRoster, ROSTER_CONTRACT } from '../../tools/review-roster.mjs';

const schema = JSON.parse(readFileSync(new URL('../../docs/course-review-roster.schema.json', import.meta.url), 'utf8'));
const base = () => ({
  contract: ROSTER_CONTRACT, roster_id: 'pilot-reviewers', version: '1.0', status: 'draft',
  coordinator: { person_ref: 'role-coord-01', appointment_ref: 'appointment-coord-01', active: true },
  appointments: [
    { person_ref: 'role-subject-01', role: 'subject-reviewer', subject_areas: ['computing'], appointment_ref: 'appointment-subject-01',
      credential_evidence_ref: 'restricted-evidence-01', active: true, conflict_status: 'cleared' },
    { person_ref: 'role-publisher-01', role: 'publisher', appointment_ref: 'appointment-publisher-01', active: true, conflict_status: 'cleared' }
  ]
});

describe('PKG-19 reviewer roster contract', () => {
  it('publishes a Draft 2020-12 schema for the roster contract', () => {
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
    assert.equal(schema.properties.contract.const, ROSTER_CONTRACT);
    assert.deepEqual(schema.properties.status.enum, ['draft','active','suspended']);
  });
  it('accepts a structurally valid draft and active roster', () => {
    assert.deepEqual(validateRoster(base()), []);
    const active = base(); active.status = 'active';
    assert.deepEqual(validateRoster(active), []);
  });
  it('rejects an active roster without an active coordinator and subject reviewer', () => {
    const r = base(); r.status = 'active'; r.coordinator.active = false; r.appointments = [];
    const errors = validateRoster(r);
    assert.ok(errors.includes('active_roster_needs_coordinator'));
    assert.ok(errors.includes('active_roster_needs_subject_reviewer'));
  });
  it('rejects duplicate references and unverified conflicts on active appointments', () => {
    const r = base(); r.status = 'active'; r.appointments[1].person_ref = r.appointments[0].person_ref;
    r.appointments[0].conflict_status = 'not-assessed';
    const errors = validateRoster(r);
    assert.ok(errors.includes('duplicate_person_ref'));
    assert.ok(errors.includes('active_appointment_conflict_not_cleared'));
  });
  it('requires subject scope and credential evidence for reviewer appointments', () => {
    const r = base(); r.appointments[0].subject_areas = []; delete r.appointments[0].credential_evidence_ref;
    assert.ok(validateRoster(r).includes('reviewer_scope_or_evidence_missing'));
  });
  it('rejects unknown fields, unsupported roles and malformed references', () => {
    const r = base(); r.extra = true; r.appointments[0].role = 'author'; r.coordinator.person_ref = '??';
    const errors = validateRoster(r);
    assert.ok(errors.includes('unknown_roster_field'));
    assert.ok(errors.includes('bad_appointment'));
    assert.ok(errors.includes('bad_coordinator'));
  });
  it('does not imply a suspended roster is active', () => {
    const r = base(); r.status = 'suspended';
    assert.deepEqual(validateRoster(r), []);
  });
});
