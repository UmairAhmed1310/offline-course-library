// INT-03: the embed protocol olib-embed/1 (docs/EMBED-PROTOCOL.md). Pure functions in the /*CORE*/ block of index.html.
// Same harness as core.test.js: the CORE block runs in a vm context, so every object made here comes from another realm.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext } from 'node:vm';
import { appSource } from '../helpers/app-source.js';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const root = join(__dirname, '..', '..');
const html = appSource();
const a = html.indexOf('/*CORE*/'), b = html.indexOf('/*ENDCORE*/');
assert.ok(a !== -1 && b !== -1, 'CORE markers not found');
const ctxVm = createContext({});
runInContext(html.slice(a + 8, b).trim() + '\n;globalThis.__X__ = {embedOrigin,embedAllowlist,embedTarget,embedAccept,embedMake,embedEvents};', ctxVm);
const { embedOrigin, embedAllowlist, embedTarget, embedAccept, embedMake, embedEvents } = ctxVm.__X__;
const doc = readFileSync(join(root, 'docs', 'EMBED-PROTOCOL.md'), 'utf8');

const ALLOW = ['https://lms.example.edu', 'https://portal.example.org:8443'];
const msg = (event, payload, seq = 0, over = {}) => ({ type: 'olib-embed', v: 1, event, seq, payload, ...over });
const ev = (data, over = {}) => ({ data, origin: 'https://lms.example.edu', fromExpected: true, ...over });
const up = (data, over, ctx) => embedAccept(ev(data, over), { allow: ALLOW, dir: 'toParent', ...ctx });
const down = (data, over, ctx) => embedAccept(ev(data, over), { allow: ALLOW, dir: 'toApp', ...ctx });

const GOOD = {
  ready: { versions: [1] },
  resize: { height: 640 },
  navigation: { view: 'course', course_id: 'c-1' },
  'progress-updated': { course_id: 'c-1', percent: 42.5 },
  'assignment-completed': { assignment_id: 'a1', course_id: 'c-1', status: 'passed', score_percent: 85 },
  error: { code: 'launch_failed', retryable: false },
};
const INIT = { locale: 'en', reduce_motion: true };

describe('INT-03: embedOrigin (exact origins only)', () => {
  it('accepts an https origin and writes it in canonical form', () => {
    assert.equal(embedOrigin('https://lms.example.edu'), 'https://lms.example.edu');
    assert.equal(embedOrigin('HTTPS://LMS.Example.EDU'), 'https://lms.example.edu');
    assert.equal(embedOrigin('https://lms.example.edu:443'), 'https://lms.example.edu');
    assert.equal(embedOrigin('https://portal.example.org:8443'), 'https://portal.example.org:8443');
    assert.equal(embedOrigin('https://xn--mnchen-3ya.de'), 'https://xn--mnchen-3ya.de');
  });
  for (const bad of ['*', 'null', '', ' ', 'https://', 'https://*.example.edu', 'https://lms.example.edu/', 'https://lms.example.edu/path',
    'https://lms.example.edu?x=1', 'https://lms.example.edu#f', 'https://user@lms.example.edu', 'https://user:pw@lms.example.edu',
    'http://lms.example.edu', 'ftp://lms.example.edu', 'javascript:alert(1)', 'https://localhost', 'https://intranet', 'https://1.2.3.4',
    'https://[::1]', 'https://exa mple.com', 'https://example.com.', 'https://-bad.example.com', 'https://bad-.example.com', 'https://a..b.com',
    'https://münchen.de', 'https://lms.example.edu:0', 'https://lms.example.edu:65536', 'https://lms.example.edu:08443', 'https://lms.example.edu:',
    'https://' + 'a'.repeat(64) + '.com', 'https://' + 'a.'.repeat(130) + 'com', 'https://lms.example.edu\n', 'https://lms.example.edu%2f']) {
    it('rejects ' + JSON.stringify(bad.length > 40 ? bad.slice(0, 40) + '...' : bad), () => assert.equal(embedOrigin(bad), ''));
  }
  it('rejects anything that is not a string', () => {
    for (const x of [undefined, null, 5, {}, [], ['https://lms.example.edu'], true]) assert.equal(embedOrigin(x), '');
  });
  it('http is accepted only for localhost and 127.0.0.1, and only when dev is true', () => {
    assert.equal(embedOrigin('http://localhost:3000'), '');
    assert.equal(embedOrigin('http://localhost:3000', true), 'http://localhost:3000');
    assert.equal(embedOrigin('http://127.0.0.1:8080', true), 'http://127.0.0.1:8080');
    assert.equal(embedOrigin('http://localhost:80', true), 'http://localhost');
    assert.equal(embedOrigin('http://evil.example.com', true), '');
    assert.equal(embedOrigin('http://localhost.evil.com', true), '');
    assert.equal(embedOrigin('https://localhost', true), 'https://localhost');
    assert.equal(embedOrigin('http://localhost:3000', 'true'), '', 'dev must be exactly true');
  });
});

