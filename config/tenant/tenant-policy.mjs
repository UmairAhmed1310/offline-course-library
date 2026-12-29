// CFG-03: tenant policy, contract olib-tenant-policy/1 (docs/TENANT-POLICY.md).
// Pure. Uses the CFG-01 checker. The app does not read this yet.
import { resolve } from './tenant-config.mjs';

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** What the app does with no policy at all: every default from the schema file. */
export function standardPolicy(schema) {
  const fields = s => Object.fromEntries(Object.entries(s.properties).filter(([, v]) => has(v, 'default') || v.type === 'boolean')
    .map(([k, v]) => [k, v.type === 'object' ? fields(v) : v.default]));
  return fields(schema);
}

// One checked policy of this tenant, or the reasons it cannot be used.
function read(policy, schema, tenantId) {
  const r = resolve(policy, schema);
  const errors = r.ok && r.config.tenantId !== tenantId
    ? [{ path: '$.tenantId', code: 'wrong_tenant', message: 'belongs to another tenant' }] : r.errors;
  if (errors.length) return { errors };
  const { features, course, revision } = r.config;
  return { errors, revision, features, course };
}

/**
 * The policy to apply for one tenant. lastGood is the last FILE that was accepted (as published), if any.
 * A missing, invalid, foreign or older file keeps the last good one. With no usable last good file the
 * result is the standard behaviour. source says which was used: 'current', 'last-good' or 'standard';
 * ok is true only for 'current'.
 */
export function effectivePolicy(policy, schema, tenantId, lastGood) {
  const now = read(policy, schema, tenantId);
  const before = lastGood === undefined ? null : read(lastGood, schema, tenantId);
  const usable = before && !before.errors.length ? before : null;
  const stale = !now.errors.length && usable && now.revision < usable.revision;
  if (!now.errors.length && !stale) return { ok: true, source: 'current', ...now };
  const errors = stale ? [{ path: '$.revision', code: 'older_revision', message: 'is older than the last accepted one' }] : now.errors;
  if (usable) return { ...usable, ok: false, source: 'last-good', errors };
  return { ok: false, source: 'standard', errors, revision: null, ...standardPolicy(schema) };
}
