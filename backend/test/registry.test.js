// Package registry (API-05): the operator command and the member routes. Synthetic data and throwaway
// keys only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { createApiServer } from '../server/app.js';
import { verifyJwt } from '../auth/jwt.js';
import { run } from '../ops/registry.js';
import { verifyRelease } from '../packages/release.js';
import { signRelease } from '../packages/sign.js';
import { makeKey, jwksOf, signJwt, ISS, AUD } from './auth-helpers.js';

const dir = new URL('../db/migrations/', import.meta.url);
const read = (f) => readFileSync(new URL(f, dir), 'utf8');
const ups = readdirSync(dir).filter((f) => f.endsWith('.up.sql')).sort();
const loginKey = makeKey('ES256');
const signing = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const other = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const keyring = { keys: [{ key_id: 'test-1', status: 'active', public_jwk: signing.publicKey.export({ format: 'jwk' }) }] };
const bearer = (sub) => {
  const now = Math.floor(Date.now() / 1000);
  return ['Bearer', signJwt(loginKey, { iss: ISS, aud: AUD, sub, iat: now - 10, exp: now + 600 })].join(' ');
};

function made(sequence, { course = 'course-one', version = '1.0', status, key = signing.privateKey } = {}) {
  const manifest = Buffer.from(JSON.stringify({ course_id: course, course_version: version, note: `release ${sequence}` }));
  const envelope = signRelease({ course_id: course, course_version: version, sequence, min_runtime: 2, status, issued_at: '2026-01-02T03:04:05Z' }, manifest, key, 'test-1');
  return { envelope, manifest };
}

