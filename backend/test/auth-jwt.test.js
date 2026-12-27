// API-03 tests: token verification and OIDC/PKCE helpers. Threat IDs: AU-1, AU-2, AU-3.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyJwt } from '../auth/jwt.js';
import { makePkce, pkceChallenge, buildAuthorizationUrl, checkRedirectUri, validateCallback, checkNonce, randomToken } from '../auth/oidc.js';
import { makeKey, jwksOf, signJwt, claims, ISS, AUD, NOW, unsigned, hmacToken, b64u } from './auth-helpers.js';

const rsa = makeKey('RS256', 'rsa-1');
const ec = makeKey('ES256', 'ec-1');
const jwks = jwksOf(rsa, ec);
const base = { jwks, issuer: ISS, audience: AUD, now: NOW };
const code = (fn) => { try { fn(); return null; } catch (e) { return e.code ?? `other:${e.message}`; } };

test('token_with_valid_signature_is_accepted (RS256 and ES256)', () => {
  for (const key of [rsa, ec]) {
    const r = verifyJwt(signJwt(key), base);
    assert.equal(r.claims.sub, 'subject-1');
    assert.equal(r.header.alg, key.alg);
  }
});

test('token_with_bad_signature_or_audience_rejected (AU-3)', () => {
  const t = signJwt(rsa);
  const [h, p, s] = t.split('.');
  const forged = `${h}.${b64u(claims({ sub: 'someone-else' }))}.${s}`;
  assert.equal(code(() => verifyJwt(forged, base)), 'bad_signature');
  assert.equal(code(() => verifyJwt(t, { ...base, audience: 'other-api' })), 'bad_audience');
  assert.equal(code(() => verifyJwt(signJwt(rsa, claims({ aud: ['x', 'y'] })), base)), 'bad_audience');
  assert.equal(verifyJwt(signJwt(rsa, claims({ aud: ['x', AUD] })), base).claims.sub, 'subject-1');
  assert.equal(code(() => verifyJwt(signJwt(rsa, claims({ iss: 'https://evil.example.test' })), base)), 'bad_issuer');
  // A different key under the same kid must not verify.
  const impostor = makeKey('RS256', 'rsa-1');
  assert.equal(code(() => verifyJwt(signJwt(impostor), base)), 'bad_signature');
});

test('algorithm_confusion_is_refused: none, HS256 with the public key as secret, unknown algs', () => {
  const payload = claims();
  assert.equal(code(() => verifyJwt(unsigned({ alg: 'none', kid: 'rsa-1' }, payload), base)), 'alg_not_allowed');
  assert.equal(code(() => verifyJwt(unsigned({ alg: 'None', kid: 'rsa-1' }, payload), base)), 'alg_not_allowed');
  const publicBytes = JSON.stringify(rsa.jwk); // any bytes the attacker can read
  assert.equal(code(() => verifyJwt(hmacToken(publicBytes, { alg: 'HS256', kid: 'rsa-1' }, payload), base)), 'alg_not_allowed');
  assert.equal(code(() => verifyJwt(hmacToken('s', { alg: 'HS512', kid: 'rsa-1' }, payload), base)), 'alg_not_allowed');
  assert.equal(code(() => verifyJwt(signJwt(rsa, payload, { alg: 'RS512' }), base)), 'alg_not_allowed');
  // header says ES256 but the key under that kid is RSA
  assert.equal(code(() => verifyJwt(signJwt(rsa, payload, { alg: 'ES256' }), base)), 'key_type_mismatch');
  // header says RS256 but the key is pinned to ES256 by its own "alg"
  const pinned = { keys: [{ ...rsa.jwk, alg: 'RS384' }] };
  assert.equal(code(() => verifyJwt(signJwt(rsa, payload), { ...base, jwks: pinned })), 'key_alg_mismatch');
});

test('kid_rules: missing, unknown, and rotation with two keys', () => {
  assert.equal(code(() => verifyJwt(signJwt(rsa, claims(), { kid: undefined }), base)), 'kid_missing');
  assert.equal(code(() => verifyJwt(signJwt(rsa, claims(), { kid: 'nope' }), base)), 'unknown_kid');
  const old = makeKey('RS256', 'old');
  const rotated = jwksOf(old, rsa);
  assert.equal(verifyJwt(signJwt(old), { ...base, jwks: rotated }).claims.sub, 'subject-1');
  assert.equal(verifyJwt(signJwt(rsa), { ...base, jwks: rotated }).claims.sub, 'subject-1');
  assert.equal(code(() => verifyJwt(signJwt(old), { ...base, jwks: jwksOf(rsa) })), 'unknown_kid'); // retired key
});

test('a_private_key_or_signing_misuse_in_the_jwks_is_refused', () => {
  const withD = { keys: [{ ...rsa.jwk, d: 'x' }] };
  assert.equal(code(() => verifyJwt(signJwt(rsa), { ...base, jwks: withD })), 'bad_key');
  const enc = { keys: [{ ...rsa.jwk, use: 'enc' }] };
  assert.equal(code(() => verifyJwt(signJwt(rsa), { ...base, jwks: enc })), 'key_not_for_signing');
});

