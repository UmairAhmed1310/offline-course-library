# Decision log

One line per decision, newest last. It records what a file or note already says; it is not a signed approval. No personal names: use roles. Add a line when a decision is made; do not rewrite old ones.

| Date | Decision | By | Source |
|---|---|---|---|
| 2026-12-18 | Backend and hosting design accepted, on free plans only | Owner | [ADR-0001](adr/ADR-0001-backend-and-hosting.md) |
| 2026-12-21 | Package reader: own reader with native inflate in a same-origin worker | Git expert, delegated by the owner | [ADR-0002](adr/ADR-0002-zip-reader.md) |
| 2026-12-21 | Pilot sign-in is email, for the pilot only; an institution's own provider first if it has one | Owner | [ADR-0003](adr/ADR-0003-pilot-sign-in.md), ADR-0001 section 9 |
| 2026-12-21 | One named person holds the admin credentials, outside the repository | Owner | ADR-0001 section 9 |
| 2026-12-21 | The full backup file may keep diagnostic answer keys | Owner | ADR-0001 section 9 |
| 2026-12-21 | Inline scripts are allowed by hash, not `'unsafe-inline'` | Owner | [Security headers](SECURITY-HEADERS.md) |
| 2026-12-22 | Signed releases accepted; the signing-key owner holds the key and publishes by hand. Security review was still required | Owner | [ADR-0004](adr/ADR-0004-package-signing.md) |
| 2026-12-29 | First customer segment and buyer chosen (details kept outside the public repository) | Owner and reviewer | Shared notes, STR-01 |

## Waiting for a decision
| Subject | Record |
|---|---|
| Splitting the app into separate files | [ADR-0005](adr/ADR-0005-runtime-split.md) still says Proposed |
| Embedding, and deployment levels | ADR-0007 and ADR-0008, delivered with STR-04, not merged yet |
| Paid plans, needed before a paying customer | ADR-0008 section 2 |
