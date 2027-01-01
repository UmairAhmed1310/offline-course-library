// Puts synthetic releases in the registry for tests that assign courses. Database owner only; the real
// way in is ops/registry.js, which checks the signature.
import { createHash } from 'node:crypto';

export const MANIFEST = Buffer.from('{}');
export const HASH = `sha256:${createHash('sha256').update(MANIFEST).digest('hex')}`;

export async function publish(query, course, { version = '1.0', sequence = 1, status = 'current' } = {}) {
  await query(`insert into app.releases (course_id, sequence, course_version, status, min_runtime, key_id, issued_at, envelope, manifest, package_hash)
    values ($1, $2, $3, $4, 1, 'test', '2026-01-02T03:04:05Z', '{}', $5, $6)`, [course, sequence, version, status, MANIFEST, HASH]);
}

export async function grant(query, tenantId, course) {
  await query('insert into app.course_entitlements (tenant_id, course_id) values ($1, $2)', [tenantId, course]);
}
