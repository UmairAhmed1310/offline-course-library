// DEP-02: hosted branded tenants, contract olib-hosted-tenants/1 (docs/HOSTED-TENANT.md).
// The functions are pure; only the command line at the end reads files. Nothing in the app uses this yet.
// A host name picks branding only. It is never proof of who the user is or which data they may see.
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from '../config/tenant/tenant-config.mjs';

export const SCHEMA = 'olib-hosted-tenants/1';
const STATUSES = ['pending', 'active', 'retired'];
const ID = /^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/;
const LABEL = '[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?';
const HOST = new RegExp(`^(${LABEL}\\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])$`); // two labels or more, so no localhost; no numeric ending, so no IPv4
const isHost = h => typeof h === 'string' && h.length <= 253 && HOST.test(h);
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const extra = (o, keys) => Object.keys(o).some(k => !keys.includes(k));

/** Returns { ok, errors: [{ path, code }] }. Values from the file are never repeated. */
export function validateRegistry(reg) {
  const errors = [];
  const bad = (path, code) => errors.push({ path, code });
  const done = () => ({ ok: errors.length === 0, errors });
  if (!isObj(reg)) { bad('$', 'type'); return done(); }
  if (reg.schema !== SCHEMA) bad('$.schema', 'unsupported_version');
  if (extra(reg, ['schema', 'revision', 'platformHosts', 'tenants'])) bad('$', 'unknown_field');
  if (!Number.isInteger(reg.revision) || reg.revision < 1) bad('$.revision', 'format');
  if (!Array.isArray(reg.platformHosts) || !reg.platformHosts.length || !reg.platformHosts.every(isHost)) bad('$.platformHosts', 'format');
  if (!Array.isArray(reg.tenants) || reg.tenants.length > 500) { bad('$.tenants', 'type'); return done(); }
  const ids = new Set();
  const hosts = new Set(Array.isArray(reg.platformHosts) ? reg.platformHosts : []);
  reg.tenants.forEach((t, i) => {
    const at = `$.tenants[${i}]`;
    if (!isObj(t)) return bad(at, 'type');
    if (extra(t, ['id', 'host', 'status', 'config'])) bad(at, 'unknown_field');
    if (typeof t.id !== 'string' || !ID.test(t.id)) bad(`${at}.id`, 'format');
    if (!isHost(t.host)) bad(`${at}.host`, 'format');
    else if (hosts.has(t.host)) bad(`${at}.host`, 'duplicate');
    if (!STATUSES.includes(t.status)) bad(`${at}.status`, 'format');
    // Fixed by the id: no path from the file is ever followed, and no tenant can point at another's file.
    if (t.config !== `tenants/${t.id}.json`) bad(`${at}.config`, 'format');
    if (ids.has(t.id)) bad(`${at}.id`, 'duplicate');
    ids.add(t.id);
    hosts.add(t.host);
  });
  return done();
}

/**
 * A browser keeps each origin's saved data. So a host that once served a tenant stays with that tenant for ever:
 * entries are retired, never removed, renamed or given to someone else.
 */
export function checkHistory(previous, next) {
  const errors = [];
  const bad = (path, code) => errors.push({ path, code });
  if (!validateRegistry(previous).ok || !validateRegistry(next).ok) { bad('$', 'invalid_registry'); return { ok: false, errors }; }
  if (next.revision <= previous.revision) bad('$.revision', 'not_increased');
  previous.tenants.forEach((old, i) => {
    const now = next.tenants.find(t => t.host === old.host);
    if (!now) bad(`previous.tenants[${i}]`, 'host_removed');
    else if (now.id !== old.id) bad(`previous.tenants[${i}]`, 'host_reassigned');
    else if (old.status === 'retired' && now.status !== 'retired') bad(`previous.tenants[${i}]`, 'revived');
  });
  for (const h of previous.platformHosts) if (next.tenants.some(t => t.host === h)) bad('$.tenants', 'platform_host_reused');
  return { ok: errors.length === 0, errors };
}

/** Exact match only, fail closed. kind: 'platform' | 'tenant' | 'none'. */
export function tenantForHost(reg, hostname) {
  const none = { kind: 'none', tenant: null };
  if (!validateRegistry(reg).ok || typeof hostname !== 'string') return none;
  // ASCII only before lower-casing: some other characters lower-case into ASCII letters.
  if (!/^[A-Za-z0-9.-]{1,254}$/.test(hostname)) return none;
  const h = hostname.toLowerCase().replace(/\.$/, '');
  if (reg.platformHosts.includes(h)) return { kind: 'platform', tenant: null };
  const tenant = reg.tenants.find(t => t.host === h && t.status === 'active');
  return tenant ? { kind: 'tenant', tenant } : none;
}

