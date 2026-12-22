// Helpers for an OpenID Connect authorization-code flow with PKCE, for code that acts as the
// OIDC client (for example a later institution sign-in). Pure: no network, no storage.
// Storing the state, nonce and verifier between the two steps is the caller's job (server-side
// session or an HttpOnly cookie); they must never be placed in a URL.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { AuthError } from './jwt.js';

const b64u = (buf) => Buffer.from(buf).toString('base64url');

export function randomToken(bytes = 32, rng = randomBytes) { return b64u(rng(bytes)); } // 43 chars for 32 bytes

// RFC 7636: verifier of 43 to 128 unreserved characters; challenge = BASE64URL(SHA256(verifier)).
export function pkceChallenge(verifier) {
  if (typeof verifier !== 'string' || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) throw new AuthError('bad_verifier');
  return b64u(createHash('sha256').update(verifier).digest());
}
export function makePkce(rng = randomBytes) {
  const verifier = randomToken(32, rng);
  return { verifier, challenge: pkceChallenge(verifier), method: 'S256' };
}

// Exact string match against an allow-list. No prefix, wildcard or case-folding. https only,
// except http://localhost and http://127.0.0.1 when allowLocalhost is set (development).
export function checkRedirectUri(uri, allowList, { allowLocalhost = false } = {}) {
  if (typeof uri !== 'string' || !Array.isArray(allowList) || !allowList.includes(uri)) throw new AuthError('redirect_not_allowed');
  let u;
  try { u = new URL(uri); } catch { throw new AuthError('redirect_not_allowed'); }
  const local = allowLocalhost && u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  if (u.protocol !== 'https:' && !local) throw new AuthError('redirect_not_https');
  if (u.hash) throw new AuthError('redirect_not_allowed'); // a fragment is never part of a registered URI
  return uri;
}

export function buildAuthorizationUrl({ authorizationEndpoint, clientId, redirectUri, allowedRedirectUris, scope = 'openid', state, nonce, challenge, allowLocalhost = false }) {
  checkRedirectUri(redirectUri, allowedRedirectUris, { allowLocalhost });
  const ep = new URL(authorizationEndpoint);
  if (ep.protocol !== 'https:') throw new AuthError('endpoint_not_https');
  if (typeof clientId !== 'string' || clientId.length === 0) throw new AuthError('missing_clientId');
  for (const [k, v] of Object.entries({ state, nonce, challenge })) if (typeof v !== 'string' || v.length < 16) throw new AuthError(`missing_${k}`);
  ep.search = new URLSearchParams({
    response_type: 'code', client_id: clientId, redirect_uri: redirectUri, scope,
    state, nonce, code_challenge: challenge, code_challenge_method: 'S256',
  }).toString();
  return ep.toString();
}

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

// Checks the redirect back from the provider. `query` is a string or URLSearchParams.
// Returns the authorization code. Never accepts a token in the URL (implicit flow is not used).
export function validateCallback(query, saved) {
  const p = typeof query === 'string' ? new URLSearchParams(query.replace(/^\?/, '')) : query;
  for (const k of new Set(p.keys())) if (p.getAll(k).length > 1) throw new AuthError('duplicate_param');
  if (p.has('error')) throw new AuthError('provider_error');
  for (const k of ['access_token', 'id_token', 'refresh_token', 'token', 'token_type']) if (p.has(k)) throw new AuthError('token_in_url');
  const code = p.get('code');
  if (!code) throw new AuthError('missing_code');
  if (code.length > 2048) throw new AuthError('bad_code');
  const state = p.get('state');
  if (!state || !saved?.state || !safeEqual(state, saved.state)) throw new AuthError('state_mismatch');
  return { code };
}

export function checkNonce(claims, nonce) {
  if (typeof nonce !== 'string' || nonce.length < 16 || typeof claims?.nonce !== 'string' || !safeEqual(claims.nonce, nonce)) throw new AuthError('nonce_mismatch');
}
