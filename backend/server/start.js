// Starts the API server from environment variables: `node server/start.js` in backend/.
// Settings are checked against config/env.registry.json first. Nothing secret is printed: only
// variable names, problem codes and short reasons. It listens in plain HTTP, on this machine only
// unless told otherwise: put TLS in front of it.
import { readFileSync } from 'node:fs';
import { readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadRegistry, validateEnv } from '../../tools/envcheck.mjs';
import { createKeySetVerifier } from '../auth/jwks.js';
import { createApiServer } from './app.js';
import { openDatabase } from './pg.js';

// Needed to run the API in every environment, whatever the registry's "planned" status says.
export const REQUIRED = ['OLIB_AUTH_ISSUER_URL', 'OLIB_AUTH_JWKS_URL', 'OLIB_AUTH_AUDIENCE', 'OLIB_SECRET_DB_IDENTITY_URL', 'OLIB_SECRET_DB_REQUEST_URL', 'OLIB_SECRET_DB_LIMITER_URL', 'OLIB_SECRET_ADDRESS_KEY'];
const DATABASES = { identity: 'OLIB_SECRET_DB_IDENTITY_URL', request: 'OLIB_SECRET_DB_REQUEST_URL', limiter: 'OLIB_SECRET_DB_LIMITER_URL' };

export class StartError extends Error {
  constructor(problems) { super('cannot_start'); this.name = 'StartError'; this.problems = problems; } // names and codes, never values
}

// A database URL as pg.js wants it. Any sslmode that asks for TLS gets the full certificate check.
export function connectionFrom(raw, name, ca) {
  const url = new URL(raw);
  const extra = [...url.searchParams.keys()].filter((k) => k !== 'sslmode');
  const mode = url.searchParams.get('sslmode');
  if (extra.length || url.hash || ![null, 'disable', 'require', 'verify-ca', 'verify-full'].includes(mode)) throw new StartError([`${name}: only sslmode (disable, require, verify-ca or verify-full) may follow the database name`]);
  const tls = mode !== null && mode !== 'disable';
  return {
    host: url.hostname.replace(/^\[|\]$/g, ''),
    ...(url.port && { port: Number(url.port) }),
    database: decodeURIComponent(url.pathname.slice(1)),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    ...(tls && { ssl: ca ? { ca } : true }),
  };
}

export function readSettings(env, { registry = loadRegistry(), readFile = (p) => readFileSync(p, 'utf8') } = {}) {
  const own = Object.fromEntries(Object.entries(env).filter(([k]) => k.startsWith('OLIB_')));
  const checked = validateEnv(own, registry, { consumer: 'api' });
  const problems = checked.errors.map((e) => `${e.name || 'environment'}: ${e.code}`);
  for (const name of REQUIRED) if (!own[name]) problems.push(`${name}: missing`);
  // It may be the database owner's connection: a server process must not even hold it.
  if (own.OLIB_SECRET_DATABASE_URL) problems.push('OLIB_SECRET_DATABASE_URL: not_for_the_server');
  if (problems.length) throw new StartError(problems);
  const v = checked.values;
  let ca;
  if (v.OLIB_API_DB_CA_FILE) {
    try { ca = readFile(v.OLIB_API_DB_CA_FILE); } catch { throw new StartError(['OLIB_API_DB_CA_FILE: cannot read the file']); }
  }
  const connections = Object.fromEntries(Object.entries(DATABASES).map(([k, name]) => [k, connectionFrom(v[name].reveal(), name, ca)]));
  return {
    connections,
    // The issuer must match the token's "iss" exactly, so it is used as written, not normalised.
    issuer: own.OLIB_AUTH_ISSUER_URL,
    jwksUrl: own.OLIB_AUTH_JWKS_URL, // checked above; used as written, a trailing slash can matter
    audience: v.OLIB_AUTH_AUDIENCE,
    allowedOrigins: v.OLIB_API_ALLOWED_ORIGINS ?? [],
    addressSecret: v.OLIB_SECRET_ADDRESS_KEY.reveal(),
    host: v.OLIB_API_HOST,
    port: v.OLIB_API_PORT,
    local: checked.environment === 'local' || checked.environment === 'test',
  };
}

// Export files that a crash left behind. Only old ones: a running export is cut off after minutes.
export async function clearOldExports(dir = tmpdir(), olderThanMs = 3_600_000) {
  let removed = 0;
  for (const name of await readdir(dir)) {
    if (!name.startsWith('olib-export-')) continue;
    try {
      const path = join(dir, name);
      if (Date.now() - (await stat(path)).mtimeMs < olderThanMs) continue;
      await rm(path, { recursive: true, force: true });
      removed += 1;
    } catch { /* someone else's, or already gone */ }
  }
  return removed;
}

/**
 * Checks the settings, downloads the key set, opens the database and listens. Refuses to start if
 * any of these fails. `port` overrides the setting (tests use 0).
 * @returns {Promise<{server, close:()=>Promise<void>}>}
 */
export async function start({ env, registry, readFile, connect = openDatabase, fetch, log = () => {}, port, graceMs = 10_000 }) {
  const s = readSettings(env, { registry, readFile });
  const keys = createKeySetVerifier({ jwksUrl: s.jwksUrl, issuer: s.issuer, audience: s.audience, allowLocalHttp: s.local, log, ...(fetch && { fetch }) });
  try { await keys.load(); } catch { throw new StartError(['OLIB_AUTH_JWKS_URL: no usable key set could be downloaded']); }
  const db = await connect(s.connections, { log });
  let server;
  try {
    server = createApiServer({ db, verify: keys.verify, allowedIssuers: [s.issuer], allowedOrigins: s.allowedOrigins, addressSecret: s.addressSecret, log });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port ?? s.port, s.host, () => { server.removeListener('error', reject); resolve(); });
    });
  } catch (e) {
    await db.close();
    throw e;
  }
  log({ event: 'listening', port: server.address().port });
  let closing;
  // Running requests get a moment to finish; then they are cut off.
  const close = () => (closing ??= (async () => {
    const cut = setTimeout(() => server.closeAllConnections(), graceMs);
    await new Promise((resolve) => server.close(resolve));
    clearTimeout(cut);
    await server.settle(graceMs); // a cut-off export still has to delete its file
    // A connection still busy with a cut-off request must not keep the process alive for ever.
    let timer;
    await Promise.race([db.close(), new Promise((resolve) => { timer = setTimeout(resolve, graceMs); })]);
    clearTimeout(timer);
  })());
  return { server, close };
}

async function main() {
  const log = (entry) => process.stdout.write(JSON.stringify({ time: new Date().toISOString(), ...entry }) + '\n');
  try {
    await clearOldExports();
    const app = await start({ env: process.env, log });
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.close().then(() => process.exit(0), () => process.exit(1)));
  } catch (e) {
    // Error messages from the database or the system can quote addresses and names: codes only.
    const known = ['bad_config', 'tls_required', 'unsafe_database_login', 'login_missing_role'];
    log({ event: 'start_failed', ...(e instanceof StartError ? { problems: e.problems } : { code: known.includes(e?.message) ? e.message : e?.code ?? 'unknown' }) });
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
