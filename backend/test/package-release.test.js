// API-05: signed package release verification. Throwaway keys are generated inside each run; no key is stored.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createHash, sign as rawSign } from 'node:crypto';
import { verifyRelease, PackageError } from '../packages/release.js';
import { signRelease } from '../packages/sign.js';

const NOW = Date.parse('2026-12-22T10:00:00Z');
const mk = () => generateKeyPairSync('ec', { namedCurve: 'P-256' });
const jwkOf = (pub) => { const j = pub.export({ format: 'jwk' }); return { kty: j.kty, crv: j.crv, x: j.x, y: j.y }; };
const A = mk(), B = mk();
const entry = (id, pair, extra = {}) => ({ key_id: id, public_jwk: jwkOf(pair.publicKey), status: 'active', ...extra });
const keyring = (...keys) => ({ keys });
const manifest = { package_schema: 'olib-package/2', course_id: 'intro-networking', course_version: '1.0', assets: [{ path: 'assets/a.png', sha256: 'ab'.repeat(32) }] };
const mbytes = Buffer.from(JSON.stringify(manifest));
const fields = { course_id: 'intro-networking', course_version: '1.0', sequence: 5, min_runtime: 3, issued_at: '2026-12-20T08:00:00Z' };
const good = (over = {}, key = A.privateKey, id = 'k1') => signRelease({ ...fields, ...over }, mbytes, key, id);
const opts = (over = {}) => ({ keyring: keyring(entry('k1', A)), now: NOW, runtime: 3, ...over });
const codeOf = (fn) => { try { fn(); } catch (e) { assert.ok(e instanceof PackageError, String(e)); return e.code; } return null; };
const resign = (env, mutate) => { // re-encode a payload edit WITHOUT re-signing
  const p = JSON.parse(Buffer.from(env.payload, 'base64url').toString()); mutate(p);
  return { ...env, payload: Buffer.from(JSON.stringify(p)).toString('base64url') };
};

