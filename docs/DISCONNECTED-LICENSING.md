# Disconnected licensing and updates (design)

**Task:** DEP-06 · **Status:** design approved as reported by the owner (24 December 2026). **Nothing here is built.** Building waits for a written customer requirement (`docs/SELF-HOST-DISCOVERY.md`). Signing and licensing are high tier: code needs review by the owner and security reviewer before merge.

## What this can and cannot do
A signed licence proves that we issued it and that it was not edited. **It cannot stop a customer who controls the server** from changing the program or the clock. It records the agreement; the contract enforces it. It is not copy protection.

## 1. Licence file: proposed `olib-licence/1`
Same envelope as a package release (ADR-0004): `{ payload, key_id, signature }`, ES256, verified over the exact signed bytes.

| Payload field | Meaning |
|---|---|
| `schema`, `key_id` | Contract version and signing key |
| `licence_id`, `customer_ref` | Opaque references, no names |
| `sequence` | Rises with each issue; a lower one is refused |
| `issued_at`, `not_before`, `expires_at` | Term, in UTC |
| `max_learners` | Agreed size |

- The licence key is **not** the package release key, and each verifier accepts only its own keyring and schema.
- Private keys stay offline with the key holder. Only public keys ship.
- Unknown fields, unknown keys and bad signatures are refused. A refused file never replaces a working licence.

## 2. Renewal, expiry and revocation
| State | Proposed behaviour |
|---|---|
| Valid | Everything works; warn administrators 90 days before expiry |
| Expired, first 30 days | Everything works; warn administrators |
| Expired after that | No new users, assignments or course imports |
| Always | Learners can study and export; administrators can export and back up |

- A licence problem never deletes data or blocks study.
- Renewal is a new file with a higher `sequence`, carried in by hand.
- **Revocation cannot be pushed to a disconnected site.** Limit exposure with terms of at most 12 months; a key revocation list travels in the next update.
- Clock rollback: keep the latest time seen and warn when the clock is earlier. A restore or reinstall defeats this.

## 3. Updates
An update bundle is a signed list: version, versions it upgrades from, `sequence`, and the SHA-256 of every file. It uses a third key, for releases of the program.

1. Carry the bundle in; verify the signature and every hash before unpacking anything into place.
2. Refuse an older or equal `sequence` and an unsupported starting version.
3. Back up, and prove the backup restores.
4. Apply migrations, run health checks.
5. On failure restore the backup. Down migrations can destroy data (`backend/db/README.md`), so they are not the rollback.

Security fixes reach the site only when someone carries them in. The agreement must name who does that and how fast.

## 4. Audit
Record locally each licence or update import: time, file hash, `licence_id` or version, result code, and the acting administrator's internal id. Nothing is sent to us.

## 5. Acceptance criteria for a future build
- Refused: edited payload, wrong key, package-release key, unknown field, lower `sequence`, not yet valid.
- Each state in section 2 behaves as listed, with no network.
- A bundle with one changed byte changes nothing on the server.
- A failed migration ends with the old version running and its data intact.
- Key rotation and revocation are exercised with throwaway keys.

## 6. Decisions (24 December 2026)
1. The owner holds the licence key and the program release key offline, with one secure backup. No private key enters a chat, this repository or Drive.
2. The expiry behaviour in section 2 and the 12-month maximum term are accepted as a starting point, subject to legal advice.