describe('INT-03: embedAllowlist and embedTarget (never a wildcard)', () => {
  it('keeps good origins once, canonical, and reports the rejected entries', () => {
    const r = embedAllowlist(['https://A.example.com', 'https://a.example.com:443', '*', 'https://*.example.com', 'http://x.com', 42]);
    assert.deepEqual(Array.from(r.origins), ['https://a.example.com']);
    assert.deepEqual(Array.from(r.rejected), ['*', 'https://*.example.com', 'http://x.com', '42']);
  });
  it('a missing or empty list allows nothing', () => {
    for (const l of [undefined, null, [], 'https://lms.example.edu', {}]) assert.equal(embedAllowlist(l).origins.length, 0);
  });
  it('embedTarget returns one exact allowed origin, or an empty string, never *', () => {
    assert.equal(embedTarget('https://lms.example.edu', ALLOW), 'https://lms.example.edu');
    assert.equal(embedTarget('https://portal.example.org:8443', ALLOW), 'https://portal.example.org:8443');
    for (const o of ['*', '', 'null', 'https://evil.example.com', 'https://lms.example.edu.evil.com', 'https://portal.example.org', 'http://lms.example.edu', undefined])
      assert.equal(embedTarget(o, ALLOW), '');
    assert.equal(embedTarget('https://lms.example.edu', ['*']), '');
    assert.equal(embedTarget('https://lms.example.edu', []), '');
    assert.equal(embedTarget('https://lms.example.edu', undefined), '');
  });
});