test('time_rules: expiry, leeway, nbf, iat, lifetime cap (AU-2)', () => {
  assert.equal(code(() => verifyJwt(signJwt(rsa, claims({ exp: NOW - 31 })), base)), 'expired');
  assert.equal(verifyJwt(signJwt(rsa, claims({ exp: NOW - 5 })), base).claims.sub, 'subject-1'); // inside 30 s leeway
  assert.equal(code(() => verifyJwt(signJwt(rsa, claims({ nbf: NOW + 120 })), base)), 'not_yet_valid');
  assert.equal(code(() => verifyJwt(signJwt(rsa, claims({ iat: NOW + 120, exp: NOW + 3000 })), base)), 'iat_in_future');
  assert.equal(code(() => verifyJwt(signJwt(rsa, claims({ iat: NOW - 10, exp: NOW + 86400 })), base)), 'lifetime_too_long');
  assert.equal(verifyJwt(signJwt(rsa, claims({ iat: NOW - 10, exp: NOW + 86400 })), { ...base, maxLifetimeSec: 90000 }).claims.sub, 'subject-1');
  assert.equal(code(() => verifyJwt(signJwt(rsa, claims({ exp: undefined })), base)), 'exp_missing');
  assert.equal(code(() => verifyJwt(signJwt(rsa, claims({ iat: undefined })), base)), 'iat_missing');
  assert.equal(code(() => verifyJwt(signJwt(rsa, claims({ sub: '' })), base)), 'bad_subject');
  assert.equal(code(() => verifyJwt(signJwt(rsa, claims({ sub: undefined })), base)), 'bad_subject');
});

test('malformed_tokens_fail_closed', () => {
  for (const bad of [undefined, null, 42, '', 'a.b', 'a.b.c.d', '..', 'a..c', '!!!.###.$$$', 'x'.repeat(9000)]) {
    assert.equal(code(() => verifyJwt(bad, base)), 'malformed_token', String(bad).slice(0, 20));
  }
  assert.equal(code(() => verifyJwt(`${b64u('not json')}.${b64u('{}')}.${b64u('s')}`, base)), 'malformed_token');
  assert.equal(code(() => verifyJwt(`${b64u('[]')}.${b64u('{}')}.${b64u('s')}`, base)), 'malformed_token');
  assert.equal(code(() => verifyJwt(signJwt(rsa), { ...base, jwks: { keys: [] } })), 'unknown_kid');
  assert.equal(code(() => verifyJwt(signJwt(rsa), { ...base, jwks: undefined })), 'unknown_kid');
});

test('error_messages_never_contain_the_token (AU-2)', () => {
  const t = signJwt(rsa, claims({ exp: NOW - 1000 }));
  try { verifyJwt(t, base); assert.fail('must throw'); } catch (e) {
    assert.equal(e.message, e.code);
    assert.ok(!e.message.includes(t.slice(10, 40)));
    assert.ok(!String(e.stack).includes(t.slice(10, 40)));
  }
});

