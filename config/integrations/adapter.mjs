// CFG-06: framework for connectors to a customer's systems (docs/INTEGRATION-ADAPTERS.md).
// For connector code written and reviewed as part of this product. It does not load outside code,
// and it opens no network connection itself. Errors leave here as codes only, never as messages.
import { validateManifest, checkActivation, grantedPermissions, diagnosticRecord } from '../extensions/extension-contract.mjs';

export const CONTRACT = 'olib-connection/1';
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const FIELD = /^[A-Za-z][A-Za-z0-9_.]{0,63}$/;
const SECRET_REF = /^[A-Z][A-Z0-9_]{2,63}$/;           // the NAME of a secret, never the secret
const OP = /^[a-z][a-z-]{0,39}$/;
const UNSAFE = ['__proto__', 'constructor', 'prototype'];
const KEYS = 'adapterId,adapterVersion,destination,enabled,mapping,schema,secretRefs,tenantId';

/** A connector: { manifest, fields: [names it may receive], operations: { name: { idempotent } }, run, health } */
export function connectorProblems(c, manifestSchema) {
  const out = [];
  if (!isObj(c)) return ['not_a_connector'];
  if (!isObj(c.manifest) || !validateManifest(c.manifest, manifestSchema).ok || c.manifest.category !== 'adapter') out.push('bad_manifest');
  if (!Array.isArray(c.fields) || !c.fields.every(f => typeof f === 'string' && FIELD.test(f) && !UNSAFE.includes(f))) out.push('bad_fields');
  if (!isObj(c.operations) || !Object.keys(c.operations).length
    || !Object.entries(c.operations).every(([k, v]) => OP.test(k) && isObj(v) && typeof v.idempotent === 'boolean')) out.push('bad_operations');
  if (typeof c.run !== 'function') out.push('no_run');
  if (typeof c.health !== 'function') out.push('no_health');
  return out;
}

/** Settings of one tenant's connection. Returns codes; no given value is repeated. */
export function connectionProblems(conn, connector) {
  if (!isObj(conn) || Object.keys(conn).sort().join() !== KEYS || conn.schema !== CONTRACT) return ['bad_connection'];
  const out = [], m = connector.manifest;
  if (typeof conn.tenantId !== 'string' || !/^[a-z][a-z0-9-]{1,39}$/.test(conn.tenantId)) out.push('bad_tenant');
  if (conn.adapterId !== m.id || conn.adapterVersion !== m.version) out.push('wrong_adapter');
  if (typeof conn.enabled !== 'boolean') out.push('bad_enabled');
  const hosts = m.network_access.destinations;
  if (m.network_access.required ? !hosts.includes(conn.destination) : conn.destination !== '') out.push('destination_not_declared');
  const map = conn.mapping;
  if (!isObj(map) || !Object.entries(map).every(([ours, theirs]) => connector.fields.includes(ours) && typeof theirs === 'string' && FIELD.test(theirs) && !UNSAFE.includes(theirs))
    || new Set(Object.values(map)).size !== Object.values(map).length) out.push('bad_mapping');
  if (!isObj(conn.secretRefs) || !Object.entries(conn.secretRefs).every(([k, v]) => OP.test(k) && typeof v === 'string' && SECRET_REF.test(v))) out.push('bad_secret_refs');
  return out;
}

/** Only mapped fields go out, under the other system's names. Everything else is left behind. */
export function mapRecord(record, mapping) {
  const out = {};
  for (const [ours, theirs] of Object.entries(mapping)) {
    if (!has(record, ours)) continue;
    const v = record[ours];
    if (v === null || ['string', 'boolean'].includes(typeof v) || Number.isFinite(v)) out[theirs] = v;
  }
  return out;
}

/** An error the connector throws when trying again could help (for example "busy"). */
export class Retryable extends Error {}

/**
 * attempt(signal) is tried again only if the operation is idempotent. A non-idempotent operation that
 * fails in a way that may have reached the other side ends as 'outcome_unknown' and is never repeated.
 */
export async function withRetry(attempt, { idempotent, attempts = 3, timeoutMs = 10000, baseDelayMs = 500, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  const max = idempotent === true ? Math.min(Math.max(1, attempts | 0), 5) : 1;
  for (let n = 1; ; n++) {
    const control = new AbortController();
    let timer;
    try {
      const value = await Promise.race([
        Promise.resolve().then(() => attempt(control.signal)),
        new Promise((_, reject) => { timer = setTimeout(() => { control.abort(); reject(new Retryable('timeout')); }, timeoutMs); }),
      ]);
      return { ok: true, value, attempts: n };
    } catch (e) {
      const again = e instanceof Retryable;
      if (again && n < max) { await sleep(baseDelayMs * 2 ** (n - 1)); continue; }
      return { ok: false, code: again ? (idempotent === true ? 'unavailable' : 'outcome_unknown') : 'failed', attempts: n };
    } finally { clearTimeout(timer); }
  }
}

/** 'unknown' with no history; 'down' after 3 failures in a row; 'degraded' if any of the last 10 failed. */
export function healthStatus(outcomes) {
  const last = outcomes.slice(-10);
  if (!last.length) return 'unknown';
  if (last.length >= 3 && last.slice(-3).every(ok => ok !== true)) return 'down';
  return last.every(ok => ok === true) ? 'healthy' : 'degraded';
}

/**
 * Runs one operation for one tenant, after every check. Nothing is called if a check fails.
 * host: { schema, facts, approvedPermissions, enabledPermissions, resolveSecret(ref), log(record), retry }
 * The host takes the tenant and facts from its own records, never from the request.
 */
export async function invoke(connector, conn, tenantId, operation, record, host) {
  const no = code => ({ ok: false, code, attempts: 0 });
  if (connectorProblems(connector, host.schema).length) return no('bad_connector');
  if (connectionProblems(conn, connector).length) return no('bad_connection');
  if (conn.tenantId !== tenantId) return no('wrong_tenant');
  if (conn.enabled !== true) return no('disabled');
  const gate = checkActivation(connector.manifest, host.schema, host.facts);
  if (!gate.ok) return no(gate.reason);
  const granted = grantedPermissions(connector.manifest, host.schema, host.approvedPermissions, host.enabledPermissions);
  if (granted.length !== connector.manifest.permissions.length) return no('permission_not_granted');
  if (!has(connector.operations, operation)) return no('unknown_operation');
  let secrets;
  try {
    secrets = {};
    for (const [name, ref] of Object.entries(conn.secretRefs)) {
      const value = await host.resolveSecret(ref, tenantId);
      if (typeof value !== 'string' || !value) return no('secret_missing');
      secrets[name] = value;
    }
  } catch { return no('secret_missing'); }
  const data = mapRecord(record, conn.mapping);
  const result = await withRetry(signal => connector.run(operation, { ...data }, { destination: conn.destination, secrets: { ...secrets }, signal }),
    { ...host.retry, idempotent: connector.operations[operation].idempotent });
  try {
    host.log(diagnosticRecord({ extensionId: connector.manifest.id, version: connector.manifest.version, operation,
      errorCode: result.ok ? undefined : result.code, at: new Date().toISOString() }));
  } catch { /* a broken log must not change the outcome */ }
  return result;
}