const short = name => [...name.trim()].slice(0, 12).join('').trim();

/** The web app manifest for a tenant: the base manifest with name, language and colour replaced. config is a resolved one. */
export function manifestFor(base, config) {
  return { ...base, name: config.product.name.trim(), short_name: short(config.product.name), lang: config.locale.language, theme_color: config.branding.primaryColor };
}

/** The one public file a tenant's host serves, read by tenant-brand.js. It holds nothing about other tenants. */
export function brandFor(host, config) {
  return { schema: 'olib-brand/2', host, name: config.product.name.trim(), color: config.branding.primaryColor,
    logo: config.branding.logo, attribution: config.product.attribution };
}

/** Static checks for one entry. staticOk says nothing about DNS, TLS, the deployment or a browser. */
export function checkTenant(reg, id, rawConfig, schema) {
  const errors = [];
  const warnings = [];
  const fail = (code, path) => errors.push({ path, code });
  const out = config => ({ staticOk: errors.length === 0, errors, warnings, config });
  if (!validateRegistry(reg).ok) { fail('invalid_registry', '$'); return out(null); }
  const t = reg.tenants.find(x => x.id === id);
  if (!t) { fail('unknown_tenant', '$'); return out(null); }
  const r = resolve(rawConfig, schema);
  if (!r.ok) { errors.push(...r.errors.map(e => ({ path: e.path, code: e.code }))); return out(null); }
  const c = r.config;
  const others = new Set(reg.tenants.filter(x => x.id !== id).map(x => 'https://' + x.host));
  if (c.embed.allowedOrigins.some(o => others.has(o.replace(/:\d+$/, '')))) fail('embeds_another_tenant', '$.embed.allowedOrigins');
  // Each warning is a setting that is accepted but that the deployed app does not act on today.
  const warn = (when, code) => { if (when) warnings.push(code); };
  warn(c.branding.logo, 'logo_not_applied');
  warn(c.embed.allowedOrigins.length, 'embedding_still_blocked');
  warn(c.locale.language !== 'en', 'app_text_is_english');
  warn(!c.product.attribution || Object.values(c.features).includes(false) || c.policy.passPercent !== 80, 'settings_not_applied');
  return out(c);
}

function main([cmd, file, arg, outFlag, outDir]) {
  const json = p => JSON.parse(readFileSync(p, 'utf8'));
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const reg = json(file);
  const schema = json(join(root, 'config/tenant/tenant-config.schema.json'));
  const report = (label, r) => {
    console.log(`${r.staticOk ?? r.ok ? 'ok  ' : 'FAIL'} ${label}`);
    for (const e of r.errors) console.log(`     ${e.path} ${e.code}`);
    for (const w of r.warnings || []) console.log(`     warning ${w}`);
    return r.staticOk ?? r.ok;
  };
  const load = t => { try { return json(join(dirname(file), t.config)); } catch { return null; } };
  if (cmd === 'check') {
    if (!report('registry', validateRegistry(reg))) return 1;
    let ok = true;
    if (arg) ok = report('history', checkHistory(json(arg), reg)) && ok;
    for (const t of reg.tenants.filter(x => x.status !== 'retired')) ok = report(t.id, checkTenant(reg, t.id, load(t), schema)) && ok;
    return ok ? 0 : 1;
  }
  if (cmd === 'manifest' || cmd === 'brand') {
    const t = reg.tenants?.find(x => x.id === arg);
    const r = checkTenant(reg, arg, t && validateRegistry(reg).ok ? load(t) : null, schema);
    if (!r.staticOk || t.status !== 'active') { report(cmd, { ...r, staticOk: false }); return 1; }
    const out = cmd === 'brand' ? brandFor(t.host, r.config) : manifestFor(json(join(root, 'manifest.webmanifest')), r.config);
    const body = JSON.stringify(out, null, 2) + '\\n';
    if (cmd === 'manifest' && outFlag === '--out' && typeof outDir === 'string' && outDir) {
      mkdirSync(outDir, { recursive: true });
      const target = join(outDir, t.host + '.webmanifest');
      writeFileSync(target, body, { flag: 'w', mode: 0o644 });
      console.log(target);
    } else if (outFlag !== undefined) {
      console.error('usage: manifest <registry.json> <active-tenant-id> [--out <public-dir>]');
      return 2;
    } else console.log(body.trimEnd());
    return 0;
  }
  console.log('usage: hosted-tenant.mjs check <registry.json> [previous.json] | manifest <registry.json> <active-tenant-id> [--out <public-dir>] | brand <registry.json> <active-tenant-id>');
  return 2;
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
