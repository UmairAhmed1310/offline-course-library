// Operator command for learner erasure and the retention purge (API-11). NOT part of the HTTP server:
// it uses its own database login, which can delete learners' data. See README.md in this folder.
//
//   node ops/retention.js erase --tenant <uuid> --member <uuid> [--confirm]
//   node ops/retention.js erase --file <list> [--confirm]      one "<tenant> <member>" per line
//   node ops/retention.js purge [--confirm]
//
// Without --confirm each action is run and then rolled back, so the figures shown are the real ones and
// nothing changes. Output is one JSON object per line: ids, counts and codes only.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { checkLogin, poolConfig, runTransaction } from '../server/pg.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BATCH = 10000;
const MAX_BATCHES = 1000; // a stop, not a target: run again if it is reached
export const USAGE = 'usage: retention.js erase (--tenant <uuid> --member <uuid> | --file <list>) [--confirm]\n       retention.js purge [--confirm]';

class Usage extends Error {}
const PREVIEW = Symbol('preview');

function parse(argv, readFile) {
  const [command, ...rest] = argv;
  const options = {};
  let confirm = false;
  for (let i = 0; i < rest.length; i += 1) {
    if (rest[i] === '--confirm') { confirm = true; continue; }
    const name = { '--tenant': 'tenant', '--member': 'member', '--file': 'file' }[rest[i]];
    if (!name || Object.hasOwn(options, name) || rest[i + 1] === undefined) throw new Usage(`not understood: ${rest[i]}`);
    options[name] = rest[i += 1];
  }
  const given = Object.keys(options).sort().join(',');
  if (command === 'purge' && given === '') return { command, confirm };
  if (command !== 'erase' || (given !== 'file' && given !== 'member,tenant')) throw new Usage('not understood');
  // The whole list is checked before anything is run.
  const lines = given === 'file'
    ? readFile(options.file).split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => l.split(/\s+/))
    : [[options.tenant, options.member]];
  const people = lines.map((parts, i) => {
    const [tenant, member] = parts.map((p) => p.toLowerCase());
    if (parts.length !== 2 || !UUID.test(tenant) || !UUID.test(member)) throw new Usage(`entry ${i + 1} is not "<tenant id> <member id>"`);
    return { tenant, member };
  });
  if (people.length === 0) throw new Usage('the list is empty');
  return { command, confirm, people };
}

// One action in one transaction as app_retention. A preview is rolled back.
async function act(db, confirm, sql, params) {
  let result;
  try {
    await db.transaction(async (tx) => {
      await tx.exec('set local role app_retention');
      result = (await tx.query(sql, params)).rows[0].r;
      if (!confirm) throw PREVIEW;
    });
  } catch (e) {
    if (e !== PREVIEW) throw e;
  }
  return result;
}

function reason(e) {
  if (e?.code === 'P0002') return 'not_found';
  if (e?.code === 'OL003' || e?.code === '23514') return 'refused_last_owner';
  if (['40001', '40P01', '55P03', '57014'].includes(e?.code)) return 'busy_run_again';
  // A lost connection during COMMIT leaves it unknown; running again is safe.
  if (e?.code === 'db_unavailable') return 'database_unavailable_run_again';
  return `failed_${/^[0-9A-Z]{5}$/.test(e?.code ?? '') ? e.code : 'unknown'}`; // never the message: it can quote data
}

/** @returns {Promise<number>} exit code: 0 done, 1 something was not done, 2 the command was not understood */
export async function run(argv, { db, out, readFile = (p) => readFileSync(p, 'utf8') }) {
  let job;
  try { job = parse(argv, readFile); } catch (e) {
    out({ error: e instanceof Usage ? e.message : 'cannot_read_the_list' });
    return 2;
  }
  const mode = job.confirm ? 'done' : 'preview_nothing_changed';
  if (job.command === 'purge') {
    let deleted = 0;
    let more = false;
    try {
      // Each batch commits by itself. A preview runs one batch only: the next would count the same rows.
      for (let i = 0; i < (job.confirm ? MAX_BATCHES : 1); i += 1) {
        const r = await act(db, job.confirm, 'select app.purge_expired_events(now(), $1) as r', [BATCH]);
        deleted += r.deleted;
        more = r.more;
        for (const t of r.tenants) out({ mode, tenant: t.tenant_id, events_deleted: t.deleted });
        if (!more) break;
      }
    } catch (e) {
      out({ mode, error: reason(e), events_deleted_before_the_error: deleted });
      return 1;
    }
    out({ mode, total_events_deleted: deleted, more_left: more });
    return job.confirm && more ? 1 : 0;
  }
  let failed = 0;
  const erase = 'select app.erase_member($1, $2) as r';
  const report = ({ tenant, member }, result, e) => {
    if (e) failed += 1;
    out({ mode, tenant, member, ...(e ? { error: reason(e) } : result) });
  };
  if (job.confirm) {
    // One transaction each, so that one refusal does not undo the others.
    for (const who of job.people) {
      try { report(who, await act(db, true, erase, [who.tenant, who.member])); } catch (e) { report(who, null, e); }
    }
  } else {
    // The whole list in ONE transaction that is rolled back, so that each entry sees the ones before
    // it, as it will when confirmed (one person in two organisations, or all the owners of one).
    try {
      await db.transaction(async (tx) => {
        await tx.exec('set local role app_retention');
        for (const who of job.people) {
          await tx.exec('savepoint entry');
          try {
            report(who, (await tx.query(erase, [who.tenant, who.member])).rows[0].r);
          } catch (e) {
            await tx.exec('rollback to savepoint entry'); // if the connection is gone, this throws
            report(who, null, e);
          }
        }
        throw PREVIEW;
      });
    } catch (e) {
      if (e !== PREVIEW) {
        out({ mode, error: reason(e) });
        return 1;
      }
    }
  }
  return failed ? 1 : 0;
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
  const out = (line) => process.stdout.write(JSON.stringify(line) + '\n');
  if (process.argv.length < 3) { process.stderr.write(USAGE + '\n'); return 2; }
  let pool;
  try {
    pool = new pg.Pool(poolConfig(connectionFromEnv(process.env), { max: 1, statementTimeoutMs: 300_000 }));
    pool.on('error', () => {});
    await checkLogin(pool, 'app_retention');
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
