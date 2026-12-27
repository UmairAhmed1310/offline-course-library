// CFG-05: extension contract olib-extension/1 (docs/EXTENSION-CONTRACT.md).
// Pure checks only: no file, network, storage or DOM access. NOTHING here loads or runs an extension.

export const CONTRACT = 'olib-extension/1';
export const HOST_API = 'olib-host-api/1';
const MAX_ERRORS = 50;
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = v => Object.prototype.toString.call(v) === '[object Object]'
  && (Object.getPrototypeOf(v) === null || Object.getPrototypeOf(Object.getPrototypeOf(v)) === null);
const shown = k => /^[A-Za-z0-9_$-]{1,40}$/.test(k) ? k : '(name not shown)';
const KEYWORDS = new Set(['$schema', 'title', 'description', 'type', 'properties', 'required', 'additionalProperties',
  'const', 'enum', 'pattern', 'minLength', 'maxLength', 'items', 'minItems', 'maxItems', 'uniqueItems']);
const FOR_TYPE = { properties: 'object', required: 'object', additionalProperties: 'object', items: 'array', minItems: 'array',
  maxItems: 'array', uniqueItems: 'array', pattern: 'string', minLength: 'string', maxLength: 'string' };
const typeOk = { object: isObj, array: Array.isArray, string: v => typeof v === 'string', boolean: v => typeof v === 'boolean' };

/** What each category may ask for and declare. Anything not listed is refused. */
export const CATEGORY = Object.freeze({
  adapter: { entry: ['import-adapter', 'export-adapter'], permissions: ['course.content.read', 'course.content.export', 'report.read', 'report.export', 'tenant.settings.read', 'network.request', 'file.import', 'file.export'] },
  renderer: { entry: ['activity-renderer'], permissions: ['activity.read', 'activity.response.submit', 'course.content.read'] },
  workflow: { entry: ['workflow-step'], permissions: ['course.content.read', 'course.content.export', 'report.read', 'report.export', 'file.import', 'file.export'] },
});
/** A permission that touches data needs a matching data_access entry, and the other way round. */
const DATA = Object.freeze({
  'activity.read': 'course-content:read', 'course.content.read': 'course-content:read', 'course.content.export': 'course-content:export',
  'activity.response.submit': 'learner-response:submit', 'report.read': 'report-data:read', 'report.export': 'report-data:export',
  'tenant.settings.read': 'tenant-settings:read',
});

export function assertSupported(s, at = '$') {
  for (const k of Object.keys(s)) if (!KEYWORDS.has(k)) throw new Error(`unsupported schema keyword "${k}" at ${at}`);
  if (s.type && !has(typeOk, s.type)) throw new Error(`unsupported schema type "${s.type}" at ${at}`);
  for (const k of Object.keys(s)) if (has(FOR_TYPE, k) && s.type !== FOR_TYPE[k]) throw new Error(`schema keyword "${k}" needs type ${FOR_TYPE[k]} at ${at}`);
  if (s.type === 'object' && s.additionalProperties !== false) throw new Error(`every object must refuse unknown fields at ${at}`);
  if (s.type === 'array' && !isObj(s.items)) throw new Error(`an array needs items at ${at}`);
  for (const [k, sub] of Object.entries(s.properties || {})) assertSupported(sub, `${at}.${k}`);
  if (s.items) assertSupported(s.items, `${at}[]`);
}

// Stable form for comparing entries, so that key order does not hide a duplicate.
const canon = v => Array.isArray(v) ? v.map(canon) : isObj(v) ? Object.keys(v).sort().map(k => [k, canon(v[k])]) : v;

function check(v, s, path, errors) {
  const bad = (code, at = path) => { if (errors.length < MAX_ERRORS) errors.push({ path: at, code }); };
  if (has(s, 'const')) { if (v !== s.const) bad('const'); return; }
  if (s.type && !typeOk[s.type](v)) return bad('type');
  if (s.enum && !s.enum.includes(v)) return bad('not_allowed');
  if (s.type === 'string') {
    if (s.maxLength !== undefined && (v.length > 2 * s.maxLength || [...v].length > s.maxLength)) return bad('too_long');
    if (s.minLength !== undefined && [...v].length < s.minLength) bad('too_short');
    else if (s.pattern && !new RegExp(s.pattern, 'u').test(v)) bad('format');
  }
  if (s.type === 'array') {
    if (s.maxItems !== undefined && v.length > s.maxItems) return bad('too_long');
    if (s.minItems !== undefined && v.length < s.minItems) bad('too_short');
    const before = errors.length;
    Array.from(v).forEach((x, i) => check(x, s.items, `${path}[${i}]`, errors));
    if (s.uniqueItems && errors.length === before && new Set(v.map(x => JSON.stringify(canon(x)))).size !== v.length) bad('duplicate');
  }
  if (s.type === 'object') {
    for (const k of s.required || []) if (!has(v, k)) bad('missing', `${path}.${k}`);
    for (const k of Object.keys(v)) {
      if (has(s.properties, k)) check(v[k], s.properties[k], `${path}.${k}`, errors);
      else bad('unknown_field', `${path}.${shown(k)}`);
    }
  }
}

