// Key-set download and cache. No network: fetch is a stand-in and the clock is moved by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:http';
import { createKeySetVerifier } from '../auth/jwks.js';
import { makeKey, signJwt, claims, ISS, AUD } from './auth-helpers.js';

const URL_ = 'https://idp.example.test/auth/v1/keys';
const MIN = 60_000;
const now = () => Math.floor(Date.now() / 1000);
const token = (key, over = {}) => signJwt(key, claims({ iat: now() - 10, exp: now() + 600, ...over }));
const a = makeKey('ES256', 'a');
const b = makeKey('RS256', 'b');

// A provider whose answer can be changed, and a clock that only moves when told to.
function setup(options = {}) {
  const p = { keys: [a.jwk], calls: [], fail: false, body: undefined, status: 200, t: 1000, logs: [] };
  p.fetch = async (url, init) => {
    p.calls.push({ url, init });
    if (p.gate) await p.gate;
    if (p.fail) throw new Error('network');
    return new Response(p.body ?? JSON.stringify({ keys: p.keys }), { status: p.status });
  };
  p.v = createKeySetVerifier({ jwksUrl: URL_, issuer: ISS, audience: AUD, fetch: p.fetch, clock: () => p.t, log: (e) => p.logs.push(e), ...options });
  return p;
}
const unavailable = { code: 'keys_unavailable', name: 'KeysUnavailableError' };

test('a_token_is_checked_against_the_downloaded_keys_and_the_download_is_cached', async () => {
  const p = setup();
  assert.equal((await p.v.verify(token(a))).claims.sub, 'subject-1');
  await p.v.verify(token(a));
  assert.equal(p.calls.length, 1);
  assert.equal(p.calls[0].url, URL_);
  assert.equal(p.calls[0].init.redirect, 'error');
  assert.ok(p.calls[0].init.signal instanceof AbortSignal);
});

test('issuer_and_audience_stay_bound', async () => {
  const p = setup();
  await assert.rejects(p.v.verify(token(a, { iss: 'https://other.example.test' })), { code: 'bad_issuer' });
  await assert.rejects(p.v.verify(token(a, { aud: 'other' })), { code: 'bad_audience' });
});

test('many_requests_at_once_download_once', async () => {
  const p = setup();
  let open; p.gate = new Promise((r) => { open = r; });
  const all = Array.from({ length: 20 }, () => p.v.verify(token(a)));
  open();
  await Promise.all(all);
  assert.equal(p.calls.length, 1);
});

test('a_download_slower_than_the_cooldown_is_still_shared', async () => {
  const p = setup();
  let open; p.gate = new Promise((r) => { open = r; });
  const first = p.v.verify(token(a));
  p.t += 30_000;
  const second = p.v.verify(token(a));
  open();
  await Promise.all([first, second]);
  assert.equal(p.calls.length, 1);
});

test('a_new_key_is_picked_up_but_made_up_key_ids_cannot_force_downloads', async () => {
  const p = setup();
  await p.v.verify(token(a));
  p.keys = [a.jwk, b.jwk];
  await assert.rejects(p.v.verify(token(b)), { code: 'unknown_kid' }); // inside the cooldown
  assert.equal(p.calls.length, 1);
  p.t += 30_000;
  await p.v.verify(token(b));
  assert.equal(p.calls.length, 2);
  for (let i = 0; i < 50; i++) await assert.rejects(p.v.verify(token(makeKey('ES256', 'x' + i))), { code: 'unknown_kid' });
  assert.equal(p.calls.length, 2);
});

test('a_malformed_or_hmac_token_does_not_cause_a_second_download', async () => {
  const p = setup();
  await p.v.verify(token(a));
  p.t += 30_000;
  for (const bad of ['x', 'a.b.c', signJwt(a, claims(), { alg: 'none' }), signJwt(a, claims(), { alg: 'HS256' })]) {
    await assert.rejects(p.v.verify(bad), { name: 'AuthError' });
  }
  assert.equal(p.calls.length, 1);
});

test('a_removed_key_stops_working_at_the_next_refresh', async () => {
  const p = setup();
  p.keys = [a.jwk, b.jwk];
  await p.v.verify(token(b));
  p.keys = [a.jwk];
  p.t += 10 * MIN - 1;
  await p.v.verify(token(b)); // still fresh
  p.t += 1;
  await assert.rejects(p.v.verify(token(b)), { code: 'unknown_kid' });
});

test('during_an_outage_the_old_keys_work_for_at_most_one_hour', async () => {
  const p = setup();
  await p.v.verify(token(a));
  p.fail = true;
  p.t += 60 * MIN - 1;
  await p.v.verify(token(a));
  await p.v.verify(token(a));
  assert.equal(p.calls.length, 2); // one failed refresh, then the cooldown
  p.t += 1;
  await assert.rejects(p.v.verify(token(a)), unavailable);
  p.fail = false;
  p.t += 30_000;
  await p.v.verify(token(a));
});

test('with_no_keys_at_all_it_fails_closed_and_waits_before_retrying', async () => {
  const p = setup();
  p.fail = true;
  await assert.rejects(p.v.verify(token(a)), unavailable);
  await assert.rejects(p.v.verify(token(a)), unavailable);
  assert.equal(p.calls.length, 1);
  assert.deepEqual(p.logs, [{ event: 'key_set_failed', reason: 'fetch_failed' }]);
});

