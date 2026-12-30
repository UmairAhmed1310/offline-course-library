# Threat model: course packages (PKG-11, first pass)

Status: **prepared for review, not signed off.** The owner and the security reviewer decide. Until then, do not use packages from third parties.
Checked against `main` a12a6b7 plus the PKG-03e delivery and the F1, F2 and F5 fixes. PKG-03e (add a saved package's course to the library) is covered below.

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
| Wrong types in JSON | type checks | every JSON value in the golden package replaced with 11 hostile values, and with an object that has its own `toString` |
| Markup inside activity text | every value escaped | each golden activity value replaced with markup: none reached the output |
| Wrong types reaching a renderer | own-property lookups and cleaning | 10 hostile values at every position: no throw |
| Hostile picture or template | only `assets/` images and CSV; shown with `<img>` as `data:`; CSV with a formula-like cell not offered | renderer tests |

## Fixed (awaiting review)
- F1 (was Medium): a file named `*.constructor` under `assets/` passed the type list. The list now uses own names only. A package stored earlier with such a file no longer passes the stored-record check.
- F2 (was Low): an object with its own `toString` could make the validator throw. Text is now required in `bloom`, a resource `id` and `url`, so a list holding one valid string is refused too.
- F5 (was Low): a pointer line naming `constructor` was not reported.
- F6 (was Low): the `# heading` of `course.md` decides the library ID and did not have to match the manifest title, so a package could update a differently named course. The two must now be equal. A package saved earlier is not checked again when opened.
- F7 (was Low): a package could state that its course was reviewed. A course added from a package now carries `pkg: true`, and its page says "the package says it was reviewed … (not verified)". The mark is kept in backups. It is lost if the course is exported as a `.md` file and imported again, or if an older version of the app restores the backup. A course added before this change has no mark.

## Open findings
| ID | Severity (my estimate) | Finding | Suggested fix |
|---|---|---|---|
| F3 | Fixed, awaiting security review | Was: the SVG scan was a list of patterns and could be passed. Now: an allow-list of drawing elements, links and `url()` only to `#ids` in the same file, and markup the check cannot read is refused. It is still a hand-written reader, not a browser’s XML parser. | Keep showing pictures only through `<img>`: never inline or as its own page. |
| F4 | High before simulations run, none today | The simulation scan can be passed. No screen runs simulations. | PKG-07 must rely on a sandboxed frame without same-origin access plus a strict content policy, not on the scan. A frame can still navigate itself: test that. |

The scans are a warning layer. They must not be described as making a package safe.

## Adding a package's course (PKG-03e)
The course text takes the same path as a picked `.md` file: parser, preview, confirmation. Nothing is added before the learner confirms, and another profile's course is not changed. Hostile markup inserted at every line of the golden `course.md` (2691 variants) never made the parser throw, and no script, image or event handler reached the rendered sections. That was a pattern check in Node, not a proof. Findings: F6 and F7 (both fixed).

## Known gaps, already recorded elsewhere
Signature not checked; packages are not in the Backup screen; the hash check does not detect someone editing the local database.

## Not tested
Any browser but the test runtime (Node), memory or time limits on a phone, image or media decoders, Office and PDF file contents, the live site's content policy, the renderers in a real browser. The background checking code (RT-06) has not been security reviewed here.

## Before third-party packages
1. Review the F1, F2 and F5 fixes.
2. Review the F6 and F7 fixes.
3. Signature check wired.
4. Sign-off by the owner and the security reviewer.
