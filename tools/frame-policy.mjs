// INT-02: parent-origin policy (docs/PARENT-ORIGIN-POLICY.md). Pure, dependency-free Node functions: no network, no files, no environment.
// Builds the `frame-ancestors` policy that says which parent pages may embed the app, and a model of how a browser judges it.
// NOT WIRED: nothing in the app, the backend or vercel.json calls this yet. Error results never contain the text that was given.

export const MAX_ORIGINS = 50;
export const MAX_HEADER_BYTES = 4000;
/** What every route sends unless it is an embed route (T1.16): nobody may embed. */
export const DENY = Object.freeze({ 'Content-Security-Policy': "frame-ancestors 'none'", 'X-Frame-Options': 'DENY' });

/** Exact origin: 'https://host' or 'https://host:port', canonical, else ''. Same rules as embedOrigin in index.html and exactOrigin in tools/envcheck.mjs (a test keeps them equal). */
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

const fail = (errors) => ({ ok: false, errors });
const err = (index, code, why) => ({ index, code, why });

/** From a list of parent origins to a `frame-ancestors` value. An empty list means nobody may embed ('none'). Sorted, so the output is stable. */
export function buildFrameAncestors(origins, opts) {
  const o = opts || {};
  if (!Array.isArray(origins)) return fail([err(-1, 'bad_input', 'the origins must be a list')]);
  const max = Number.isInteger(o.max) && o.max > 0 && o.max <= MAX_ORIGINS ? o.max : MAX_ORIGINS;
  if (origins.length > max) return fail([err(-1, 'too_many', 'more than ' + max + ' origins')]);
  const seen = [], errors = [];
  origins.forEach((x, i) => {
    if (typeof x !== 'string') { errors.push(err(i, 'bad_origin', 'not a text value')); return; }
    const c = exactOrigin(x, o.dev === true);
    if (!c) { errors.push(x.includes('*') ? err(i, 'wildcard', 'wildcards are not allowed') : /^http:\/\//i.test(x) ? err(i, 'insecure', 'only https origins are allowed') : err(i, 'bad_origin', 'must be one exact https origin, https://host or https://host:port')); return; }
    if (seen.includes(c)) { errors.push(err(i, 'duplicate', 'the same origin is listed twice')); return; }
    seen.push(c);
  });
  if (errors.length) return fail(errors);
  if (seen.length === 0) return { ok: true, embeddable: false, origins: [], value: "frame-ancestors 'none'" };
  const list = seen.slice().sort(), value = 'frame-ancestors ' + list.join(' ');
  if (value.length > MAX_HEADER_BYTES) return fail([err(-1, 'too_large', 'the policy would be longer than ' + MAX_HEADER_BYTES + ' characters')]);
  return { ok: true, embeddable: true, origins: list, value };
}

/** Put a frame-ancestors value into a full Content-Security-Policy value, replacing any frame-ancestors already there. Browsers enforce every policy they receive and the result is the strictest, so an embed route must send ONE policy, not the global one plus another. */
export function withFrameAncestors(csp, frameAncestors) {
  if (typeof csp !== 'string' || csp.length > 8000 || /[\r\n,]/.test(csp)) return { ok: false, code: 'bad_policy', why: 'the policy must be one line, at most 8000 characters, with no comma' };
  if (typeof frameAncestors !== 'string' || !/^frame-ancestors [^;,\r\n]+$/.test(frameAncestors)) return { ok: false, code: 'bad_value', why: 'not a frame-ancestors directive' };
  const kept = csp.split(';').map(d => d.trim()).filter(d => d && d.split(/\s+/)[0].toLowerCase() !== 'frame-ancestors');
  return { ok: true, value: kept.concat(frameAncestors).join('; ') };
}

/** The headers one route must send. Embeddable: one policy with the tenant's frame-ancestors and NO X-Frame-Options (it cannot list several origins). Not embeddable: the deny pair. */
export function frameHeaders(origins, opts) {
  const o = opts || {}, r = buildFrameAncestors(origins, o);
  if (!r.ok) return r;
  if (!r.embeddable) return { ok: true, embeddable: false, headers: { ...DENY }, omit: [], warnings: [] };
  const warnings = [];
  let csp = r.value;
  if (o.baseCsp !== undefined) { const w = withFrameAncestors(o.baseCsp, r.value); if (!w.ok) return fail([err(-1, w.code, w.why)]); csp = w.value; }
  else warnings.push('no base policy given: send this header only if no other Content-Security-Policy header reaches the same response');
  return { ok: true, embeddable: true, origins: r.origins, headers: { 'Content-Security-Policy': csp }, omit: ['X-Frame-Options'], warnings };
}

const HOST_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;
/** Static option: one vercel.json header rule per tenant domain. tenants = [{host, parent_origins}]. Also returns the hosts the global rule must NOT match, because a static rule can only add headers and the global one sends the deny pair. */
export function vercelHeaderRules(tenants, opts) {
  const o = opts || {};
  if (!Array.isArray(tenants)) return fail([err(-1, 'bad_input', 'the tenants must be a list')]);
  const errors = [], rules = [], seen = [];
  tenants.forEach((t, i) => {
    const h = t && typeof t.host === 'string' ? t.host.toLowerCase() : '';
    if (!HOST_RE.test(h) || h.length > 253 || /^[0-9]+$/.test(h.slice(h.lastIndexOf('.') + 1))) { errors.push(err(i, 'bad_host', 'the host must be a plain domain name')); return; }
    if (seen.includes(h)) { errors.push(err(i, 'duplicate_host', 'the same host is listed twice')); return; }
    const r = frameHeaders(t.parent_origins, { baseCsp: o.baseCsp, dev: false });
    if (!r.ok) { r.errors.forEach(e => errors.push({ ...e, tenant: i })); return; }
    seen.push(h);
    rules.push({ source: o.source || '/(.*)', has: [{ type: 'host', value: h }], headers: Object.entries(r.headers).map(([key, value]) => ({ key, value })) });
  });
  if (errors.length) return fail(errors);
  return { ok: true, rules, excludeHosts: seen.slice() };
}

// ---- a model of how a browser judges frame-ancestors (for tests; not a substitute for a real browser) ----
const DEFAULT_PORT = { https: '443', http: '80' };
function parseOrigin(s) { const m = typeof s === 'string' && s.match(/^([a-z][a-z0-9+.-]*):\/\/([^\/:?#@\s]+)(?::([0-9]+))?$/); return m ? { scheme: m[1], host: m[2], port: m[3] } : null; }
function sourceMatches(tok, ancestor, self) {
  const t = tok.toLowerCase(), a = parseOrigin(ancestor);
  if (t === "'none'") return false;
  if (t === "'self'") return !!self && ancestor === self;
  if (!a) return false;                                           // an opaque origin ('null') matches no host source
  if (/^[a-z][a-z0-9+.-]*:$/.test(t)) return a.scheme === t.slice(0, -1);
  if (t === '*') return a.scheme === 'http' || a.scheme === 'https';
  const m = t.match(/^(?:([a-z][a-z0-9+.-]*):\/\/)?(\*\.)?([a-z0-9.-]+)(?::(\*|[0-9]+))?(?:\/.*)?$/);
  if (!m) return false;
  const [, sch, wild, host, port] = m;
  const schemeOk = sch === undefined ? a.scheme === 'https' : sch === a.scheme || (sch === 'http' && a.scheme === 'https');
  const hostOk = wild ? a.host.endsWith('.' + host) : a.host === host;
  const aPort = a.port === undefined ? DEFAULT_PORT[a.scheme] : a.port;
  const portOk = port === '*' ? true : port === undefined ? aPort === DEFAULT_PORT[a.scheme] : port === aPort;
  return schemeOk && hostOk && portOk;
}
/** Would a page with this ONE policy be allowed to load inside the chain of ancestors (nearest parent first)? Every ancestor must match. No frame-ancestors directive means no restriction. */
export function embedAllowed(policy, chain, ctx) {
  if (typeof policy !== 'string' || !Array.isArray(chain) || chain.length === 0) return { allowed: false, why: 'bad_input' };
  const self = (ctx && ctx.self) || '';
  const dirs = policy.split(';').map(d => d.trim()).filter(Boolean);
  const fa = dirs.find(d => d.split(/\s+/)[0].toLowerCase() === 'frame-ancestors');   // a repeated directive: the first one counts
  if (fa === undefined) return { allowed: true, why: 'no_directive' };
  const toks = fa.split(/\s+/).slice(1);
  if (toks.length === 0) return { allowed: false, why: 'empty_list' };
  for (let i = 0; i < chain.length; i++) if (!toks.some(t => sourceMatches(t, chain[i], self))) return { allowed: false, blockedBy: i, why: 'ancestor_not_allowed' };
  return { allowed: true, why: 'all_ancestors_allowed' };
}
/** A response with several Content-Security-Policy headers (or a comma-separated one) is judged by every policy; one refusal is enough. */
export function embedAllowedAll(headerValues, chain, ctx) {
  const policies = (Array.isArray(headerValues) ? headerValues : [headerValues]).flatMap(h => typeof h === 'string' ? h.split(',') : [h]);
  if (policies.length === 0) return { allowed: false, why: 'bad_input' };
  for (let i = 0; i < policies.length; i++) { const r = embedAllowed(policies[i], chain, ctx); if (!r.allowed) return { ...r, policy: i }; }
  return { allowed: true, why: 'all_policies_allow' };
}
