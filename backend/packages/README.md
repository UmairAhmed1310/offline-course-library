# backend/packages
Public-key verification of signed package releases (API-05). See docs/adr/ADR-0004-package-signing.md.
- release.js: verifyRelease(envelope, manifestBytes, { keyring, runtime, now, lastSequence }). Fails closed with PackageError (message = code only).
- sign.js: signRelease(fields, manifestBytes, privateKey, keyId). For the signing-key owner's offline tool and tests with throwaway keys. Never put a production key in the repository, a chat or a log.
- Run: cd backend and npm test.
- Publishing a verified release to the registry: `ops/REGISTRY.md`.
