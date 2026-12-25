# Containerised reference deployment (design)

**Task:** DEP-05 · **Status:** design note only. **No image, compose file or script exists, and nothing was run.** Building waits for a written customer requirement (`docs/SELF-HOST-DISCOVERY.md`).

## 1. Scope
One customer, one server, Docker Compose. No Kubernetes and no high availability: a server failure stops the service until it is restored. Learners keep studying what is already downloaded.

## 2. Services
| Service | Holds | State to back up |
|---|---|---|
| Web server | The static app and TLS | Certificates |
| API service (**does not exist yet**) | Sign-in checks, sync, assignments | None |
| Database (Postgres) | Tenant data | Yes |
| Object storage | Published course packages | Yes |
| Identity | The customer's own OIDC provider | Theirs |

- The web server must send the same security headers as `vercel.json`. A test must compare them, so the two cannot drift.
- `backend/db/migrations` were written for the platform chosen in ADR-0001. Running them on a plain Postgres must be tried before any promise.
- Only the web server is reachable from outside.

## 3. The bundle
A versioned archive: images pinned by digest, compose file, configuration template, migration and backup scripts, a list of third-party components and licences, and a signed file list (`docs/DISCONNECTED-LICENSING.md`, section 3). It can be installed with no internet access.

The customer supplies secrets and keys through files readable only by the services. None is inside the bundle or an image.

## 4. Health and logs
| Check | Passes when |
|---|---|
| Alive | The process answers |
| Ready | Database reachable, migrations at the expected number, storage writable |

Logs go to the customer's own system, without tokens, answers or course text. Nothing is sent to us.

## 5. Backup, restore and upgrade
1. **Backup:** database dump and stored packages together, with the version they belong to. The customer keeps copies off the server.
2. **Restore:** onto an empty server with the same version, then health checks.
3. **Upgrade:** preflight (supported starting version, disk space, recent restorable backup), apply, check health.
4. **Failure:** restore the backup and the previous images. Do not rely on down migrations.

## 6. Acceptance criteria for a future build
- A clean server with no internet access reaches "ready" from the bundle alone.
- Restore onto a second clean server gives the same records.
- Upgrade from the previous version keeps the data; a forced failure ends on the previous version.
- A changed file in the bundle stops the install.
- A scan finds no secret in the bundle or images.
- Response headers match `vercel.json`.

## 7. Before building
The API service, a written requirement, a signed order, and the customer's operating system, data location and support access.
