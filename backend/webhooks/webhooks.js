// INT-05, first slice: signed partner notifications. Pure library: nothing sends or stores anything.
// Signature: HMAC-SHA256 over "<id>.<unix seconds>.<raw body>", header value "v1,<hex>".
import { createHmac, timingSafeEqual } from 'node:crypto';
import { BlockList, isIP } from 'node:net';

export const TOLERANCE_SEC = 300;
export const RETRY_DELAYS_SEC = [60, 300, 1800, 7200, 21600, 86400];
const MAX_BODY = 16 * 1024;
const ID = /^[A-Za-z0-9_-]{8,64}$/;

// Only these event types and data fields can be sent: ids and numbers, never names, emails or answers.
export const EVENTS = {
  'assignment.completed': ['assignment_id', 'membership_id', 'course_id', 'status', 'score_percent'],
  'progress.updated': ['membership_id', 'course_id', 'percent'],
  'package.published': ['course_id', 'version'],
};
const VALUE = /^[A-Za-z0-9._-]{1,128}$/;

export function buildEvent({ id, type, tenantId, createdAt, data }) {
  const allowed = Object.hasOwn(EVENTS, type) ? EVENTS[type] : null;
  if (!allowed) throw new Error('unknown event type');
  if (!ID.test(id ?? '') || !VALUE.test(tenantId ?? '') || Number.isNaN(Date.parse(createdAt))) throw new Error('bad event');
  for (const [k, v] of Object.entries(data ?? {})) {
    if (!allowed.includes(k)) throw new Error(`field not allowed: ${k}`);
    if (!(Number.isFinite(v) || (typeof v === 'string' && VALUE.test(v)))) throw new Error(`bad value: ${k}`);
  }
  return JSON.stringify({ id, type, version: 1, tenant_id: tenantId, created_at: createdAt, data: { ...data } });
}

function mac(secret, id, timestamp, body) {
  if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32) throw new Error('secret too short');
  return createHmac('sha256', secret).update(`${id}.${timestamp}.${body}`).digest('hex');
}

// Sign on EVERY attempt with the current time; keep the same id so the receiver can drop repeats.
export function sign(secret, { id, timestamp, body }) {
  if (!ID.test(id ?? '') || !Number.isSafeInteger(timestamp) || typeof body !== 'string') throw new Error('bad input');
  return { 'olib-webhook-id': id, 'olib-webhook-timestamp': String(timestamp), 'olib-webhook-signature': `v1,${mac(secret, id, timestamp, body)}` };
}

// Receiver side (reference for partners). `body` is the raw text as received, before any JSON parsing.
// `secrets` holds the current and, during rotation, the previous secret.
// `claim(id, seconds)` must atomically return true the first time an id is seen.
export async function verify({ secrets, headers, body, nowSec, claim }) {
  const id = headers?.['olib-webhook-id'];
  const ts = headers?.['olib-webhook-timestamp'];
  const sig = headers?.['olib-webhook-signature'];
  const no = (reason) => ({ ok: false, reason });
  if (typeof id !== 'string' || !ID.test(id) || typeof ts !== 'string' || !/^[0-9]{1,12}$/.test(ts)
      || typeof sig !== 'string' || !/^v1,[0-9a-f]{64}$/.test(sig)) return no('bad_headers');
  if (typeof body !== 'string' || Buffer.byteLength(body) > MAX_BODY) return no('bad_body');
  if (Math.abs(nowSec - Number(ts)) > TOLERANCE_SEC || !Number.isFinite(nowSec)) return no('stale');
  const got = Buffer.from(sig.slice(3), 'hex');
  if (!secrets.some((s) => timingSafeEqual(got, Buffer.from(mac(s, id, ts, body), 'hex')))) return no('bad_signature');
  // Claimed only after the signature is good, so a forger cannot burn ids.
  if (!(await claim(id, 2 * 86400))) return no('duplicate');
  return { ok: true };
}

// What the sender does after attempt number `attempt` (1 = first). status null = network error or timeout.
export function nextStep(status, attempt) {
  if (status >= 200 && status < 300) return { action: 'delivered' };
  if (status === 410) return { action: 'disable_endpoint' };
  const temporary = status === null || status === 408 || status === 429 || (status >= 500 && status < 600);
  const delay = RETRY_DELAYS_SEC[attempt - 1];
  return temporary && delay !== undefined ? { action: 'retry', delaySec: delay } : { action: 'give_up' };
}

// Addresses the sender must never connect to (private, local, link-local, metadata, reserved).
const blocked = new BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]) blocked.addSubnet(a, p, 'ipv4');

// IPv6 is allowed only inside global unicast 2000::/3, minus the 6to4 and Teredo ranges that can hide IPv4.
const global6 = new BlockList(); global6.addSubnet('2000::', 3, 'ipv6');
const hidden6 = new BlockList();
hidden6.addSubnet('2002::', 16, 'ipv6'); hidden6.addSubnet('2001::', 23, 'ipv6');

export function isPublicAddress(ip) {
  const v = isIP(ip ?? '');
  if (v === 4) return !blocked.check(ip, 'ipv4');
  if (v === 6) return global6.check(ip, 'ipv6') && !hidden6.check(ip, 'ipv6');
  return false;
}

// Check at registration. The sender must ALSO resolve the name at send time, check every address with
// isPublicAddress, connect to the checked address and not follow redirects.
export function isAllowedEndpoint(text) {
  if (typeof text !== 'string' || text.length > 500) return false;
  let u; try { u = new URL(text); } catch { return false; }
  const host = u.hostname.replace(/\.$/, '');
  return u.protocol === 'https:' && !u.username && !u.password && !u.hash && (u.port === '' || u.port === '8443')
    && !isIP(host) && !host.startsWith('[') && host.includes('.')
    && !/(^|\.)(localhost|local|internal|home\.arpa)$/.test(host);
}
