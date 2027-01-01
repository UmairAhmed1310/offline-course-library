// HTTP layer for event sync (API-07) and tenant export (API-11). node:http only, no dependency.
// Every decision about who may do what stays in the database: this file verifies the token, applies
// the limits, and calls app.begin_request with the user id FROM THE TOKEN. The tenant in the path
// is a request, not proof. Nothing here starts listening; see server/README.md.
import { createReadStream } from 'node:fs';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createHmac } from 'node:crypto';
import { authenticate, checkClaims } from '../auth/identity.js';
import { AuthError } from '../auth/jwt.js';
import { addressKey, checkLimits, dbTake, tooManyRequests } from '../limits/limits.js';
import { codeHash, newCode } from './invite-code.js';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export const MAX_BODY_BYTES = 1048576;
// Export bounds. NOT measured.
export const EXPORT_DEFAULTS = { maxBytes: 200 * 1048576, deadlineMs: 300_000, maxRunning: 2, chunkRows: 500 };

const ROUTES = [
  { name: 'events', method: 'POST', path: new RegExp(`^/v1/tenants/(${UUID})/events/batches$`), memberLimit: 'member_sync' },
  { name: 'export', method: 'GET', path: new RegExp(`^/v1/tenants/(${UUID})/export$`), memberLimit: 'member_request' },
  { name: 'invite', method: 'POST', path: new RegExp(`^/v1/tenants/(${UUID})/invitations$`), memberLimit: 'member_request' },
  { name: 'invitations', method: 'GET', path: new RegExp(`^/v1/tenants/(${UUID})/invitations$`), memberLimit: 'member_request' },
  { name: 'revoke', method: 'POST', path: new RegExp(`^/v1/tenants/(${UUID})/invitations/(${UUID})/revoke$`), memberLimit: 'member_request' },
  { name: 'members', method: 'GET', path: new RegExp(`^/v1/tenants/(${UUID})/members$`), memberLimit: 'member_request' },
  { name: 'member', method: 'POST', path: new RegExp(`^/v1/tenants/(${UUID})/members/(${UUID})$`), memberLimit: 'member_request' },
  { name: 'groups', method: 'GET', path: new RegExp(`^/v1/tenants/(${UUID})/groups$`), memberLimit: 'member_request' },
  { name: 'newGroup', method: 'POST', path: new RegExp(`^/v1/tenants/(${UUID})/groups$`), memberLimit: 'member_request' },
  { name: 'group', method: 'POST', path: new RegExp(`^/v1/tenants/(${UUID})/groups/(${UUID})$`), memberLimit: 'member_request' },
  { name: 'join', method: 'POST', path: new RegExp(`^/v1/tenants/(${UUID})/groups/(${UUID})/members$`), memberLimit: 'member_request' },
  { name: 'leave', method: 'POST', path: new RegExp(`^/v1/tenants/(${UUID})/groups/(${UUID})/members/(${UUID})/remove$`), memberLimit: 'member_request' },
  { name: 'assignments', method: 'GET', path: new RegExp(`^/v1/tenants/(${UUID})/assignments$`), memberLimit: 'member_request' },
  { name: 'assign', method: 'POST', path: new RegExp(`^/v1/tenants/(${UUID})/assignments$`), memberLimit: 'member_request' },
  { name: 'assignment', method: 'POST', path: new RegExp(`^/v1/tenants/(${UUID})/assignments/(${UUID})$`), memberLimit: 'member_request' },
  { name: 'myAssignments', method: 'GET', path: new RegExp(`^/v1/tenants/(${UUID})/me/assignments$`), memberLimit: 'member_request' },
  { name: 'completion', method: 'GET', path: new RegExp(`^/v1/tenants/(${UUID})/reports/completion$`), memberLimit: 'member_request' },
  { name: 'moduleProgress', method: 'GET', path: new RegExp(`^/v1/tenants/(${UUID})/reports/assignments/(${UUID})/modules$`), memberLimit: 'member_request' },
  { name: 'assessment', method: 'GET', path: new RegExp(`^/v1/tenants/(${UUID})/reports/assignments/(${UUID})/assessment$`), memberLimit: 'member_request' },
  { name: 'syncHealth', method: 'GET', path: new RegExp(`^/v1/tenants/(${UUID})/reports/sync-health$`), memberLimit: 'member_request' },
  { name: 'audit', method: 'GET', path: new RegExp(`^/v1/tenants/(${UUID})/audit$`), memberLimit: 'member_request' },
  { name: 'releases', method: 'GET', path: new RegExp(`^/v1/tenants/(${UUID})/releases$`), memberLimit: 'member_request' },
  { name: 'release', method: 'GET', path: new RegExp(`^/v1/tenants/(${UUID})/releases/([a-z0-9][a-z0-9-]{0,62})/([1-9][0-9]{0,14})$`), memberLimit: 'member_request' },
  // No tenant in the path: the caller is not a member of one yet.
  { name: 'redeem', method: 'POST', path: /^\/v1\/invitations\/redeem$/ },
];