const rsa = (bits) => ({ ...generateKeyPairSync('rsa', { modulusLength: bits }).publicKey.export({ format: 'jwk' }), kid: 'weak', alg: 'RS256' });

test('a_bad_answer_is_refused', async () => {
  const secretName = String.fromCharCode(100); // the private member of a key, built here on purpose
  const cases = {
    status: { status: 500 },
    redirect_status: { status: 302 },
    not_json: { body: '<html>' },
    not_an_object: { body: '[]' },
    no_keys: { body: '{"keys":[]}' },
    too_big: { body: JSON.stringify({ keys: [a.jwk], pad: 'x'.repeat(70_000) }) },
    too_many: { keys: Array.from({ length: 51 }, (_, i) => ({ ...a.jwk, kid: 'k' + i })) },
    private_member: { keys: [a.jwk, { ...b.jwk, [secretName]: 'AQAB' }] },
    shared_secret: { keys: [a.jwk, { kty: 'oct', kid: 's', k: 'AAAA' }] },
    same_id_twice: { keys: [a.jwk, { ...b.jwk, kid: 'a' }] },
    only_weak_rsa: { keys: [rsa(1024)] },
    only_encryption_keys: { keys: [{ ...a.jwk, use: 'enc' }] },
    not_a_real_point: { keys: [{ ...a.jwk, x: 'AAAA' }] },
  };
  for (const [name, change] of Object.entries(cases)) {
    const p = setup();
    Object.assign(p, change);
    await assert.rejects(p.v.verify(token(a)), unavailable, name);
  }
});

test('keys_that_cannot_be_used_are_left_out_and_the_rest_work', async () => {
  const p = setup();
  const p384 = { ...generateKeyPairSync('ec', { namedCurve: 'P-384' }).publicKey.export({ format: 'jwk' }), kid: 'p384' };
  p.keys = [a.jwk, p384, rsa(1024), { ...b.jwk, kid: 'enc', use: 'enc' }, { ...b.jwk, kid: 'ops', key_ops: ['encrypt'] }, { ...b.jwk, kid: 'ps', alg: 'PS256' }, { kty: 'OKP', kid: 'ed' }, null, { ...a.jwk, kid: '' }];
  await p.v.verify(token(a));
  for (const kid of ['weak', 'enc', 'ops', 'ps']) await assert.rejects(p.v.verify(token({ ...b, kid })), { code: 'unknown_kid' }, kid);
});

test('an_answer_that_is_not_a_key_list_keeps_the_last_good_keys', async () => {
  for (const change of [{ status: 500 }, { body: '<html>' }, { body: '{}' }, { body: 'x'.repeat(70_000) }]) {
    const p = setup();
    await p.v.verify(token(a));
    Object.assign(p, change);
    p.t += 10 * MIN;
    await p.v.verify(token(a));
    assert.equal(p.calls.length, 2);
  }
});

test('a_refused_key_list_withdraws_the_old_keys_at_once', async () => {
  const hidden = String.fromCharCode(100);
  for (const keys of [[], [{ ...a.jwk, use: 'enc' }], [a.jwk, { ...b.jwk, [hidden]: 'AQAB' }], [a.jwk, { ...b.jwk, kid: 'a' }]]) {
    const p = setup();
    await p.v.verify(token(a));
    p.keys = keys;
    p.t += 10 * MIN;
    await assert.rejects(p.v.verify(token(a)), unavailable);
    p.keys = [a.jwk];
    p.t += 30_000;
    await p.v.verify(token(a));
  }
});

test('a_withdrawal_found_while_looking_for_an_unknown_key_is_503', async () => {
  const p = setup();
  await p.v.verify(token(a));
  p.keys = [];
  p.t += 30_000;
  await assert.rejects(p.v.verify(token(b)), unavailable);
});

test('only_an_https_address_without_credentials_is_accepted', () => {
  const make = (jwksUrl, more = {}) => createKeySetVerifier({ jwksUrl, issuer: ISS, audience: AUD, ...more });
  const withCredentials = ['https://', 'u', ':', 'p', '@idp.example.test/k'].join('');
  for (const bad of ['', 'idp.example.test', 'http://idp.example.test/k', 'file:///etc/passwd', withCredentials]) assert.throws(() => make(bad), /bad_config/, bad);
  assert.throws(() => make('http://localhost:1/k'), /bad_config/);
  assert.throws(() => make('http://idp.example.test/k', { allowLocalHttp: true }), /bad_config/);
  assert.ok(make('http://127.0.0.1:1/k', { allowLocalHttp: true }));
  assert.throws(() => createKeySetVerifier({ jwksUrl: URL_, issuer: ISS }), /bad_config/);
  assert.throws(() => createKeySetVerifier({ jwksUrl: URL_, audience: AUD }), /bad_config/);
});

test('it_works_with_the_real_fetch_and_a_silent_server_times_out', async (t) => {
  let silent = false;
  const server = createServer((req, res) => {
    if (silent) return undefined;
    if (req.url === '/moved') { res.writeHead(302, { location: '/keys' }); return res.end(); }
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ keys: [a.jwk] }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const make = (path) => createKeySetVerifier({ jwksUrl: `http://127.0.0.1:${server.address().port}${path}`, issuer: ISS, audience: AUD, allowLocalHttp: true, timeoutMs: 200 });
  await make('/keys').verify(token(a));
  await assert.rejects(make('/moved').verify(token(a)), unavailable);
  silent = true;
  await assert.rejects(make('/keys').verify(token(a)), unavailable);
});
