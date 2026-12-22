// Verifies a signed package release (public key side only). Pure: no network, no database, no file system.
// Uses only node:crypto. Fails closed with a short error code. See docs/adr/ADR-0004-package-signing.md.
//
// A release is an envelope { payload, key_id, signature }. payload is base64url of the exact JSON bytes that were
// signed (like a JWS: the verifier never re-serialises JSON, so there is no canonicalisation to get wrong).
// The payload binds the package to its manifest by sha256 of the manifest bytes. The manifest already lists the
// sha256 of every asset (package schema 2), so one signature covers every file.
import { createHash, createPublicKey, verify } from 'node:crypto';

export class PackageError extends Error {
  constructor(code) { super(code); this.name = 'PackageError'; this.code = code; } // message is the code only
}
const fail = (c) => { throw new PackageError(c); };

export const RELEASE_SCHEMA = 'olib-release/1';
export const ALG = 'ES256'; // ECDSA P-256 + SHA-256, fixed. Never read from the envelope. WebCrypto can verify it in a browser.
const MAX_PAYLOAD_BYTES = 8192;
const MAX_MANIFEST_BYTES = 1024 * 1024;
const ENVELOPE_KEYS = ['key_id', 'payload', 'signature'];
const PAYLOAD_KEYS = ['course_id', 'course_version', 'issued_at', 'key_id', 'manifest_sha256', 'min_runtime', 'schema', 'sequence', 'status'];
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const B64U = /^[A-Za-z0-9_-]+$/;
const sha256hex = (buf) => createHash('sha256').update(buf).digest('hex');
const sameKeys = (o, keys) => { const k = Object.keys(o).sort(); return k.length === keys.length && k.every((x, i) => x === keys[i]); };
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const toMs = (iso) => { const t = Date.parse(iso); return Number.isNaN(t) ? NaN : t; };

/** Key states: active (until not_after), retired (still verifies releases issued up to retired_at), revoked (never). */
function checkKeyring(keyring) {
  if (!isObj(keyring) || !Array.isArray(keyring.keys)) fail('keyring_invalid');
  return keyring.keys;
}

function pickKey(keyring, keyId) {
  const k = checkKeyring(keyring).find((x) => isObj(x) && x.key_id === keyId);
  if (!k) fail('unknown_key');
  return k;
}

function publicKeyOf(entry) {
  const j = entry.public_jwk;
  if (!isObj(j) || j.kty !== 'EC' || j.crv !== 'P-256' || j.d !== undefined) fail('key_invalid'); // a private part must never sit in the keyring
  try { return createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: j.x, y: j.y }, format: 'jwk' }); } catch { return fail('key_invalid'); }
}

function decodePayload(env) {
  if (!B64U.test(env.payload) || env.payload.length > Math.ceil(MAX_PAYLOAD_BYTES * 4 / 3)) fail('malformed_release');
  const bytes = Buffer.from(env.payload, 'base64url');
  let p;
  try { p = JSON.parse(bytes.toString('utf8')); } catch { return fail('malformed_release'); }
  if (!isObj(p)) fail('malformed_release');
  return { bytes, p };
}

function checkPayloadShape(p) {
  if (!sameKeys(p, PAYLOAD_KEYS)) fail('malformed_release');
  if (p.schema !== RELEASE_SCHEMA) fail('unsupported_schema');
  if (typeof p.course_id !== 'string' || !SLUG.test(p.course_id)) fail('malformed_release');
  if (typeof p.course_version !== 'string' || !/^\d{1,4}\.\d{1,4}$/.test(p.course_version)) fail('malformed_release');
  if (typeof p.manifest_sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(p.manifest_sha256)) fail('malformed_release');
  if (!Number.isInteger(p.min_runtime) || p.min_runtime < 1 || p.min_runtime > 1e6) fail('malformed_release');
  if (!Number.isInteger(p.sequence) || p.sequence < 1 || p.sequence > Number.MAX_SAFE_INTEGER) fail('malformed_release');
  if (p.status !== 'current' && p.status !== 'withdrawn') fail('malformed_release');
  if (typeof p.issued_at !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(p.issued_at) || Number.isNaN(toMs(p.issued_at))) fail('malformed_release');
  if (typeof p.key_id !== 'string') fail('malformed_release');
}