// A refusal with a status and a short code. The code is all the client is told.
class Refusal extends Error {
  constructor(status, code, headers = {}) { super(code); this.status = status; this.code = code; this.headers = headers; }
}

// Database error codes raised on purpose by the SQL functions, and bad input values.
function fromDatabase(e) {
  if (e?.code === '42501') return new Refusal(403, 'forbidden');
  if (e?.code === 'OL001' || e?.constraint === 'memberships_tenant_id_user_id_key') return new Refusal(409, 'already_member');
  if (e?.code === 'OL003') return new Refusal(409, 'last_owner');
  if (e?.constraint === 'groups_tenant_id_kind_name_key') return new Refusal(409, 'name_taken');
  if (e?.constraint === 'assignments_group_uidx' || e?.constraint === 'assignments_member_uidx') return new Refusal(409, 'already_assigned');
  if (e?.code === '23514') return new Refusal(400, 'bad_request'); // a value the table does not allow
  if (e?.code === 'OL005') return new Refusal(409, 'release_not_available');
  if (e?.code === 'OL002') return new Refusal(409, 'too_many');
  if (e?.code === '54000') return new Refusal(413, 'too_large');
  if (typeof e?.code === 'string' && e.code.startsWith('22')) return new Refusal(400, 'bad_request');
  // Serialisation failure, deadlock, timeout or lost database: the client may try again.
  if (['40001', '40P01', '55P03', '57014', 'db_unavailable'].includes(e?.code)) return new Refusal(503, 'unavailable', { 'Retry-After': '5' });
  // The provider's keys cannot be had: not the caller's fault, and not a failed sign-in.
  if (e?.code === 'keys_unavailable') return new Refusal(503, 'unavailable', { 'Retry-After': '30' });
  return null;
}

// The database cannot hold a NUL or an unpaired surrogate. One such event must not fail the batch.
function storable(value) {
  if (typeof value === 'string') return value.isWellFormed() && !value.includes('\u0000');
  if (!value || typeof value !== 'object') return true;
  return Object.entries(value).every(([k, v]) => storable(k) && storable(v));
}

// An assigned release, in the formats of the signed statement (ADR-0004). The number is read as a
// float so that every driver returns a number; the table keeps it within the exact range.
const ASSIGNMENT = 'id, course_id, course_version, release_sequence::float8 as release_sequence, package_hash, group_id, membership_id, due_at, status, created_at';
const RELEASE = { course_id: /^[a-z0-9][a-z0-9-]{0,62}$/, course_version: /^[0-9]{1,4}\.[0-9]{1,4}$/, package_hash: /^sha256:[0-9a-f]{64}$/ };
// A time with its zone, in the years 2000 to 2999 so that it comes back in the same form. The
// database refuses dates that do not exist.
const isTime = (v) => typeof v === 'string' && /^2\d{3}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})$/.test(v);

const BASE_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...BASE_HEADERS, 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

// A JSON body of at most `max` bytes, as text.
async function readText(req, max) {
  if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] ?? '')) throw new Refusal(415, 'json_required');
  const tooLarge = () => new Refusal(413, 'too_large');
  if (Number(req.headers['content-length']) > max) throw tooLarge();
  const chunks = [];
  let size = 0;
  // destroyOnReturn false: stopping early must leave the socket usable for the reply.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > max) throw tooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// A small JSON object with no keys but these.
async function readObject(req, keys) {
  const text = await readText(req, 1024);
  let body;
  try { body = JSON.parse(text); } catch { throw new Refusal(400, 'bad_request'); }
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((k) => !keys.includes(k))) throw new Refusal(400, 'bad_request');
  return body;
}

async function readBatch(req) {
  const text = await readText(req, MAX_BODY_BYTES);
  try {
    const body = JSON.parse(text);
    if (!body || Array.isArray(body) || !Array.isArray(body.events) || Object.keys(body).length !== 1) throw new Error('shape');
    // Unstorable events go to the database as null, which it rejects at the same index.
    const bad = new Set();
    const events = body.events.map((e, i) => (storable(e) ? e : (bad.add(i), null)));
    return { json: JSON.stringify({ events }), bad }; // inside the try: very deep nesting fails here too
  } catch {
    throw new Refusal(400, 'bad_request');
  }
}

