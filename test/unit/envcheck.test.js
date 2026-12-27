// DEP-01: deployment configuration contract (docs/DEPLOYMENT-CONFIG.md) and its checker, tools/envcheck.mjs.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { inspect } from 'node:util';
import { createContext, runInContext } from 'node:vm';
import {
  Secret, loadRegistry, checkRegistry, exactOrigin, looksLikePlaceholder, parseValue, scanForSecrets,
  validateEnv, publicConfig, sharedSecrets, parseDotenv, renderExample, runCli, ENVIRONMENTS,
} from '../../tools/envcheck.mjs';
import { appSource } from '../helpers/app-source.js';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const reg = loadRegistry();
const clone = o => JSON.parse(JSON.stringify(o));
const doc = readFileSync(join(root, 'docs', 'DEPLOYMENT-CONFIG.md'), 'utf8');

// Test secrets are built here, never typed as literals, so the repository scan has nothing to find in this file.
let seed = 20261221;
const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const token = (n = 48) => { const a = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'; let s = ''; for (let i = 0; i < n; i++) s += a[Math.floor(rnd() * a.length)]; return s; };
const dbUrl = (pw = token(24), q = '?sslmode=require', host = 'db.example.org') => 'postgres' + '://app_user:' + pw + '@' + host + ':5432/olib' + q;

const PROD = () => ({
  OLIB_ENV: 'production', OLIB_CONFIG_VERSION: '1',
  OLIB_PUBLIC_APP_ORIGIN: 'https://app.example.org', OLIB_PUBLIC_API_BASE_URL: 'https://api.example.org',
  OLIB_API_ALLOWED_ORIGINS: 'https://app.example.org, https://portal.example.edu:8443',
  OLIB_SECRET_DATABASE_URL: dbUrl(), OLIB_SECRET_SESSION_KEY: token(48),
  OLIB_AUTH_JWKS_URL: 'https://idp.example.org/keys', OLIB_AUTH_AUDIENCE: 'olib-api', OLIB_SECRET_ADDRESS_KEY: token(48),
  OLIB_SECRET_DB_IDENTITY_URL: dbUrl(), OLIB_SECRET_DB_REQUEST_URL: dbUrl(), OLIB_SECRET_DB_LIMITER_URL: dbUrl(),
});
const LOCAL = () => ({ OLIB_ENV: 'local', OLIB_CONFIG_VERSION: '1' });
const codes = r => r.errors.map(e => e.name + ':' + e.code);

describe('DEP-01: the registry', () => {
  it('is consistent', () => assert.deepEqual(checkRegistry(reg), []));
  it('uses the prefixes exactly: OLIB_PUBLIC_ for public, OLIB_SECRET_ for secret, neither for config', () => {
    for (const v of reg.variables) {
      assert.ok(/^OLIB_[A-Z0-9_]+$/.test(v.name));
      assert.equal(v.class === 'public', v.name.startsWith('OLIB_PUBLIC_'), v.name);
      assert.equal(v.class === 'secret', v.name.startsWith('OLIB_SECRET_'), v.name);
    }
  });
  it('no variable holds a signing or private key, and the forbidden list says why', () => {
    assert.ok(reg.variables.every(v => !/(SIGNING|PRIVATE)/.test(v.name)));
    assert.ok(reg.forbidden.length >= 3 && reg.forbidden.every(f => f.why.length > 40 && /ADR-0002/.test(f.why)));
  });
  it('no secret has a default, and the only active variables are the two the checker itself reads', () => {
    assert.ok(reg.variables.filter(v => v.class === 'secret').every(v => v.default === undefined));
    assert.deepEqual(reg.variables.filter(v => v.status === 'active').map(v => v.name), ['OLIB_ENV', 'OLIB_CONFIG_VERSION']);
  });
  const mutate = (name, fn) => it('a registry fault is reported: ' + name, () => { const r = clone(reg); fn(r); assert.ok(checkRegistry(r).length > 0, name); });
  mutate('duplicate name', r => r.variables.push(clone(r.variables[0])));
  mutate('lower-case name', r => { r.variables[2].name = 'olib_public_app_origin'; });
  mutate('public prefix on a config variable', r => { r.variables.find(v => v.name === 'OLIB_LOG_LEVEL').name = 'OLIB_PUBLIC_LOG_LEVEL'; });
  mutate('secret prefix on a config variable', r => { r.variables.find(v => v.name === 'OLIB_LOG_LEVEL').name = 'OLIB_SECRET_LOG_LEVEL'; });
  mutate('a secret-sounding name outside the secret class', r => { const v = r.variables.find(v => v.name === 'OLIB_AUTH_CLIENT_ID'); v.name = 'OLIB_AUTH_CLIENT_TOKEN'; });
  mutate('secret class without a secret kind', r => { r.variables.find(v => v.name === 'OLIB_SECRET_SESSION_KEY').kind = 'string'; r.variables.find(v => v.name === 'OLIB_SECRET_SESSION_KEY').pattern = '.*'; });
  mutate('secret kind in the config class', r => { r.variables.find(v => v.name === 'OLIB_LOG_LEVEL').kind = 'secret-string'; });
  mutate('a default on a secret', r => { r.variables.find(v => v.name === 'OLIB_SECRET_SESSION_KEY').default = 'x'; });
  mutate('a public variable not for the app', r => { r.variables.find(v => v.name === 'OLIB_PUBLIC_APP_ORIGIN').consumer = 'api'; });
  mutate('unknown environment in required', r => { r.variables[2].required = ['staging']; });
  mutate('unknown kind', r => { r.variables[2].kind = 'blob'; });
  mutate('unknown status', r => { r.variables[2].status = 'maybe'; });
  mutate('missing description', r => { delete r.variables[2].description; });
  mutate('invalid default', r => { r.variables.find(v => v.name === 'OLIB_LOG_LEVEL').default = 'loud'; });
  mutate('int without range', r => { delete r.variables.find(v => v.name === 'OLIB_CONFIG_VERSION').min; });
  mutate('enum without values', r => { delete r.variables.find(v => v.name === 'OLIB_ENV').values; });
  mutate('a variable that is also forbidden', r => { r.forbidden.push({ name: 'OLIB_LOG_LEVEL', why: 'This is a long enough reason to pass the length check.' }); });
  mutate('a forbidden entry without a reason', r => { r.forbidden[0].why = 'no'; });
  mutate('a forbidden entry with a bad name', r => { r.forbidden[0].name = 'olib_x'; });
  mutate('forbidden that is not a list', r => { r.forbidden = 'x'; });
  mutate('a signing key as a variable', r => { r.variables.push({ name: 'OLIB_SECRET_SIGNING_KEY', class: 'secret', kind: 'secret-string', required: [], consumer: 'release', status: 'planned', description: 'Would hold a signing key.' }); });
  mutate('a private key as a variable', r => { r.variables.push({ name: 'OLIB_SECRET_TLS_PRIVATE_KEY', class: 'secret', kind: 'secret-string', required: [], consumer: 'api', status: 'planned', description: 'Would hold a private key.' }); });
  mutate('wrong schema', r => { r.schema = 'x'; });
  mutate('wrong environments', r => { r.environments = ['local']; });
  mutate('forbid_in with an unknown environment', r => { r.variables.find(v => v.name === 'OLIB_LOG_LEVEL').forbid_in = { staging: ['debug'] }; });
  it('garbage is not a registry', () => { for (const x of [null, undefined, {}, [], 'x', { variables: 5 }]) assert.ok(checkRegistry(x).length > 0); });
});

describe('DEP-01: value kinds', () => {
  const spec = name => reg.variables.find(v => v.name === name);
  const ok = (name, raw, e = 'production') => parseValue(raw, spec(name), e);
  it('enum, int, string', () => {
    assert.equal(ok('OLIB_ENV', 'production').ok, true);
    for (const b of ['Production', 'prod', '', ' production', 'production ']) assert.equal(ok('OLIB_ENV', b).ok, false, b);
    assert.equal(ok('OLIB_LAUNCH_CODE_TTL_SECONDS', '30').value, 30);
    assert.equal(ok('OLIB_LAUNCH_CODE_TTL_SECONDS', '600').value, 600);
    for (const b of ['29', '601', '030', '+60', '60.0', ' 60', '6e1', '0x3c', '-60', '', 'sixty', '99999999999'])
      assert.equal(ok('OLIB_LAUNCH_CODE_TTL_SECONDS', b).ok, false, b);
    assert.equal(ok('OLIB_AUTH_CLIENT_ID', 'client-123.abc').ok, true);
    for (const b of ['', 'a b', 'x'.repeat(201), 'caf\u00e9']) assert.equal(ok('OLIB_AUTH_CLIENT_ID', b).ok, false, b);
  });
  it('bool', () => {
    const b = { kind: 'bool' };
    assert.equal(parseValue('true', b, 'local').value, true); assert.equal(parseValue('false', b, 'local').value, false);
    for (const x of ['TRUE', '1', 'yes', '', 'True']) assert.equal(parseValue(x, b, 'local').ok, false, x);
  });
  it('url: https always, http only for localhost in local and test, never credentials, query or fragment', () => {
    const u = (raw, e) => ok('OLIB_PUBLIC_API_BASE_URL', raw, e);
    assert.equal(u('https://api.example.org').value, 'https://api.example.org');
    assert.equal(u('https://api.example.org/').value, 'https://api.example.org');
    assert.equal(u('https://api.example.org/v1/').value, 'https://api.example.org/v1');
    assert.equal(u('http://localhost:8080', 'local').ok, true); assert.equal(u('http://127.0.0.1:3000', 'test').ok, true);
    for (const e of ['preview', 'production']) { assert.equal(u('http://localhost:8080', e).code, 'insecure_transport'); assert.equal(u('https://localhost', e).code, 'insecure_transport'); }
    assert.equal(u('http://api.example.org', 'local').code, 'insecure_transport');
    assert.equal(u('https://user:pw@api.example.org').code, 'url_credentials');
    assert.equal(u('https://user@api.example.org').code, 'url_credentials');
    for (const b of ['https://api.example.org?x=1', 'https://api.example.org#f', 'ftp://api.example.org', 'javascript:alert(1)', 'api.example.org', '', 'https://', 'https://a b.com', 'https://' + 'a'.repeat(2100)])
      assert.equal(u(b).ok, false, b.slice(0, 30));
  });
  it('origin: one exact origin, canonical', () => {
    const o = (raw, e) => ok('OLIB_PUBLIC_APP_ORIGIN', raw, e);
    assert.equal(o('https://app.example.org').ok, true); assert.equal(o('https://app.example.org:8443').ok, true);
    for (const b of ['*', 'https://*.example.org', 'https://app.example.org/', 'https://APP.example.org', 'https://app.example.org:443', 'http://app.example.org', 'null', '', 'https://app.example.org, https://b.example.org'])
      assert.equal(o(b).ok, false, b);
    assert.equal(o('*').code, 'wildcard_origin'); assert.equal(o('https://*.example.org').code, 'wildcard_origin');
    assert.equal(o('http://localhost:3000', 'local').ok, true); assert.equal(o('http://localhost:3000', 'production').ok, false);
  });
  it('origin list: exact origins, no wildcard, no duplicates, no empty entry, at most 50', () => {
    const l = (raw, e) => ok('OLIB_API_ALLOWED_ORIGINS', raw, e);
    assert.deepEqual(Array.from(l('https://a.example.org,https://b.example.org:8443').value), ['https://a.example.org', 'https://b.example.org:8443']);
    assert.equal(l(' https://a.example.org , https://b.example.org ').ok, true);
    assert.equal(l('https://a.example.org,*').code, 'wildcard_origin');
    for (const b of ['', ',', 'https://a.example.org,', 'https://a.example.org,,https://b.example.org', 'https://a.example.org,https://A.example.org', 'https://a.example.org,https://a.example.org:443', 'https://a.example.org/x'])
      assert.equal(l(b).ok, false, JSON.stringify(b));
    const many = n => Array.from({ length: n }, (_, i) => 'https://h' + i + '.example.org').join(',');
    assert.equal(l(many(50)).ok, true); assert.equal(l(many(51)).ok, false);
  });
  it('postgres url: needs credentials and a database; TLS and a non-local host outside local and test', () => {
    const p = (raw, e) => ok('OLIB_SECRET_DATABASE_URL', raw, e);
    assert.equal(p(dbUrl()).ok, true);
    for (const m of ['require', 'verify-ca', 'verify-full']) assert.equal(p(dbUrl(token(24), '?sslmode=' + m)).ok, true, m);
    for (const q of ['', '?sslmode=disable', '?sslmode=prefer', '?sslmode=allow', '?sslmode=']) assert.equal(p(dbUrl(token(24), q)).code, 'insecure_transport', q);
    assert.equal(p(dbUrl(token(24), '', 'localhost'), 'local').ok, true);
    assert.equal(p(dbUrl(token(24), '', 'localhost'), 'test').ok, true);
    assert.equal(p(dbUrl(token(24), '?sslmode=require', 'localhost')).code, 'insecure_transport');
    assert.equal(p(dbUrl(token(24), '?sslmode=require', '127.0.0.1'), 'preview').code, 'insecure_transport');
    assert.equal(p(dbUrl('changeme123456')).code, 'placeholder_secret');
    assert.equal(p(dbUrl('your-password-here')).code, 'placeholder_secret');
    for (const b of ['postgres' + '://db.example.org/olib', 'postgres' + '://user@db.example.org/olib', 'postgres' + '://user:pw@db.example.org', 'mysql' + '://user:' + token() + '@db.example.org/x', 'https://db.example.org/olib', '', 'x'])
      assert.equal(p(b).ok, false, b.slice(0, 20));
    assert.equal(p(dbUrl().replace('postgres://', 'postgresql://')).ok, true);
  });
  it('secret string: length, characters, placeholders, variety', () => {
    const s = (raw, name = 'OLIB_SECRET_SESSION_KEY') => ok(name, raw);
    assert.equal(s(token(32)).ok, true); assert.equal(s(token(64)).ok, true);
    assert.equal(s(token(31)).code, 'weak_secret');
    assert.equal(s(token(513)).ok, false);
    assert.equal(s('a'.repeat(40)).code, 'placeholder_secret');
    assert.equal(s('0123456789012345678901234567890123').code, 'placeholder_secret');
    assert.equal(s('ab'.repeat(20)).code, 'weak_secret', 'two characters repeated');
    for (const b of ['changeme' + token(30), 'replace-me-' + token(30), token(30) + 'example', 'your-key-' + token(30), '<' + token(40) + '>']) assert.equal(s(b).code, 'placeholder_secret', b.slice(0, 12));
    for (const b of [token(20) + ' ' + token(20), token(20) + '\n' + token(20), token(20) + '\u00e9' + token(20)]) assert.equal(s(b).code, 'invalid_value');
    assert.equal(s(token(16), 'OLIB_SECRET_AUTH_CLIENT_SECRET').ok, true);
    assert.equal(s(token(15), 'OLIB_SECRET_AUTH_CLIENT_SECRET').ok, false);
    const big = { kind: 'secret-string', min: 32, max: 4096 };
    assert.equal(parseValue(token(4096), big, 'production').ok, true);
    assert.equal(parseValue(token(4097), big, 'production').ok, false);
  });
  it('placeholder detection', () => {
    for (const p of ['changeme', 'CHANGE_ME', 'your-secret', 'example-key', 'dummy', 'todo', 'xxxxxxxxxxxx', '1234567890abc', 'password1', 'test1234']) assert.equal(looksLikePlaceholder(p), true, p);
    assert.equal(looksLikePlaceholder(token(40)), false);
  });
});

describe('DEP-01: origin rules equal the embed protocol rules in index.html', () => {
  const html = appSource();
  const ctx = createContext({});
  runInContext(html.slice(html.indexOf('/*CORE*/') + 8, html.indexOf('/*ENDCORE*/')) + '\n;globalThis.__E__={embedOrigin};', ctx);
  const inputs = ['https://lms.example.edu', 'HTTPS://LMS.Example.EDU', 'https://lms.example.edu:443', 'https://lms.example.edu:8443', 'https://lms.example.edu:0', 'https://lms.example.edu:65536', 'https://lms.example.edu:08443',
    '*', 'null', '', ' ', 'https://', 'https://*.example.edu', 'https://lms.example.edu/', 'https://lms.example.edu/path', 'https://lms.example.edu?x=1', 'https://lms.example.edu#f', 'https://user@lms.example.edu',
    'http://lms.example.edu', 'http://localhost:3000', 'http://127.0.0.1:8080', 'http://localhost:80', 'https://localhost', 'https://intranet', 'https://1.2.3.4', 'https://[::1]', 'https://exa mple.com',
    'https://example.com.', 'https://-bad.example.com', 'https://a..b.com', 'https://m\u00fcnchen.de', 'https://xn--mnchen-3ya.de', 'https://' + 'a'.repeat(64) + '.com', 'https://lms.example.edu\n', 5, null, undefined, {}];
  it('gives the same answer for every input, with and without dev', () => {
    for (const x of inputs) for (const dev of [false, true, undefined]) assert.equal(exactOrigin(x, dev), ctx.__E__.embedOrigin(x, dev), JSON.stringify(x) + ' dev=' + dev);
  });
});

describe('DEP-01: validateEnv', () => {
  it('a minimal local environment is valid', () => { const r = validateEnv(LOCAL(), reg); assert.equal(r.ok, true, JSON.stringify(r.errors)); assert.equal(r.environment, 'local'); });
  it('a full production environment is valid, also with planned variables enforced', () => {
    for (const planned of [false, true]) { const r = validateEnv(PROD(), reg, { includePlanned: planned }); assert.equal(r.ok, true, JSON.stringify(r.errors)); }
  });
  it('planned variables are not required unless asked, and active ones always are', () => {
    const e = { OLIB_ENV: 'production', OLIB_CONFIG_VERSION: '1' };
    assert.equal(validateEnv(e, reg).ok, true);
    const strict = validateEnv(e, reg, { includePlanned: true });
    assert.deepEqual(codes(strict).sort(), ['OLIB_API_ALLOWED_ORIGINS:missing', 'OLIB_AUTH_AUDIENCE:missing', 'OLIB_AUTH_JWKS_URL:missing', 'OLIB_PUBLIC_APP_ORIGIN:missing', 'OLIB_SECRET_ADDRESS_KEY:missing', 'OLIB_SECRET_DATABASE_URL:missing',
      'OLIB_SECRET_DB_IDENTITY_URL:missing', 'OLIB_SECRET_DB_LIMITER_URL:missing', 'OLIB_SECRET_DB_REQUEST_URL:missing', 'OLIB_SECRET_SESSION_KEY:missing']);
    assert.deepEqual(codes(validateEnv({ OLIB_ENV: 'local' }, reg)), ['OLIB_CONFIG_VERSION:missing']);
    assert.deepEqual(codes(validateEnv({ OLIB_CONFIG_VERSION: '1' }, reg)), ['OLIB_ENV:missing']);
  });
  it('requirements follow the environment: preview and production need more than local and test', () => {
    for (const e of ['local', 'test']) assert.equal(validateEnv({ OLIB_ENV: e, OLIB_CONFIG_VERSION: '1' }, reg, { includePlanned: true }).ok, true, e);
    for (const e of ['preview', 'production']) assert.equal(validateEnv({ OLIB_ENV: e, OLIB_CONFIG_VERSION: '1' }, reg, { includePlanned: true }).ok, false, e);
  });
  it('a planned variable that is present is still validated', () => {
    const e = { ...PROD(), OLIB_LAUNCH_CODE_TTL_SECONDS: '5' };
    assert.deepEqual(codes(validateEnv(e, reg)), ['OLIB_LAUNCH_CODE_TTL_SECONDS:invalid_value']);
  });
  it('OLIB_ENV and OLIB_CONFIG_VERSION must be valid', () => {
    for (const b of ['staging', 'Production', ' production']) assert.deepEqual(codes(validateEnv({ OLIB_ENV: b, OLIB_CONFIG_VERSION: '1' }, reg)), ['OLIB_ENV:invalid_value'], b);
    for (const b of ['2', '0', 'one', '01']) assert.deepEqual(codes(validateEnv({ OLIB_ENV: 'local', OLIB_CONFIG_VERSION: b }, reg)), ['OLIB_CONFIG_VERSION:invalid_value'], b);
  });
  it('an empty value counts as not set', () => {
    assert.deepEqual(codes(validateEnv({ ...LOCAL(), OLIB_CONFIG_VERSION: '' }, reg)), ['OLIB_CONFIG_VERSION:missing']);
    const r = validateEnv({ ...LOCAL(), OLIB_LOG_LEVEL: '' }, reg); assert.equal(r.ok, true); assert.equal(r.values.OLIB_LOG_LEVEL, 'info');
  });
  it('defaults apply when a variable is absent', () => {
    const r = validateEnv(LOCAL(), reg);
    assert.equal(r.values.OLIB_LOG_LEVEL, 'info');
    assert.equal(r.summary.find(s => s.name === 'OLIB_LOG_LEVEL').state, 'default');
    assert.equal(validateEnv({ ...LOCAL(), OLIB_LOG_LEVEL: 'warn' }, reg).values.OLIB_LOG_LEVEL, 'warn');
  });
  it('debug logging is refused in production only', () => {
    assert.deepEqual(codes(validateEnv({ ...PROD(), OLIB_LOG_LEVEL: 'debug' }, reg)), ['OLIB_LOG_LEVEL:forbidden_value']);
    assert.equal(validateEnv({ ...LOCAL(), OLIB_LOG_LEVEL: 'debug' }, reg).ok, true);
    assert.equal(validateEnv({ ...PROD(), OLIB_ENV: 'preview', OLIB_LOG_LEVEL: 'debug' }, reg).ok, true);
  });
  it('an unknown OLIB_ name is an error, with a hint for a typo; other names are ignored', () => {
    const r = validateEnv({ ...LOCAL(), OLIB_LOG_LEVLE: 'info', OLIB_TOTALLY_NEW: 'x', PATH: '/bin', HOME: '/h' }, reg);
    assert.deepEqual(codes(r).sort(), ['OLIB_LOG_LEVLE:unknown_variable', 'OLIB_TOTALLY_NEW:unknown_variable']);
    assert.match(r.errors.find(e => e.name === 'OLIB_LOG_LEVLE').why, /did you mean OLIB_LOG_LEVEL\?/);
    assert.ok(!/did you mean/.test(r.errors.find(e => e.name === 'OLIB_TOTALLY_NEW').why));
  });
  it('non-string values and a bad input object are refused', () => {
    assert.deepEqual(codes(validateEnv({ ...LOCAL(), OLIB_LOG_LEVEL: 5 }, reg)), ['OLIB_LOG_LEVEL:invalid_value']);
    for (const x of [null, undefined, 'x', 5, [], () => 1]) { const r = validateEnv(x, reg); assert.equal(r.ok, false); assert.equal(r.errors[0].code, 'bad_input'); }
  });
  it('consumer app: only OLIB_PUBLIC_ variables may be given', () => {
    const r = validateEnv(PROD(), reg, { consumer: 'app' });
    assert.ok(codes(r).includes('OLIB_SECRET_DATABASE_URL:not_public') && codes(r).includes('OLIB_SECRET_SESSION_KEY:not_public') && codes(r).includes('OLIB_API_ALLOWED_ORIGINS:not_public'));
    assert.ok(!codes(r).some(c => c.startsWith('OLIB_PUBLIC_')));
  });
  it('consumer api: a secret meant for release tooling must not be present; release tooling may hold it', () => {
    const r2 = clone(reg);
    r2.variables.push({ name: 'OLIB_SECRET_RELEASE_TOKEN', class: 'secret', kind: 'secret-string', min: 32, required: [], consumer: 'release', status: 'planned', description: 'A secret that only release tooling may hold.' });
    assert.deepEqual(checkRegistry(r2), []);
    const e = { ...PROD(), OLIB_SECRET_RELEASE_TOKEN: token(64) };
    assert.deepEqual(codes(validateEnv(e, r2, { consumer: 'api' })), ['OLIB_SECRET_RELEASE_TOKEN:wrong_consumer']);
    assert.equal(validateEnv(e, r2, { consumer: 'release' }).ok, false, 'the release environment must not hold the API secrets');
    assert.equal(validateEnv({ OLIB_ENV: 'production', OLIB_CONFIG_VERSION: '1', OLIB_SECRET_RELEASE_TOKEN: token(64) }, r2, { consumer: 'release' }).ok, true);
    assert.equal(validateEnv(e, r2).ok, true, 'consumer any does not apply least privilege');
  });
  it('forbidden variables (the package signing key is held offline): an error whatever else is true, never the value', () => {
    const names = ['OLIB_SECRET_PACKAGE_SIGNING_KEY', 'OLIB_PACKAGE_SIGNING_KEY', 'OLIB_SIGNING_PRIVATE_KEY'];
    assert.deepEqual(reg.forbidden.map(f => f.name), names);
    for (const n of names) for (const consumer of ['any', 'api', 'app', 'release']) for (const env of [LOCAL(), PROD()]) {
      const v = token(64), r = validateEnv({ ...env, [n]: v }, reg, { consumer });
      assert.equal(r.ok, false);
      assert.ok(codes(r).includes(n + ':forbidden_variable'), n + ' ' + consumer);
      assert.ok(!codes(r).includes(n + ':unknown_variable'), 'reported once, as forbidden');
      assert.match(r.errors.find(e => e.name === n).why, /ADR-0002 section 8/);
      assert.ok(!JSON.stringify(r).includes(v) && !inspect(r, { depth: 9 }).includes(v));
    }
    assert.ok(codes(validateEnv({ ...LOCAL(), OLIB_SECRET_PACKAGE_SIGNING_KEY: '' }, reg)).includes('OLIB_SECRET_PACKAGE_SIGNING_KEY:forbidden_variable'), 'an empty value is still a mistake');
    const bad = validateEnv({ OLIB_ENV: 'nonsense', OLIB_SIGNING_PRIVATE_KEY: token(30) }, reg);
    assert.ok(codes(bad).includes('OLIB_SIGNING_PRIVATE_KEY:forbidden_variable') && codes(bad).includes('OLIB_ENV:invalid_value'));
    assert.deepEqual(codes(validateEnv({ ...LOCAL(), OLIB_SECRET_PACKAGE_SIGNING_KEY: token(40) }, reg)), ['OLIB_SECRET_PACKAGE_SIGNING_KEY:forbidden_variable']);
  });
  it('the command line reports a forbidden variable by name only', () => {
    const v = 'ZZSIGN' + token(40), r = runCli(['--env', 'local'], { env: { OLIB_CONFIG_VERSION: '1', OLIB_SECRET_PACKAGE_SIGNING_KEY: v } });
    assert.equal(r.code, 1); assert.match(r.stdout, /ERROR OLIB_SECRET_PACKAGE_SIGNING_KEY forbidden_variable/); assert.ok(!(r.stdout + r.stderr).includes('ZZSIGN'));
  });
  it('a secret inside a non-secret value is an error', () => {
    const k = token(48);
    const r = validateEnv({ ...PROD(), OLIB_SECRET_SESSION_KEY: k, OLIB_AUTH_CLIENT_ID: 'id-' + k.slice(0, 40) }, reg);
    assert.ok(codes(r).includes('OLIB_AUTH_CLIENT_ID:secret_in_public'));
    const r2 = validateEnv({ ...PROD(), OLIB_SECRET_SESSION_KEY: k, OLIB_PUBLIC_API_BASE_URL: 'https://api.example.org/' + k }, reg);
    assert.ok(codes(r2).includes('OLIB_PUBLIC_API_BASE_URL:secret_in_public'));
    const whole = validateEnv({ ...PROD(), OLIB_SECRET_SESSION_KEY: k, OLIB_AUTH_CLIENT_ID: k }, reg);
    assert.ok(codes(whole).includes('OLIB_AUTH_CLIENT_ID:secret_in_public'));
    const tail = validateEnv({ ...PROD(), OLIB_SECRET_SESSION_KEY: k, OLIB_AUTH_CLIENT_ID: 'x' + k.slice(-16) }, reg);
    assert.ok(codes(tail).includes('OLIB_AUTH_CLIENT_ID:secret_in_public'), 'a 16-character stretch is enough');
    const short = validateEnv({ ...PROD(), OLIB_SECRET_SESSION_KEY: k, OLIB_AUTH_CLIENT_ID: 'x' + k.slice(-15) }, reg);
    assert.ok(!codes(short).includes('OLIB_AUTH_CLIENT_ID:secret_in_public'), '15 characters is not');
  });
  it('a database URL is checked by its password, so a shared host name is not a leak', () => {
    const pw = token(24);
    const ok = validateEnv({ ...PROD(), OLIB_SECRET_DATABASE_URL: dbUrl(pw, '?sslmode=require', 'db.example.org'), OLIB_PUBLIC_API_BASE_URL: 'https://db.example.org' }, reg);
    assert.equal(ok.ok, true, JSON.stringify(ok.errors));
    const leak = validateEnv({ ...PROD(), OLIB_SECRET_DATABASE_URL: dbUrl(pw), OLIB_AUTH_CLIENT_ID: 'pw-' + pw }, reg);
    assert.ok(codes(leak).includes('OLIB_AUTH_CLIENT_ID:secret_in_public'));  });
  it('a non-secret value that looks like a credential is an error', () => {
    const jwt = 'eyJ' + token(20) + '.' + token(20) + '.' + token(20);
    assert.ok(codes(validateEnv({ ...LOCAL(), OLIB_AUTH_CLIENT_ID: jwt }, reg)).includes('OLIB_AUTH_CLIENT_ID:secret_in_public'));
    assert.ok(codes(validateEnv({ ...LOCAL(), OLIB_AUTH_CLIENT_ID: 'AKIA' + 'ABCDEFGHIJKLMNOP' }, reg)).includes('OLIB_AUTH_CLIENT_ID:secret_in_public'));
  });
  it('the report lists each variable once with a state', () => {
    const r = validateEnv(PROD(), reg);
    assert.deepEqual(r.summary.map(s => s.name), reg.variables.map(v => v.name));
    assert.ok(r.summary.every(s => ['set', 'default', 'unset', 'missing', 'invalid'].includes(s.state)));
  });
  it('deprecated variables give a warning', () => {
    const r2 = clone(reg); r2.variables.find(v => v.name === 'OLIB_AUTH_CLIENT_ID').deprecated_by = 'OLIB_AUTH_CLIENT_NAME';
    const r = validateEnv({ ...LOCAL(), OLIB_AUTH_CLIENT_ID: 'abc' }, r2);
    assert.equal(r.ok, true); assert.deepEqual(r.warnings.map(w => w.name), ['OLIB_AUTH_CLIENT_ID']);
  });
});

describe('DEP-01: secrets never leak', () => {
  it('Secret prints as [secret] everywhere and reveals only on request', () => {
    const v = token(40), s = new Secret(v);
    assert.equal(s.reveal(), v);
    assert.equal(String(s), '[secret]'); assert.equal(`${s}`, '[secret]'); assert.equal(s + '', '[secret]'); assert.equal(JSON.stringify({ s }), '{"s":"[secret]"}');
    assert.equal(inspect(s), '[secret]'); assert.equal(inspect({ a: { s } }, { depth: 5 }), "{ a: { s: [secret] } }");
    assert.deepEqual(Object.keys(s), []); assert.ok(!JSON.stringify(Object.getOwnPropertyNames(s)).includes(v));
    assert.ok(Object.isFrozen(s));
    assert.ok(!structuredClone ? true : !JSON.stringify(structuredClone(s)).includes(v));
  });
  it('parsed secrets are wrapped; nothing else is', () => {
    const r = validateEnv(PROD(), reg);
    assert.ok(r.values.OLIB_SECRET_DATABASE_URL instanceof Secret && r.values.OLIB_SECRET_SESSION_KEY instanceof Secret);
    assert.ok(!(r.values.OLIB_PUBLIC_APP_ORIGIN instanceof Secret));
    const dump = JSON.stringify(r) + inspect(r, { depth: 9 });
    assert.ok(!dump.includes(PROD().OLIB_SECRET_SESSION_KEY.slice(0, 20)));
    assert.equal(r.values.OLIB_SECRET_SESSION_KEY.reveal().length, 48);
  });
  it('3000 random environments: no value, valid or not, appears in any error, warning or summary; no secret appears anywhere', () => {
    const names = reg.variables.map(v => v.name);
    const junk = () => 'MARK' + token(12) + '_' + token(12);
    for (let i = 0; i < 3000; i++) {
      const e = rnd() < 0.5 ? PROD() : LOCAL();
      const marks = [], secretMarks = [];
      for (const n of names) {
        if (rnd() < 0.55) continue;
        const m = junk(); marks.push(m);
        const mode = Math.floor(rnd() * 4);
        e[n] = mode === 0 ? m : mode === 1 ? 'https://' + m.toLowerCase() + '.example.org' : mode === 2 ? m + '@' + m : dbUrl(m);
        if (reg.variables.find(v => v.name === n).class === 'secret') secretMarks.push(m);
      }
      if (rnd() < 0.3) { const m = junk(); marks.push(m); e['OLIB_' + token(6).toUpperCase()] = m; }
      for (const consumer of ['any', 'app', 'api', 'release']) {
        let r; assert.doesNotThrow(() => { r = validateEnv(e, reg, { consumer, includePlanned: rnd() < 0.5 }); });
        const messages = JSON.stringify({ e: r.errors, w: r.warnings, s: r.summary }) + inspect({ e: r.errors, w: r.warnings, s: r.summary }, { depth: 9 });
        for (const m of marks) assert.ok(!messages.includes(m), 'a value leaked into the messages: ' + m + ' in ' + consumer);
        const everything = JSON.stringify(r) + inspect(r, { depth: 9 });
        for (const m of secretMarks) assert.ok(!everything.includes(m), 'a secret leaked: ' + m + ' in ' + consumer);
      }
    }
  });
  it('the report text and the command line output never contain a value either', () => {
    const e = PROD(); e.OLIB_SECRET_SESSION_KEY = 'ZZMARKER' + token(40); e.OLIB_PUBLIC_APP_ORIGIN = 'https://zzmarker-origin.example.org/path?x=1'; e.OLIB_LOG_LEVEL = 'ZZMARKERLEVEL';
    const r = runCli(['--env', 'production', '--include-planned'], { env: e });
    assert.equal(r.code, 1);
    for (const m of ['ZZMARKER', 'zzmarker', 'app_user', e.OLIB_SECRET_DATABASE_URL]) assert.ok(!(r.stdout + r.stderr).includes(m), m);
  });
});

describe('DEP-01: publicConfig and sharedSecrets', () => {
  it('returns only the OLIB_PUBLIC_ variables of a valid environment', () => {
    const r = publicConfig(PROD(), reg);
    assert.equal(r.ok, true);
    assert.deepEqual(Object.keys(r.config).sort(), ['OLIB_PUBLIC_API_BASE_URL', 'OLIB_PUBLIC_APP_ORIGIN']);
    assert.equal(r.config.OLIB_PUBLIC_APP_ORIGIN, 'https://app.example.org');
    const dump = JSON.stringify(r) + inspect(r, { depth: 9 });
    for (const s of [PROD().OLIB_SECRET_SESSION_KEY.slice(0, 16), 'app_user', 'OLIB_SECRET', 'OLIB_API_ALLOWED']) assert.ok(!dump.includes(s), s);
  });
  it('gives nothing when the environment is invalid', () => {
    const r = publicConfig({ ...PROD(), OLIB_PUBLIC_API_BASE_URL: 'http://api.example.org' }, reg);
    assert.equal(r.ok, false); assert.deepEqual(r.config, {}); assert.ok(r.errors.length > 0);
  });
  it('omits a public variable that is not set', () => {
    const e = PROD(); delete e.OLIB_PUBLIC_API_BASE_URL;
    assert.deepEqual(Object.keys(publicConfig(e, reg).config), ['OLIB_PUBLIC_APP_ORIGIN']);
  });
  it('sharedSecrets finds a secret that two environments have in common', () => {
    const a = PROD(), b = { ...PROD(), OLIB_ENV: 'preview' };
    assert.deepEqual(sharedSecrets(a, b, reg), []);
    b.OLIB_SECRET_SESSION_KEY = a.OLIB_SECRET_SESSION_KEY;
    assert.deepEqual(sharedSecrets(a, b, reg), ['OLIB_SECRET_SESSION_KEY']);
    assert.deepEqual(sharedSecrets({}, {}, reg), [], 'unset values are not shared');
    assert.deepEqual(sharedSecrets({ OLIB_SECRET_SESSION_KEY: '' }, { OLIB_SECRET_SESSION_KEY: '' }, reg), []);
    assert.deepEqual(sharedSecrets({ OLIB_LOG_LEVEL: 'info' }, { OLIB_LOG_LEVEL: 'info' }, reg), [], 'only secrets count');
  });
});

describe('DEP-01: parseDotenv', () => {
  it('reads names, values, comments, export, quotes', () => {
    const r = parseDotenv('# comment\n\nOLIB_ENV=local\nexport OLIB_CONFIG_VERSION = 1\nOLIB_LOG_LEVEL="warn"\nOLIB_AUTH_CLIENT_ID=\'a b\'\nOLIB_X=value # trailing\r\nOLIB_Y=\n');
    assert.deepEqual(r.errors, []);
    assert.deepEqual({ ...r.env }, { OLIB_ENV: 'local', OLIB_CONFIG_VERSION: '1', OLIB_LOG_LEVEL: 'warn', OLIB_AUTH_CLIENT_ID: 'a b', OLIB_X: 'value', OLIB_Y: '' });
  });
  it('reports bad lines, unclosed quotes and duplicates by line number only', () => {
    const secretish = token(30);
    const r = parseDotenv('OLIB_ENV=local\nthis is not valid ' + secretish + '\nOLIB_A="unclosed ' + secretish + '\nOLIB_ENV=test\n');
    assert.deepEqual(r.errors.map(e => e.line), [2, 3, 4]);
    assert.ok(!JSON.stringify(r.errors).includes(secretish));
    assert.match(r.errors[2].why, /duplicate name OLIB_ENV/);
  });
  it('a __proto__ name does not touch Object.prototype', () => {
    const r = parseDotenv('__proto__=x\nconstructor=y\nOLIB_ENV=local');
    assert.equal(({}).x, undefined); assert.equal(r.env.OLIB_ENV, 'local');
  });
  it('a value with an equals sign keeps it', () => { assert.equal(parseDotenv('OLIB_A=b=c==').env.OLIB_A, 'b=c=='); });
});

describe('DEP-01: scanForSecrets', () => {
  const fx = {
    private_key: '-----BEGIN ' + 'RSA PRIVATE KEY-----',
    url_password: 'DATABASE=postgres' + '://admin:' + 'hunter2abc' + '@db.example.org/app',
    jwt: 'Authorization: Bearer eyJ' + token(20) + '.' + token(20) + '.' + token(20),
    aws_key: 'key = AKIA' + 'IOSFODNN7EXAMPLE',
    github_token: 'token ' + 'ghp_' + token(36),
    slack_token: 'x' + 'oxb-' + '1234567890-abcdefghij',
    stripe_key: 'sk_' + 'live_' + token(24),
  };
  for (const [code, line] of Object.entries(fx)) it('finds a ' + code, () => { const f = scanForSecrets('ok\n' + line + '\nok'); assert.deepEqual(f, [{ code, line: 2 }]); });
  it('never returns the matched text', () => { for (const l of Object.values(fx)) assert.ok(!JSON.stringify(scanForSecrets(l)).includes(l.slice(-12))); });
  it('ignores a line that carries the allow marker', () => { assert.deepEqual(scanForSecrets(fx.aws_key + ' # secret-scan-allow: documented fake'), []); });
  it('does not flag ordinary text, URLs without a password, or placeholders', () => {
    for (const t of ['See https://example.org/docs for details.', 'postgres' + '://db.example.org/olib', 'user@example.org', 'mailto:someone@example.org', 'sha512-' + token(60), 'The key is in the platform secret store.', 'OLIB_SECRET_SESSION_KEY=', 'a:b@c'])
      assert.deepEqual(scanForSecrets(t), [], t);
  });
  it('handles empty and odd input', () => { for (const x of ['', null, undefined, 5, '\n\n']) assert.deepEqual(scanForSecrets(x), []); });
});

describe('DEP-01: the repository itself', () => {
  const skip = new Set(['node_modules', '.git', 'playwright-report', 'test-results', 'coverage', '.vercel']);
  const textExt = /\.(js|mjs|cjs|json|md|html|css|yml|yaml|sql|txt|csv|svg|webmanifest|example|ps1|sh)$/i;
  const walk = (d, f = []) => { for (const e of readdirSync(d, { withFileTypes: true })) { if (skip.has(e.name)) continue; const p = join(d, e.name); if (e.isDirectory()) walk(p, f); else f.push(p); } return f; };
  const files = walk(root);
  it('no text file contains a credential shape (OP-2 secret scan)', () => {
    const hits = []; let n = 0;
    for (const p of files) { if (!(textExt.test(p) || /LICENSE$/.test(p) || /\/\.[a-z]/.test(p.slice(root.length)))) continue; if (statSync(p).size > 3e6) continue; n++; for (const f of scanForSecrets(readFileSync(p, 'utf8'))) hits.push(p.slice(root.length + 1) + ':' + f.line + ' ' + f.code); }
    assert.ok(n > 50, 'scanned ' + n + ' files');
    assert.deepEqual(hits, []);
  });
  it('.gitignore ignores .env files, and no .env file is in the working tree', () => {
    assert.match(readFileSync(join(root, '.gitignore'), 'utf8'), /^\.env\*$/m);
    assert.deepEqual(files.filter(p => /(^|\/)\.env/.test(p.slice(root.length))).map(p => p.slice(root.length + 1)), []);
  });
  it('config/env.example is committed under a name that is not ignored', () => { assert.ok(existsSync(join(root, 'config', 'env.example'))); });
});

describe('DEP-01: config/env.example', () => {
  const example = readFileSync(join(root, 'config', 'env.example'), 'utf8');
  it('is exactly what the registry generates', () => assert.equal(example, renderExample(reg) + '\n'));
  it('holds names and registry defaults only', () => {
    const lines = example.split('\n').filter(l => l && !l.startsWith('#'));
    assert.equal(lines.length, reg.variables.length);
    for (const l of lines) { const [n, ...v] = l.split('='); const spec = reg.variables.find(x => x.name === n); assert.ok(spec, n); assert.equal(v.join('='), spec.default === undefined ? '' : spec.default, n); }
    assert.deepEqual(scanForSecrets(example), []);
  });
  it('is not itself a valid production environment (it has no values)', () => {
    const r = validateEnv(parseDotenv(example).env, reg);
    assert.equal(r.ok, false);
  });
});

describe('DEP-01: the document and the registry agree', () => {
  it('names every registry variable and every forbidden name, and no other OLIB_ variable', () => {
    const found = new Set((doc.match(/OLIB_[A-Z0-9_]*[A-Z0-9]/g) || []).filter(x => !/^OLIB_(PUBLIC|SECRET)$/.test(x)));
    const names = reg.variables.map(v => v.name), forbidden = reg.forbidden.map(f => f.name);
    for (const n of [...names, ...forbidden]) assert.ok(found.has(n), n + ' is not in the document');
    for (const f of found) assert.ok(names.includes(f) || forbidden.includes(f), f + ' is in the document but not in the registry');
  });
  it('the variable table gives the registry class, status and environments', () => {
    for (const v of reg.variables) {
      const row = doc.split('\n').find(l => l.startsWith('| `' + v.name + '`'));
      assert.ok(row, v.name); const c = row.split('|').map(x => x.trim());
      assert.equal(c[2], v.class, v.name + ' class'); assert.equal(c[6], v.status, v.name + ' status');
      const req = v.required.length === ENVIRONMENTS.length ? 'all' : v.required.length ? v.required.join(', ') : 'optional';
      assert.ok(c[4].startsWith(req), v.name + ' required: ' + c[4]);
    }
  });
  it('says it is a draft and that nothing reads the variables yet', () => { assert.match(doc, /draft v1/); assert.match(doc, /Nothing reads these variables yet/); });
});

describe('DEP-01: command line', () => {
  const good = PROD();
  it('exit 0 and a readable report for a valid environment', () => {
    const r = runCli(['--env', 'production', '--consumer', 'api'], { env: good });
    assert.equal(r.code, 0); assert.match(r.stdout, /^envcheck: environment=production consumer=api planned=not required\nOK\n/);
    assert.match(r.stdout, /OLIB_SECRET_SESSION_KEY\s+set \(secret, value hidden\)/);
  });
  it('exit 1 and the problems for an invalid one', () => {
    const e = { ...good }; delete e.OLIB_SECRET_SESSION_KEY; e.OLIB_PUBLIC_APP_ORIGIN = 'http://app.example.org';
    const r = runCli(['--env', 'production', '--include-planned'], { env: e });
    assert.equal(r.code, 1);
    assert.match(r.stdout, /FAILED: 2 error\(s\)/); assert.match(r.stdout, /ERROR OLIB_SECRET_SESSION_KEY missing/); assert.match(r.stdout, /ERROR OLIB_PUBLIC_APP_ORIGIN invalid_value/);
  });
  it('ignores variables that do not start with OLIB_ when reading the process environment', () => {
    assert.equal(runCli(['--env', 'local'], { env: { PATH: '/bin', SECRET_THING: 'x', OLIB_CONFIG_VERSION: '1' } }).code, 0);
  });
  it('--env supplies OLIB_ENV only when it is not set, and a mismatch is a usage error', () => {
    assert.equal(runCli(['--env', 'local'], { env: { OLIB_CONFIG_VERSION: '1' } }).code, 0);
    assert.equal(runCli(['--env', 'production'], { env: { OLIB_ENV: 'local', OLIB_CONFIG_VERSION: '1' } }).code, 2);
  });
  it('--file reads a dotenv file and does not use the process environment', () => {
    const r = runCli(['--file', 'x.env', '--env', 'preview', '--consumer', 'api'], { env: {}, readFile: () => Object.entries({ ...good, OLIB_ENV: 'preview' }).map(([k, v]) => k + '=' + v).join('\n') });
    assert.equal(r.code, 0, r.stdout);
    const bad = runCli(['--file', 'x.env'], { env: good, readFile: () => 'not a line ' + token(20) });
    assert.equal(bad.code, 1); assert.match(bad.stderr, /line 1: not a NAME=value line/); assert.ok(!bad.stderr.includes('not a line '));
    assert.equal(runCli(['--file', 'missing.env'], { env: {}, readFile: () => { throw new Error('ENOENT secret-path'); } }).code, 2);
  });
  it('--example prints the example file and --check-registry checks the registry', () => {
    assert.equal(runCli(['--example']).stdout, readFileSync(join(root, 'config', 'env.example'), 'utf8'));
    const r = runCli(['--check-registry']); assert.equal(r.code, 0); assert.equal(r.stdout, 'registry ok\n');
  });
  it('bad usage gives exit 2 and a short message', () => {
    for (const a of [['--nope'], ['--env'], ['--consumer', 'bob'], ['--file']]) { const r = runCli(a, { env: {} }); assert.equal(r.code, 2, a.join(' ')); assert.ok(r.stderr.length > 0); assert.equal(r.stdout, ''); }
  });
  it('a real process: exit code and no value in the output', () => {
    const env = { PATH: process.env.PATH, ...good, OLIB_SECRET_SESSION_KEY: 'ZZREAL' + token(40) };
    const p = spawnSync(process.execPath, [join(root, 'tools', 'envcheck.mjs'), '--env', 'production', '--consumer', 'api'], { env, encoding: 'utf8' });
    assert.equal(p.status, 0, p.stdout + p.stderr);
    assert.ok(!(p.stdout + p.stderr).includes('ZZREAL'));
    const q = spawnSync(process.execPath, [join(root, 'tools', 'envcheck.mjs'), '--env', 'production', '--include-planned'], { env: { PATH: process.env.PATH, OLIB_CONFIG_VERSION: '1' }, encoding: 'utf8' });
    assert.equal(q.status, 1); assert.match(q.stdout, /FAILED/);
    assert.equal(spawnSync(process.execPath, [join(root, 'tools', 'envcheck.mjs'), '--bogus'], { encoding: 'utf8' }).status, 2);
  });
});
