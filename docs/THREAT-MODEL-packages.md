# Threat model: course packages (PKG-11, first pass)

Status: **prepared for review, not signed off.** The owner and the security reviewer decide. Until then, do not use packages from third parties.
Checked against `main` 8dcc243, including the PKG-06a to 06d practice renderers. PKG-03e (claimed: add a package's course to the library) is **not covered**.

## What is protected
Learner progress and courses on the device; the app page itself; the device's storage space.

## Who might attack
Someone who gives a learner a package file or a saved copy, or edits one on the way. A package is untrusted input. There is no publisher signature check yet, so nothing shows who made a package.

## Defences that held in testing
| Threat | Defence | Test |
|---|---|---|
| Writing outside the package (path tricks) | path and layout rules | `package-security`: paths |
| Damaged or crafted archive | central-directory rules, output cap, CRC-32, asset sha256 | 2000 mutated and 300 cut or random archives: no throw, no different content accepted |
| Damaged saved copy | hashes, then the full validator again | 1000 one-character changes: no throw, no different content accepted |
| Wrong types in JSON | type checks | every JSON value in the golden package replaced with 11 hostile values (except F2) |
| Markup inside activity text | every value escaped | each golden activity value replaced with markup: none reached the output |
| Wrong types reaching a renderer | own-property lookups and cleaning | 10 hostile values at every position: no throw |
| Hostile picture or template | only `assets/` images and CSV; shown with `<img>` as `data:`; CSV with a formula-like cell not offered | renderer tests |

## Open findings
| ID | Severity (my estimate) | Finding | Suggested fix |
|---|---|---|---|
| F1 | Medium | A file named `*.constructor` under `assets/` passes: the type list is looked up with inherited object names. It gets no per-type size limit (the ZIP reader still caps an entry at 25 MB) and is stored. | Use `Object.hasOwn` in `pkLayout` (tried: the test then passes). |
| F2 | Low | An object with its own `toString` in `bloom`, a resource `id` or `url` makes the validator throw. The screen catches it and saves nothing. | Check `typeof` before using a pattern. |
| F3 | Low today | The SVG scan is a list of patterns and can be passed: handler after `/`, namespaced script, encoded `javascript:`, outside style or image links. | The merged renderer shows pictures only through `<img>`, where scripts and outside links do not run. Keep that rule: never inline or as its own page. |
| F4 | High before simulations run, none today | The simulation scan can be passed. No screen runs simulations. | PKG-07 must rely on a sandboxed frame without same-origin access plus a strict content policy, not on the scan. A frame can still navigate itself: test that. |
| F5 | Low | A pointer line naming `constructor` is not reported. | `Object.hasOwn` on the id table (tried: the test then passes). |

The scans are a warning layer. They must not be described as making a package safe.

## Known gaps, already recorded elsewhere
Signature not checked; no Web Worker (a large package freezes the page); packages are not in the Backup screen; the hash check does not detect someone editing the local database.

## Not tested
Any browser but the test runtime (Node), memory or time limits on a phone, image or media decoders, Office and PDF file contents, the live site's content policy, the renderers in a real browser.

## Before third-party packages
1. Fix F1, F2, F5.
2. Extend this review to PKG-03e when it is delivered.
3. Signature check wired.
4. Sign-off by the owner and the security reviewer.
