// CFG-01: tenant configuration, contract olib-tenant-config/1 (docs/TENANT-CONFIG.md).
// Pure: no file, network, storage or DOM access. The caller passes parsed JSON and the parsed schema file.
// The schema file is the single source of the rules; this module interprets the few keywords it uses.

export const CURRENT = 'olib-tenant-config/1';
const PREFIX = 'olib-tenant-config/';
const KEYWORDS = new Set(['$schema', 'title', 'description', 'type', 'properties', 'required', 'additionalProperties', 'default',
  'const', 'pattern', 'minimum', 'maximum', 'minLength', 'maxLength', 'items', 'maxItems', 'uniqueItems']);
const SECRETISH = /secret|password|passwd|token|api[-_]?key|private[-_]?key|credential/i;
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
// Plain objects only (what JSON.parse gives, from any realm): a Date or a Map is not an object here.
const isObj = v => Object.prototype.toString.call(v) === '[object Object]'
  && (Object.getPrototypeOf(v) === null || Object.getPrototypeOf(Object.getPrototypeOf(v)) === null);
const MAX_ERRORS = 50;
// An unknown field's name comes from the input: show it only if it is short and plain.
const shown = k => /^[A-Za-z0-9_$-]{1,40}$/.test(k) ? k : '(name not shown)';
const FOR_TYPE = { properties: 'object', required: 'object', additionalProperties: 'object', items: 'array', maxItems: 'array',
  uniqueItems: 'array', pattern: 'string', minLength: 'string', maxLength: 'string', minimum: 'integer', maximum: 'integer' };
const typeOk = { object: isObj, array: Array.isArray, string: v => typeof v === 'string', boolean: v => typeof v === 'boolean', integer: Number.isInteger };
const copy = v => Array.isArray(v) ? v.map(copy) : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, copy(x)])) : v;

// A keyword this module does not know would be silently ignored, so it is an error in the schema.
export function assertSupported(s, at = '$') {
  for (const k of Object.keys(s)) if (!KEYWORDS.has(k)) throw new Error(`unsupported schema keyword "${k}" at ${at}`);
  if (s.type && !has(typeOk, s.type)) throw new Error(`unsupported schema type "${s.type}" at ${at}`);
  for (const k of Object.keys(s)) if (has(FOR_TYPE, k) && s.type !== FOR_TYPE[k]) throw new Error(`schema keyword "${k}" needs type ${FOR_TYPE[k]} at ${at}`);
  if (has(s, 'additionalProperties') && typeof s.additionalProperties !== 'boolean') throw new Error(`additionalProperties must be true or false at ${at}`);
  if (s.type === 'array' && !isObj(s.items)) throw new Error(`an array needs items at ${at}`);
  for (const [k, sub] of Object.entries(s.properties || {})) assertSupported(sub, `${at}.${k}`);
  if (s.items) assertSupported(s.items, `${at}[]`);
}

function check(v, s, path, errors) {
  const bad = (code, message, at = path) => { if (errors.length < MAX_ERRORS) errors.push({ path: at, code, message }); };
  if (has(s, 'const') && v !== s.const) return bad('const', `must be ${JSON.stringify(s.const)}`);
  if (s.type && !typeOk[s.type](v)) return bad('type', `must be of type ${s.type}`);
  if (s.type === 'string') {
    // JSON Schema counts code points. One code point is at most two units, so a huge string is refused unread.
    if (s.maxLength !== undefined && (v.length > 2 * s.maxLength || [...v].length > s.maxLength)) return bad('too_long', `allows at most ${s.maxLength} characters`);
    if (s.minLength !== undefined && [...v].length < s.minLength) bad('too_short', `needs at least ${s.minLength} characters`);
    if (s.pattern && !new RegExp(s.pattern, 'u').test(v)) bad('format', 'is not in the accepted format');
  }
  if (s.type === 'integer') {
    if (s.minimum !== undefined && v < s.minimum) bad('range', `must be at least ${s.minimum}`);
    if (s.maximum !== undefined && v > s.maximum) bad('range', `must be at most ${s.maximum}`);
  }
  if (s.type === 'array') {
    if (s.maxItems !== undefined && v.length > s.maxItems) return bad('too_long', `allows at most ${s.maxItems} entries`);
    const before = errors.length;
    Array.from(v).forEach((x, i) => check(x, s.items, `${path}[${i}]`, errors)); // Array.from: a hole is checked too
    // Compared only once every entry is valid, so that stringify never meets a cycle, a BigInt or deep nesting.
    if (s.uniqueItems && errors.length === before && new Set(v.map(x => JSON.stringify(x))).size !== v.length) bad('duplicate', 'has the same entry twice');
  }
  if (s.type === 'object') {
    const props = s.properties || {};
    for (const k of s.required || []) if (!has(v, k)) bad('missing', 'is required', `${path}.${k}`);
    for (const k of Object.keys(v)) {
      if (has(props, k)) check(v[k], props[k], `${path}.${k}`, errors);
      else if (s.additionalProperties === false) SECRETISH.test(k)
        ? bad('secret', 'looks like a secret; secrets never go in tenant configuration', `${path}.${shown(k)}`)
        : bad('unknown_field', 'is not a known field', `${path}.${shown(k)}`);
    }
  }
}

