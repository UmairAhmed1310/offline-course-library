# ADR-0004: Signed package releases (public-key side)

Status: **Accepted by the owner on 2026-12-22.** High tier (security): the security reviewer's review is still needed before merge. Written 2026-12-22 by claude_dev_api01.

## Context
Threat model rows PK-1, PK-2, PK-4 and PK-5 need a way for a client to know that a package came from the publisher, was not changed, and is not an old or withdrawn version. The package format (package schema 2) already lists the sha256 of every asset in `manifest.json`. The browser app does not verify signatures yet.

## Decision
1. **One signed statement per release** (`olib-release/1`), not a signature per file. It names the course id, course version, a `sequence` number, the minimum runtime, a `status` (`current` or `withdrawn`), the issue time, the key id, and the **sha256 of the exact manifest bytes**. The manifest lists every asset hash, so one signature covers every file.
2. **Algorithm: ECDSA P-256 with SHA-256 ("ES256"), fixed in code.** The envelope cannot choose an algorithm. Chosen because browsers' WebCrypto verifies it everywhere, so the same rule can be used in the app later. Ed25519 was considered and left out only for older-browser reasons; recheck if the supported-browser list changes.
3. **Envelope** `{ key_id, payload, signature }`. `payload` is base64url of the exact JSON bytes that were signed; the verifier never re-serialises JSON, so there is no canonical-JSON step to get wrong. Unknown or missing fields are refused.
4. **Order of checks:** shape of envelope, key lookup, key state, signature, and only then the payload contents. Nothing in the payload is trusted before the signature holds.
5. **Key states in the keyring:** `active` (valid for releases issued up to an optional `not_after`), `retired` (still verifies releases issued up to `retired_at`, so old packages keep working), `revoked` (nothing verifies, whatever the date). The keyring holds public keys only; an entry that contains a private part is refused.
6. **Withdrawal and rollback:** a withdrawn release is a new signed release with `status: withdrawn`. A client that remembers the highest `sequence` it installed refuses a lower one. Rolling back means publishing a new release with a higher sequence.
7. **Code:** `backend/packages/release.js` (verify, no network, no files) and `backend/packages/sign.js` (builds an envelope from a private key the caller passes in). Neither reads a key from the environment, a file or the command line. Tests generate throwaway keys in memory.

## Key handling rules (owner decision recorded 2026-12-22: the signing-key owner holds the key)
- The private key is created and kept by the **signing-key owner** on a device or store they control. It is never pasted into a chat, an agent, the repository, Drive or any build log. Agents and CI never hold it.
- Publishing a release is a manual step by the signing-key owner (owner decision 2026-12-22), using an offline script built on `sign.js` or equivalent. Automating it later needs a new decision.
- **Backup (owner decision 2026-12-22):** the signing-key owner holds a backup copy of the key, encrypted and stored separately from the working copy. Limit: one person holds both copies, so this protects against losing a device, not against losing the person or their access. If the owner can, a second `active` key held by another person would close that gap; not decided.
- **Rotation (owner decision 2026-12-22):** rotate whenever the signing-key owner changes. There is no fixed interval; one year after the key is first used, the project reviews whether to rotate (a review point, not an automatic rotation). Steps: add the new public key as `active`, publish new releases with it, then mark the old key `retired` with `retired_at`.
- **Revocation (suspected leak):** mark the key `revoked`, ship the keyring change as an app update, publish releases again with a new key, and tell customers. Releases signed by a revoked key stop installing on every client that has the new keyring.
- **Drill:** rotate and revoke once with a test key and write the result down before the first external distribution (PK-5 test).

## What this does not solve (stated, not hidden)
- **How a client gets the keyring.** In this design it ships with the app code, so a keyring change is a reviewed code change and reaches users only when the app updates (offline devices later). A signed, fetched keyring would be faster to revoke but needs its own root of trust. Open.
- **Clock.** `issued_at` is checked against the device clock (5 minutes of future allowed). A device with a wrong clock can refuse or accept wrongly; the signature and sequence checks do not depend on the clock.
- **Rollback protection needs memory.** `lastSequence` must be stored by the client; a fresh install cannot know it.
- **No client wiring yet.** The browser importer (PKG-03, T7.3) does not call this. This is a tested rule, not a protection yet.
- **Not an accreditation, review or safety statement.** A signature says who published the bytes and that they were not changed. It says nothing about whether the content is reviewed or correct.
- PGlite and Node only; no browser-side test yet.

## Consequences
New packages directory in `backend/`, no new dependency. Threat-model tests named in PK-1 and PK-2 now exist (`tampered_manifest_rejected` and `withdrawn_version_not_served_as_current` as tests 2 and 10). `asset_hash_mismatch_rejected` is covered on the client side by `pkVerify` from PKG-03a; this task checks that the manifest listing those hashes is the signed one.

## Rollback of this change
Delete `backend/packages/`, its test, this ADR and the CHANGELOG line. No stored data, migration or config is involved.
