// CFG-09: ownership (IP) register and build gate, contract olib-ip-register/1 (docs/IP-CLASSIFICATION.md).
// Checks a record. It does not decide who legally owns anything.
// Command: node config/ip/ip-gate.mjs <register.json> <deliverable-id>   (exit 0 only if work may start)

export const CONTRACT = 'olib-ip-register/1';
export const CLASSES = Object.freeze(['background', 'reusable', 'customer-owned', 'third-party']);
export const STATUSES = Object.freeze(['pending', 'approved', 'rejected', 'review-required']);
export const ROLES = Object.freeze(['owner', 'security-reviewer', 'developer', 'technical-lead']);
const APPROVERS = ['owner', 'security-reviewer'];
const MAX_COMPONENTS = 200;

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
// Ids and references only: no spaces and no "@", so a person's name or e-mail address does not fit by accident.
const REF = v => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._\/#:-]{0,119}$/.test(v);
const DATE = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v);
const INT = v => Number.isInteger(v) && v >= 1 && v <= 1000000;
const APPROVALS = v => Array.isArray(v) && v.length <= 10 && v.every(a => isObj(a)
  && Object.keys(a).sort().join() === 'date,revision,role' && APPROVERS.includes(a.role) && DATE(a.date) && INT(a.revision));

const REQUIRED = { id: REF, deliverable: REF, classification: v => CLASSES.includes(v), customerData: v => typeof v === 'boolean',
  customerFunded: v => typeof v === 'boolean', reuseAllowed: v => typeof v === 'boolean', revision: INT,
  status: v => STATUSES.includes(v), proposedBy: v => ROLES.includes(v), approvals: APPROVALS, evidence: REF };
const OPTIONAL = { agreement: REF, licence: REF, source: REF, reuseBasis: REF, reviewBy: DATE };

/** Why this component may not be built yet. An empty list means it may. today is YYYY-MM-DD. */
export function componentProblems(c, today) {
  if (!DATE(today)) return ['bad_today'];
  if (!isObj(c)) return ['not_a_component'];
  const out = [];
  for (const k of Object.keys(c)) if (!has(REQUIRED, k) && !has(OPTIONAL, k)) { out.push('unknown_field'); break; }
  for (const [k, ok] of Object.entries(REQUIRED)) if (!has(c, k) || !ok(c[k])) out.push(`bad_${k}`);
  for (const [k, ok] of Object.entries(OPTIONAL)) if (has(c, k) && !ok(c[k])) out.push(`bad_${k}`);
  if (out.length) return out;
  const need = k => { if (!has(c, k)) out.push(`needs_${k}`); };
  if (c.status !== 'approved') out.push('not_approved');
  if (c.classification === 'third-party') { need('licence'); need('source'); }
  if (c.classification === 'customer-owned') need('agreement');
  if (c.classification === 'reusable' && c.customerFunded) need('agreement');
  // Customer-owned or customer-funded work is never reused without a written basis.
  if (c.reuseAllowed && (c.classification === 'customer-owned' || c.customerFunded)) need('reuseBasis');
  if (c.classification === 'reusable' && !c.reuseAllowed) out.push('reusable_without_reuse');
  if (has(c, 'reviewBy') && c.reviewBy < today) out.push('expired');
  // An approval counts only for this revision, not dated in the future, and never from the proposer's own role.
  const good = c.approvals.filter(a => a.revision === c.revision && a.date <= today && a.role !== c.proposedBy);
  const roles = new Set(good.map(a => a.role));
  if (!roles.has('owner')) out.push('needs_owner_approval');
  if ((c.customerData || c.classification === 'third-party') && !roles.has('security-reviewer')) out.push('needs_security_approval');
  return out;
}

/** May work start on a deliverable? Every one of its components must pass. Fails closed. */
export function mayStartBuild(register, deliverable, today) {
  const no = (reason, problems = []) => ({ ok: false, reason, problems });
  if (!isObj(register) || register.schema !== CONTRACT || Object.keys(register).sort().join() !== 'components,schema'
    || !Array.isArray(register.components) || register.components.length > MAX_COMPONENTS) return no('bad_register');
  const list = register.components;
  const ids = list.map(c => isObj(c) ? c.id : undefined);
  if (new Set(ids).size !== ids.length) return no('duplicate_id');
  // An entry that names no readable deliverable could belong to this one, so it blocks.
  if (list.some(c => !isObj(c) || !REF(c.deliverable))) return no('bad_register');
  const mine = list.filter(c => c.deliverable === deliverable);
  if (!mine.length) return no('not_classified');
  const problems = mine.map(c => ({ id: REF(c.id) ? c.id : '', problems: componentProblems(c, today) })).filter(x => x.problems.length);
  return problems.length ? no('blocked', problems) : { ok: true, reason: '', problems: [] };
}

if (globalThis.process?.argv?.[1] && import.meta.url.endsWith('/config/ip/ip-gate.mjs') && process.argv[1].endsWith('ip-gate.mjs')) {
  const { readFileSync } = await import('node:fs');
  let result;
  try {
    result = mayStartBuild(JSON.parse(readFileSync(process.argv[2], 'utf8')), process.argv[3], new Date().toISOString().slice(0, 10));
  } catch { result = { ok: false, reason: 'cannot_read_register', problems: [] }; }
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.ok ? 0 : 1;
}