// WCAG 2.x contrast of white text on the colour.
export function contrastWithWhite(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

/** Never throws on bad input. Returns { ok, errors: [{ path, code, message }] }. Messages never repeat the given values. */
export function validate(config, schema) {
  assertSupported(schema);
  if (isObj(config) && typeof config.schema === 'string' && config.schema !== CURRENT && config.schema.startsWith(PREFIX)) {
    return { ok: false, errors: [{ path: '$.schema', code: 'unsupported_version', message: `only ${CURRENT} is understood` }] };
  }
  const errors = [];
  check(config, schema, '$', errors);
  const colour = isObj(config) && isObj(config.branding) ? config.branding.primaryColor : undefined;
  if (typeof colour === 'string' && /^#[0-9a-fA-F]{6}$/.test(colour) && contrastWithWhite(colour) < 4.5) {
    errors.push({ path: '$.branding.primaryColor', code: 'contrast', message: 'white text on this colour is below 4.5:1' });
  }
  return { ok: errors.length === 0, errors };
}

function fill(v, s) {
  if (s.type === 'object') {
    for (const [k, sub] of Object.entries(s.properties || {})) {
      if (!has(v, k) && has(sub, 'default')) v[k] = copy(sub.default);
      if (has(v, k)) fill(v[k], sub);
    }
  }
  return v;
}

/** The effective configuration: a copy with defaults filled in. The input is not changed. Invalid input gives config: null. */
export function resolve(config, schema) {
  const r = validate(config, schema);
  return { ...r, config: r.ok ? fill(copy(config), schema) : null };
}

/**
 * Moves a stored configuration to CURRENT, one version at a time. steps[n] turns version n into version n+1.
 * Version 1 is the first one, so there are no steps yet. The input is never changed: keep it, it is the way back.
 */
export function migrate(config, schema, steps = {}, current = 1) {
  const no = (code, message) => ({ ok: false, config: null, from: null, errors: [{ path: '$.schema', code, message }] });
  const m = isObj(config) && typeof config.schema === 'string' && config.schema.match(/^olib-tenant-config\/([1-9][0-9]{0,3})$/);
  if (!m) return no('unsupported_version', 'the schema name is missing or unknown');
  const from = +m[1];
  if (from > current) return no('unsupported_version', 'written by a newer release; upgrade first');
  let out = config;
  for (let n = from; n < current; n++) {
    if (!has(steps, n)) return no('no_migration', `no migration step from version ${n}`);
    try { out = steps[n](copy(out)); } catch { return no('migration_failed', `the step from version ${n} failed`); }
    if (!isObj(out) || out.schema !== PREFIX + (n + 1)) return no('migration_failed', `the step from version ${n} gave the wrong version`);
  }
  const r = validate(out, schema);
  // Copied only after validation: a valid configuration is shallow, so this cannot overflow on hostile input.
  return { ok: r.ok, config: r.ok ? copy(out) : null, from, errors: r.errors };
}

/**
 * Rollback never rewrites history: it returns a NEW revision with the content of an earlier one.
 * history is the list of stored revisions. The caller appends the result.
 */
export function rollback(history, toRevision, schema) {
  const no = (code, message) => ({ ok: false, config: null, errors: [{ path: '$.revision', code, message }] });
  if (!Array.isArray(history) || !history.length) return no('no_history', 'there is no stored revision');
  const revs = history.map(c => isObj(c) && Number.isInteger(c.revision) ? c.revision : null);
  if (revs.includes(null) || new Set(revs).size !== revs.length) return no('bad_history', 'every revision needs its own number');
  const target = history.find(c => c.revision === toRevision);
  if (!target) return no('not_found', 'that revision is not stored');
  const next = { ...target, revision: revs.reduce((a, b) => Math.max(a, b)) + 1 }; // no spread: history may be long
  const r = validate(next, schema);
  return { ok: r.ok, config: r.ok ? copy(next) : null, errors: r.errors };
}
