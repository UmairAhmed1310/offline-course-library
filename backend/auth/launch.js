// INT-01: one-time embed launch codes. Library only: no HTTP server, nothing calls this yet.
// The code is a bearer secret: whoever holds it first can use it, once, for a short time.
// Send it to the app in the URL FRAGMENT (never the query string), and never log it.
import { createHash, randomBytes } from 'node:crypto';
import { AuthError } from './jwt.js';
import { randomToken } from './oidc.js';

const CODE = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes, base64url

function hashCode(code) {
  if (typeof code !== 'string' || !CODE.test(code)) throw new AuthError('launch_invalid');
  return createHash('sha256').update(code).digest('hex');
}

// `run` must act as app_request inside a request already started with app.begin_request.
// `allowedOrigins` is the tenant's list, taken from server-side configuration, never from the request.
export async function issueLaunch(run, { membershipId, parentOrigin, allowedOrigins, courseId = null, ttlSec = 60 }, rng = randomBytes) {
  if (!Array.isArray(allowedOrigins) || !allowedOrigins.includes(parentOrigin)) throw new AuthError('origin_not_allowed');
  const code = randomToken(32, rng);
  const rows = await run('select app.create_embed_launch($1, $2, $3, $4, $5) as expires_at',
    [hashCode(code), membershipId, parentOrigin, courseId, ttlSec]);
  return { code, expiresAt: rows[0].expires_at };
}

// `run` must act as app_identity. Every failure looks the same to the caller.
// Next step for the server: create its session, then app.begin_request(userId, tenantId) per request.
export async function redeemLaunch(run, code) {
  const rows = await run('select * from app.redeem_embed_launch($1)', [hashCode(code)]);
  const r = rows[0];
  if (!r) throw new AuthError('launch_invalid');
  return { userId: r.user_id, tenantId: r.tenant_id, parentOrigin: r.parent_origin, courseId: r.course_id };
}
