// PKG-19.N01: structural validator for the restricted reviewer roster contract.
export const ROSTER_CONTRACT = 'olib-review-roster/1';
const ROLES = ['subject-reviewer', 'independent-reviewer', 'publisher'];
const REF = /^[A-Za-z0-9._:-]{3,80}$/;
const text = value => typeof value === 'string' && value.trim().length >= 3;
export function validateRoster(roster) {
  const errors = [];
  if (!roster || typeof roster !== 'object' || Array.isArray(roster)) return ['roster_not_object'];
  const keys = ['contract','roster_id','version','status','coordinator','appointments','effective_from','change_reason'];
  if (Object.keys(roster).some(k => !keys.includes(k))) errors.push('unknown_roster_field');
  if (roster.contract !== ROSTER_CONTRACT) errors.push('bad_contract');
  if (typeof roster.roster_id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(roster.roster_id)) errors.push('bad_roster_id');
  if (typeof roster.version !== 'string' || !/^[1-9][0-9]*\.[0-9]+$/.test(roster.version)) errors.push('bad_version');
  if (!['draft','active','suspended'].includes(roster.status)) errors.push('bad_status');
  const c = roster.coordinator;
  if (!c || typeof c !== 'object' || Array.isArray(c) ||
      Object.keys(c).some(k => !['person_ref','appointment_ref','active'].includes(k)) ||
      !REF.test(c.person_ref || '') || !text(c.appointment_ref) || typeof c.active !== 'boolean') errors.push('bad_coordinator');
  if (!Array.isArray(roster.appointments)) errors.push('bad_appointments');
  else {
    const seen = new Set();
    for (const a of roster.appointments) {
      if (!a || typeof a !== 'object' || Array.isArray(a)) { errors.push('bad_appointment'); continue; }
      const allowed = ['person_ref','role','subject_areas','appointment_ref','credential_evidence_ref','active','conflict_status'];
      if (Object.keys(a).some(k => !allowed.includes(k)) || !REF.test(a.person_ref || '') ||
          !ROLES.includes(a.role) || !text(a.appointment_ref) || typeof a.active !== 'boolean' ||
          !['cleared','declared','not-assessed'].includes(a.conflict_status)) errors.push('bad_appointment');
      const appointmentKey = [a.person_ref, a.role].join(':');
      if (seen.has(appointmentKey)) errors.push('duplicate_person_role');
      seen.add(appointmentKey);
      if (['subject-reviewer','independent-reviewer'].includes(a.role) &&
          (!Array.isArray(a.subject_areas) || !a.subject_areas.length ||
           a.subject_areas.some(x => !text(x)) || !text(a.credential_evidence_ref))) errors.push('reviewer_scope_or_evidence_missing');
      if (a.role === 'publisher' && a.subject_areas !== undefined) errors.push('publisher_must_not_have_subject_scope');
    }
  }
  if (roster.status === 'active') {
    if (!c || c.active !== true) errors.push('active_roster_needs_coordinator');
    if (!Array.isArray(roster.appointments) ||
        !roster.appointments.some(a => a && a.role === 'subject-reviewer' && a.active === true)) errors.push('active_roster_needs_subject_reviewer');
    if (Array.isArray(roster.appointments) &&
        roster.appointments.some(a => a && a.active && a.conflict_status !== 'cleared')) errors.push('active_appointment_conflict_not_cleared');
  }
  return [...new Set(errors)];
}
