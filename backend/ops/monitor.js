// Operator command for usage figures, alerts and job records (API-10). NOT part of the HTTP server:
// it uses its own database login. See MONITOR.md in this folder.
//
//   node ops/monitor.js check [--db-limit-mb <number>]
//   node ops/monitor.js record <backup|restore_drill|retention_purge> <ok|failed>
//
// `check` prints figures and alerts; nothing is sent anywhere. Run it from a scheduler and act on the exit code.
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { evaluateAlerts, formatReport } from '../limits/alerts.js';
import { checkLogin, poolConfig, runTransaction } from '../server/pg.js';

const JOBS = ['backup', 'restore_drill', 'retention_purge'];
export const USAGE = `usage: monitor.js check [--db-limit-mb <number>]\n       monitor.js record <${JOBS.join('|')}> <ok|failed>`;

function parse(argv) {
  const [command, ...rest] = argv;
  if (command === 'record' && rest.length === 2 && JOBS.includes(rest[0]) && ['ok', 'failed'].includes(rest[1])) {
    return { command, job: rest[0], ok: rest[1] === 'ok' };
  }
  if (command === 'check' && rest.length === 0) return { command, thresholds: {} };
  if (command === 'check' && rest.length === 2 && rest[0] === '--db-limit-mb' && /^[1-9]\d{0,8}$/.test(rest[1])) {
    return { command, thresholds: { dbLimitBytes: Number(rest[1]) * 1024 * 1024 } };
  }
  return null;
}

const asMonitor = (db, sql, params) => db.transaction(async (tx) => {
  await tx.exec('set local role app_monitor');
  return (await tx.query(sql, params)).rows;
});

/** @returns {Promise<number>} 0 no alerts or recorded, 1 there are alerts, 2 the check or record did not happen */
export async function run(argv, { db, out, now = () => Date.now() }) {
  const job = parse(argv);
  if (!job) { out(USAGE); return 2; }
  try {
    if (job.command === 'record') {
      await asMonitor(db, 'insert into app.job_runs (job, ok) values ($1, $2)', [job.job, job.ok]);
      out(`recorded: ${job.job} ${job.ok ? 'ok' : 'failed'}`);
      return 0;
    }
    const [{ r: snapshot }] = await asMonitor(db, 'select app.usage_snapshot() as r');
    const alerts = evaluateAlerts(snapshot, job.thresholds, now());
    out(formatReport(snapshot, alerts));
    return alerts.length ? 1 : 0;
  } catch (e) {
    // Never the message: it can quote data.
    out(`failed: ${/^[0-9A-Z]{5}$/.test(e?.code ?? '') ? e.code : e?.code === 'db_unavailable' ? 'database_unavailable' : 'unknown'}`);
    return 2;
  }
}

// The connection comes from the usual Postgres variables, so no password is ever on the command line.
export function connectionFromEnv(env) {
  const local = !env.PGHOST || env.PGHOST.startsWith('/') || ['localhost', '127.0.0.1', '::1'].includes(env.PGHOST);
  if (!env.PGHOST || !env.PGDATABASE || !env.PGUSER) throw new Error('set PGHOST, PGDATABASE and PGUSER (password in PGPASSWORD or the .pgpass file)');
  return {
    host: env.PGHOST,
    database: env.PGDATABASE,
    user: env.PGUSER,
    ...(env.PGPORT && { port: Number(env.PGPORT) }),
    ...(env.PGPASSWORD && { password: env.PGPASSWORD }),
    ...(!local && { ssl: true }), // poolConfig turns the full certificate check on
  };
}

async function main() {
  const out = (text) => process.stdout.write(text + '\n');
  if (!parse(process.argv.slice(2))) { process.stderr.write(USAGE + '\n'); return 2; }
  let pool;
  try {
    pool = new pg.Pool(poolConfig(connectionFromEnv(process.env), { max: 1 }));
    pool.on('error', () => {});
    await checkLogin(pool, 'app_monitor');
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
