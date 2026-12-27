// Downloads and caches the sign-in provider's PUBLIC key set, and verifies tokens against it.
// The address comes from configuration, never from a token. Fails closed: without usable keys no
// token is accepted. Uses only node:crypto and the built-in fetch.
import { createPublicKey } from 'node:crypto';
import { AuthError, verifyJwt } from './jwt.js';

// NOT measured.
export const KEY_SET_DEFAULTS = {
  freshMs: 10 * 60_000, // download again after this; a key the provider removed stops working then
  maxStaleMs: 60 * 60_000, // while the provider cannot be reached, old keys are used no longer than this
  cooldownMs: 30_000, // at most one download in this time, whatever tokens arrive
  timeoutMs: 5000,
  maxBytes: 65536,
  maxKeys: 50,
};

// Not an AuthError: the caller may be who they say, we just cannot tell. It is not a failed sign-in.
export class KeysUnavailableError extends Error {
  constructor() { super('keys_unavailable'); this.name = 'KeysUnavailableError'; this.code = 'keys_unavailable'; }
}

const refuse = (reason) => Object.assign(new Error(reason), { reason });
const isText = (v) => typeof v === 'string' && v.length > 0;

// A clean copy of a key that can verify RS256 or ES256, or null for any other kind.
function signingKey(k) {
  if (!k || typeof k !== 'object' || !isText(k.kid)) return null;
  if (k.use !== undefined && k.use !== 'sig') return null;
  if (k.key_ops !== undefined && !(Array.isArray(k.key_ops) && k.key_ops.includes('verify'))) return null;
  const rsa = k.kty === 'RSA';
  if (!rsa && !(k.kty === 'EC' && k.crv === 'P-256')) return null;
  const alg = rsa ? 'RS256' : 'ES256';
  if (k.alg !== undefined && k.alg !== alg) return null;
  const jwk = rsa ? { kty: 'RSA', n: k.n, e: k.e } : { kty: 'EC', crv: 'P-256', x: k.x, y: k.y };
  try {
    const key = createPublicKey({ key: jwk, format: 'jwk' });
    if (rsa && key.asymmetricKeyDetails.modulusLength < 2048) return null;
  } catch { return null; }
  return { ...jwk, kid: k.kid, alg, use: 'sig' };
}

function parseKeySet(text, maxKeys) {
  let body;
  try { body = JSON.parse(text); } catch { throw refuse('not_json'); }
  const list = body?.keys;
  if (!Array.isArray(list)) throw refuse('bad_key_set');
  // From here on the provider has sent a key list. If it is refused, the old keys go too: an emptied
  // list is how a key is withdrawn.
  const withdraw = (reason) => Object.assign(refuse(reason), { withdraws: true });
  if (list.length === 0 || list.length > maxKeys) throw withdraw('bad_key_set');
  // A private or shared secret in a public list means something is badly wrong: trust none of it.
  if (list.some((k) => k && (k.d !== undefined || k.k !== undefined))) throw withdraw('secret_in_key_set');
  const keys = list.map(signingKey).filter(Boolean);
  if (keys.length === 0) throw withdraw('no_usable_key');
  if (new Set(keys.map((k) => k.kid)).size !== keys.length) throw withdraw('duplicate_key_id');
  return { keys };
}

async function readCapped(response, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > maxBytes) throw refuse('too_large'); // leaving the loop cancels the download
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function checkedUrl(raw, allowLocalHttp) {
  let url;
  try { url = new URL(raw); } catch { throw new Error('bad_config'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(allowLocalHttp && local && url.protocol === 'http:')) throw new Error('bad_config');
  if (url.username || url.password) throw new Error('bad_config');
  return url.href;
}

/**
 * @param {object} o  jwksUrl, issuer, audience are required; fetch, clock (milliseconds, never goes
 *        back), log, allowLocalHttp and KEY_SET_DEFAULTS overrides are optional.
 * @returns {{verify:(token:string)=>Promise<{claims:object, header:object}>, load:()=>Promise<void>}}
 */
export function createKeySetVerifier({ jwksUrl, issuer, audience, fetch = globalThis.fetch, clock = () => performance.now(), log = () => {}, allowLocalHttp = false, ...options }) {
  if (!isText(issuer) || !isText(audience)) throw new Error('bad_config');
  const url = checkedUrl(jwksUrl, allowLocalHttp);
  const o = { ...KEY_SET_DEFAULTS, ...options };
  let set = null;
  let loadedAt = -Infinity;
  let triedAt = -Infinity;
  let running = null;

  async function download() {
    try {
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(o.timeoutMs), headers: { Accept: 'application/json' } });
      if (response.status !== 200) throw refuse('bad_status');
      set = parseKeySet(await readCapped(response, o.maxBytes), o.maxKeys);
      loadedAt = triedAt;
    } catch (e) {
      if (e?.withdraws) set = null; // otherwise (no answer, or not a key list) the last good set stays
      log({ event: 'key_set_failed', reason: e?.reason ?? 'fetch_failed' });
    }
  }

  // Everyone waiting shares one download. None starts inside the cooldown.
  function refresh() {
    if (!running && clock() - triedAt >= o.cooldownMs) {
      triedAt = clock();
      running = download().finally(() => { running = null; });
    }
    return running;
  }

  const usable = () => set !== null && clock() - loadedAt < o.maxStaleMs;

  async function load() {
    if (set === null || clock() - loadedAt >= o.freshMs) await refresh();
    if (!usable()) throw new KeysUnavailableError();
  }

  return {
    load,
    async verify(token) {
      await load();
      try {
        return verifyJwt(token, { jwks: set, issuer, audience });
      } catch (e) {
        if (!(e instanceof AuthError) || e.code !== 'unknown_kid') throw e;
        await refresh(); // the provider may have added a key
        if (!usable()) throw new KeysUnavailableError();
        return verifyJwt(token, { jwks: set, issuer, audience });
      }
    },
  };
}