async function setup(t) {
  const db = new PGlite();
  for (const f of ups) await db.exec(read(f));
  const one = async (sql, p) => (await db.query(sql, p)).rows[0];
  const tenant = {};
  for (const k of ['a', 'b']) tenant[k] = (await one(`insert into app.tenants (slug, name) values ($1, $1) returning id`, ['tenant-' + k])).id;
  for (const [sub, k, role] of [['learner', 'a', 'learner'], ['admin', 'a', 'org_admin'], ['other', 'b', 'org_admin']]) {
    const user = (await one(`insert into app.users (auth_issuer, auth_subject) values ($1, $2) returning id`, [ISS, 'sub-' + sub])).id;
    await one(`insert into app.memberships (tenant_id, user_id, role) values ($1, $2, $3) returning id`, [tenant[k], user, role]);
  }
  const server = createApiServer({
    db: { identity: db, request: db, limiter: db },
    verify: (x) => verifyJwt(x, { jwks: jwksOf(loginKey), issuer: ISS, audience: AUD }),
    allowedIssuers: [ISS], addressSecret: randomBytes(32).toString('hex'),
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const folder = await mkdtemp(join(tmpdir(), 'olib-registry-'));
  t.after(async () => { server.closeAllConnections(); server.close(); await db.close(); await rm(folder, { recursive: true, force: true }); });

  const command = async (args) => {
    const lines = [];
    const code = await run(args, { db, out: (l) => lines.push(l) });
    return [code, lines.join('\n')];
  };
  let n = 0;
  const publish = async ({ envelope, manifest }, ring = keyring) => {
    const files = ['release', 'manifest', 'keyring'].map((x) => join(folder, `${x}-${++n}.json`));
    await writeFile(files[0], JSON.stringify(envelope));
    await writeFile(files[1], manifest);
    await writeFile(files[2], JSON.stringify(ring));
    return command(['publish', ...files]);
  };
  const get = async (sub, k, path) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/v1/tenants/${tenant[k]}${path}`, { headers: sub ? { authorization: bearer('sub-' + sub) } : {} });
    return [res.status, await res.json()];
  };
  const rows = async (sql) => (await db.query(sql)).rows;
  return { db, tenant, command, publish, get, rows };
}

test('only_a_properly_signed_release_is_published', async (t) => {
  const { publish, rows } = await setup(t);
  const good = made(1);
  const refused = [
    [made(1, { key: other.privateKey }), 'bad_signature'],
    [{ envelope: good.envelope, manifest: Buffer.from('{}') }, 'manifest_hash_mismatch'],
    [{ envelope: { ...good.envelope, key_id: 'test-2' }, manifest: good.manifest }, 'unknown_key'],
    [made(1, { status: 'withdrawn', key: other.privateKey }), 'bad_signature'],
    [{ envelope: made(1, { status: 'withdrawn' }).envelope, manifest: Buffer.from('{}') }, 'manifest_hash_mismatch'],
  ];
  for (const [release, code] of refused) assert.deepEqual(await publish(release), [1, `refused: ${code}`]);
  assert.deepEqual(await publish(good, { keys: [{ ...keyring.keys[0], status: 'revoked' }] }), [1, 'refused: key_revoked']);
  assert.equal((await rows('select 1 from app.releases')).length, 0);
  const [code, text] = await publish(good);
  assert.equal(code, 0, text);
  assert.equal(text, `published: course-one 1.0 sequence 1 current sha256:${createHash('sha256').update(good.manifest).digest('hex')}`);
});

test('a_sequence_only_goes_up_and_a_release_never_changes', async (t) => {
  const { publish, rows, db } = await setup(t);
  const five = made(5);
  assert.equal((await publish(five))[0], 0);
  assert.deepEqual(await publish(five), [0, 'already published: course-one 1.0 sequence 5 current']);
  assert.deepEqual(await publish(made(5, { version: '1.1' })), [1, 'refused: sequence_taken']);
  assert.deepEqual(await publish(made(4)), [1, 'refused: sequence_not_higher']);
  assert.equal((await publish(made(4, { course: 'course-two' })))[0], 0); // per course
  for (const sql of ['update app.releases set course_version = \'9.9\'', 'delete from app.releases', 'truncate app.releases']) {
    await assert.rejects(db.exec(sql), /immutable/, sql);
  }
  // The database refuses a repeated number too, not only the command.
  await assert.rejects(db.exec(`insert into app.releases select * from app.releases where course_id = 'course-one'`), /not higher/);
  assert.equal((await rows('select 1 from app.releases')).length, 2);
});

test('a_member_gets_only_the_courses_the_tenant_may_use_and_can_verify_them', async (t) => {
  const { publish, command, get, tenant } = await setup(t);
  await publish(made(1));
  await publish(made(2, { version: '1.1' }));
  await publish(made(1, { course: 'course-two' }));
  assert.deepEqual(await get('learner', 'a', '/releases'), [200, { releases: [] }]);
  assert.deepEqual(await get('learner', 'a', '/releases/course-one/1'), [404, { error: 'not_found' }]);
  assert.deepEqual(await command(['grant', tenant.a, 'course-one']), [0, 'granted: course-one']);

  const [status, list] = await get('learner', 'a', '/releases');
  assert.equal(status, 200);
  assert.deepEqual(list.releases.map((r) => [r.course_id, r.sequence, r.course_version, r.status]), [['course-one', 2, '1.1', 'current']]);
  const [ok, body] = await get('learner', 'a', '/releases/course-one/1');
  assert.equal(ok, 200);
  const checked = verifyRelease(body.envelope, Buffer.from(body.manifest, 'base64'), { keyring, runtime: 2 });
  assert.equal(checked.manifest.note, 'release 1');

  assert.deepEqual(await get('learner', 'a', '/releases/course-two/1'), [404, { error: 'not_found' }]);
  assert.deepEqual(await get('other', 'b', '/releases'), [200, { releases: [] }]);
  assert.deepEqual(await get('other', 'b', '/releases/course-one/1'), [404, { error: 'not_found' }]);
  assert.equal((await get('learner', 'b', '/releases/course-one/1'))[0], 403); // not a member there
  assert.equal((await get(null, 'a', '/releases'))[0], 401);

  assert.deepEqual(await command(['revoke', tenant.a, 'course-one']), [0, 'revoked: course-one']);
  assert.deepEqual(await get('learner', 'a', '/releases'), [200, { releases: [] }]);
  assert.equal((await get('learner', 'a', '/releases/course-one/1'))[0], 404);
});

test('a_withdrawal_stops_older_releases_and_a_later_release_restores', async (t) => {
  const { publish, command, get, tenant } = await setup(t);
  await command(['grant', tenant.a, 'course-one']);
  await publish(made(1));
  assert.equal((await publish(made(2, { status: 'withdrawn' })))[0], 0);
  assert.equal((await get('learner', 'a', '/releases'))[1].releases[0].status, 'withdrawn');
  assert.deepEqual(await get('learner', 'a', '/releases/course-one/1'), [410, { error: 'withdrawn' }]);
  assert.equal((await get('learner', 'a', '/releases/course-one/2'))[0], 200); // the signed withdrawal itself
  await publish(made(3));
  assert.equal((await get('learner', 'a', '/releases/course-one/3'))[0], 200);
  assert.equal((await get('learner', 'a', '/releases/course-one/1'))[0], 410);
});

test('grant_and_revoke_are_audited_once_per_change', async (t) => {
  const { command, rows, tenant } = await setup(t);
  assert.deepEqual(await command(['revoke', tenant.a, 'course-one']), [1, 'refused: not_granted']);
  for (const c of ['grant', 'grant', 'revoke', 'revoke', 'grant']) assert.equal((await command([c, tenant.a, 'course-one']))[0], 0);
  const log = await rows(`select tenant_id, actor_role, actor_membership_id, action, detail from app.audit_log where entity_type = 'course_entitlement' order by id`);
  assert.deepEqual(log.map((x) => x.action), ['course_entitlement.granted', 'course_entitlement.revoked', 'course_entitlement.granted']);
  assert.ok(log.every((x) => x.tenant_id === tenant.a && x.actor_role === 'system' && x.actor_membership_id === null));
  assert.deepEqual(log[0].detail, { course_id: 'course-one' });
  assert.deepEqual(await command(['grant', '00000000-0000-4000-8000-000000000000', 'course-one']), [1, 'refused: unknown_tenant']);
  assert.equal((await command(['grant', 'not-an-id', 'course-one']))[0], 2);
});

test('the_publisher_role_and_members_can_do_nothing_else', async (t) => {
  const { db, tenant } = await setup(t);
  const as = (role, sql) => db.transaction(async (tx) => { await tx.exec(`set local role ${role}`); return tx.query(sql); });
  for (const sql of ['select 1 from app.memberships', 'select 1 from app.events', 'select 1 from app.tenants', 'select 1 from app.audit_log',
    `insert into app.audit_log (tenant_id, actor_role, action, entity_type) values ('${tenant.a}', 'system', 'membership.created', 'membership')`,
    'delete from app.course_entitlements', 'update app.releases set status = \'current\'']) {
    await assert.rejects(as('app_publisher', sql), /permission denied|row-level security/, sql);
  }
  for (const sql of [`insert into app.course_entitlements (tenant_id, course_id) values ('${tenant.a}', 'x')`, 'delete from app.releases']) {
    await assert.rejects(as('app_request', sql), /permission denied/, sql);
  }
});

test('the_migration_rolls_back_and_applies_again', async (t) => {
  const { db, command, tenant } = await setup(t);
  await command(['grant', tenant.a, 'course-one']);
  await db.exec(read('0018_package_registry.down.sql'));
  const gone = await db.query(`select 1 from pg_tables where schemaname = 'app' and tablename in ('releases', 'course_entitlements')`);
  assert.equal(gone.rows.length, 0);
  assert.equal((await db.query(`select 1 from app.audit_log where entity_type = 'course_entitlement'`)).rows.length, 1); // history stays
  await db.exec(read('0018_package_registry.up.sql'));
  assert.equal((await command(['grant', tenant.a, 'course-one']))[0], 0);
});
