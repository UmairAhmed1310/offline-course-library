// Operator command for the package registry (API-05). NOT part of the HTTP server: it uses its own
// database login. It holds no private key and cannot sign. See REGISTRY.md in this folder.
//
//   node ops/registry.js publish <release.json> <manifest.json> <keyring.json>
//   node ops/registry.js grant <tenant-id> <course-id>
//   node ops/registry.js revoke <tenant-id> <course-id>
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { PackageError, verifyRelease } from '../packages/release.js';
import { checkLogin, poolConfig, runTransaction } from '../server/pg.js';
import { connectionFromEnv } from './monitor.js';

export const USAGE = `usage: registry.js publish <release.json> <manifest.json> <keyring.json>
       registry.js grant <tenant-id> <course-id>
       registry.js revoke <tenant-id> <course-id>`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const MAX_FILE = 1024 * 1024;

function parse(argv) {
  const [command, ...rest] = argv;
  if (command === 'publish' && rest.length === 3) return { command, files: rest };
  if ((command === 'grant' || command === 'revoke') && rest.length === 2 && UUID.test(rest[0]) && SLUG.test(rest[1])) {
    return { command, tenant: rest[0], course: rest[1] };
  }
  return null;
}

// The signature, the key, the dates and the manifest must all hold. A signed withdrawal is accepted
// too: verifyRelease reports it only after the signature, the fields and the key dates have passed.
export function checkRelease(envelope, manifestBytes, keyring, now) {
  try {
    return verifyRelease(envelope, manifestBytes, { keyring, now, runtime: 1_000_000 }).release;
  } catch (e) {
    if (!(e instanceof PackageError) || e.code !== 'release_withdrawn') throw e;
  }
  const release = JSON.parse(Buffer.from(envelope.payload, 'base64url').toString('utf8'));
  if (createHash('sha256').update(manifestBytes).digest('hex') !== release.manifest_sha256) throw new PackageError('manifest_hash_mismatch');
  let manifest;
  try { manifest = JSON.parse(Buffer.from(manifestBytes).toString('utf8')); } catch { throw new PackageError('manifest_invalid'); }
  if (manifest?.course_id !== release.course_id || manifest?.course_version !== release.course_version) throw new PackageError('manifest_release_mismatch');
  return release;
}

const asPublisher = (db, fn) => db.transaction(async (tx) => {
  await tx.exec('set local role app_publisher');
  return fn(async (sql, params) => (await tx.query(sql, params)).rows);
});

async function publish(envelope, manifest, keyring, { db, out, now }) {
  const r = checkRelease(envelope, manifest, keyring, now());
  const hash = `sha256:${r.manifest_sha256}`;
  const what = `${r.course_id} ${r.course_version} sequence ${r.sequence} ${r.status}`;
  return asPublisher(db, async (q) => {
    const [same] = await q('select envelope from app.releases where course_id = $1 and sequence = $2', [r.course_id, r.sequence]);
    if (same) {
      const identical = same.envelope.payload === envelope.payload; // signatures of one payload can differ
      out(identical ? `already published: ${what}` : 'refused: sequence_taken');
      return identical ? 0 : 1;
    }
    await q(`insert into app.releases (course_id, sequence, course_version, status, min_runtime, key_id, issued_at, envelope, manifest, package_hash)
             values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)`,
    [r.course_id, r.sequence, r.course_version, r.status, r.min_runtime, r.key_id, r.issued_at, JSON.stringify(envelope), manifest, hash]);
    out(`published: ${what} ${hash}`);
    return 0;
  });
}

async function entitle(job, { db, out }) {
  return asPublisher(db, async (q) => {
    if (job.command === 'grant') {
      await q(`insert into app.course_entitlements (tenant_id, course_id) values ($1, $2)
               on conflict (tenant_id, course_id) do update set revoked_at = null`, [job.tenant, job.course]);
    } else {
      const rows = await q(`update app.course_entitlements set revoked_at = coalesce(revoked_at, now())
                            where tenant_id = $1 and course_id = $2 returning course_id`, [job.tenant, job.course]);
      if (!rows.length) { out('refused: not_granted'); return 1; }
    }
    out(`${job.command === 'grant' ? 'granted' : 'revoked'}: ${job.course}`);
    return 0;
  });
}

async function readJson(path) {
  try { return JSON.parse((await readFile(path)).toString('utf8')); } catch { throw new PackageError('file_unreadable'); }
}

/** @returns {Promise<number>} 0 done, 1 refused (nothing changed), 2 it did not happen */
export async function run(argv, { db, out, now = () => Date.now() }) {
  const job = parse(argv);
  if (!job) { out(USAGE); return 2; }
  try {
    if (job.command !== 'publish') return await entitle(job, { db, out });
    for (const path of job.files) {
      const info = await stat(path).catch(() => null);
      if (!info?.isFile() || info.size > MAX_FILE) throw new PackageError('file_unreadable');
    }
    const [release, manifest, keyring] = job.files;
    return await publish(await readJson(release), await readFile(manifest), await readJson(keyring), { db, out, now });
  } catch (e) {
    if (e instanceof PackageError) { out(`refused: ${e.code}`); return 1; }
    if (e?.code === 'OL004') { out('refused: sequence_not_higher'); return 1; }
    if (e?.code === '23503') { out('refused: unknown_tenant'); return 1; }
    // Never the message: it can quote data.
    out(`failed: ${/^[0-9A-Z]{5}$/.test(e?.code ?? '') ? e.code : e?.code === 'db_unavailable' ? 'database_unavailable' : 'unknown'}`);
    return 2;
  }
}

async function main() {
  const out = (text) => process.stdout.write(text + '\n');
  if (!parse(process.argv.slice(2))) { process.stderr.write(USAGE + '\n'); return 2; }
  let pool;
  try {
    pool = new pg.Pool(poolConfig(connectionFromEnv(process.env), { max: 1 }));
    pool.on('error', () => {});
    await checkLogin(pool, 'app_publisher');
  } catch (e) {
    process.stderr.write(`cannot start: ${e.message}\n`);
    await pool?.end();
    return 2;
  }
  try {
    return await run(process.argv.slice(2), { db: { transaction: (fn) => runTransaction(pool, fn) }, out });
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();
