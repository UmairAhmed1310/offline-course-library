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

/**
 * The policy to apply for one tenant. A missing, invalid or other tenant's file changes nothing:
 * the result is the standard behaviour, with ok: false and the reason in errors.
 */
export function effectivePolicy(policy, schema, tenantId) {
  const r = resolve(policy, schema);
  const errors = r.ok && r.config.tenantId !== tenantId
    ? [{ path: '$.tenantId', code: 'wrong_tenant', message: 'belongs to another tenant' }] : r.errors;
  if (errors.length) return { ok: false, errors, revision: null, ...standardPolicy(schema) };
  const { features, course, revision } = r.config;
  return { ok: true, errors, revision, features, course };
}
