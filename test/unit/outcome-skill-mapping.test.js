import test from 'node:test';
import assert from 'node:assert/strict';
import { validateBundle } from '../../tools/outcome-skill-mapping/validate-bundle.mjs';

const valid = () => ({
  schema: 'olib-outcome-skill-mapping/1',
  taxonomy: { id: 'ug001-pilot', version: '1.0.0', status: 'proposed' },
  source_snapshots: [{ id: 'src-syllabus-v1', version: '1', uri: 'https://example.edu/ug001/syllabus', retrieved_on: '2027-01-01', rights_status: 'verified' }],
  concepts: [
    { id: 'UG001-OUT-0001', type: 'course_outcome', label: 'Explain algorithmic complexity', status: 'active', source_refs: ['src-syllabus-v1'] },
    { id: 'UG001-SKL-0001', type: 'skill', label: 'Analyse algorithmic complexity', status: 'active', source_refs: ['src-syllabus-v1'] }
  ],
  mappings: [{ id: 'UG001-MAP-0001', taxonomy_version: '1.0.0', relationship: 'supports', from: { id: 'UG001-OUT-0001', type: 'course_outcome' }, to: { id: 'UG001-SKL-0001', type: 'skill' }, rationale: 'The outcome requires the learner to analyse algorithmic complexity using a stated method.', evidence_refs: ['syllabus:section-4'], source_refs: ['src-syllabus-v1'], author_ref: 'role:taxonomy-steward', reviewer_ref: 'role:cs-subject-reviewer', rights_ref: 'rights:ug001-approved-use', decision: 'approved', decision_rationale: 'The mapping is supported by the approved syllabus statement.', created_on: '2027-01-01', decided_on: '2027-01-01' }]
});

test('accepts a well-formed approved mapping bundle', () => assert.deepEqual(validateBundle(valid()), []));
test('rejects an unknown endpoint rather than guessing a match', () => {
  const b = valid(); b.mappings[0].to.id = 'UG001-SKL-0099';
  assert.ok(validateBundle(b).some(x => x.includes('unknown concept')));
});
test('rejects endpoint type mismatch', () => {
  const b = valid(); b.mappings[0].to.type = 'activity';
  assert.ok(validateBundle(b).some(x => x.includes('does not match concept type')));
});
test('rejects deprecated concepts pending explicit reviewed migration', () => {
  const b = valid(); b.concepts[1].status = 'deprecated';
  assert.ok(validateBundle(b).some(x => x.includes('is deprecated')));
});
test('rejects taxonomy version drift', () => {
  const b = valid(); b.mappings[0].taxonomy_version = '2.0.0';
  assert.ok(validateBundle(b).some(x => x.includes('must match bundle taxonomy version')));
});
test('rejects author self-approval', () => {
  const b = valid(); b.mappings[0].reviewer_ref = b.mappings[0].author_ref;
  assert.ok(validateBundle(b).some(x => x.includes('author cannot be sole subject approver')));
});
test('rejects unresolved rights for an approved mapping', () => {
  const b = valid(); b.source_snapshots[0].rights_status = 'unknown';
  assert.ok(validateBundle(b).some(x => x.includes('unresolved or restricted source rights')));
});
test('rejects unknown provenance references', () => {
  const b = valid(); b.mappings[0].source_refs = ['src-not-present'];
  assert.ok(validateBundle(b).some(x => x.includes('unknown source reference')));
});
test('accepts a draft mapping without approval-only fields', () => {
  const b = valid(); b.mappings[0].decision = 'draft'; delete b.mappings[0].reviewer_ref; delete b.mappings[0].decided_on; delete b.mappings[0].decision_rationale; delete b.mappings[0].rights_ref;
  assert.deepEqual(validateBundle(b), []);
});
test('rejects an unsupported relationship direction', () => {
  const b = valid(); b.mappings[0].relationship = 'practises';
  assert.ok(validateBundle(b).some(x => x.includes('unsupported relationship/endpoints combination')));
});
