// Maps a verified token to a row in app.users. Runs through the app_identity database role only.
// `run` is an async function (sql, params) => rows, bound to a connection that acts as app_identity.
// Policy (ADR-0003): no automatic account linking. Different issuer or subject = different user.
// No email address or name is stored.
import { AuthError } from './jwt.js';

export function checkClaims(claims, allowedIssuers) {
  if (!Array.isArray(allowedIssuers) || !allowedIssuers.includes(claims?.iss)) throw new AuthError('issuer_not_allowed');
  // The provider says the address is not verified: do not let this identity in.
  if (claims.email_verified === false) throw new AuthError('email_not_verified');
}

export async function resolveUser(run, claims, { allowedIssuers, createIfMissing = true } = {}) {
  checkClaims(claims, allowedIssuers);
  const rows = await run('select id, status from app.users where auth_issuer = $1 and auth_subject = $2', [claims.iss, claims.sub]);
  let user = rows[0];
  if (!user && createIfMissing) {
    // Race-safe: two first requests at once end with one row.
    const ins = await run(
      `insert into app.users (auth_issuer, auth_subject, kind) values ($1, $2, 'person')
       on conflict (auth_issuer, auth_subject) do update set auth_issuer = excluded.auth_issuer
       returning id, status`, [claims.iss, claims.sub]);
    user = ins[0];
  }
  if (!user) throw new AuthError('unknown_user');
  if (user.status !== 'active') throw new AuthError('user_disabled');
  return user.id;
}

// Verify, then resolve. The caller then starts the request with app.begin_request(userId, tenantId),
// where tenantId is the tenant the user CHOSE; begin_request refuses it unless the user has an
// active membership there. A tenant named inside the token is never used.
export async function authenticate(token, { verify, run, allowedIssuers, createIfMissing }) {
  const { claims } = await verify(token); // verify may first have to download the key set
  const userId = await resolveUser(run, claims, { allowedIssuers, createIfMissing });
  return { userId, claims };
}