/**
 * @param {object} o
 * @param {{identity:object, request:object, limiter:object}} o.db  each has transaction(fn); the tx has
 *        exec(sql) and query(sql, params). Use separate connections for identity and request (ADR-0003).
 * @param {(token:string)=>({claims:object}|Promise)} o.verify   for example createKeySetVerifier(...).verify
 * @param {string[]} o.allowedIssuers
 * @param {string[]} [o.allowedOrigins]  exact origins that may call from a browser
 * @param {string} o.addressSecret       from the secret store; keys the failed sign-in limit
 * @param {(req)=>string} [o.clientAddress]  set this behind a proxy, from a header only the proxy writes
 * @param {(entry:object)=>void} [o.log]
 */
export function createHandler({ db, verify, allowedIssuers, allowedOrigins = [], addressSecret, clientAddress = (req) => req.socket.remoteAddress, log = () => {}, exportLimits = {} }) {
  if (!db?.identity || !db?.request || !db?.limiter || typeof verify !== 'function') throw new Error('bad_config');
  if (!Array.isArray(allowedIssuers) || allowedIssuers.length === 0 || !Array.isArray(allowedOrigins)) throw new Error('bad_config');
  if (typeof addressSecret !== 'string' || addressSecret.length < 32) throw new Error('weak_secret');
  const take = dbTake(db.limiter);
  const bounds = { ...EXPORT_DEFAULTS, ...exportLimits };
  const exporting = new Set(); // tenants with an export running in this process
  const folders = new Set(); // export folders on disk right now

  async function limit(checks) {
    let result;
    try { result = await checkLimits(take, checks); } catch (e) {
      log({ event: 'limiter_failed', code: e?.code });
      throw new Refusal(503, 'unavailable'); // fail closed
    }
    if (!result.allowed) {
      const reply = tooManyRequests(result);
      throw Object.assign(new Refusal(429, reply.body.error, { 'Retry-After': reply.headers['Retry-After'] }), { body: reply.body });
    }
  }

  const identityRun = (sql, params) => db.identity.transaction(async (tx) => {
    await tx.exec('set local role app_identity');
    return (await tx.query(sql, params)).rows;
  });

  // Returns the user id from a verified token. Only failures count against the address, so a class
  // behind one network address is not slowed down by its own normal use. Users are never created
  // here: someone without a user row has no membership anywhere.
  async function signedIn(req, address, check) {
    const token = /^Bearer ([^\s]+)$/.exec(req.headers.authorization ?? '')?.[1];
    try {
      if (!token) throw new AuthError('missing_token');
      return await check(token);
    } catch (e) {
      if (!(e instanceof AuthError)) throw e;
      await limit([{ name: 'address_signin', key: addressKey(address, addressSecret) }]);
      throw new Refusal(401, 'unauthorized', { 'WWW-Authenticate': 'Bearer' });
    }
  }

  const signedInUser = (req, address) => signedIn(req, address,
    async (token) => (await authenticate(token, { verify, run: identityRun, allowedIssuers, createIfMissing: false })).userId);
  // For redeeming: a verified identity that may not have a user row yet.
  const signedInIdentity = (req, address) => signedIn(req, address, async (token) => {
    const { claims } = await verify(token);
    checkClaims(claims, allowedIssuers);
    if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 500) throw new AuthError('bad_subject');
    return claims;
  });

  // The one way a user row is made over HTTP, and only together with a membership.
  async function redeem(req, res, { address, cors }) {
    const claims = await signedInIdentity(req, address);
    await limit([{ name: 'identity_invite', key: createHmac('sha256', addressSecret).update(JSON.stringify(['invite', claims.iss, claims.sub])).digest('hex') }]);
    const { code } = await readObject(req, ['code']);
    // Only refused codes count against the address, so one caller cannot shut out the others.
    const refused = async () => {
      await limit([{ name: 'address_invite', key: addressKey(address, addressSecret) }]);
      return new Refusal(404, 'invalid_code');
    };
    const hash = codeHash(code);
    if (!hash) throw await refused();
    let result;
    try {
      [{ r: result }] = await identityRun('select app.redeem_invitation($1, $2, $3) as r', [claims.iss, claims.sub, hash]);
    } catch (e) {
      if (e?.code === 'P0002') throw await refused();
      throw e;
    }
    send(res, 200, { tenant_id: result.tenant_id, role: result.role }, cors);
  }

  // One transaction as the request role, inside the context the database derives for this user.
  const asRequest = (userId, tenantId, fn) => db.request.transaction(async (tx) => {
    await tx.exec('set local role app_request');
    await tx.query('select app.begin_request($1, $2)', [userId, tenantId]);
    return fn(tx);
  });

  const onlyAdmins = (role) => { if (role !== 'org_owner' && role !== 'org_admin') throw new Refusal(403, 'forbidden'); };
  // What the rows show is decided by row security: an instructor sees only their own classes.
  const onlyStaff = (role) => { if (role !== 'instructor') onlyAdmins(role); };
  // Report pages. A report is computed again for each page, so rows can move between pages while
  // learners sync.
  const PAGE = 500;
  const offsetOf = (req) => {
    const v = new URL(req.url, 'http://x').searchParams.get('offset') ?? '0';
    if (!/^\d{1,7}$/.test(v)) throw new Refusal(400, 'bad_request');
    return Number(v);
  };
  const page = (rows, offset) => ({ rows: rows.slice(0, PAGE), next: rows.length > PAGE ? offset + PAGE : null });
  const isName = (v) => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= 200 && storable(v);
  const isId = (v) => typeof v === 'string' && new RegExp(`^${UUID}$`).test(v);
  const rowsAs = (userId, tenantId, sql, params) => asRequest(userId, tenantId, async (tx) => (await tx.query(sql, params)).rows);

  const actions = {
    // Ids, roles and status only: the database holds no names. 500 at a time; `after` is the last id seen.
    async members(req, res, { userId, tenantId, role, cors }) {
      onlyStaff(role);
      const after = new URL(req.url, 'http://x').searchParams.get('after');
      if (after !== null && !isId(after)) throw new Refusal(400, 'bad_request');
      const rows = await rowsAs(userId, tenantId,
        `select m.id, m.role, m.status, m.created_at,
                coalesce(array_agg(g.group_id order by g.group_id) filter (where g.group_id is not null), '{}') as group_ids
           from app.memberships m
           left join app.group_members g on g.tenant_id = m.tenant_id and g.membership_id = m.id
          where $1::uuid is null or m.id > $1
          group by m.tenant_id, m.id order by m.id limit 501`, [after]);
      const members = rows.slice(0, 500);
      send(res, 200, { members, next: rows.length > 500 ? members.at(-1).id : null }, cors);
    },

    async member(req, res, { userId, tenantId, role, params, cors }) {
      onlyAdmins(role);
      const { role: newRole = null, status = null } = await readObject(req, ['role', 'status']);
      if ((newRole === null && status === null)
        || (newRole !== null && !['org_owner', 'org_admin', 'instructor', 'learner'].includes(newRole))
        || (status !== null && !['active', 'suspended', 'removed'].includes(status))) throw new Refusal(400, 'bad_request');
      const row = await asRequest(userId, tenantId, async (tx) => {
        const changed = (await tx.query(
          'update app.memberships set role = coalesce($2, role), status = coalesce($3, status) where id = $1 returning id, role, status', [params[1], newRole, status])).rows[0];
        if (changed) return changed;
        // Seen but not changed: row security keeps owners for owners.
        const seen = (await tx.query('select 1 from app.memberships where id = $1', [params[1]])).rows.length;
        throw seen ? new Refusal(403, 'forbidden') : new Refusal(404, 'not_found');
      });
      send(res, 200, row, cors);
    },

    async groups(req, res, { userId, tenantId, role, cors }) {
      onlyStaff(role);
      send(res, 200, { groups: await rowsAs(userId, tenantId, 'select id, kind, name, status, created_at from app.groups order by kind, name, id limit 2000') }, cors);
    },

    async newGroup(req, res, { userId, tenantId, role, cors }) {
      onlyAdmins(role);
      const { kind, name } = await readObject(req, ['kind', 'name']);
      if (!['class', 'group'].includes(kind) || !isName(name)) throw new Refusal(400, 'bad_request');
      const [row] = await rowsAs(userId, tenantId,
        'insert into app.groups (tenant_id, kind, name) values (app.current_tenant(), $1, $2) returning id, kind, name, status', [kind, name.trim()]);
      send(res, 201, row, cors);
    },

    async group(req, res, { userId, tenantId, role, params, cors }) {
      onlyAdmins(role);
      const { name = null, status = null } = await readObject(req, ['name', 'status']);
      if ((name === null && status === null) || (name !== null && !isName(name))
        || (status !== null && !['active', 'archived'].includes(status))) throw new Refusal(400, 'bad_request');
      const [row] = await rowsAs(userId, tenantId,
        'update app.groups set name = coalesce($2, name), status = coalesce($3, status) where id = $1 returning id, kind, name, status', [params[1], name && name.trim(), status]);
      if (!row) throw new Refusal(404, 'not_found');
      send(res, 200, row, cors);
    },

    async join(req, res, { userId, tenantId, role, params, cors }) {
      onlyAdmins(role);
      const { membership_id: member } = await readObject(req, ['membership_id']);
      if (!isId(member)) throw new Refusal(400, 'bad_request');
      await asRequest(userId, tenantId, async (tx) => {
        // Only an active class and an active member of this tenant. Adding twice is harmless.
        const { rows } = await tx.query(
          `select 1 from app.groups g, app.memberships m
            where g.id = $1 and g.status = 'active' and m.id = $2 and m.status = 'active' and m.tenant_id = g.tenant_id`, [params[1], member]);
        if (!rows.length) throw new Refusal(404, 'not_found');
        await tx.query('insert into app.group_members (tenant_id, group_id, membership_id) values (app.current_tenant(), $1, $2) on conflict do nothing', [params[1], member]);
      });
      send(res, 200, { added: true }, cors);
    },

    async leave(req, res, { userId, tenantId, role, params, cors }) {
      onlyAdmins(role);
      const rows = await rowsAs(userId, tenantId, 'delete from app.group_members where group_id = $1 and membership_id = $2 returning group_id', [params[1], params[2]]);
      if (!rows.length) throw new Refusal(404, 'not_found');
      send(res, 200, { removed: true }, cors);
    },

    // Admins see all; an instructor their classes and those classes' members (row security). 500 at a time.
    async assignments(req, res, { userId, tenantId, role, cors }) {
      onlyStaff(role);
      const after = new URL(req.url, 'http://x').searchParams.get('after');
      if (after !== null && !isId(after)) throw new Refusal(400, 'bad_request');
      const rows = await rowsAs(userId, tenantId, `select ${ASSIGNMENT} from app.assignments where $1::uuid is null or id > $1 order by id limit 501`, [after]);
      const assignments = rows.slice(0, 500);
      send(res, 200, { assignments, next: rows.length > 500 ? assignments.at(-1).id : null }, cors);
    },

    async assign(req, res, { userId, tenantId, role, cors }) {
      onlyAdmins(role);
      const body = await readObject(req, [...Object.keys(RELEASE), 'release_sequence', 'group_id', 'membership_id', 'due_at']);
      const { group_id: group = null, membership_id: member = null, due_at: due = null, release_sequence: sequence } = body;
      if (Object.entries(RELEASE).some(([k, re]) => typeof body[k] !== 'string' || !re.test(body[k]))
        || !Number.isSafeInteger(sequence) || sequence < 1
        || (group === null) === (member === null) || !isId(group ?? member)
        || (due !== null && !isTime(due))) throw new Refusal(400, 'bad_request');
      const row = await asRequest(userId, tenantId, async (tx) => {
        const target = group === null
          ? await tx.query(`select 1 from app.memberships where id = $1 and status in ('invited', 'active') and role <> 'integration'`, [member])
          : await tx.query(`select 1 from app.groups where id = $1 and status = 'active'`, [group]);
        if (!target.rows.length) throw new Refusal(404, 'not_found');
        return (await tx.query(
          `insert into app.assignments (tenant_id, course_id, course_version, release_sequence, package_hash, group_id, membership_id, due_at)
           values (app.current_tenant(), $1, $2, $3, $4, $5, $6, $7) returning ${ASSIGNMENT}`,
          [body.course_id, body.course_version, sequence, body.package_hash, group, member, due])).rows[0];
      });
      send(res, 201, row, cors);
    },

    // Only the due date and cancelling. A new version is a cancel and a new assignment.
    async assignment(req, res, { userId, tenantId, role, params, cors }) {
      onlyAdmins(role);
      const body = await readObject(req, ['due_at', 'status']);
      const setDue = 'due_at' in body;
      const { due_at: due = null, status = null } = body;
      if ((!setDue && status === null) || (status !== null && status !== 'cancelled') || (due !== null && !isTime(due))) throw new Refusal(400, 'bad_request');
      const row = await asRequest(userId, tenantId, async (tx) => {
        const changed = (await tx.query(
          `update app.assignments set due_at = case when $2 then $3::timestamptz else due_at end, status = coalesce($4, status)
            where id = $1 and status = 'active' returning ${ASSIGNMENT}`, [params[1], setDue, due, status])).rows[0];
        if (changed) return changed;
        const seen = (await tx.query('select 1 from app.assignments where id = $1', [params[1]])).rows.length;
        throw seen ? new Refusal(409, 'cancelled') : new Refusal(404, 'not_found');
      });
      send(res, 200, row, cors);
    },

    // What the caller has to study, directly or through an active class. Any member.
    async myAssignments(req, res, { userId, tenantId, cors }) {
      send(res, 200, { assignments: await rowsAs(userId, tenantId, `select ${ASSIGNMENT} from app.my_assignments() limit 1000`) }, cors);
    },

    // Staff reports (API-08). The database functions decide what each caller sees: admins the whole
    // organisation, instructors their own classes. Figures come from device events, so they are
    // practice evidence and not official grades.
    completion: async (req, res, { userId, tenantId, role, cors }) => {
      onlyStaff(role);
      const assignment = new URL(req.url, 'http://x').searchParams.get('assignment');
      if (assignment !== null && !isId(assignment)) throw new Refusal(400, 'bad_request');
      const offset = offsetOf(req);
      const rows = await rowsAs(userId, tenantId, `select * from app.report_completion($1) limit ${PAGE + 1} offset $2`, [assignment, offset]);
      send(res, 200, page(rows, offset), cors);
    },
    moduleProgress: async (req, res, { userId, tenantId, role, params, cors }) => {
      onlyStaff(role);
      const offset = offsetOf(req);
      const result = await asRequest(userId, tenantId, async (tx) => {
        // Without a registered course outline there are no modules to count: say so, do not show "none".
        const found = (await tx.query(`select exists (select 1 from app.release_outlines o where o.package_hash = a.package_hash and o.course_id = a.course_id) as outline
          from app.assignments a where a.id = $1`, [params[1]])).rows[0];
        if (!found) throw new Refusal(404, 'not_found');
        const { rows } = await tx.query(`select * from app.report_module_progress($1) limit ${PAGE + 1} offset $2`, [params[1], offset]);
        return { outline: found.outline, ...page(rows, offset) };
      });
      send(res, 200, result, cors);
    },
    assessment: async (req, res, { userId, tenantId, role, params, cors }) => {
      onlyStaff(role);
      const offset = offsetOf(req);
      const result = await asRequest(userId, tenantId, async (tx) => {
        if ((await tx.query('select 1 from app.assignments where id = $1', [params[1]])).rows.length === 0) throw new Refusal(404, 'not_found');
        const { rows } = await tx.query(`select * from app.report_assessment($1) limit ${PAGE + 1} offset $2`, [params[1], offset]);
        return page(rows, offset);
      });
      send(res, 200, result, cors);
    },
    syncHealth: async (req, res, { userId, tenantId, role, cors }) => {
      onlyStaff(role);
      const offset = offsetOf(req);
      const rows = await rowsAs(userId, tenantId, `select membership_id, last_synced_at, events_7d, devices_7d, max_delay_seconds_7d::float8 as max_delay_seconds_7d
        from app.report_sync_health() limit ${PAGE + 1} offset $1`, [offset]);
      send(res, 200, page(rows, offset), cors);
    },

    // Newest first, 500 at a time; `before` is the last id seen. The internal user id is left out of
    // `detail`: no other route shows it, and it is the same across organisations.
    // Package registry (API-05). Row security gives only the courses the tenant may use. Each course
    // is listed by its newest signed statement, which may say that it is withdrawn.
    async releases(req, res, { userId, tenantId, cors }) {
      const releases = await rowsAs(userId, tenantId,
        `select distinct on (course_id) course_id, course_version, sequence::float8 as sequence, status, min_runtime, package_hash, issued_at
           from app.releases order by course_id, sequence desc limit 500`);
      send(res, 200, { releases }, cors);
    },

    // The signed statement and the manifest bytes. The client verifies both (ADR-0004).
    async release(req, res, { userId, tenantId, params, cors }) {
      const [row] = await rowsAs(userId, tenantId,
        `select r.envelope, r.manifest, exists (select 1 from app.releases w
                  where w.course_id = r.course_id and w.status = 'withdrawn' and w.sequence > r.sequence) as withdrawn
           from app.releases r where r.course_id = $1 and r.sequence = $2`, [params[1], params[2]]);
      // Not published and not entitled look the same.
      if (!row) throw new Refusal(404, 'not_found');
      if (row.withdrawn) throw new Refusal(410, 'withdrawn');
      send(res, 200, { envelope: row.envelope, manifest: Buffer.from(row.manifest).toString('base64') }, cors);
    },

    async audit(req, res, { userId, tenantId, role, cors }) {
      onlyAdmins(role);
      const before = new URL(req.url, 'http://x').searchParams.get('before');
      if (before !== null && !/^[1-9]\d{0,17}$/.test(before)) throw new Refusal(400, 'bad_request');
      const rows = await rowsAs(userId, tenantId,
        `select id::text as id, occurred_at, actor_membership_id, actor_role, action, entity_type, entity_id,
                detail #- '{old,user_id}' #- '{new,user_id}' #- '{user_id}' as detail
           from app.audit_log a
          where $1::bigint is null or (a.occurred_at, a.id) < (select b.occurred_at, b.id from app.audit_log b where b.id = $1)
          order by a.occurred_at desc, a.id desc limit 501`, [before]);
      const entries = rows.slice(0, 500);
      send(res, 200, { entries, next: rows.length > 500 ? entries.at(-1).id : null }, cors);
    },

    async invite(req, res, { userId, tenantId, cors }) {
      const body = await readObject(req, ['role', 'group_id', 'expires_in_hours']);
      const { role, group_id: group = null, expires_in_hours: hours = 72 } = body;
      if (typeof role !== 'string' || (group !== null && !new RegExp(`^${UUID}$`).test(group)) || !Number.isInteger(hours)) throw new Refusal(400, 'bad_request');
      const code = newCode();
      const made = await asRequest(userId, tenantId, async (tx) => (await tx.query('select app.create_invitation($1, $2, $3, $4) as r', [codeHash(code), role, group, hours])).rows[0].r);
      send(res, 201, { ...made, code }, cors); // the only time the code is seen
    },

    async invitations(req, res, { userId, tenantId, role, cors }) {
      if (role !== 'org_owner' && role !== 'org_admin') throw new Refusal(403, 'forbidden');
      const rows = await asRequest(userId, tenantId, async (tx) => (await tx.query(
        `select id, role, group_id, created_at, expires_at, revoked_at, redeemed_at, redeemed_membership_id
           from app.invitations
          order by (redeemed_at is null and revoked_at is null and expires_at > now()) desc, created_at desc, id limit 1000`)).rows);
      send(res, 200, { invitations: rows }, cors);
    },

    async revoke(req, res, { userId, tenantId, role, params, cors }) {
      if (role !== 'org_owner' && role !== 'org_admin') throw new Refusal(403, 'forbidden');
      const done = await asRequest(userId, tenantId, async (tx) => (await tx.query(
        'update app.invitations set revoked_at = coalesce(revoked_at, now()) where id = $1 returning id', [params[1]])).rows.length);
      if (!done) throw new Refusal(404, 'not_found'); // none, another tenant's, or already used
      send(res, 200, { revoked: true }, cors);
    },

    async events(req, res, { userId, tenantId, cors }) {
      const { json, bad } = await readBatch(req);
      const result = await asRequest(userId, tenantId, async (tx) => (await tx.query('select app.ingest_events($1::jsonb) as r', [json])).rows[0].r);
      for (const r of result.results) if (bad.has(r.index)) r.reason = 'invalid_event';
      send(res, 200, result, cors);
    },

    async export(req, res, { userId, tenantId, role, cors }) {
      if (role !== 'org_owner' && role !== 'org_admin') throw new Refusal(403, 'forbidden'); // before the tenant's export allowance is used
      // One export per tenant and a few per process at a time: each holds a file and a connection.
      if (exporting.has(tenantId) || exporting.size >= bounds.maxRunning) throw new Refusal(503, 'unavailable', { 'Retry-After': '60' });
      exporting.add(tenantId);
      let dir;
      let deadline;
      try {
        await limit([{ name: 'tenant_export', key: tenantId }]);
        // The rows go through a cursor into a private file, so memory does not grow with the tenant.
        // The transaction COMMITS before the first byte is sent: no data leaves without its audit entry.
        dir = await mkdtemp(join(tmpdir(), 'olib-export-')); // mode 0700
        folders.add(dir);
        const path = join(dir, 'export.jsonl');
        const file = await open(path, 'wx', 0o600);
        try {
          await asRequest(userId, tenantId, async (tx) => {
            await tx.exec('declare olib_export no scroll cursor for select app.export_tenant() as r');
            let size = 0;
            for (;;) {
              const { rows } = await tx.query(`fetch ${Number(bounds.chunkRows)} from olib_export`);
              if (rows.length === 0) break;
              const text = rows.map((row) => JSON.stringify(row.r) + '\n').join('');
              size += Buffer.byteLength(text);
              if (size > bounds.maxBytes) throw new Refusal(413, 'too_large'); // rolls back, audit entry included
              await file.writeFile(text);
            }
            await tx.exec('close olib_export');
          });
        } finally {
          await file.close();
        }
        // A reader that is too slow, or has stopped, is cut off.
        deadline = setTimeout(() => res.destroy(), bounds.deadlineMs);
        res.writeHead(200, {
          ...BASE_HEADERS, ...cors, 'Content-Type': 'application/x-ndjson',
          'Content-Disposition': `attachment; filename="tenant-export-${new Date().toISOString().slice(0, 10)}.jsonl"`,
        });
        await pipeline(createReadStream(path), res);
      } finally {
        clearTimeout(deadline);
        exporting.delete(tenantId);
        if (dir) {
          await rm(dir, { recursive: true, force: true });
          folders.delete(dir);
        }
      }
    },
  };

  async function handle(req, res) {
    let route;
    let cors = {};
    let address;
    try {
      address = clientAddress(req); // read now: a socket that is reset later has no address
      const origin = req.headers.origin;
      if (origin !== undefined) {
        cors = { Vary: 'Origin' };
        if (allowedOrigins.includes(origin)) Object.assign(cors, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Expose-Headers': 'Retry-After, Content-Disposition' });
      }
      const path = (req.url ?? '').split('?')[0];
      const matches = ROUTES.filter((r) => r.path.test(path));
      if (matches.length === 0) throw new Refusal(404, 'not_found');
      if (req.method === 'OPTIONS') {
        if (!cors['Access-Control-Allow-Origin']) throw new Refusal(403, 'forbidden');
        res.writeHead(204, { ...cors, 'Access-Control-Allow-Methods': matches.map((r) => r.method).join(', '), 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600' });
        return res.end();
      }
      route = matches.find((r) => r.method === req.method);
      if (!route) throw new Refusal(405, 'method_not_allowed', { Allow: matches.map((r) => r.method).join(', ') });
      if (route.name === 'redeem') {
        await redeem(req, res, { address, cors });
        return;
      }
      const params = route.path.exec(path).slice(1);
      const tenantId = params[0];
      const userId = await signedInUser(req, address);
      await limit([{ name: 'user_request', key: userId }]); // counts requests that are refused below
      // Membership first, so someone outside a tenant cannot use up its allowance.
      const member = await asRequest(userId, tenantId, async (tx) => (await tx.query('select app.current_membership() as id, app.current_member_role() as role')).rows[0]);
      await limit([{ name: route.memberLimit, key: member.id }, { name: 'tenant_request', key: tenantId }]);
      await actions[route.name](req, res, { userId, tenantId, role: member.role, params, cors });
    } catch (e) {
      const refusal = e instanceof Refusal ? e : fromDatabase(e);
      // Database messages can quote input values, so only the route and the code are logged.
      if (!refusal) log({ event: 'request_failed', route: route?.name, code: e?.code });
      if (res.headersSent) return res.destroy();
      // Do not go on reading a body that was refused: close, after a moment for the reply to arrive.
      if (!req.complete) {
        res.setHeader('Connection', 'close');
        res.once('finish', () => setTimeout(() => req.destroy(), 1000).unref());
      }
      if (refusal) send(res, refusal.status, refusal.body ?? { error: refusal.code }, { ...cors, ...refusal.headers });
      else send(res, 500, { error: 'internal' }, cors);
      req.resume(); // discard what is left of a refused body
    }
  }
  handle.removeExports = () => Promise.all([...folders].map((dir) => rm(dir, { recursive: true, force: true })));
  return handle;
}

// An http.Server with time and header limits. The caller decides where, and whether, it listens.
export function createApiServer(options) {
  const handle = createHandler(options);
  const running = new Set();
  const server = createServer({ maxHeaderSize: 16384 }, (req, res) => {
    const work = handle(req, res).finally(() => running.delete(work));
    running.add(work);
  });
  // For shutdown, after close(): waits a while for requests to finish their own clean-up, then removes
  // any export file that is still there. A process must not exit before this.
  server.settle = async (ms) => {
    let timer;
    await Promise.race([Promise.allSettled([...running]), new Promise((resolve) => { timer = setTimeout(resolve, ms); })]);
    clearTimeout(timer);
    await handle.removeExports();
  };
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;
  server.maxConnections = 200;
  return server;
}