/**
 * Verify a release and bind it to the manifest bytes.
 * @param {{key_id:string,payload:string,signature:string}} envelope
 * @param {Uint8Array|Buffer} manifestBytes exact bytes of manifest.json
 * @param {{keyring:{keys:object[]}, now?:number, runtime:number, lastSequence?:number, maxFutureSec?:number}} opts
 *   now: ms since the epoch. runtime: integer version of the reading app. lastSequence: highest sequence this
 *   course was installed at before (rollback guard).
 * @returns {{release:object, manifest:object}}
 */
export function verifyRelease(envelope, manifestBytes, opts) {
  const { keyring, now = Date.now(), runtime, lastSequence = 0, maxFutureSec = 300 } = opts || {};
  if (!isObj(envelope) || !sameKeys(envelope, ENVELOPE_KEYS)) fail('malformed_release');
  if (typeof envelope.key_id !== 'string' || typeof envelope.payload !== 'string' || typeof envelope.signature !== 'string') fail('malformed_release');
  if (!B64U.test(envelope.signature) || envelope.signature.length > 200) fail('malformed_release');
  if (!Number.isInteger(runtime) || runtime < 1) fail('bad_options');

  const entry = pickKey(keyring, envelope.key_id);
  if (entry.status === 'revoked') fail('key_revoked');
  if (entry.status !== 'active' && entry.status !== 'retired') fail('key_invalid');
  const pub = publicKeyOf(entry);

  const sig = Buffer.from(envelope.signature, 'base64url');
  if (sig.length !== 64) fail('bad_signature'); // ES256 in IEEE P1363 form is exactly r||s, 64 bytes
  const { bytes, p } = decodePayload(envelope);
  let ok = false;
  try { ok = verify('sha256', bytes, { key: pub, dsaEncoding: 'ieee-p1363' }, sig); } catch { ok = false; }
  if (!ok) fail('bad_signature');

  // Only after the signature holds do we trust anything in the payload.
  checkPayloadShape(p);
  if (p.key_id !== envelope.key_id) fail('key_id_mismatch'); // the signed key id must equal the one used to pick the key
  const issued = toMs(p.issued_at);
  if (issued > now + maxFutureSec * 1000) fail('issued_in_future');
  if (entry.not_before !== undefined && issued < toMs(entry.not_before)) fail('key_not_valid_at_issue');
  if (entry.status === 'active' && entry.not_after !== undefined && issued > toMs(entry.not_after)) fail('key_not_valid_at_issue');
  if (entry.status === 'retired') {
    const until = toMs(entry.retired_at);
    if (Number.isNaN(until) || issued > until) fail('key_not_valid_at_issue');
  }

  if (p.status === 'withdrawn') fail('release_withdrawn');
  if (p.sequence < lastSequence) fail('rollback_detected');
  if (p.min_runtime > runtime) fail('runtime_too_old');

  if (!(manifestBytes instanceof Uint8Array) || manifestBytes.length === 0 || manifestBytes.length > MAX_MANIFEST_BYTES) fail('manifest_invalid');
  if (sha256hex(manifestBytes) !== p.manifest_sha256) fail('manifest_hash_mismatch');
  let manifest;
  try { manifest = JSON.parse(Buffer.from(manifestBytes).toString('utf8')); } catch { return fail('manifest_invalid'); }
  if (!isObj(manifest)) fail('manifest_invalid');
  if (manifest.course_id !== p.course_id || manifest.course_version !== p.course_version) fail('manifest_release_mismatch');
  return { release: p, manifest };
}
