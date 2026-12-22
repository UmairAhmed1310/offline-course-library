// Test-only token signing with throwaway keys generated per run. No real keys, no network.
import { generateKeyPairSync, sign, createHmac } from 'node:crypto';

const b64u = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');

export function makeKey(alg = 'RS256', kid = 'k1') {
  const pair = alg === 'ES256'
    ? generateKeyPairSync('ec', { namedCurve: 'P-256' })
    : generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...pair.publicKey.export({ format: 'jwk' }), kid, alg, use: 'sig' };
  return { alg, kid, privateKey: pair.privateKey, jwk };
}
export const jwksOf = (...keys) => ({ keys: keys.map((k) => k.jwk) });

export const ISS = 'https://idp.example.test/auth/v1';
export const AUD = 'olib-api';
export const NOW = 1_800_000_000;

export function claims(over = {}) {
  return { iss: ISS, aud: AUD, sub: 'subject-1', iat: NOW - 10, exp: NOW + 3000, ...over };
}

export function signJwt(key, payload = claims(), headerOver = {}) {
  const header = { alg: key.alg, typ: 'JWT', kid: key.kid, ...headerOver };
  const input = `${b64u(header)}.${b64u(payload)}`;
  const sig = key.alg === 'ES256'
    ? sign('sha256', Buffer.from(input), { key: key.privateKey, dsaEncoding: 'ieee-p1363' })
    : sign('sha256', Buffer.from(input), key.privateKey);
  return `${input}.${sig.toString('base64url')}`;
}
// A token with the given raw header and no real signature, for algorithm-confusion tests.
export const unsigned = (header, payload) => `${b64u(header)}.${b64u(payload)}.`;
export const hmacToken = (secret, header, payload) => {
  const input = `${b64u(header)}.${b64u(payload)}`;
  return `${input}.${createHmac('sha256', secret).update(input).digest('base64url')}`;
};
export { b64u };