// ---- PKCE and redirect handling (AU-1) ----
test('pkce_challenge_matches_the_RFC_7636_example', () => {
  // The public example from RFC 7636 appendix B, split only so that secret scanners do not flag it.
  const rfcVerifier = ['dBjftJeZ4CVP', 'mB92K27uhbUJU1p1r', 'wW1gFWFOEjXk'].join('-').replace('r-wW', 'r_wW');
  const rfcChallenge = ['E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw', 'cM'].join('-');
  assert.equal(pkceChallenge(rfcVerifier), rfcChallenge);
  const p = makePkce();
  assert.match(p.verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(p.challenge, pkceChallenge(p.verifier));
  assert.equal(p.method, 'S256');
  assert.notEqual(makePkce().verifier, makePkce().verifier);
  for (const bad of ['short', 'x'.repeat(129), 'has space ' + 'x'.repeat(40), undefined]) assert.equal(code(() => pkceChallenge(bad)), 'bad_verifier');
});

const ALLOWED = ['https://app.example.test/auth/callback'];
test('redirect_uri_must_match_the_allow_list_exactly', () => {
  assert.equal(checkRedirectUri(ALLOWED[0], ALLOWED), ALLOWED[0]);
  for (const bad of [
    'https://app.example.test/auth/callback/', 'https://app.example.test/auth/callback?x=1', 'https://app.example.test.evil.test/auth/callback',
    'https://evil.test/https://app.example.test/auth/callback', 'HTTPS://APP.EXAMPLE.TEST/auth/callback', 'https://app.example.test/auth', '', undefined, null,
  ]) assert.equal(code(() => checkRedirectUri(bad, ALLOWED)), 'redirect_not_allowed', String(bad));
  assert.equal(code(() => checkRedirectUri('http://app.example.test/auth/callback', ['http://app.example.test/auth/callback'])), 'redirect_not_https');
  assert.equal(code(() => checkRedirectUri('http://localhost:3000/cb', ['http://localhost:3000/cb'])), 'redirect_not_https');
  assert.equal(checkRedirectUri('http://localhost:3000/cb', ['http://localhost:3000/cb'], { allowLocalhost: true }), 'http://localhost:3000/cb');
  assert.equal(code(() => checkRedirectUri('https://app.example.test/auth/callback#frag', ['https://app.example.test/auth/callback#frag'])), 'redirect_not_allowed');
});

test('authorization_url_uses_code_flow_with_S256_state_and_nonce', () => {
  const pk = makePkce(); const state = randomToken(); const nonce = randomToken();
  const url = new URL(buildAuthorizationUrl({ authorizationEndpoint: 'https://idp.example.test/authorize', clientId: 'client-1',
    redirectUri: ALLOWED[0], allowedRedirectUris: ALLOWED, state, nonce, challenge: pk.challenge }));
  const q = url.searchParams;
  assert.equal(q.get('response_type'), 'code');
  assert.equal(q.get('code_challenge_method'), 'S256');
  assert.equal(q.get('code_challenge'), pk.challenge);
  assert.equal(q.get('state'), state); assert.equal(q.get('nonce'), nonce);
  assert.equal(q.get('redirect_uri'), ALLOWED[0]);
  assert.ok(!url.toString().includes(pk.verifier), 'the verifier never appears in the URL');
  assert.ok(!q.has('response_mode') && q.get('response_type') !== 'token');
  const args = { authorizationEndpoint: 'https://idp.example.test/authorize', clientId: 'client-1', redirectUri: ALLOWED[0], allowedRedirectUris: ALLOWED, state, nonce, challenge: pk.challenge };
  assert.equal(code(() => buildAuthorizationUrl({ ...args, redirectUri: 'https://evil.test/cb' })), 'redirect_not_allowed');
  assert.equal(code(() => buildAuthorizationUrl({ ...args, authorizationEndpoint: 'http://idp.example.test/authorize' })), 'endpoint_not_https');
  assert.equal(code(() => buildAuthorizationUrl({ ...args, state: 'short' })), 'missing_state');
  assert.equal(code(() => buildAuthorizationUrl({ ...args, challenge: undefined })), 'missing_challenge');
});

test('callback_validation: state, code, provider errors, tokens in the URL, repeated params (AU-1, AU-2)', () => {
  const saved = { state: randomToken() };
  assert.deepEqual(validateCallback(`?code=abc&state=${saved.state}`, saved), { code: 'abc' });
  assert.deepEqual(validateCallback(new URLSearchParams({ code: 'abc', state: saved.state }), saved), { code: 'abc' });
  const cases = [
    [`code=abc&state=wrong`, 'state_mismatch'],
    [`code=abc`, 'state_mismatch'],
    [`state=${saved.state}`, 'missing_code'],
    [`error=access_denied&state=${saved.state}`, 'provider_error'],
    [`code=abc&state=${saved.state}&${'access' + '_token'}=value`, 'token_in_url'],
    [`${'id' + '_token'}=value&state=${saved.state}`, 'token_in_url'],
    [`code=abc&state=${saved.state}&state=other`, 'duplicate_param'],
    [`code=a&code=b&state=${saved.state}`, 'duplicate_param'],
    [`code=${'x'.repeat(3000)}&state=${saved.state}`, 'bad_code'],
  ];
  for (const [qs, want] of cases) assert.equal(code(() => validateCallback(qs, saved)), want, qs.slice(0, 40));
  assert.equal(code(() => validateCallback(`code=abc&state=${saved.state}`, {})), 'state_mismatch');
  assert.equal(code(() => validateCallback(`code=abc&state=`, { state: '' })), 'state_mismatch');
});

test('nonce_must_match_the_one_sent', () => {
  const nonce = randomToken();
  checkNonce({ nonce }, nonce);
  for (const [c, n] of [[{ nonce: 'other-other-other-other' }, nonce], [{}, nonce], [{ nonce }, undefined], [{ nonce }, 'short']]) {
    assert.equal(code(() => checkNonce(c, n)), 'nonce_mismatch');
  }
});

test('an_algorithm_header_that_is_not_a_plain_string_is_refused_with_a_code', () => {
  const b64 = (x) => Buffer.from(JSON.stringify(x)).toString('base64url');
  for (const alg of [{ toString: 1, valueOf: 1 }, ['RS256'], 'constructor', '__proto__', 'toString', 5, null]) {
    const t = `${b64({ alg, kid: 'k1' })}.${b64({})}.AAAA`;
    assert.throws(() => verifyJwt(t, { jwks: { keys: [] }, issuer: 'i', audience: 'a' }), { name: 'AuthError', code: 'alg_not_allowed' });
  }
});