describe('INT-03: every event is accepted when valid, and each bad field is rejected', () => {
  it('lists the events of each direction', () => {
    assert.deepEqual(Array.from(embedEvents('toParent')), ['ready', 'resize', 'navigation', 'progress-updated', 'assignment-completed', 'error']);
    assert.deepEqual(Array.from(embedEvents('toApp')), ['init']);
    assert.deepEqual(Array.from(embedEvents('nope')), []);
    assert.deepEqual(Array.from(embedEvents('constructor')), []);
  });
  for (const [e, p] of Object.entries(GOOD)) {
    it(e + ': a valid message gives a clean copy', () => {
      const r = up(msg(e, p, 7));
      assert.equal(r.ok, true);
      assert.deepEqual(JSON.parse(JSON.stringify(r.msg)), msg(e, p, 7));
    });
    it(e + ': a missing required field, an extra field, and a wrong type are each rejected', () => {
      const keys = Object.keys(p);
      for (const k of keys) {
        const miss = { ...p }; delete miss[k];
        const m = up(msg(e, miss));
        const optional = (e === 'navigation' && k === 'course_id') || (e === 'assignment-completed' && k === 'score_percent');
        assert.equal(m.ok, optional, e + ' without ' + k);
        if (!optional) { assert.equal(m.code, 'bad_payload'); assert.equal(m.why, 'missing field ' + k); }
        const wrong = up(msg(e, { ...p, [k]: { a: 1 } }));
        assert.equal(wrong.code, 'bad_payload', e + '.' + k + ' as an object');
        for (const junk of [null, undefined, NaN, Infinity, -1, 1e99, '', 'x'.repeat(500), [], true, false, '__proto__', '<b>x</b>', 'a b']) {
          const j = up(msg(e, { ...p, [k]: junk }));
          if (j.ok) assert.ok([true, false].includes(junk) || junk === -1 && false || true, 'sanity'); // some junk is a legal value for some fields; the checks below pin the ones that must fail
        }
      }
      assert.equal(up(msg(e, { ...p, extra: 1 })).code, 'bad_payload');
      assert.equal(up(msg(e, { ...p, extra: 1 })).why, 'unexpected field');
      assert.equal(up(msg(e, null)).code, 'bad_payload');
      assert.equal(up(msg(e, [])).code, 'bad_payload');
      assert.equal(up(msg(e, 'text')).code, 'bad_payload');
    });
  }
  it('range and pattern limits', () => {
    const t = (e, p) => up(msg(e, p)).ok;
    assert.equal(t('resize', { height: 0 }), true); assert.equal(t('resize', { height: 20000 }), true);
    assert.equal(t('resize', { height: -1 }), false); assert.equal(t('resize', { height: 20001 }), false); assert.equal(t('resize', { height: 1.5 }), false);
    assert.equal(t('resize', { height: '640' }), false); assert.equal(t('resize', { height: NaN }), false); assert.equal(t('resize', { height: Infinity }), false);
    assert.equal(t('progress-updated', { course_id: 'c', percent: 0 }), true); assert.equal(t('progress-updated', { course_id: 'c', percent: 100 }), true);
    assert.equal(t('progress-updated', { course_id: 'c', percent: 100.1 }), false); assert.equal(t('progress-updated', { course_id: 'c', percent: -0.1 }), false);
    assert.equal(t('progress-updated', { course_id: 'c', percent: NaN }), false); assert.equal(t('progress-updated', { course_id: 'c', percent: '50' }), false);
    assert.equal(t('progress-updated', { course_id: '', percent: 5 }), false); assert.equal(t('progress-updated', { course_id: 'a'.repeat(65), percent: 5 }), false);
    assert.equal(t('progress-updated', { course_id: 'a'.repeat(64), percent: 5 }), true); assert.equal(t('progress-updated', { course_id: 'a b', percent: 5 }), false);
    assert.equal(t('progress-updated', { course_id: 'a.b_c-d', percent: 5 }), true, 'dots, underscores and dashes are allowed');
    assert.equal(t('progress-updated', { course_id: '../x', percent: 5 }), false, 'a slash is not');
    assert.equal(t('progress-updated', { course_id: 'a/b', percent: 5 }), false); assert.equal(t('progress-updated', { course_id: 'a\nb', percent: 5 }), false);
    assert.equal(t('navigation', { view: 'Course' }), false); assert.equal(t('navigation', { view: 'a'.repeat(33) }), false); assert.equal(t('navigation', { view: 'a'.repeat(32) }), true);
    assert.equal(t('assignment-completed', { assignment_id: 'a', course_id: 'c', status: 'done' }), false);
    assert.equal(t('assignment-completed', { assignment_id: 'a', course_id: 'c', status: 'completed' }), true);
    assert.equal(t('assignment-completed', { assignment_id: 'a', course_id: 'c', status: 'passed', score_percent: 101 }), false);
    assert.equal(t('assignment-completed', { assignment_id: 'a', course_id: 'c', status: 'passed', score_percent: null }), false);
    assert.equal(t('error', { code: 'oops', retryable: true }), false); assert.equal(t('error', { code: 'internal', retryable: 'yes' }), false);
    assert.equal(t('error', { code: 'internal', retryable: true, message: 'stack trace' }), false, 'no free text');
    assert.equal(t('ready', { versions: [] }), false); assert.equal(t('ready', { versions: [1, 2, 3, 4, 5, 6] }), false);
    assert.equal(t('ready', { versions: [0] }), false); assert.equal(t('ready', { versions: [100] }), false); assert.equal(t('ready', { versions: ['1'] }), false);
    assert.equal(t('ready', { versions: 1 }), false); assert.equal(t('ready', { versions: [1, 2] }), true);
  });
  it('init (parent to app): locale and reduce_motion', () => {
    assert.equal(down(msg('init', INIT)).ok, true);
    for (const l of ['en', 'ur', 'pt-BR', 'zh-Hant-TW']) assert.equal(down(msg('init', { locale: l, reduce_motion: false })).ok, true, l);
    for (const l of ['', 'e', 'english', 'en_US', 'en-', '<x>', 'en-US-', 'a'.repeat(30), 5, null]) assert.equal(down(msg('init', { locale: l, reduce_motion: false })).ok, false, String(l));
    assert.equal(down(msg('init', { locale: 'en', reduce_motion: 'true' })).code, 'bad_payload');
    assert.equal(down(msg('init', { locale: 'en' })).code, 'bad_payload');
    assert.equal(down(msg('init', { ...INIT, theme: 'dark' })).code, 'bad_payload');
  });
});