test('1 a good release verifies and returns the release and manifest', () => {
  const r = verifyRelease(good(), mbytes, opts());
  assert.equal(r.release.sequence, 5); assert.equal(r.manifest.course_id, 'intro-networking');
});
test('2 tampered_manifest_rejected: one changed byte in the manifest', () => {
  const b = Buffer.from(mbytes); b[b.length - 3] ^= 1;
  assert.equal(codeOf(() => verifyRelease(good(), b, opts())), 'manifest_hash_mismatch');
});
test('3 a changed asset hash inside the manifest changes the manifest hash, so it is rejected', () => {
  const m2 = JSON.parse(mbytes); m2.assets[0].sha256 = 'cd'.repeat(32);
  assert.equal(codeOf(() => verifyRelease(good(), Buffer.from(JSON.stringify(m2)), opts())), 'manifest_hash_mismatch');
});
test('4 edited payload with the old signature is rejected', () => {
  assert.equal(codeOf(() => verifyRelease(resign(good(), (p) => { p.min_runtime = 1; }), mbytes, opts())), 'bad_signature');
});
test('5 signature from a different key is rejected', () => {
  assert.equal(codeOf(() => verifyRelease(good({}, B.privateKey), mbytes, opts())), 'bad_signature');
});
test('6 unknown key id is rejected', () => {
  assert.equal(codeOf(() => verifyRelease(good({}, A.privateKey, 'k9'), mbytes, opts())), 'unknown_key');
});
test('7 revoked key is rejected even for an older release', () => {
  const kr = keyring(entry('k1', A, { status: 'revoked', revoked_at: '2026-12-21T00:00:00Z' }));
  assert.equal(codeOf(() => verifyRelease(good(), mbytes, opts({ keyring: kr }))), 'key_revoked');
});
test('8 retired key still verifies releases issued before retirement, not after', () => {
  const kr = keyring(entry('k1', A, { status: 'retired', retired_at: '2026-12-21T00:00:00Z' }));
  assert.ok(verifyRelease(good(), mbytes, opts({ keyring: kr })));
  assert.equal(codeOf(() => verifyRelease(good({ issued_at: '2026-12-21T00:00:01Z' }), mbytes, opts({ keyring: kr }))), 'key_not_valid_at_issue');
});
test('9 active key with not_after and not_before limits issue time', () => {
  const kr = keyring(entry('k1', A, { not_before: '2026-12-01T00:00:00Z', not_after: '2026-12-31T00:00:00Z' }));
  assert.ok(verifyRelease(good(), mbytes, opts({ keyring: kr })));
  assert.equal(codeOf(() => verifyRelease(good({ issued_at: '2026-11-30T00:00:00Z' }), mbytes, opts({ keyring: kr }))), 'key_not_valid_at_issue');
  assert.equal(codeOf(() => verifyRelease(good({ issued_at: '2027-01-01T00:00:00Z' }), mbytes, opts({ keyring: kr, now: Date.parse('2027-02-01T00:00:00Z') }))), 'key_not_valid_at_issue');
});
test('10 withdrawn_version_not_served_as_current: a signed withdrawn release is refused', () => {
  assert.equal(codeOf(() => verifyRelease(good({ status: 'withdrawn' }), mbytes, opts())), 'release_withdrawn');
});
test('11 rollback: a lower sequence than the last installed is refused; equal is allowed', () => {
  assert.equal(codeOf(() => verifyRelease(good(), mbytes, opts({ lastSequence: 6 }))), 'rollback_detected');
  assert.ok(verifyRelease(good(), mbytes, opts({ lastSequence: 5 })));
});
test('12 a release needing a newer runtime is refused', () => {
  assert.equal(codeOf(() => verifyRelease(good({ min_runtime: 4 }), mbytes, opts())), 'runtime_too_old');
});
test('13 a release issued in the future (beyond 5 minutes) is refused', () => {
  assert.equal(codeOf(() => verifyRelease(good({ issued_at: '2026-12-22T10:06:00Z' }), mbytes, opts())), 'issued_in_future');
  assert.ok(verifyRelease(good({ issued_at: '2026-12-22T10:04:00Z' }), mbytes, opts()));
});
test('14 manifest must name the same course and version as the signed release', () => {
  const m2 = { ...manifest, course_version: '2.0' }; const b = Buffer.from(JSON.stringify(m2));
  const env = signRelease(fields, b, A.privateKey, 'k1');
  assert.equal(codeOf(() => verifyRelease(env, b, opts())), 'manifest_release_mismatch');
  const m3 = { ...manifest, course_id: 'other-course' }; const b3 = Buffer.from(JSON.stringify(m3));
  assert.equal(codeOf(() => verifyRelease(signRelease(fields, b3, A.privateKey, 'k1'), b3, opts())), 'manifest_release_mismatch');
});
test('15 signed key_id must equal the envelope key_id', () => {
  const kr = keyring(entry('k1', A), entry('k2', A));
  const env = signRelease(fields, mbytes, A.privateKey, 'k1'); // payload says k1
  assert.equal(codeOf(() => verifyRelease({ ...env, key_id: 'k2' }, mbytes, opts({ keyring: kr }))), 'key_id_mismatch');
});
test('16 extra or missing envelope and payload fields are refused', () => {
  const env = good();
  assert.equal(codeOf(() => verifyRelease({ ...env, alg: 'none' }, mbytes, opts())), 'malformed_release');
  const { signature, ...noSig } = env;
  assert.equal(codeOf(() => verifyRelease(noSig, mbytes, opts())), 'malformed_release');
  const p = { ...JSON.parse(Buffer.from(env.payload, 'base64url')), extra: 1 };
  const bytes = Buffer.from(JSON.stringify(p));
  // properly signed but with an extra field: shape check after signature
  const sig = rawSign('sha256', bytes, { key: A.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  assert.equal(codeOf(() => verifyRelease({ key_id: 'k1', payload: bytes.toString('base64url'), signature: sig }, mbytes, opts())), 'malformed_release');
});
test('17 signature of the wrong length or encoding is refused', () => {
  const env = good();
  assert.equal(codeOf(() => verifyRelease({ ...env, signature: 'AAAA' }, mbytes, opts())), 'bad_signature');
  assert.equal(codeOf(() => verifyRelease({ ...env, signature: env.signature + '=' }, mbytes, opts())), 'malformed_release');
  assert.equal(codeOf(() => verifyRelease({ ...env, payload: '***' }, mbytes, opts())), 'malformed_release');
});
test('18 a keyring entry that contains a private part is refused', () => {
  const j = { ...jwkOf(A.publicKey), d: A.privateKey.export({ format: 'jwk' }).d };
  const kr = keyring({ key_id: 'k1', public_jwk: j, status: 'active' });
  assert.equal(codeOf(() => verifyRelease(good(), mbytes, opts({ keyring: kr }))), 'key_invalid');
});
test('19 a keyring entry with a wrong curve, bad status or garbage key is refused', () => {
  const rsaLike = keyring({ key_id: 'k1', public_jwk: { kty: 'RSA', n: 'x', e: 'AQAB' }, status: 'active' });
  assert.equal(codeOf(() => verifyRelease(good(), mbytes, opts({ keyring: rsaLike }))), 'key_invalid');
  assert.equal(codeOf(() => verifyRelease(good(), mbytes, opts({ keyring: keyring(entry('k1', A, { status: 'trusted' })) }))), 'key_invalid');
  const junk = keyring({ key_id: 'k1', public_jwk: { kty: 'EC', crv: 'P-256', x: 'AA', y: 'AA' }, status: 'active' });
  assert.equal(codeOf(() => verifyRelease(good(), mbytes, opts({ keyring: junk }))), 'key_invalid');
  assert.equal(codeOf(() => verifyRelease(good(), mbytes, opts({ keyring: {} }))), 'keyring_invalid');
});
test('20 the error message is the code only, never release content', () => {
  try { verifyRelease(good(), Buffer.from('{}'), opts()); assert.fail('x'); } catch (e) { assert.equal(e.message, e.code); assert.ok(!e.message.includes('intro')); }
});
test('21 a manifest that is empty, too big, or not an object is refused', () => {
  const b0 = Buffer.alloc(0);
  assert.equal(codeOf(() => verifyRelease(signRelease(fields, b0, A.privateKey, 'k1'), b0, opts())), 'manifest_invalid');
  const arr = Buffer.from('[]');
  assert.equal(codeOf(() => verifyRelease(signRelease(fields, arr, A.privateKey, 'k1'), arr, opts())), 'manifest_invalid');
  const big = Buffer.alloc(1024 * 1024 + 1, 32);
  assert.equal(codeOf(() => verifyRelease(signRelease(fields, big, A.privateKey, 'k1'), big, opts())), 'manifest_invalid');
});
test('22 runtime option must be a positive integer', () => {
  assert.equal(codeOf(() => verifyRelease(good(), mbytes, opts({ runtime: undefined }))), 'bad_options');
});
test('23 no private key or secret text lives in the package code', async () => {
  const { readFileSync } = await import('node:fs');
  for (const f of ['release.js', 'sign.js']) {
    const src = readFileSync(new URL(`../packages/${f}`, import.meta.url), 'utf8');
    assert.ok(!/BEGIN (EC |RSA )?PRIVATE KEY/.test(src)); assert.ok(!/process\.env|readFileSync|process\.argv/.test(src));
  }
  assert.ok(createHash); // keep import used
});
