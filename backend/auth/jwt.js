// Verifies an access or ID token (JWT) against a provider's public keys (a JWKS object).
// Pure: no network, no database. Uses only node:crypto. Fails closed with a short error code.
// Accepts RS256 and ES256 only. "none" and every HMAC algorithm are refused, so a token signed with a
// public key used as a secret cannot pass.
import { createPublicKey, verify } from 'node:crypto';

export class AuthError extends Error {
  constructor(code) { super(code); this.name = 'AuthError'; this.code = code; } // message is the code only: never the token
}

const ALGS = { RS256: { kty: 'RSA' }, ES256: { kty: 'EC', crv: 'P-256' } };
const b64uToBuf = (s) => {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*$/.test(s)) throw new AuthError('malformed_token');
  return Buffer.from(s, 'base64url');
};
const parseJson = (buf) => {
  try { const v = JSON.parse(buf.toString('utf8')); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch { /* fall through */ }
  throw new AuthError('malformed_token');
};

/**
 * @param {string} token
 * @param {{jwks:{keys:object[]}, issuer:string, audience:string, now?:number, leewaySec?:number,
 *          maxLifetimeSec?:number, maxTokenBytes?:number}} opts  now is seconds since the epoch
 * @returns {{claims:object, header:object}}
 */
export function verifyJwt(token, opts) {
  const { jwks, issuer, audience, now = Math.floor(Date.now() / 1000), leewaySec = 30, maxLifetimeSec = 3600, maxTokenBytes = 8192 } = opts;
  if (typeof token !== 'string' || token.length === 0 || token.length > maxTokenBytes) throw new AuthError('malformed_token');
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0].length === 0 || parts[1].length === 0) throw new AuthError('malformed_token');

  const header = parseJson(b64uToBuf(parts[0]));
  const alg = typeof header.alg === 'string' && Object.hasOwn(ALGS, header.alg) ? header.alg : null;
  if (!alg) throw new AuthError('alg_not_allowed');
  if (typeof header.kid !== 'string' || header.kid.length === 0) throw new AuthError('kid_missing');

  const jwk = (jwks?.keys ?? []).find((k) => k && k.kid === header.kid);
  if (!jwk) throw new AuthError('unknown_kid');
  if (jwk.kty !== ALGS[alg].kty || (ALGS[alg].crv && jwk.crv !== ALGS[alg].crv)) throw new AuthError('key_type_mismatch');
  if (jwk.alg !== undefined && jwk.alg !== alg) throw new AuthError('key_alg_mismatch');
  if (jwk.use !== undefined && jwk.use !== 'sig') throw new AuthError('key_not_for_signing');
  if (jwk.d !== undefined) throw new AuthError('bad_key'); // a private key must never be in a JWKS

  if (parts[2].length === 0) throw new AuthError('malformed_token'); // algorithm and key are judged first, so "none" gets its own code
  let ok = false;
  try {
    const key = createPublicKey({ key: jwk, format: 'jwk' });
    const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`);
    const sig = b64uToBuf(parts[2]);
    ok = alg === 'ES256'
      ? verify('sha256', signingInput, { key, dsaEncoding: 'ieee-p1363' }, sig)
      : verify('sha256', signingInput, key, sig);
  } catch (e) {
    if (e instanceof AuthError) throw e;
    throw new AuthError('bad_key');
  }
  if (!ok) throw new AuthError('bad_signature');

  const claims = parseJson(b64uToBuf(parts[1]));
  if (claims.iss !== issuer) throw new AuthError('bad_issuer');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(audience)) throw new AuthError('bad_audience');
  if (typeof claims.sub !== 'string' || claims.sub.length === 0 || claims.sub.length > 500) throw new AuthError('bad_subject');
  for (const k of ['exp', 'iat']) if (typeof claims[k] !== 'number' || !Number.isFinite(claims[k])) throw new AuthError(`${k}_missing`);
  if (claims.exp + leewaySec <= now) throw new AuthError('expired');
  if (claims.nbf !== undefined && (typeof claims.nbf !== 'number' || claims.nbf > now + leewaySec)) throw new AuthError('not_yet_valid');
  if (claims.iat > now + leewaySec) throw new AuthError('iat_in_future');
  if (claims.exp - claims.iat > maxLifetimeSec) throw new AuthError('lifetime_too_long');
  return { claims, header };
}