const parts = v => v.split('.').map(Number);
/** -1, 0 or 1 for two MAJOR.MINOR.PATCH strings. */
export function compareVersions(a, b) {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

/** Never throws on bad input. Returns { ok, errors: [{ path, code }] }. No given value is ever repeated. */
export function validateManifest(m, schema) {
  assertSupported(schema);
  const errors = [];
  check(m, schema, '$', errors);
  if (errors.length) return { ok: false, errors }; // the rules below need a well-formed manifest
  const bad = (path, code) => errors.push({ path, code });
  const rule = CATEGORY[m.category];
  if (compareVersions(m.host_api.min_version, m.host_api.below_version) >= 0) bad('$.host_api', 'empty_range');
  m.entry_points.forEach((e, i) => { if (!rule.entry.includes(e.type)) bad(`$.entry_points[${i}].type`, 'not_for_category'); });
  m.permissions.forEach((p, i) => { if (!rule.permissions.includes(p)) bad(`$.permissions[${i}]`, 'not_for_category'); });
  const declared = new Set(m.data_access.flatMap(d => d.operations.map(o => `${d.category}:${o}`)));
  const needed = new Set(m.permissions.filter(p => has(DATA, p)).map(p => DATA[p]));
  if ([...needed].some(x => !declared.has(x))) bad('$.data_access', 'missing_for_permission');
  if ([...declared].some(x => !needed.has(x))) bad('$.data_access', 'without_permission');
  const net = m.network_access, asks = m.permissions.includes('network.request');
  if (net.required !== asks || net.required !== (net.destinations.length > 0)) bad('$.network_access', 'inconsistent');
  const ids = m.dependencies.map(d => d.id);
  if (ids.includes(m.id)) bad('$.dependencies', 'self_dependency');
  if (new Set(ids).size !== ids.length) bad('$.dependencies', 'duplicate');
  return { ok: errors.length === 0, errors };
}

/**
 * May this release be activated? Every fact comes from the HOST, never from the manifest. Fails closed.
 * facts: { hostApiVersion, artifactDigest, approvedDigest, state, tenantEnabled, approved: [{id, version}] (usable dependencies) }
 */
export function checkActivation(m, schema, facts) {
  const no = reason => ({ ok: false, reason });
  if (!validateManifest(m, schema).ok) return no('invalid_manifest');
  const f = isObj(facts) ? facts : {};
  if (typeof f.hostApiVersion !== 'string' || !/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(f.hostApiVersion)) return no('host_version_unknown');
  if (compareVersions(f.hostApiVersion, m.host_api.min_version) < 0 || compareVersions(f.hostApiVersion, m.host_api.below_version) >= 0) return no('host_incompatible');
  if (f.state !== 'approved' && f.state !== 'deprecated') return no('not_approved');
  if (f.tenantEnabled !== true) return no('not_enabled_for_tenant');
  if (f.artifactDigest !== m.integrity.digest || f.approvedDigest !== m.integrity.digest) return no('integrity');
  const usable = Array.isArray(f.approved) ? f.approved : [];
  if (!m.dependencies.every(d => usable.some(u => u && u.id === d.id && u.version === d.version))) return no('dependency');
  return { ok: true, reason: '' };
}

/** Deny by default: only what was requested AND approved by the platform AND enabled by the tenant AND allowed for the category. */
export function grantedPermissions(m, schema, platformApproved, tenantEnabled) {
  if (!validateManifest(m, schema).ok || !Array.isArray(platformApproved) || !Array.isArray(tenantEnabled)) return [];
  return m.permissions.filter(p => platformApproved.includes(p) && tenantEnabled.includes(p));
}

/** Platform state of ONE release. Tenant enablement is a separate yes/no and is never a state here. */
export const TRANSITIONS = Object.freeze({
  draft: ['submitted'], submitted: ['draft', 'approved', 'rejected'], approved: ['suspended', 'deprecated', 'revoked'],
  suspended: ['approved', 'revoked'], deprecated: ['suspended', 'revoked'], revoked: ['removed'], rejected: [], removed: [],
});
export const canTransition = (from, to) => typeof from === 'string' && has(TRANSITIONS, from) && TRANSITIONS[from].includes(to);

const LOG_FIELDS = Object.freeze({
  extensionId: /^[a-z][a-z0-9.-]{0,99}$/, version: /^\d{1,5}\.\d{1,5}\.\d{1,5}$/, hostApiVersion: /^\d{1,5}\.\d{1,5}\.\d{1,5}$/,
  errorCode: /^[a-z_]{1,40}$/, operation: /^[a-z][a-z.]{0,39}$/, at: /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/,
  correlationId: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
});
/** A diagnostic record keeps only these fields, and only in a narrow format. Everything else is dropped. */
export function diagnosticRecord(input) {
  const out = {};
  if (!isObj(input)) return out;
  for (const [k, re] of Object.entries(LOG_FIELDS)) if (has(input, k) && typeof input[k] === 'string' && re.test(input[k])) out[k] = input[k];
  if (Number.isInteger(input.durationMs) && input.durationMs >= 0 && input.durationMs <= 3600000) out.durationMs = input.durationMs;
  if (typeof input.fallbackUsed === 'boolean') out.fallbackUsed = input.fallbackUsed;
  return out;
}
