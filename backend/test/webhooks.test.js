// INT-05 webhook signing, replay, retry and endpoint rules. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEvent, sign, verify, nextStep, isPublicAddress, isAllowedEndpoint, RETRY_DELAYS_SEC } from '../webhooks/webhooks.js';

const SECRET = 'a'.repeat(32); const OLD = 'b'.repeat(32);
const NOW = 1_800_000_000;
const body = buildEvent({ id: 'evt_00000001', type: 'progress.updated', tenantId: 't-1', createdAt: '2026-12-24T00:00:00Z', data: { course_id: 'c-1', percent: 40 } });
const seen = () => { const s = new Set(); return async (id) => !s.has(id) && !!s.add(id); };
const check = (over = {}) => verify({ secrets: [SECRET], headers: sign(SECRET, { id: 'evt_00000001', timestamp: NOW, body }), body, nowSec: NOW, claim: seen(), ...over });
const reason = async (over) => (await check(over)).reason;

test('a signed message verifies; the signature value is fixed', async () => {
  assert.deepEqual(await check(), { ok: true });
  const { createHmac } = await import('node:crypto');
  assert.equal(sign(SECRET, { id: 'evt_00000001', timestamp: NOW, body })['olib-webhook-signature'],
    'v1,' + createHmac('sha256', SECRET).update(`evt_00000001.${NOW}.${body}`).digest('hex'));
});

test('changed body, id, time or secret is refused', async () => {
  const h = sign(SECRET, { id: 'evt_00000001', timestamp: NOW, body });
  assert.equal(await reason({ body: body.replace('40', '90') }), 'bad_signature');
  assert.equal(await reason({ headers: { ...h, 'olib-webhook-id': 'evt_00000002' } }), 'bad_signature');
  assert.equal(await reason({ headers: { ...h, 'olib-webhook-timestamp': String(NOW + 1) } }), 'bad_signature');
  assert.equal(await reason({ secrets: [OLD] }), 'bad_signature');
  assert.equal(await reason({ secrets: [] }), 'bad_signature');
});

test('rotation: old and new secret both work', async () => {
  assert.equal((await check({ secrets: [OLD, SECRET] })).ok, true);
});

test('time window is 300 s both ways', async () => {
  for (const d of [-300, 300]) assert.equal((await check({ nowSec: NOW + d })).ok, true);
  for (const d of [-301, 301, NaN]) assert.equal(await reason({ nowSec: NOW + d }), 'stale');
});

test('a repeat is refused, and a forgery does not use up the id', async () => {
  const claim = seen();
  assert.equal(await reason({ claim, secrets: [OLD] }), 'bad_signature');
  assert.equal((await check({ claim })).ok, true);
  assert.equal(await reason({ claim }), 'duplicate');
});

test('bad headers, oversize body and short secret are refused', async () => {
  assert.equal(await reason({ headers: {} }), 'bad_headers');
  assert.equal(await reason({ body: 'x'.repeat(16 * 1024 + 1) }), 'bad_body');
  assert.throws(() => sign('short', { id: 'evt_00000001', timestamp: NOW, body }), /secret too short/);
});

test('events carry only listed types, fields and plain values', () => {
  const base = { id: 'evt_00000001', type: 'progress.updated', tenantId: 't-1', createdAt: '2026-12-24T00:00:00Z' };
  assert.throws(() => buildEvent({ ...base, type: 'constructor' }), /unknown event type/);
  assert.throws(() => buildEvent({ ...base, data: { email: 'x' } }), /field not allowed/);
  for (const percent of ['a b', 'x@y', {}, Infinity]) assert.throws(() => buildEvent({ ...base, data: { percent } }), /bad value/);
});

test('retry only temporary failures, then stop', () => {
  assert.deepEqual(nextStep(204, 1), { action: 'delivered' });
  assert.deepEqual(nextStep(410, 1), { action: 'disable_endpoint' });
  for (const s of [null, 408, 429, 500, 503]) assert.deepEqual(nextStep(s, 1), { action: 'retry', delaySec: 60 });
  for (const s of [301, 400, 401, 404]) assert.deepEqual(nextStep(s, 1), { action: 'give_up' });
  assert.equal(nextStep(500, RETRY_DELAYS_SEC.length).delaySec, 86400);
  assert.deepEqual(nextStep(500, RETRY_DELAYS_SEC.length + 1), { action: 'give_up' });
});

test('private, local and disguised addresses are not public', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.31.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '255.255.255.255',
    '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001::1', 'example.com', '']) assert.equal(isPublicAddress(ip), false, ip);
  for (const ip of ['93.184.216.34', '172.32.0.1', '2606:4700::1111']) assert.equal(isPublicAddress(ip), true, ip);
});

test('endpoint must be a public https name', () => {
  assert.equal(isAllowedEndpoint('https://hooks.example.com/olib'), true);
  for (const u of ['http://hooks.example.com', 'https://u:p@hooks.example.com', 'https://127.0.0.1/', 'https://2130706433/', 'https://[::1]/',
    'https://localhost/', 'https://a.localhost./', 'https://db.internal/', 'https://intranet/', 'https://hooks.example.com:22/',
    'https://hooks.example.com/#x', 'nonsense', null]) assert.equal(isAllowedEndpoint(u), false, String(u));
});
