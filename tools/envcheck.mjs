// DEP-01: deployment configuration contract checker (docs/DEPLOYMENT-CONFIG.md).
// Dev and operations tool, not shipped to learners and not part of the app. No dependencies.
// Nothing in the app or the backend reads this yet. Rules: names and problems may be shown, values never are.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';

export const ENVIRONMENTS = ['local', 'test', 'preview', 'production'];
const KINDS = ['enum', 'int', 'bool', 'string', 'url', 'origin', 'origin-list', 'postgres-url', 'secret-string'];
const SECRET_KINDS = ['postgres-url', 'secret-string'];
const NAME_RE = /^OLIB_[A-Z0-9_]+$/;
const SECRETISH_NAME = /(SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|PRIVATE_KEY|SIGNING_KEY|SESSION_KEY)/;

/** Holds a secret value. Printing, JSON, string joins and inspection all give '[secret]'; only reveal() returns it. */
export class Secret {
  #v;
  constructor(v) { this.#v = v; Object.freeze(this); }
  reveal() { return this.#v; }
  toString() { return '[secret]'; }
  toJSON() { return '[secret]'; }
  [Symbol.toPrimitive]() { return '[secret]'; }
  [inspect.custom]() { return '[secret]'; }
}

export const loadRegistry = path => JSON.parse(readFileSync(path || fileURLToPath(new URL('../config/env.registry.json', import.meta.url)), 'utf8'));

/** Problems with the registry itself (empty list = consistent). */
export function checkRegistry(reg) {
  const p = [];
  if (!reg || reg.schema !== 'olib-env-registry/1' || reg.version !== 1) p.push('schema must be olib-env-registry/1 and version 1');
  if (!reg || !Array.isArray(reg.variables)) return p.concat('variables must be a list');
  if (JSON.stringify(reg.environments) !== JSON.stringify(ENVIRONMENTS)) p.push('environments must be local, test, preview, production');
  const seen = new Set();
  for (const v of reg.variables) {
    const n = v && v.name;
    if (typeof n !== 'string' || !NAME_RE.test(n)) { p.push('bad variable name'); continue; }
    if (seen.has(n)) p.push(n + ': duplicate name'); seen.add(n);
    if (/(SIGNING|PRIVATE)_KEY|SIGNING_PRIVATE/.test(n)) p.push(n + ': a signing or private key must not be an environment variable (list it under forbidden)');
    const cls = v.class;
    if (!['public', 'config', 'secret'].includes(cls)) p.push(n + ': class must be public, config or secret');
    if ((cls === 'public') !== n.startsWith('OLIB_PUBLIC_')) p.push(n + ': exactly the public class uses the OLIB_PUBLIC_ prefix');
    if ((cls === 'secret') !== n.startsWith('OLIB_SECRET_')) p.push(n + ': exactly the secret class uses the OLIB_SECRET_ prefix');
    if (cls !== 'secret' && SECRETISH_NAME.test(n)) p.push(n + ': a name that sounds secret must be in the secret class');
    if (!KINDS.includes(v.kind)) p.push(n + ': unknown kind');
    if ((cls === 'secret') !== SECRET_KINDS.includes(v.kind)) p.push(n + ': secret kinds belong to the secret class and only to it');
    if (cls === 'secret' && v.default !== undefined) p.push(n + ': a secret has no default');
    if (cls === 'public' && SECRET_KINDS.includes(v.kind)) p.push(n + ': a public variable cannot hold a secret kind');
    if (!Array.isArray(v.required) || v.required.some(e => !ENVIRONMENTS.includes(e))) p.push(n + ': required must list environments');
    if (!['any', 'app', 'api', 'release'].includes(v.consumer)) p.push(n + ': consumer must be any, app, api or release');
    if (cls === 'public' && v.consumer !== 'app') p.push(n + ': a public variable is for the app');
    if (!['planned', 'active'].includes(v.status)) p.push(n + ': status must be planned or active');
    if (typeof v.description !== 'string' || v.description.length < 10) p.push(n + ': description missing');
    if (v.kind === 'enum' && !(Array.isArray(v.values) && v.values.length > 1)) p.push(n + ': enum needs values');
    if (v.kind === 'int' && !(Number.isInteger(v.min) && Number.isInteger(v.max) && v.min <= v.max)) p.push(n + ': int needs min and max');
    if (v.kind === 'string' && typeof v.pattern !== 'string') p.push(n + ': string needs a pattern');
    if (v.forbid_in && Object.keys(v.forbid_in).some(e => !ENVIRONMENTS.includes(e))) p.push(n + ': forbid_in names an unknown environment');
    if (v.default !== undefined && cls !== 'secret') { const r = parseValue(String(v.default), v, 'production'); if (!r.ok) p.push(n + ': default is not valid'); }
  }
  const fb = reg.forbidden === undefined ? [] : reg.forbidden;
  if (!Array.isArray(fb)) p.push('forbidden must be a list');
  else for (const f of fb) {
    if (!f || typeof f.name !== 'string' || !NAME_RE.test(f.name)) { p.push('forbidden: bad name'); continue; }
    if (seen.has(f.name)) p.push(f.name + ': is both a variable and forbidden'); seen.add(f.name);
    if (typeof f.why !== 'string' || f.why.length < 20) p.push(f.name + ': forbidden needs a reason');
  }
  return p;
}

/** Exact origin: 'https://host' or 'https://host:port', canonical, else ''. Same rules as embedOrigin in index.html (a test keeps them equal). */
export function exactOrigin(s, dev) {
  if (typeof s !== 'string' || s.length > 300) return '';
  s = s.toLowerCase(); const m = s.match(/^(https?):\/\/([^\/?#@:\s]+)(?::([0-9]{1,5}))?$/); if (!m) return '';
  const sch = m[1], h = m[2], p = m[3]; let port = '';
  if (p !== undefined) { const n = +p; if (n < 1 || n > 65535 || /^0/.test(p)) return ''; if (!((sch === 'https' && n === 443) || (sch === 'http' && n === 80))) port = ':' + n; }
  if (sch === 'http') return dev === true && (h === 'localhost' || h === '127.0.0.1') ? 'http://' + h + port : '';
  if (h === 'localhost') return dev === true ? 'https://localhost' + port : '';
  if (h.length > 253 || !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/.test(h) || h.indexOf('.') < 0 || /^[0-9]+$/.test(h.slice(h.lastIndexOf('.') + 1))) return '';
  return 'https://' + h + port;
}

export function looksLikePlaceholder(v) {
  const l = String(v).toLowerCase();
  return /(changeme|change-me|change_me|replaceme|replace-me|replace_me|placeholder|your-|your_|example|dummy|todo|<|>)/.test(l) || /^(.)\1+$/.test(l) || /^(0123456789|1234567890|abcdefghij|password|passwd|secret|test)/.test(l);
}

const bad = (code, why) => ({ ok: false, code, why }), good = value => ({ ok: true, value });
const isDev = e => e === 'local' || e === 'test';
const isLocalHost = h => /^(localhost|127\.[0-9.]+|\[?::1\]?)$/.test(h);

function parseUrl(raw, e) {
  let u; if (raw.length > 2000 || /\s/.test(raw)) return bad('invalid_value', 'not a valid URL');
  try { u = new URL(raw); } catch { return bad('invalid_value', 'not a valid URL'); }
  if (u.protocol === 'http:') { if (!(isDev(e) && isLocalHost(u.hostname))) return bad('insecure_transport', 'http is allowed only for localhost in local and test'); }
  else if (u.protocol !== 'https:') return bad('invalid_value', 'must be an https URL');
  if (u.username || u.password) return bad('url_credentials', 'must not contain a user name or password');
  if (u.search || u.hash) return bad('invalid_value', 'must not contain a query or a fragment');
  if (!isDev(e) && isLocalHost(u.hostname)) return bad('insecure_transport', 'localhost is not allowed in ' + e);
  return good(u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '')));
}
function parsePg(raw, e) {
  let u; if (raw.length > 2000 || /\s/.test(raw)) return bad('invalid_value', 'not a valid database URL');
  try { u = new URL(raw); } catch { return bad('invalid_value', 'not a valid database URL'); }
  if (u.protocol !== 'postgres:' && u.protocol !== 'postgresql:') return bad('invalid_value', 'must start with postgres:// or postgresql://');
  if (!u.hostname || !u.username || !u.password || !/^\/[^/]+$/.test(u.pathname)) return bad('invalid_value', 'needs a host, user, password and database name');
  if (looksLikePlaceholder(decodeURIComponent(u.password))) return bad('placeholder_secret', 'the password looks like a placeholder');
  if (!isDev(e)) {
    if (isLocalHost(u.hostname)) return bad('insecure_transport', 'localhost is not allowed in ' + e);
    if (!['require', 'verify-ca', 'verify-full'].includes(u.searchParams.get('sslmode'))) return bad('insecure_transport', 'sslmode must be require, verify-ca or verify-full in ' + e);
  }
  return good(raw);
}
function parseSecret(raw, spec) {
  const min = spec.min || 32, max = spec.max || 512;
  if (!/^[\x21-\x7e]+$/.test(raw)) return bad('invalid_value', 'must be printable characters without spaces');
  if (raw.length < min) return bad('weak_secret', 'shorter than the minimum of ' + min + ' characters');
  if (raw.length > max) return bad('invalid_value', 'longer than ' + max + ' characters');
  if (looksLikePlaceholder(raw)) return bad('placeholder_secret', 'looks like a placeholder');
  if (new Set(raw).size < Math.min(10, Math.floor(min / 3))) return bad('weak_secret', 'too few different characters');
  return good(raw);
}

/** Parse one raw string against a registry entry for an environment. Messages never contain the value. */
export function parseValue(raw, spec, e) {
  switch (spec.kind) {
    case 'enum': return spec.values.includes(raw) ? good(raw) : bad('invalid_value', 'must be one of: ' + spec.values.join(', '));
    case 'int': { if (!/^(0|-?[1-9][0-9]{0,9})$/.test(raw)) return bad('invalid_value', 'must be a whole number'); const n = +raw; return n >= spec.min && n <= spec.max ? good(n) : bad('invalid_value', 'must be from ' + spec.min + ' to ' + spec.max); }
    case 'bool': return raw === 'true' ? good(true) : raw === 'false' ? good(false) : bad('invalid_value', 'must be true or false');
    case 'string': return new RegExp(spec.pattern).test(raw) ? good(raw) : bad('invalid_value', 'does not match the allowed pattern');
    case 'url': return parseUrl(raw, e);
    case 'origin': { const o = exactOrigin(raw, isDev(e)); return o && o === raw ? good(o) : bad(raw === '*' || raw.includes('*') ? 'wildcard_origin' : 'invalid_value', 'must be one exact https origin (https://host or https://host:port), lower case, no path'); }
    case 'origin-list': {
      const items = raw.split(',').map(x => x.trim()); if (items.length > 50) return bad('invalid_value', 'more than 50 origins');
      const out = [];
      for (const it of items) { const o = exactOrigin(it, isDev(e)); if (!o) return bad(it.includes('*') ? 'wildcard_origin' : 'invalid_value', 'every entry must be an exact https origin; no wildcard, path or empty entry'); if (out.includes(o)) return bad('invalid_value', 'the same origin is listed twice'); out.push(o); }
      return good(out);
    }
    case 'postgres-url': return parsePg(raw, e);
    case 'secret-string': return parseSecret(raw, spec);
    default: return bad('invalid_value', 'unknown kind');
  }
}

const lev = (a, b) => { const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 1; j <= b.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; };

/** Credential shapes that must never sit in a repo, a log or a public value. Returns [{code, line}]; the matched text is never returned. */
export function scanForSecrets(text) {
  const rules = [
    ['private_key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
    ['url_password', /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@\/'"<>]+:[^\s@\/'"<>]{3,}@[^\s'"<>]+/i],
    ['jwt', /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
    ['aws_key', /\bAKIA[0-9A-Z]{16}\b/],
    ['github_token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/],
    ['slack_token', /\bxox[baprs]-[A-Za-z0-9-]{10,}/],
    ['stripe_key', /\b[rs]k_live_[0-9a-zA-Z]{16,}/],
  ];
  const found = [];
  String(text).split('\n').forEach((l, i) => { if (/secret-scan-allow/.test(l)) return; for (const [code, re] of rules) if (re.test(l)) found.push({ code, line: i + 1 }); });
  return found;
}

/** The part of a secret that must never be copied elsewhere: a database URL's password, otherwise the whole value. */
function secretPart(spec, raw) {
  if (spec.kind === 'postgres-url') { try { const pw = decodeURIComponent(new URL(raw).password); if (pw.length >= 8) return pw; } catch { /* use the whole value */ } }
  return raw;
}
const containsStretch = (text, part) => { const w = Math.min(16, part.length); for (let i = 0; i + w <= part.length; i++) if (text.includes(part.slice(i, i + w))) return true; return false; };

/** Validate an environment (an object of strings) against the registry. ok:false lists problems by name and code only. */
export function validateEnv(env, reg, opts) {
  const o = opts || {}, errors = [], warnings = [], summary = [], values = Object.create(null);
  const err = (name, code, why) => errors.push({ name, code, why }), warn = (name, why) => warnings.push({ name, why });
  const done = e => ({ ok: errors.length === 0, environment: e, errors, warnings, summary, values });
  if (env === null || typeof env !== 'object' || Array.isArray(env)) { err('', 'bad_input', 'the environment must be an object of strings'); return done(undefined); }
  const names = reg.variables.map(v => v.name), keys = Object.keys(env).filter(k => k.startsWith('OLIB_'));
  for (const k of keys) if (typeof env[k] !== 'string') err(k, 'invalid_value', 'must be a string');
  const forbidden = new Map((reg.forbidden || []).map(f => [f.name, f.why]));
  for (const k of keys) if (forbidden.has(k)) err(k, 'forbidden_variable', forbidden.get(k));
  for (const k of keys) if (!names.includes(k) && !forbidden.has(k)) { const near = names.find(n => lev(n, k) <= 2); err(k, 'unknown_variable', near ? 'not in the registry; did you mean ' + near + '?' : 'not in the registry'); }
  const e = env.OLIB_ENV;
  if (!ENVIRONMENTS.includes(e)) { err('OLIB_ENV', e === undefined || e === '' ? 'missing' : 'invalid_value', 'must be one of: ' + ENVIRONMENTS.join(', ')); return done(undefined); }
  for (const v of reg.variables) {
    const raw = env[v.name], present = typeof raw === 'string' && raw !== '', enforce = v.status === 'active' || o.includePlanned === true;
    if (!present) {
      if (v.default !== undefined) { const r = parseValue(String(v.default), v, e); values[v.name] = r.value; summary.push({ name: v.name, class: v.class, state: 'default' }); }
      else if (enforce && v.required.includes(e)) { err(v.name, 'missing', 'required in ' + e); summary.push({ name: v.name, class: v.class, state: 'missing' }); }
      else summary.push({ name: v.name, class: v.class, state: 'unset' });
      continue;
    }
    if (o.consumer === 'app' && v.class !== 'public') { err(v.name, 'not_public', 'only OLIB_PUBLIC_ variables may be given to the app'); summary.push({ name: v.name, class: v.class, state: 'invalid' }); continue; }
    if (v.class === 'secret' && o.consumer && o.consumer !== 'any' && v.consumer !== 'any' && v.consumer !== o.consumer) { err(v.name, 'wrong_consumer', 'a ' + v.consumer + ' secret must not be present for ' + o.consumer); summary.push({ name: v.name, class: v.class, state: 'invalid' }); continue; }
    if (typeof raw !== 'string') { summary.push({ name: v.name, class: v.class, state: 'invalid' }); continue; }
    const r = parseValue(raw, v, e);
    if (!r.ok) { err(v.name, r.code, r.why); summary.push({ name: v.name, class: v.class, state: 'invalid' }); continue; }
    if (v.forbid_in && (v.forbid_in[e] || []).includes(raw)) { err(v.name, 'forbidden_value', 'this value is not allowed in ' + e); summary.push({ name: v.name, class: v.class, state: 'invalid' }); continue; }
    values[v.name] = v.class === 'secret' ? new Secret(r.value) : r.value;
    summary.push({ name: v.name, class: v.class, state: 'set' });
    if (v.deprecated_by) warn(v.name, 'deprecated; use ' + v.deprecated_by);
  }
  // No stretch of 16 characters of a secret (for a database URL, of its password) may appear inside a non-secret value, and no non-secret value may look like a credential.
  const parts = reg.variables.filter(v => v.class === 'secret' && typeof env[v.name] === 'string' && env[v.name].length >= 8).map(v => secretPart(v, env[v.name]));
  for (const v of reg.variables) {
    if (v.class === 'secret' || typeof env[v.name] !== 'string' || env[v.name] === '') continue;
    if (parts.some(p => containsStretch(env[v.name], p))) err(v.name, 'secret_in_public', 'contains part of a secret variable');
    else if (scanForSecrets(env[v.name]).length) err(v.name, 'secret_in_public', 'looks like a credential or a key');
  }
  return done(e);
}

/** The values that may go to the browser: only OLIB_PUBLIC_ variables, only when the whole environment is valid. */
export function publicConfig(env, reg, opts) {
  const r = validateEnv(env, reg, opts);
  if (!r.ok) return { ok: false, errors: r.errors, config: {} };
  const config = {}; for (const v of reg.variables) if (v.class === 'public' && v.name in r.values) config[v.name] = r.values[v.name];
  return { ok: true, errors: [], config };
}

/** Names of secret variables that have the same value in two environments (preview and production must not share secrets). */
export function sharedSecrets(a, b, reg) {
  return reg.variables.filter(v => v.class === 'secret' && typeof a[v.name] === 'string' && a[v.name] !== '' && a[v.name] === b[v.name]).map(v => v.name);
}

/** Parse a dotenv-style file: NAME=value, # comments, optional export, optional single or double quotes. No interpolation, no multi-line. Lines are never echoed. */
export function parseDotenv(text) {
  const env = Object.create(null), errors = [];
  String(text).split(/\r?\n/).forEach((line, i) => {
    const t = line.trim(); if (!t || t.startsWith('#')) return;
    const m = t.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) { errors.push({ line: i + 1, why: 'not a NAME=value line' }); return; }
    let v = m[2]; const q = v[0];
    if ((q === '"' || q === "'") ) { if (v.length < 2 || v[v.length - 1] !== q) { errors.push({ line: i + 1, why: 'unclosed quote' }); return; } v = v.slice(1, -1); }
    else v = v.replace(/\s+#.*$/, '');
    if (m[1] in env) { errors.push({ line: i + 1, why: 'duplicate name ' + m[1] }); return; }
    env[m[1]] = v;
  });
  return { env, errors };
}

/** The text of config/env.example, built from the registry: names, notes and defaults, never real values. */
export function renderExample(reg) {
  const out = ['# Generated from config/env.registry.json by tools/envcheck.mjs --example. Do not edit by hand.', '# Names and placeholders only. Never put real values in this file or in git.', '# Variables marked planned are not read by anything yet.', ''];
  for (const v of reg.variables) {
    const req = v.required.length ? 'required in ' + v.required.join(', ') : 'optional';
    out.push('# ' + v.description, '# ' + v.class + ', ' + v.kind + ', ' + req + ', ' + v.status + (v.consumer !== 'any' ? ', for ' + v.consumer : ''));
    if (v.kind === 'enum') out.push('# one of: ' + v.values.join(', '));
    out.push(v.name + '=' + (v.default !== undefined ? v.default : ''), '');
  }
  if ((reg.forbidden || []).length) { out.push('# Never set these in any environment (the check fails if they are present):'); for (const f of reg.forbidden) out.push('# ' + f.name); out.push(''); }
  return out.join('\n');
}

/** Command line. Returns {code, stdout, stderr}; code 0 valid, 1 invalid, 2 bad usage. Never prints a value. */
export function runCli(argv, io) {
  const x = io || {}, readFile = x.readFile || (p => readFileSync(p, 'utf8')), procEnv = x.env || {};
  const a = {}, rest = argv.slice(); const out = [], er = [];
  const bail = m => ({ code: 2, stdout: '', stderr: m + '\n' });
  while (rest.length) { const t = rest.shift(); if (t === '--example' || t === '--include-planned' || t === '--check-registry') a[t.slice(2)] = true; else if (['--env', '--consumer', '--file'].includes(t)) { const v = rest.shift(); if (v === undefined) return bail('missing value for ' + t); a[t.slice(2)] = v; } else return bail('unknown option ' + t); }
  let reg; try { reg = loadRegistry(x.registryPath); } catch { return bail('cannot read the registry'); }
  if (a.example) return { code: 0, stdout: renderExample(reg) + '\n', stderr: '' };
  if (a['check-registry']) { const p = checkRegistry(reg); return { code: p.length ? 1 : 0, stdout: p.length ? p.join('\n') + '\n' : 'registry ok\n', stderr: '' }; }
  if (a.consumer && !['any', 'app', 'api', 'release'].includes(a.consumer)) return bail('consumer must be any, app, api or release');
  let env;
  if (a.file) { let t; try { t = readFile(a.file); } catch { return bail('cannot read the file'); } const p = parseDotenv(t); if (p.errors.length) return { code: 1, stdout: '', stderr: p.errors.map(e => 'line ' + e.line + ': ' + e.why).join('\n') + '\n' }; env = p.env; }
  else env = Object.fromEntries(Object.entries(procEnv).filter(([k]) => k.startsWith('OLIB_')));
  if (a.env && env.OLIB_ENV === undefined) env.OLIB_ENV = a.env;
  if (a.env && env.OLIB_ENV !== a.env) return bail('OLIB_ENV in the input does not match --env');
  const r = validateEnv(env, reg, { consumer: a.consumer || 'any', includePlanned: !!a['include-planned'] });
  out.push('envcheck: environment=' + (r.environment || 'unknown') + ' consumer=' + (a.consumer || 'any') + ' planned=' + (a['include-planned'] ? 'enforced' : 'not required'));
  out.push(r.ok ? 'OK' : 'FAILED: ' + r.errors.length + ' error(s)', ...r.errors.map(e => '  ERROR ' + (e.name || '-') + ' ' + e.code + ': ' + e.why), ...r.warnings.map(w => '  WARN ' + w.name + ': ' + w.why));
  for (const s of r.summary) out.push('  ' + s.name.padEnd(34) + s.state + (s.class === 'secret' && s.state === 'set' ? ' (secret, value hidden)' : ''));
  return { code: r.ok ? 0 : 1, stdout: out.join('\n') + '\n', stderr: er.join('') };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = runCli(process.argv.slice(2), { env: process.env });
  process.stdout.write(r.stdout); process.stderr.write(r.stderr); process.exitCode = r.code;
}