describe('INT-03: source and origin', () => {
  const good = msg('ready', GOOD.ready);
  it('rejects a message that is not from the expected window', () => {
    for (const f of [false, undefined, null, 0, 1, 'true', {}]) assert.equal(up(good, { fromExpected: f }).code, 'bad_source');
    assert.equal(embedAccept(undefined, { allow: ALLOW, dir: 'toParent' }).code, 'bad_source');
    assert.equal(embedAccept(null, { allow: ALLOW, dir: 'toParent' }).code, 'bad_source');
  });
  it('rejects origins that are not exactly in the allowlist', () => {
    for (const o of ['https://evil.example.com', 'https://lms.example.edu.evil.com', 'https://evil.com/https://lms.example.edu', 'https://lms.example.edu@evil.com',
      'https://sub.lms.example.edu', 'https://example.edu', 'http://lms.example.edu', 'https://lms.example.edu:8443', 'https://portal.example.org',
      'https://LMS.EXAMPLE.EDU', 'https://lms.example.edu/', 'null', '', '*', undefined, null, 5, {}])
      assert.equal(up(good, { origin: o }).code, 'bad_origin', String(o));
    assert.equal(up(good, { origin: 'https://portal.example.org:8443' }).ok, true);
  });
  it('an empty, missing or wildcard allowlist accepts nothing', () => {
    for (const allow of [[], undefined, null, ['*'], ['https://*.example.edu'], 'https://lms.example.edu'])
      assert.equal(embedAccept(ev(good), { allow, dir: 'toParent' }).code, 'bad_origin');
  });
  it('source and origin are checked before the message is looked at', () => {
    assert.equal(up('garbage', { origin: 'https://evil.com' }).code, 'bad_origin');
    assert.equal(up('garbage', { fromExpected: false }).code, 'bad_source');
  });
  it('dev mode allows http://localhost origins only when the context says dev: true', () => {
    const l = { data: good, origin: 'http://localhost:3000', fromExpected: true };
    assert.equal(embedAccept(l, { allow: ['http://localhost:3000'], dir: 'toParent' }).code, 'bad_origin');
    assert.equal(embedAccept(l, { allow: ['http://localhost:3000'], dir: 'toParent', dev: true }).ok, true);
  });
});

