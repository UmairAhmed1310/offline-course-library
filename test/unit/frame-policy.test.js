// INT-02: parent-origin policy (docs/PARENT-ORIGIN-POLICY.md), tools/frame-policy.mjs.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import {
  MAX_ORIGINS, MAX_HEADER_BYTES, DENY, exactOrigin, buildFrameAncestors, withFrameAncestors, frameHeaders, vercelHeaderRules, embedAllowed, embedAllowedAll,
} from '../../tools/frame-policy.mjs';
import { appSource } from '../helpers/app-source.js';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const doc = readFileSync(join(root, 'docs', 'PARENT-ORIGIN-POLICY.md'), 'utf8');
const src = readFileSync(join(root, 'tools', 'frame-policy.mjs'), 'utf8');
const html = appSource();

let seed = 20261222;
const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const pick = l => l[Math.floor(rnd() * l.length)];
const word = (n = 8) => { const a = 'abcdefghijklmnopqrstuvwxyz0123456789'; let s = ''; for (let i = 0; i < n; i++) s += a[Math.floor(rnd() * a.length)]; return s; };

// Same T1.16 base policy as in that task's note (a sample, not read from vercel.json).
const BASE = "default-src 'none'; script-src 'self' 'sha256-AAAA' 'sha256-BBBB'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const A = 'https://lms.example.edu', B = 'https://portal.example.org:8443';

