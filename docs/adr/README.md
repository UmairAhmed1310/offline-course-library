# Architecture decision records

Task STR-04 asks for decisions on six topics. "Accepted" below is each record's own status line, not a new review.

| Topic | Where it is decided | Status |
|---|---|---|
| Backend | [ADR-0001](ADR-0001-backend-and-hosting.md) | Accepted, free plans only |
| Tenant model | [ADR-0001](ADR-0001-backend-and-hosting.md) section 5; details in [the database notes](../../backend/db/README.md) | Accepted (isolation approach) |
| Sync | [ADR-0001](ADR-0001-backend-and-hosting.md) section 6; details in [the event log](../EVENT-LOG.md) | Accepted with ADR-0001. The device side is not wired |
| Identity | [ADR-0003](ADR-0003-pilot-sign-in.md) | Accepted for the pilot only |
| Embed | [ADR-0007](ADR-0007-embedding.md) | Proposed |
| Deployment levels | [ADR-0008](ADR-0008-deployment-tiers.md) | Proposed |

Other records: [ADR-0002](ADR-0002-zip-reader.md) package reader, [ADR-0004](ADR-0004-package-signing.md) package signing, [ADR-0005](ADR-0005-runtime-split.md) runtime split. The number 0006 is used by the activity sandbox record, which is awaiting merge.
