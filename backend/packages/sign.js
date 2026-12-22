// Builds a signed release envelope. For the signing-key owner's offline tool and for tests with THROWAWAY keys.
// The private key is passed in by the caller. This file never reads a key from the environment, a file or argv,
// and nothing in the repository or any chat may ever hold a production private key (ADR-0004).
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { RELEASE_SCHEMA } from './release.js';

/** @param {{course_id:string,course_version:string,sequence:number,min_runtime:number,status?:string,issued_at:string}} fields */
export function signRelease(fields, manifestBytes, privateKey, keyId) {
  const payload = {
    course_id: fields.course_id, course_version: fields.course_version, issued_at: fields.issued_at, key_id: keyId,
    manifest_sha256: createHash('sha256').update(manifestBytes).digest('hex'), min_runtime: fields.min_runtime,
    schema: RELEASE_SCHEMA, sequence: fields.sequence, status: fields.status || 'current',
  };
  const bytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const key = typeof privateKey === 'string' || Buffer.isBuffer(privateKey) ? createPrivateKey(privateKey) : privateKey;
  const signature = sign('sha256', bytes, { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return { key_id: keyId, payload: bytes.toString('base64url'), signature };
}