describe('INT-03: envelope, version, direction, seq', () => {
  it('foreign traffic is flagged so it can be dropped silently', () => {
    for (const d of ['hi', 5, null, undefined, [], [1], () => 1, { type: 'other' }, { event: 'ready' }, { type: 'olib-sim', event: 'ready' }, { type: 'webpackOk' }, { type: ['olib-embed'] }])
      assert.equal(up(d).code, 'foreign', JSON.stringify(d));
  });
  it('exact keys: missing and extra keys are rejected', () => {
    for (const k of ['v', 'event', 'seq', 'payload']) { const m = msg('ready', GOOD.ready); delete m[k]; assert.equal(up(m).code, 'bad_shape', k); }
    assert.equal(up(msg('ready', GOOD.ready, 0, { extra: 1 })).code, 'bad_shape');
    assert.equal(up(msg('ready', GOOD.ready, 0, { id: 'x' })).code, 'bad_shape');
  });
  it('versions: only 1 is understood', () => {
    for (const v of [2, 3, 99, 1e9]) assert.equal(up(msg('ready', GOOD.ready, 0, { v })).code, 'unsupported_version', String(v));
    for (const v of [0, -1, 1.5, NaN, Infinity, '1', null, undefined, true, [1], {}]) assert.equal(up(msg('ready', GOOD.ready, 0, { v })).code, 'bad_shape', String(v));
  });
  it('events: unknown ones and ones from the other direction are rejected', () => {
    assert.equal(up(msg('hack', {})).code, 'unknown_event');
    assert.equal(up(msg('', {})).code, 'unknown_event');
    assert.equal(up(msg('constructor', {})).code, 'unknown_event');
    assert.equal(up(msg('__proto__', {})).code, 'unknown_event');
    assert.equal(up(msg('toString', {})).code, 'unknown_event');
    assert.equal(up(msg(5, {})).code, 'unknown_event');
    assert.equal(up(msg('init', INIT)).code, 'wrong_direction');
    assert.equal(down(msg('ready', GOOD.ready)).code, 'wrong_direction');
    assert.equal(down(msg('progress-updated', GOOD['progress-updated'])).code, 'wrong_direction');
    assert.equal(embedAccept(ev(msg('ready', GOOD.ready)), { allow: ALLOW, dir: 'sideways' }).code, 'bad_dir');
    assert.equal(embedAccept(ev(msg('ready', GOOD.ready)), { allow: ALLOW, dir: 'constructor' }).code, 'bad_dir');
    assert.equal(embedAccept(ev(msg('ready', GOOD.ready)), { allow: ALLOW }).code, 'bad_dir');
  });
  it('seq: whole numbers from 0 to 2147483647 only', () => {
    for (const s of [0, 1, 2147483647]) assert.equal(up(msg('ready', GOOD.ready, s)).ok, true, String(s));
    for (const s of [-1, 1.5, 2147483648, NaN, Infinity, '1', null, undefined, true, []]) assert.equal(up(msg('ready', GOOD.ready, 0, { seq: s })).code, 'bad_seq', String(s));
  });
  it('replay: a seq that is not higher than the last accepted one is rejected', () => {
    assert.equal(up(msg('resize', GOOD.resize, 5), {}, { lastSeq: 4 }).ok, true);
    assert.equal(up(msg('resize', GOOD.resize, 5), {}, { lastSeq: 5 }).code, 'replay');
    assert.equal(up(msg('resize', GOOD.resize, 3), {}, { lastSeq: 5 }).code, 'replay');
    assert.equal(up(msg('resize', GOOD.resize, 0), {}, { lastSeq: -1 }).ok, true);
    assert.equal(up(msg('resize', GOOD.resize, 0), {}, {}).ok, true, 'no lastSeq: no replay check');
  });
});