describe('INT-02: origin rules equal the embed protocol rules in index.html', () => {
  const ctx = createContext({});
  runInContext(html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')) + '\n;globalThis.__E__={embedOrigin};', ctx);
  const inputs = [A, 'HTTPS://LMS.Example.EDU', A + ':443', B, A + ':0', A + ':65536', A + ':08443', '*', 'null', '', ' ', 'https://', 'https://*.example.edu', A + '/', A + '/path', A + '?x=1', A + '#f',
    'https://user@lms.example.edu', 'http://lms.example.edu', 'http://localhost:3000', 'http://127.0.0.1:8080', 'https://localhost', 'https://intranet', 'https://1.2.3.4', 'https://[::1]', 'https://exa mple.com',
    'https://example.com.', 'https://-bad.example.com', 'https://a..b.com', 'https://m\u00fcnchen.de', 'https://xn--mnchen-3ya.de', 'https://' + 'a'.repeat(64) + '.com', A + '\n', 5, null, undefined, {}];
  it('gives the same answer for every input, with and without dev', () => {
    for (const x of inputs) for (const dev of [false, true, undefined]) assert.equal(exactOrigin(x, dev), ctx.__E__.embedOrigin(x, dev), JSON.stringify(x) + ' dev=' + dev);
  });
});

describe('INT-02: buildFrameAncestors', () => {
  it('builds a sorted, canonical value', () => {
    const r = buildFrameAncestors(['https://Portal.example.org:8443', 'https://LMS.example.edu:443']);
    assert.equal(r.ok, true); assert.equal(r.embeddable, true);
    assert.equal(r.value, 'frame-ancestors https://lms.example.edu https://portal.example.org:8443');
    assert.deepEqual(Array.from(r.origins), ['https://lms.example.edu', 'https://portal.example.org:8443']);
  });
  it('the same set in any order gives the same value', () => {
    const l = [A, B, 'https://a.example.net', 'https://b.example.net'];
    const v = buildFrameAncestors(l).value;
    for (let i = 0; i < 20; i++) assert.equal(buildFrameAncestors(l.slice().sort(() => rnd() - 0.5)).value, v);
  });
  it('an empty list means nobody may embed', () => {
    const r = buildFrameAncestors([]);
    assert.deepEqual({ ok: r.ok, embeddable: r.embeddable, value: r.value }, { ok: true, embeddable: false, value: "frame-ancestors 'none'" });
  });
  const bad = {
    wildcard: ['*', 'https://*.example.edu', '*.example.edu', 'https://*', 'https://lms.*.edu'],
    insecure: ['http://lms.example.edu', 'HTTP://lms.example.edu'],
    bad_origin: ["'self'", "'none'", 'self', 'none', 'https:', 'http:', 'data:', 'blob:', 'filesystem:', 'ws://lms.example.edu', 'wss://lms.example.edu', 'null', '', ' ', 'https://',
      A + '/', A + '/path', A + '?x=1', A + '#f', 'https://user@lms.example.edu', 'https://user:pw@lms.example.edu', 'https://lms.example.edu ', ' https://lms.example.edu',
      'lms.example.edu', '//lms.example.edu', 'https://1.2.3.4', 'https://[::1]', 'https://localhost', 'https://intranet', 'https://example.com.', 'https://m\u00fcnchen.de',
      A + ':0', A + ':65536', A + ':08443', 'https://' + 'a'.repeat(64) + '.com'],
    injection: [A + '; script-src *', A + ', https://evil.example.com', A + '\r\nX-Evil: 1', A + '\nSet-Cookie: a=b', A + ' https://evil.example.com', A + "\t'unsafe-inline'", A + '%0d%0a', "https://a.example.org';", 'https://a.example.org\u0000', 'https://a.example.org\u2028'],
  };
  for (const [code, list] of Object.entries(bad)) {
    it('refuses ' + code + ' input, by index, with a code and without repeating it', () => {
      for (const x of list) {
        const r = buildFrameAncestors([A, x]);
        assert.equal(r.ok, false, JSON.stringify(x));
        assert.equal(r.errors.length, 1); assert.equal(r.errors[0].index, 1);
        if (code !== 'injection' && code !== 'bad_origin') assert.equal(r.errors[0].code, code, JSON.stringify(x));
        else assert.ok(['bad_origin', 'wildcard', 'insecure'].includes(r.errors[0].code), JSON.stringify(x));
        assert.ok(!JSON.stringify(r).includes(x.trim()) || x.trim() === '' || A.includes(x.trim()), 'the input must not be echoed: ' + JSON.stringify(x));
      }
    });
  }
  it('refuses anything that is not text', () => {
    for (const x of [undefined, null, 5, true, {}, [], [A], () => 1, Symbol.iterator]) { const r = buildFrameAncestors([x]); assert.equal(r.ok, false); assert.equal(r.errors[0].code, 'bad_origin'); }
  });
  it('refuses a list that is not a list', () => {
    for (const x of [undefined, null, 'https://lms.example.edu', {}, 5, { length: 1, 0: A }]) assert.equal(buildFrameAncestors(x).errors[0].code, 'bad_input');
  });
  it('refuses duplicates, also after normalising (case, default port)', () => {
    for (const l of [[A, A], [A, 'HTTPS://LMS.EXAMPLE.EDU'], [A, A + ':443']]) { const r = buildFrameAncestors(l); assert.equal(r.ok, false); assert.equal(r.errors[0].code, 'duplicate'); assert.equal(r.errors[0].index, 1); }
  });
  it('reports every bad entry, not only the first', () => {
    const r = buildFrameAncestors(['*', A, 'http://x.example.org', A]);
    assert.deepEqual(r.errors.map(e => e.index + ':' + e.code), ['0:wildcard', '2:insecure', '3:duplicate']);
  });
  it('limits the number of origins and the size of the value', () => {
    const many = n => Array.from({ length: n }, (_, i) => 'https://h' + i + '.example.org');
    assert.equal(buildFrameAncestors(many(MAX_ORIGINS)).ok, true);
    assert.equal(buildFrameAncestors(many(MAX_ORIGINS + 1)).errors[0].code, 'too_many');
    assert.equal(buildFrameAncestors(many(3), { max: 2 }).errors[0].code, 'too_many');
    assert.equal(buildFrameAncestors(many(51), { max: 1000 }).errors[0].code, 'too_many', 'max cannot be raised above the limit');
    const long = Array.from({ length: 50 }, (_, i) => 'https://' + ('a' + i).repeat(30).slice(0, 60) + '.example.org');
    assert.equal(buildFrameAncestors(long).errors[0].code, 'too_large');
    assert.ok(MAX_HEADER_BYTES <= 4000);
  });
  it('dev mode accepts localhost over http, and only then', () => {
    assert.equal(buildFrameAncestors(['http://localhost:3000']).ok, false);
    assert.equal(buildFrameAncestors(['http://localhost:3000'], { dev: true }).value, 'frame-ancestors http://localhost:3000');
    assert.equal(buildFrameAncestors(['http://localhost:3000'], { dev: 'true' }).ok, false);
    assert.equal(buildFrameAncestors(['http://evil.example.com'], { dev: true }).ok, false);
  });
  it('the value never contains a character that could end or split a policy', () => {
    for (let i = 0; i < 300; i++) {
      const l = Array.from({ length: 1 + Math.floor(rnd() * 5) }, () => 'https://' + word(6) + '.' + word(5) + '.example.org' + pick(['', ':8443', ':9000']));
      const r = buildFrameAncestors(l);
      assert.equal(r.ok, true);
      assert.ok(/^frame-ancestors( https:\/\/[a-z0-9.-]+(:[0-9]+)?)+$/.test(r.value), r.value);
      assert.ok(!/[;,\r\n\t'"*]/.test(r.value));
    }
  });
});

describe('INT-02: withFrameAncestors', () => {
  const fa = 'frame-ancestors ' + A;
  it("replaces the 'none' in the global policy and keeps every other directive in order", () => {
    const r = withFrameAncestors(BASE, fa);
    assert.equal(r.ok, true);
    assert.ok(!r.value.includes("'none'; ") || !/frame-ancestors 'none'/.test(r.value));
    assert.ok(r.value.endsWith('; ' + fa));
    const before = BASE.split('; ').filter(d => !d.startsWith('frame-ancestors')), after = r.value.split('; ').filter(d => !d.startsWith('frame-ancestors'));
    assert.deepEqual(after, before);
    assert.equal(r.value.split('frame-ancestors').length - 1, 1, 'exactly one frame-ancestors');
  });
  it('is idempotent and works when the policy has no frame-ancestors', () => {
    const once = withFrameAncestors(BASE, fa).value;
    assert.equal(withFrameAncestors(once, fa).value, once);
    assert.equal(withFrameAncestors("default-src 'none'", fa).value, "default-src 'none'; " + fa);
    assert.equal(withFrameAncestors('', fa).value, fa);
    assert.equal(withFrameAncestors(';;  ;', fa).value, fa);
  });
  it('removes every frame-ancestors, in any letter case, with extra spaces', () => {
    const r = withFrameAncestors("default-src 'none';  Frame-Ancestors  'none' ; img-src 'self'; FRAME-ANCESTORS https://evil.example.com", fa);
    assert.equal(r.value, "default-src 'none'; img-src 'self'; " + fa);
  });
  it('does not mistake a directive that only starts with the same letters', () => {
    const r = withFrameAncestors("frame-src 'self'; frame-ancestors-x 'self'", fa);
    assert.equal(r.value, "frame-src 'self'; frame-ancestors-x 'self'; " + fa);
  });
  it('refuses a policy with a comma, a line break, or too long; and a value that is not a directive', () => {
    for (const p of ["default-src 'none', img-src *", "default-src 'none'\r\nX-Evil: 1", "a\nb", 'x'.repeat(8001), undefined, null, 5, {}]) assert.equal(withFrameAncestors(p, fa).ok, false, String(p).slice(0, 20));
    for (const v of ['script-src *', 'frame-ancestors', 'frame-ancestors ', 'frame-ancestors a; script-src *', 'frame-ancestors a, b', 'frame-ancestors a\nb', 'x frame-ancestors a', undefined, 5]) assert.equal(withFrameAncestors(BASE, v).ok, false, String(v));
  });
  it('the error does not repeat the policy', () => {
    const r = withFrameAncestors('SECRETPOLICY, ' + BASE, fa);
    assert.ok(!JSON.stringify(r).includes('SECRETPOLICY'));
  });
});

describe('INT-02: frameHeaders', () => {
  it('an embed route gets ONE policy with the tenant list, no deny, and no X-Frame-Options', () => {
    const r = frameHeaders([A, B], { baseCsp: BASE });
    assert.equal(r.ok, true); assert.equal(r.embeddable, true);
    assert.deepEqual(Object.keys(r.headers), ['Content-Security-Policy']);
    const csp = r.headers['Content-Security-Policy'];
    assert.ok(csp.endsWith('frame-ancestors ' + A + ' ' + B));
    assert.ok(!/frame-ancestors 'none'/.test(csp));
    assert.deepEqual(Array.from(r.omit), ['X-Frame-Options']);
    assert.deepEqual(Array.from(r.warnings), []);
  });
  it('a route with no tenant origins gets the deny pair', () => {
    const r = frameHeaders([], { baseCsp: BASE });
    assert.equal(r.embeddable, false);
    assert.deepEqual({ ...r.headers }, { 'Content-Security-Policy': "frame-ancestors 'none'", 'X-Frame-Options': 'DENY' });
    assert.deepEqual(Array.from(r.omit), []);
    assert.ok(Object.isFrozen(DENY));
    r.headers['X-Frame-Options'] = 'changed'; assert.equal(DENY['X-Frame-Options'], 'DENY', 'the returned headers are a copy');
  });
  it('without a base policy it warns that the header must be the only policy', () => {
    const r = frameHeaders([A]);
    assert.equal(r.headers['Content-Security-Policy'], 'frame-ancestors ' + A);
    assert.equal(r.warnings.length, 1); assert.match(r.warnings[0], /no other Content-Security-Policy header/);
  });
  it('passes errors through, and refuses a bad base policy', () => {
    assert.equal(frameHeaders(['*'], { baseCsp: BASE }).ok, false);
    assert.equal(frameHeaders([A], { baseCsp: "a, b" }).errors[0].code, 'bad_policy');
    assert.equal(frameHeaders([A], { baseCsp: 5 }).errors[0].code, 'bad_policy');
  });
  it('the result lets exactly the listed parents in, under the model', () => {
    const r = frameHeaders([A, B], { baseCsp: BASE });
    const csp = r.headers['Content-Security-Policy'];
    assert.equal(embedAllowed(csp, [A]).allowed, true); assert.equal(embedAllowed(csp, [B]).allowed, true);
    assert.equal(embedAllowed(csp, ['https://evil.example.com']).allowed, false);
    assert.equal(embedAllowed(BASE, [A]).allowed, false, 'the global policy refuses everyone');
  });
});

describe('INT-02: the browser model (embedAllowed), against documented examples', () => {
  const MDN = "frame-ancestors 'self' https://example.org https://example.com https://store.example.com";
  const SELF = 'https://app.example.net';
  it('MDN example: self and the three listed origins', () => {
    for (const o of [SELF, 'https://example.org', 'https://example.com', 'https://store.example.com']) assert.equal(embedAllowed(MDN, [o], { self: SELF }).allowed, true, o);
    for (const o of ['https://www.example.org', 'https://example.net', 'https://evil.example.com', 'http://example.org:8080']) assert.equal(embedAllowed(MDN, [o], { self: SELF }).allowed, false, o);
  });
  it("'none' refuses everyone, also with other tokens next to it", () => {
    assert.equal(embedAllowed("frame-ancestors 'none'", [A]).allowed, false);
    assert.equal(embedAllowed("frame-ancestors 'none' " + A, [A]).allowed, true, "'none' beside a source matches nothing, the source still counts");
    assert.equal(embedAllowed('frame-ancestors', [A]).allowed, false); assert.equal(embedAllowed('frame-ancestors   ', [A]).why, 'empty_list');
  });
  it('every ancestor must match: an allowed parent inside a disallowed grandparent is refused', () => {
    const p = 'frame-ancestors ' + A;
    assert.equal(embedAllowed(p, [A]).allowed, true);
    const r = embedAllowed(p, [A, 'https://evil.example.com']);
    assert.deepEqual({ allowed: r.allowed, blockedBy: r.blockedBy }, { allowed: false, blockedBy: 1 });
    assert.equal(embedAllowed(p, ['https://evil.example.com', A]).blockedBy, 0);
    assert.equal(embedAllowed('frame-ancestors ' + A + ' https://top.example.org', [A, 'https://top.example.org']).allowed, true);
  });
  it('look-alike origins are refused', () => {
    const p = 'frame-ancestors ' + A;
    for (const o of ['https://lms.example.edu.evil.com', 'https://evillms.example.edu', 'https://xlms.example.edu', 'https://sub.lms.example.edu', 'https://example.edu', 'https://lms.example.edu.', 'https://lms-example.edu',
      'https://lms.example.edu:8443', 'http://lms.example.edu', 'http://lms.example.edu:443', 'https://LMS.example.edu.evil.com', 'null', '', 'https://lms.example.edu@evil.com', 'https://evil.com/https://lms.example.edu'])
      assert.equal(embedAllowed(p, [o]).allowed, false, o);
  });
  it('the port rules: no port means the default port, a listed port must match exactly', () => {
    assert.equal(embedAllowed('frame-ancestors https://a.example.org:8443', ['https://a.example.org:8443']).allowed, true);
    assert.equal(embedAllowed('frame-ancestors https://a.example.org:8443', ['https://a.example.org']).allowed, false);
    assert.equal(embedAllowed('frame-ancestors https://a.example.org', ['https://a.example.org:8443']).allowed, false);
    assert.equal(embedAllowed('frame-ancestors https://a.example.org', ['https://a.example.org:443']).allowed, true);
    assert.equal(embedAllowed('frame-ancestors https://a.example.org:*', ['https://a.example.org:8443']).allowed, true);
  });
  it('an opaque origin (null) matches no source, not even a wildcard', () => {
    for (const p of ['frame-ancestors *', 'frame-ancestors https:', 'frame-ancestors *.example.org', 'frame-ancestors ' + A]) assert.equal(embedAllowed(p, ['null']).allowed, false, p);
  });
  it('WHY WILDCARDS ARE REFUSED: a wildcard host lets any subdomain in, including a hostile one', () => {
    const p = 'frame-ancestors https://*.example.org';
    assert.equal(embedAllowed(p, ['https://lms.example.org']).allowed, true);
    assert.equal(embedAllowed(p, ['https://attacker-controlled.example.org']).allowed, true);
    assert.equal(embedAllowed(p, ['https://a.b.example.org']).allowed, true);
    assert.equal(embedAllowed(p, ['https://example.org']).allowed, false);
    assert.equal(embedAllowed('frame-ancestors *', ['https://anything.example.com']).allowed, true);
    assert.equal(embedAllowed('frame-ancestors https:', ['https://anything.example.com']).allowed, true);
    assert.equal(buildFrameAncestors(['https://*.example.org']).ok, false, 'and the builder never produces one');
  });
  it('no frame-ancestors directive means anyone may embed (so one is always sent); it does not fall back to default-src', () => {
    for (const p of ['', "default-src 'none'", "default-src 'none'; script-src 'self'", BASE.replace("; frame-ancestors 'none'", '')]) assert.deepEqual({ a: embedAllowed(p, ['https://anyone.example.com']).allowed, w: embedAllowed(p, ['https://anyone.example.com']).why }, { a: true, w: 'no_directive' }, p);
  });
  it('a repeated frame-ancestors: the first one counts', () => {
    assert.equal(embedAllowed("frame-ancestors 'none'; frame-ancestors " + A, [A]).allowed, false);
    assert.equal(embedAllowed('frame-ancestors ' + A + "; frame-ancestors 'none'", [A]).allowed, true);
  });
  it('bad input is refused, not allowed', () => {
    for (const [p, c] of [[undefined, [A]], [null, [A]], [5, [A]], ['frame-ancestors ' + A, []], ['frame-ancestors ' + A, undefined], ['frame-ancestors ' + A, 'x']]) assert.equal(embedAllowed(p, c).allowed, false);
  });
  it('the directive name is case-insensitive; sources are matched in lower case', () => {
    assert.equal(embedAllowed('FRAME-ANCESTORS ' + A.toUpperCase(), [A]).allowed, true);
  });
});

describe('INT-02: several policies, and why the global one must be replaced', () => {
  const tenant = 'frame-ancestors ' + A;
  it('the global none plus a tenant list sent as two headers refuses everyone (the strictest wins)', () => {
    const r = embedAllowedAll([BASE, tenant], [A]);
    assert.equal(r.allowed, false); assert.equal(r.policy, 0);
    assert.equal(embedAllowedAll([tenant, BASE], [A]).allowed, false, 'the order does not matter');
  });
  it('one policy with the tenant list in place of the global one lets the listed parent in', () => {
    const one = withFrameAncestors(BASE, tenant).value;
    assert.equal(embedAllowedAll([one], [A]).allowed, true);
    assert.equal(embedAllowedAll(one, [A]).allowed, true);
    assert.equal(embedAllowedAll([one], ['https://evil.example.com']).allowed, false);
  });
  it('two tenant-style policies that name different parents refuse both', () => {
    const r1 = 'frame-ancestors ' + A, r2 = 'frame-ancestors ' + B;
    assert.equal(embedAllowedAll([r1, r2], [A]).allowed, false); assert.equal(embedAllowedAll([r1, r2], [B]).allowed, false);
  });
  it('a comma in a header value makes a second policy, which can only make it stricter', () => {
    assert.equal(embedAllowedAll("frame-ancestors " + A + ", frame-ancestors 'none'", [A]).allowed, false);
    assert.equal(embedAllowedAll("frame-ancestors " + A + ", img-src 'self'", [A]).allowed, true, 'a policy with no frame-ancestors adds no refusal');
    assert.equal(embedAllowedAll([], [A]).allowed, false);
  });
});

describe('INT-02: a seeded random run of lists against look-alikes', () => {
  it('2000 lists: every listed origin is allowed, no look-alike or stranger is', () => {
    for (let n = 0; n < 2000; n++) {
      const count = 1 + Math.floor(rnd() * 5), list = [];
      while (list.length < count) { const o = 'https://' + word(4 + Math.floor(rnd() * 4)) + '.' + word(5) + '.' + pick(['org', 'edu', 'net', 'io']) + pick(['', '', ':8443', ':9443']); if (!list.includes(o)) list.push(o); }
      const r = buildFrameAncestors(list);
      assert.equal(r.ok, true, JSON.stringify(list));
      for (const o of list) assert.equal(embedAllowed(r.value, [o]).allowed, true, o);
      const o = pick(list), u = new URL(o), host = u.hostname, port = u.port;
      const lookalikes = [
        'https://' + host + '.evil.example.com' + (port ? ':' + port : ''), 'https://x' + host + (port ? ':' + port : ''), 'https://' + host.slice(1) + (port ? ':' + port : ''),
        'https://sub.' + host + (port ? ':' + port : ''), 'https://' + host.split('.').slice(1).join('.') + (port ? ':' + port : ''), 'http://' + host + (port ? ':' + port : ''),
        'https://' + host + ':' + (port === '8443' ? '9999' : '8443'), 'null', 'https://' + word(9) + '.' + word(5) + '.org',
      ].filter(x => !list.includes(x) && !list.includes(x.replace(/:443$/, '')));
      for (const x of lookalikes) assert.equal(embedAllowed(r.value, [x]).allowed, false, x + ' vs ' + r.value);
      assert.equal(embedAllowed(r.value, [o, 'https://' + word(8) + '.example.com']).allowed, false, 'a stranger above an allowed parent');
    }
  });
});

describe('INT-02: vercelHeaderRules (the static option)', () => {
  const T = [{ host: 'Learn.Tenant-One.example.org', parent_origins: [A, B] }, { host: 'study.tenant-two.example.net', parent_origins: [] }];
  it('makes one host-scoped rule per tenant, and lists the hosts the global rule must not match', () => {
    const r = vercelHeaderRules(T, { baseCsp: BASE });
    assert.equal(r.ok, true); assert.equal(r.rules.length, 2);
    assert.deepEqual(r.rules[0].has, [{ type: 'host', value: 'learn.tenant-one.example.org' }]);
    assert.equal(r.rules[0].source, '/(.*)');
    assert.deepEqual(r.rules[0].headers.map(h => h.key), ['Content-Security-Policy']);
    assert.ok(r.rules[0].headers[0].value.endsWith('frame-ancestors ' + A + ' ' + B));
    assert.deepEqual(r.rules[1].headers.map(h => h.key + '=' + h.value), ["Content-Security-Policy=frame-ancestors 'none'", 'X-Frame-Options=DENY']);
    assert.deepEqual(Array.from(r.excludeHosts), ['learn.tenant-one.example.org', 'study.tenant-two.example.net']);
  });
  it('is deterministic and does not change its input', () => {
    const copy = JSON.stringify(T);
    assert.deepEqual(vercelHeaderRules(T, { baseCsp: BASE }), vercelHeaderRules(T, { baseCsp: BASE }));
    assert.equal(JSON.stringify(T), copy);
    assert.equal(vercelHeaderRules(T, { baseCsp: BASE, source: '/embed/(.*)' }).rules[0].source, '/embed/(.*)');
  });
  it('refuses a bad host, a duplicate host, and bad origins, with the tenant index and without repeating the text', () => {
    for (const h of ['', 'localhost', '*.example.org', 'a_b.example.org', 'https://x.example.org', 'x.example.org/path', 'x.example.org:8443', '1.2.3.4', 'x..example.org', 'example', ' x.example.org', 'x.example.org\n', undefined, 5, null]) {
      const r = vercelHeaderRules([{ host: h, parent_origins: [A] }], { baseCsp: BASE });
      assert.equal(r.ok, false, String(h)); assert.equal(r.errors[0].code, 'bad_host'); assert.equal(r.errors[0].index, 0);
    }
    assert.equal(vercelHeaderRules([{ host: 'a.example.org', parent_origins: [] }, { host: 'A.EXAMPLE.org', parent_origins: [] }]).errors[0].code, 'duplicate_host');
    const r = vercelHeaderRules([{ host: 'a.example.org', parent_origins: [A] }, { host: 'b.example.org', parent_origins: ['*'] }], { baseCsp: BASE });
    assert.deepEqual(r.errors.map(e => ({ tenant: e.tenant, code: e.code })), [{ tenant: 1, code: 'wildcard' }]);
    assert.equal(vercelHeaderRules('x').errors[0].code, 'bad_input');
    assert.equal(vercelHeaderRules([null]).errors[0].code, 'bad_host');
    assert.ok(!JSON.stringify(vercelHeaderRules([{ host: 'SECRETHOST*', parent_origins: [] }])).includes('SECRETHOST'));
  });
  it('an empty list of tenants is fine', () => { assert.deepEqual(vercelHeaderRules([]), { ok: true, rules: [], excludeHosts: [] }); });
});

describe('INT-02: the defaults agree with T1.16', () => {
  it('vercel.json sends the same deny pair as DENY', () => {
    const vj = readFileSync(join(root, 'vercel.json'), 'utf8');
    assert.ok(vj.includes(DENY['Content-Security-Policy']));
    assert.ok(new RegExp('"X-Frame-Options"[\\s\\S]{0,40}"DENY"').test(vj));
  });
});

describe('INT-02: against the real vercel.json (T1.16)', () => {
  const vj = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8'));
  const global = vj.headers.find(h => h.source === '/((?!sandbox-).*)');
  const real = global.headers.find(h => h.key === 'Content-Security-Policy').value;
  it('the global rule matches every host and carries both frame headers, as the document says', () => {
    assert.equal(global.has, undefined); assert.equal(global.missing, undefined);
    assert.ok(global.headers.some(h => h.key === 'X-Frame-Options' && h.value === 'DENY'));
    assert.match(real, /frame-ancestors 'none'/);
    assert.equal((real.match(/frame-ancestors/g) || []).length, 1);
  });
  it('withFrameAncestors changes only frame-ancestors in the real policy and keeps every script hash', () => {
    const r = withFrameAncestors(real, 'frame-ancestors ' + A);
    assert.equal(r.ok, true);
    const dirs = s => s.split('; ').filter(d => !d.startsWith('frame-ancestors'));
    assert.deepEqual(dirs(r.value), dirs(real));
    assert.equal(r.value.match(/script-src[^;]*/)[0], real.match(/script-src[^;]*/)[0]);
    assert.ok(/sha256-/.test(r.value));
    assert.ok(r.value.endsWith('; frame-ancestors ' + A));
  });
  it('under the model: the real policy refuses every parent, the replaced one admits only the listed parent, two headers refuse', () => {
    const one = frameHeaders([A, B], { baseCsp: real }).headers['Content-Security-Policy'];
    assert.equal(embedAllowed(real, [A]).allowed, false);
    assert.equal(embedAllowed(one, [A]).allowed, true); assert.equal(embedAllowed(one, [B]).allowed, true);
    assert.equal(embedAllowed(one, ['https://evil.example.com']).allowed, false);
    assert.equal(embedAllowedAll([real, 'frame-ancestors ' + A], [A]).allowed, false);
  });
  it('the rules for a tenant host are built from the real policy', () => {
    const r = vercelHeaderRules([{ host: 'learn.tenant.example.org', parent_origins: [A] }], { baseCsp: real });
    assert.equal(r.ok, true);
    assert.equal(r.rules[0].headers.length, 1);
    assert.equal(embedAllowed(r.rules[0].headers[0].value, [A]).allowed, true);
  });
});

describe('INT-02: the document and the module agree', () => {
  it('the example in the document is what the module builds', () => {
    const m = doc.match(/```json frame-example\n([\s\S]*?)```/); assert.ok(m, 'example block missing');
    const ex = JSON.parse(m[1]);
    const r = buildFrameAncestors(ex.origins); assert.equal(r.ok, true); assert.equal(r.value, ex.header);
  });
  it('the document names every exported function it describes', () => {
    for (const f of ['buildFrameAncestors', 'withFrameAncestors', 'frameHeaders', 'vercelHeaderRules', 'excludeHosts', 'embedAllowed', 'embedAllowedAll']) assert.ok(doc.includes(f), f);
  });
  it('says draft, not wired, and not verified in a browser', () => { assert.match(doc, /draft v1/); assert.match(doc, /\*\*Not wired\.\*\*/); assert.match(doc, /Not verified/); assert.match(doc, /not a substitute for a real browser|is my reading of the specification, not a browser/); });
  it('the module imports nothing and touches no network, file or environment', () => {
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    assert.ok(!/^\s*import\s/m.test(code) && !/\brequire\s*\(/.test(code));
    assert.ok(!/\b(process|fetch|XMLHttpRequest|readFile|writeFile|fs|child_process|eval|Function)\b/.test(code.replace(/'[^'\n]*'/g, "''")));
  });
});
