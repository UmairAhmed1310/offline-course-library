# Hosted branded tenant

**Task:** DEP-02 · **Status:** implementation slices merged; no customer domain or production tenant has been onboarded. The app now applies validated same-origin tenant branding and selects a generated per-host PWA manifest. Browser, DNS/TLS and real-device acceptance remain unrun.

## What exists
| File | Purpose |
|---|---|
| `tools/hosted-tenant.mjs` | Validates the private registry/config and generates public brand and manifest artifacts |
| `tenant-brand.js` | Loads only the current host's public brand file and selects that host's manifest |
| `config/hosting/tenants.example.json` | Fictional registry for tests and examples |
| `config/hosting/tenants/<id>.json` | One `olib-tenant-config/1` file per tenant (`docs/TENANT-CONFIG.md`) |

Check the registry and generate artifacts into a deployment staging directory:

```sh
node tools/hosted-tenant.mjs check config/hosting/tenants.example.json [previous-registry.json]
mkdir -p ./tenants-public
node tools/hosted-tenant.mjs brand config/hosting/tenants.example.json example-centre > ./tenants-public/learn.example.org.json
node tools/hosted-tenant.mjs manifest config/hosting/tenants.example.json example-centre
node tools/hosted-tenant.mjs manifest config/hosting/tenants.example.json example-centre --out ./tenants-public
```

The final command writes `<host>.webmanifest` (for the example, `learn.example.org.webmanifest`) into the explicit output directory. Publish only generated public artifacts such as `<host>.json` and `<host>.webmanifest` under `/tenants-public/`. Never publish the registry or tenant config files. The command only generates an artifact for an active tenant; pending, retired, invalid and unknown tenants fail closed.

## Rules
- Each tenant has its own host name. Lookup is exact and fails closed: an unknown, pending or retired host gets no tenant.
- A host name chooses public branding and a PWA manifest only. **It is never authentication or tenant authorisation**: the server must derive the tenant from the signed-in user.
- A browser keeps saved data per origin. Tenants on different hosts do not share it. A host that served a tenant is never given to another: its entry is marked `retired` and stays. Removing, reassigning or reviving it fails the history check. Give the previous registry to `check`, or that rule is not tested.
- A real registry names customers. **Keep it out of the public repository.** Anything the deployed site serves is public.
- Rollback: publish a new revision with the earlier content, except added hosts stay as `retired`.

## Manifest and offline behavior
- The platform keeps `/manifest.webmanifest`.
- After a valid current-host brand file loads, the page selects `/tenants-public/<host>.webmanifest`. Invalid/missing brand data leaves the platform manifest selected.
- The service worker caches a validly named tenant manifest only for its own origin. Tenant hosts therefore have separate browser and service-worker caches; cross-origin requests are not intercepted.
- Tenant public artifacts use revalidation cache headers. Regenerate and publish the manifest when tenant name, locale or primary colour changes.

## Onboarding a domain (not yet tried)
1. **Plan first.** Vercel's Hobby (free) plan is for non-commercial personal use only ([fair use guidelines](https://vercel.com/docs/limits/fair-use-guidelines), read 23 December 2026). A paying customer needs a paid plan or another host. This is the owner's decision.
2. Agree the host name before learners start; see "Changing a host".
3. Add the entry as `pending`, add the private tenant config, and run `check` with the previous registry.
4. Generate the brand JSON and manifest into the public staging directory. Review both outputs for public information only.
5. Add the domain in the hosting dashboard; the customer creates the requested DNS record. Wait for verification and a valid certificate.
6. Run the acceptance checks, then set the entry to `active` and regenerate/publish its public artifacts.

## Acceptance checks (all manual, all not run)
| # | Check |
|---|---|
| 1 | `https://<host>/` loads with a valid certificate and no console security errors |
| 2 | Name, colour, logo and installed app name are the tenant's |
| 3 | Install as an app; reopen in flight mode; open a course; finish a recap; progress remains after restart |
| 4 | Back up on this host, restore on a clean browser |
| 5 | A course imported on tenant A's host does not appear on tenant B's |
| 6 | Repeat 1 to 4 on each supported browser, including a real phone |

## Changing a host
Saved courses and progress do **not** follow a learner to a new host. Before a change, each learner makes a full backup on the old host and restores it on the new one. Keep the old host serving until then.

## Offboarding
Tell learners to make a backup, mark the entry `retired`, and have the customer remove the DNS record and the domain from the hosting project. A DNS record left pointing at a host that no longer claims it can be taken over.

## Remaining limits
- No real customer registry, customer host, DNS/TLS setup or production deployment is included.
- The brand loader applies name, colour, logo and attribution flags where matching UI elements exist. The current app does not yet provide every tenant-configurable setting; typography and feature flags are not dynamically applied.
- Tenant data isolation on a server is API-04, not this task. A static host-to-brand lookup does not prove tenant isolation.