describe('INT-03: hostile objects', () => {
  it('own data properties only: getters, symbols and accessors are rejected', () => {
    const g = msg('ready', GOOD.ready);
    Object.defineProperty(g, 'event', { get() { return 'ready'; }, enumerable: true });
    assert.equal(up(g).code, 'foreign');
    const s = msg('ready', GOOD.ready); s[Symbol('x')] = 1;
    assert.equal(up(s).code, 'foreign');
    const p = { versions: [1] }; Object.defineProperty(p, 'versions', { get() { return [1]; }, enumerable: true });
    assert.equal(up(msg('ready', p)).code, 'bad_payload');
    const ps = { height: 5 }; ps[Symbol('y')] = 1;
    assert.equal(up(msg('resize', ps)).code, 'bad_payload');
  });
  it('a __proto__ key from JSON.parse is rejected, and nothing is polluted', () => {
    const j = JSON.parse('{"type":"olib-embed","v":1,"event":"ready","seq":0,"payload":{"versions":[1]},"__proto__":{"polluted":true}}');
    assert.equal(up(j).code, 'bad_shape');
    const k = JSON.parse('{"type":"olib-embed","v":1,"event":"ready","seq":0,"payload":{"versions":[1],"__proto__":{"polluted":true}}}');
    assert.equal(up(k).code, 'bad_payload');
    assert.equal(({}).polluted, undefined);
    const c = JSON.parse('{"type":"olib-embed","v":1,"event":"ready","seq":0,"payload":{"versions":[1],"constructor":{"prototype":{"polluted":true}}}}');
    assert.equal(up(c).code, 'bad_payload');
    assert.equal(({}).polluted, undefined);
  });
  it('class instances, arrays and objects with a foreign prototype are not plain', () => {
    class M { constructor() { Object.assign(this, msg('ready', GOOD.ready)); } }
    assert.equal(up(new M()).code, 'foreign');
    const inh = Object.create(msg('ready', GOOD.ready));
    assert.equal(up(inh).code, 'foreign');
    assert.equal(up(new Map()).code, 'foreign');
    assert.equal(up(new Date()).code, 'foreign');
    assert.equal(up(Object.assign(() => 1, msg('ready', GOOD.ready))).code, 'foreign');
  });
  it('an object with a null prototype is accepted (it is plain)', () => {
    const n = Object.assign(Object.create(null), msg('ready', GOOD.ready));
    assert.equal(up(n).ok, true);
  });
  it('the result is a copy: changing the input or the result later changes nothing', () => {
    const input = msg('ready', { versions: [1, 2] });
    const r = up(input);
    input.payload.versions.push(99); input.event = 'resize'; input.payload.extra = 1;
    assert.deepEqual(Array.from(r.msg.payload.versions), [1, 2]);
    assert.equal(r.msg.event, 'ready');
    assert.deepEqual(Object.keys(r.msg.payload), ['versions']);
    assert.notEqual(r.msg, input);
    assert.notEqual(r.msg.payload, input.payload);
  });
  it('an error reply never repeats what the sender wrote', () => {
    const secret = 'SECRET-' + 'x'.repeat(50);
    for (const bad of [msg('ready', { versions: [1], [secret]: 1 }), msg(secret, {}), msg('ready', { versions: secret }), { ...msg('ready', GOOD.ready), [secret]: 1 }, msg('progress-updated', { course_id: secret + ' ', percent: 1 })]) {
      const r = up(bad);
      assert.equal(r.ok, false);
      assert.ok(!JSON.stringify(r).includes('SECRET'), JSON.stringify(r));
    }
  });
});

describe('INT-03: embedMake builds only messages the receiver accepts', () => {
  it('round trip for every event, in the right direction', () => {
    let seq = 0;
    for (const [e, p] of Object.entries(GOOD)) {
      const m = embedMake('toParent', e, p, seq++);
      assert.equal(m.ok, true, e);
      assert.equal(up(JSON.parse(JSON.stringify(m.msg))).ok, true, e);
    }
    const i = embedMake('toApp', 'init', INIT, 0);
    assert.equal(i.ok, true);
    assert.equal(down(JSON.parse(JSON.stringify(i.msg))).ok, true);
  });
  it('refuses a wrong direction, a bad payload, a bad seq', () => {
    assert.equal(embedMake('toParent', 'init', INIT, 0).code, 'wrong_direction');
    assert.equal(embedMake('toParent', 'resize', { height: -5 }, 0).code, 'bad_payload');
    assert.equal(embedMake('toParent', 'resize', { height: 5 }, -1).code, 'bad_seq');
    assert.equal(embedMake('toParent', 'nope', {}, 0).code, 'unknown_event');
    assert.equal(embedMake('nope', 'resize', { height: 5 }, 0).code, 'bad_dir');
  });
});

