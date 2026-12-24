// API-10: the server side of rate limiting. No HTTP server exists yet; the server that is built
// later calls these before it starts the request transaction. See backend/db/README.md.
import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';

// One spelling per client: IPv4 as is, IPv4-mapped IPv6 as IPv4, other IPv6 by its /64 network
// (one subscriber usually holds a whole /64 and could otherwise change address at will).
export function clientNetwork(address) {
  const a = typeof address === 'string' ? address.trim().split('%')[0] : '';
  const kind = isIP(a);
  if (kind === 4) return a;
  if (kind !== 6) throw new Error('invalid_address');
  const [head, tail] = new URL(`http://[${a}]`).hostname.slice(1, -1).split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const g = tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  if (g.slice(0, 5).every((x) => x === '0') && g[5] === 'ffff') {
    const n = parseInt(g[6], 16) * 65536 + parseInt(g[7], 16);
    return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
  }
  return g.slice(0, 4).join(':') + '::/64';
}

// Turn a network address into the key for an address limit. The raw address is never stored.
// The secret comes from the server's secret store at run time; it is never in the repository.
export function addressKey(address, secret) {
  const network = clientNetwork(address);
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('weak_secret');
  return createHmac('sha256', secret).update(network).digest('hex');
}

// checks: [{ name, key }], narrowest first (member before tenant). Stops at the first refusal, so a
// single stuck client does not use up its tenant's allowance. `take` must commit on its own.
// An error from `take` is not caught: the caller must refuse the request.
export async function checkLimits(take, checks) {
  if (!Array.isArray(checks) || checks.length === 0) throw new Error('no_limits_given');
  for (const { name, key } of checks) {
    const r = await take(name, key);
    if (!r || r.allowed !== true) {
      return { allowed: false, limit: name, retryAfterSeconds: Math.max(1, Math.ceil(Number(r?.retry_after_seconds) || 60)) };
    }
  }
  return { allowed: true };
}

// `db` needs a transaction(fn) method whose tx has exec(sql) and query(sql, params).
export const dbTake = (db) => (name, key) => db.transaction(async (tx) => {
  await tx.exec('set local role app_limiter');
  return (await tx.query('select app.take_rate_limit($1, $2) r', [name, key])).rows[0].r;
});

// The reply for a refused request. It does not say which limit was hit.
export function tooManyRequests(result) {
  const seconds = result.retryAfterSeconds;
  return {
    status: 429,
    headers: { 'Retry-After': String(seconds), 'Cache-Control': 'no-store', 'Content-Type': 'application/json' },
    body: { error: 'rate_limited', retry_after_seconds: seconds },
  };
}
