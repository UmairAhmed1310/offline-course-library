// PostgreSQL adapter for app.js. Gives each of identity, request and limiter its own login and its own
// pool with a transaction(fn) method. Roles are switched by the callers (`set local role`), so nothing about a
// request survives on a pooled connection.
import pg from 'pg';

// NOT measured.
export const PG_DEFAULTS = { max: 10, connectionTimeoutMillis: 5000, statementTimeoutMs: 15_000, lockTimeoutMs: 5000, idleInTransactionMs: 60_000, networkGraceMs: 5000 };
const FIELDS = ['host', 'port', 'database', 'user', 'password', 'ssl'];
const plain = (v) => v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;

const ROLE = { identity: 'app_identity', request: 'app_request', limiter: 'app_limiter' };
const unavailable = (cause) => Object.assign(new Error('database_unavailable', { cause }), { code: 'db_unavailable' });
const isLocal = (host) => typeof host === 'string' && (host.startsWith('/') || ['localhost', '127.0.0.1', '::1'].includes(host));

export function poolConfig(connection, options = {}) {
  const o = { ...PG_DEFAULTS, ...options };
  // Only these fields: a connection string or an extra setting could switch checks off unnoticed.
  if (!connection?.host || !connection.user || !connection.database || Object.keys(connection).some((k) => !FIELDS.includes(k))) throw new Error('bad_config');
  let { ssl } = connection;
  // pg reads a string as a mode ('no-verify' turns checks off, others crash it).
  if (ssl !== undefined && typeof ssl !== 'boolean' && !plain(ssl)) throw new Error('bad_config');
  if (!isLocal(connection.host)) {
    if (!ssl || ssl.checkServerIdentity || ssl.rejectUnauthorized === false) throw new Error('tls_required');
    // Said out loud, so that NODE_TLS_REJECT_UNAUTHORIZED=0 does not switch the check off.
    ssl = { ...(ssl === true ? {} : ssl), rejectUnauthorized: true };
  }
  return {
    ...connection,
    ssl,
    keepAlive: true,
    // The server's own timeouts cannot help when the network has stopped carrying its answers.
    query_timeout: o.statementTimeoutMs + o.networkGraceMs,
    max: o.max,
    connectionTimeoutMillis: o.connectionTimeoutMillis,
    statement_timeout: o.statementTimeoutMs,
    lock_timeout: o.lockTimeoutMs,
    idle_in_transaction_session_timeout: o.idleInTransactionMs,
  };
}

// Resolves only after the server has confirmed COMMIT.
export async function runTransaction(pool, fn) {
  let client;
  try { client = await pool.connect(); } catch (e) { throw unavailable(e); }
  // Without a listener, a connection that drops while in use would stop the process.
  let lost = false;
  const onError = () => { lost = true; };
  client.on('error', onError);
  let broken = false;
  try {
    await client.query('begin');
    const result = await fn({
      exec: (sql) => client.query(sql),
      query: (sql, params) => client.query(sql, params),
    });
    // After a failed statement the server answers COMMIT with ROLLBACK and raises no error.
    if ((await client.query('commit')).command !== 'COMMIT') throw new Error('not_committed');
    return result;
  } catch (e) {
    // No answer in time: the connection cannot be used again, and a COMMIT may or may not have happened.
    if (e?.message === 'Query read timeout') broken = true;
    else try { await client.query('rollback'); } catch { broken = true; }
    // 57P01..57P03: the server is stopping or starting. Class 08: the connection failed.
    if (lost || broken || /^(08|57P)/.test(e?.code ?? '')) { broken = true; throw unavailable(e); }
    throw e;
  } finally {
    client.removeListener('error', onError);
    client.release(broken);
  }
}

// An allow-list: a login may be a member of its ONE server role and nothing else, and may own or have
// been granted nothing in this database. So no login can act as two roles.
export async function checkLogin(pool, role) {
  const sql = `select r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolreplication as powerful,
      session_user <> current_user as switched,
      exists (select 1 from pg_roles o where o.rolname <> current_user and o.rolname <> $1
              and pg_has_role(current_user, o.oid, 'member')) as other_roles,
      exists (select 1 from pg_auth_members m where m.member = r.oid and m.admin_option) as can_grant,
      exists (select 1 from pg_shdepend d join pg_database b on b.oid = d.dbid and b.datname = current_database()
              where d.refclassid = 'pg_authid'::regclass and d.refobjid = r.oid) as own_objects,
      has_schema_privilege('app', 'usage') as inherits,
      has_database_privilege(current_database(), 'create') as creates
    from pg_roles r where r.rolname = current_user`;
  const r = (await pool.query(sql, [role])).rows[0];
  if (r.powerful || r.switched || r.other_roles || r.can_grant || r.own_objects || r.inherits || r.creates) throw new Error('unsafe_database_login');
  // Try the switch itself: membership alone does not always allow it.
  try {
    await runTransaction(pool, (tx) => tx.exec(`set local role ${role}`));
  } catch (e) {
    if (e.code === '42501') throw new Error('login_missing_role');
    throw e;
  }
}

/**
 * @param {{identity:object, request:object, limiter:object}} connections  one per role, each with host,
 *        port, database, user, password, ssl. Passwords come from the secret store at run time.
 * @param {object} [options]   PG_DEFAULTS overrides, and log(entry)
 * @returns {Promise<{identity, request, limiter, close}>}  rejects if the login is unsafe
 */
export async function openDatabase(connections, { log = () => {}, ...options } = {}) {
  const names = Object.keys(ROLE);
  if (!connections || Object.keys(connections).length !== names.length || !names.every((n) => Object.hasOwn(connections, n))) throw new Error('bad_config');
  // All three are checked before anything is opened.
  const configs = Object.fromEntries(names.map((n) => [n, poolConfig(connections[n], options)]));
  const pools = [];
  const db = { close: () => Promise.all(pools.splice(0).map((p) => p.end())) };
  try {
    for (const [name, role] of Object.entries(ROLE)) {
      const pool = new pg.Pool(configs[name]);
      pool.on('error', (e) => log({ event: 'database_connection_lost', code: e?.code }));
      pools.push(pool);
      await checkLogin(pool, role);
      db[name] = { transaction: (fn) => runTransaction(pool, fn) };
    }
  } catch (e) {
    await db.close();
    throw e;
  }
  return db;
}