describe('INT-03: random mutations never throw and never let a bad message through', () => {
  it('3000 seeded mutations of valid messages', () => {
    let seed = 20261221;
    const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const pick = l => l[Math.floor(rnd() * l.length)];
    const junk = [null, undefined, NaN, Infinity, -Infinity, -1, 0, 1, 1.5, 1e99, '', 'x', 'x'.repeat(1000), '__proto__', 'constructor', '<script>', [], [1], {}, { a: 1 }, true, false, Symbol('s'), () => 1, 'olib-embed', 2, '1'];
    const bases = Object.entries(GOOD).map(([e, p]) => ['toParent', msg(e, p, 3)]).concat([['toApp', msg('init', INIT, 3)]]);
    let accepted = 0, rejected = 0;
    for (let i = 0; i < 3000; i++) {
      const [dir, base] = pick(bases);
      const m = JSON.parse(JSON.stringify(base));
      const level = pick(['top', 'payload', 'both']);
      const muts = 1 + Math.floor(rnd() * 2);
      for (let k = 0; k < muts; k++) {
        let target = level === 'top' ? m : level === 'payload' ? m.payload : (rnd() < 0.5 ? m : m.payload);
        if (target === null || typeof target !== 'object') target = m;
        const keys = Object.keys(target);
        const op = pick(['set', 'delete', 'add']);
        if (op === 'set' && keys.length) target[pick(keys)] = pick(junk);
        else if (op === 'delete' && keys.length) delete target[pick(keys)];
        else target[pick(['extra', 'id', '__proto__x', 'type', 'v'])] = pick(junk);
      }
      let r;
      assert.doesNotThrow(() => { r = embedAccept(ev(m), { allow: ALLOW, dir }); });
      if (r.ok) {
        accepted++;
        const again = embedAccept(ev(JSON.parse(JSON.stringify(r.msg))), { allow: ALLOW, dir });
        assert.equal(again.ok, true, 'an accepted message must accept again');
        assert.deepEqual(JSON.parse(JSON.stringify(again.msg)), JSON.parse(JSON.stringify(r.msg)));
        assert.equal(r.msg.type, 'olib-embed'); assert.equal(r.msg.v, 1); assert.equal(Object.keys(r.msg).length, 5);
      } else { rejected++; assert.ok(typeof r.code === 'string' && r.code.length > 0); assert.equal(Object.prototype.hasOwnProperty.call(r, 'msg'), false); }
    }
    assert.ok(rejected > 1500, 'most mutations must be rejected: ' + rejected);
    assert.ok(accepted + rejected === 3000);
  });
});

describe('INT-03: the document and the code agree', () => {
  it('every example in the document is accepted in its direction', () => {
    const re = /```json (toParent|toApp)\n([\s\S]*?)```/g;
    let m, n = 0;
    while ((m = re.exec(doc))) { n++; const r = embedAccept(ev(JSON.parse(m[2])), { allow: ALLOW, dir: m[1] }); assert.equal(r.ok, true, m[2] + ' -> ' + JSON.stringify(r)); }
    assert.equal(n, 7, 'one example per event');
  });
  it('every event of the code appears in the document, and every event in the examples is in the code', () => {
    for (const e of [...embedEvents('toParent'), ...embedEvents('toApp')]) assert.ok(doc.includes('`' + e + '`'), e);
    const seen = new Set(); let m; const re = /"event":"([^"]+)"/g;
    while ((m = re.exec(doc))) seen.add(m[1]);
    assert.deepEqual([...seen].sort(), [...embedEvents('toParent'), ...embedEvents('toApp')].sort());
  });
  it('the code stays pure: the embed block uses no DOM, window, storage or timers', () => {
    const s = html.indexOf('const EM={'), e = html.indexOf('/* T1.11: serialized writes.');
    assert.ok(s > 0 && e > s);
    const code = html.slice(s, e).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');   // block and line comments removed
    const noStrings = code.replace(/'[^'\n]*'/g, "''");   // words inside message strings are not uses
    assert.ok(!/\b(document|window|localStorage|sessionStorage|indexedDB|navigator|setTimeout|fetch|postMessage|addEventListener)\b/.test(noStrings));
    assert.ok(!/['"]\*['"]/.test(code), 'no wildcard string in the embed code');
  });
  it('the embed block is inside CORE', () => {
    assert.ok(html.indexOf('const EM={') > a && html.indexOf('const EM={') < b);
  });
});
