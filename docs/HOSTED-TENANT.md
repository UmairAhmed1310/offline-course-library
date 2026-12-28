# Hosted branded tenant

**Task:** DEP-02 · **Status:** draft, not reviewed, **not wired**. The deployed app behaves the same on every host name. No domain has been connected and nothing here was tried in a browser.

## What exists
| File | Purpose |
|---|---|
| `tools/hosted-tenant.mjs` | Checks the registry, looks up a host, builds a tenant's web manifest, runs static checks |
| `config/hosting/tenants.example.json` | A fictional registry |
| `config/hosting/tenants/<id>.json` | One `olib-tenant-config/1` file per tenant (`docs/TENANT-CONFIG.md`) |

```sh
node tools/hosted-tenant.mjs check config/hosting/tenants.example.json [previous-registry.json]
node tools/hosted-tenant.mjs manifest config/hosting/tenants.example.json example-centre
```

## Rules
- Each tenant has its own host name. Lookup is exact and fails closed: an unknown, pending or retired host gets no tenant.
- A host name chooses branding only. **It is never authentication or tenant authorisation**: the server derives the tenant from the signed-in user.
- A browser keeps saved data per origin. So tenants on different hosts do not share it, and **a host that served a tenant is never given to another**: its entry is marked `retired` and stays. Removing, reassigning or reviving it fails the history check. Give the previous registry to `check`, or that rule is not tested.
- A real registry names customers. **Keep it out of the public repository.** Anything the deployed site serves is public.
- Rollback: a new revision with the earlier content, except that added hosts stay, as `retired`.

## Onboarding a domain (not yet tried)
1. **Plan first.** Vercel's Hobby (free) plan is for non-commercial personal use only ([fair use guidelines](https://vercel.com/docs/limits/fair-use-guidelines), read 23 December 2026). A paying customer needs a paid plan or another host. This is the owner's decision.
2. Agree the host name. Prefer it before learners start: see "Changing a host".
3. Add the entry as `pending`, add the tenant file, run `check`.
4. Add the domain in the hosting dashboard; the customer creates the DNS record the host asks for. Wait for verification and a valid certificate.
5. Run the acceptance checks, then set `active`.

## Acceptance checks (all manual, all not run)
| # | Check |
|---|---|
| 1 | `https://<host>/` loads with a valid certificate and no "Refused to..." message in the console |
| 2 | Name, colour and installed app name are the tenant's (**fails until wiring and CFG-02 exist**) |
| 3 | Install as an app; reopen in flight mode; open a course; finish a recap; progress is still there after restart |
| 4 | Back up on this host, restore on a clean browser |
| 5 | A course imported on tenant A's host does not appear on tenant B's |
| 6 | Repeat 1 to 4 on each supported browser, including a real phone |

## Changing a host
Saved courses and progress do **not** follow a learner to a new host. Before a change, each learner makes a full backup on the old host and restores it on the new one. Keep the old host serving until then.

## Offboarding
Tell learners to make a backup, mark the entry `retired`, and have the customer remove the DNS record as well as removing the domain from the hosting project. A DNS record left pointing at a host that no longer claims it can be taken over.

## Still to do
- **Hookup:** `tenant-brand.js` exists but no page loads it. Hooking it up needs a `<script src="tenant-brand.js" defer>` tag, `data-brand-name`, `data-brand-logo` (a hidden `img`) and `data-brand-attribution` elements in `index.html`, and `tenant-brand.js` in the service worker's shell list (with a new cache version). Then try it in a browser, online and offline.
- **Brand file:** `node tools/hosted-tenant.mjs brand <registry.json> <tenant-id>` prints it. Publish it as `tenants-public/<host>.json`, and delete it when the tenant is retired. It is public. It holds the host, name, colour, logo path and attribution switch (`olib-brand/2`; `/1` is still read).
- The loader sets the page title, marked name elements and the browser bar colour. It also sets the app's accent colour (`--ac`), and fills `data-brand-logo` and hides `data-brand-attribution` elements. The app does not have those two elements yet. It does not change the installed app's name (per-host manifest, below).
- **Per-host manifest:** serving a different `/manifest.webmanifest` per host needs a change to `vercel.json` or the file layout. Not designed or tested.
- **Theme (CFG-02, part 1):** the accent is adjusted when needed so that white button text stays readable and outlines show on dark pages, so a very light or very dark brand colour looks different in the app; the browser bar keeps the exact colour, and the standard blue is not overridden. Small accent-coloured text on dark pages is still below 4.5:1, as with the standard colour. A logo file must be committed under `assets/` (it is public, so do not name the folder after a customer) and is not guaranteed offline. Typography is not configurable.
- Tenant data isolation on a server is API-04, not this task.
