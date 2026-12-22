# ADR-0002: How the app reads a course package (.olib.zip)

| | |
|---|---|
| **Status** | **Accepted (21 Dec 2026):** the owner delegated the choice to the git expert, who took the ADR's own recommendations (section 8). The owner reports that the security reviewer approved the PR that merged this ADR. No code is changed by this ADR |
| **Date** | 21 December 2026 |
| **Task** | PKG-03b, step 1 (blueprint Phase 2, section 5.3). Follows PKG-03a (`pkValidate`, merged at `b882d76`) |
| **Decision owner** | The owner |
| **Base** | `main` at `b882d76` |

Evidence labels: **[tested]** = I ran it on 21 Dec 2026 (Node 22, fflate 0.8.4, crafted archives made with Python's `zipfile`); **[npm]** = read from the npm registry on 21 Dec 2026; **[assumed]** = not checked; **[recheck]** = verify before relying on it.

## 1. Context

`pkValidate` judges a list of entries that something else has already read from the archive. Nothing reads a ZIP yet. The blueprint (5.3) asks for a maintained, pinned ZIP implementation that runs in a Web Worker with resource limits, and says `DecompressionStream` alone is not a complete ZIP security solution. The app is a static, build-free single page with no runtime dependencies today.

The reader must give `pkValidate` honest facts: the real path, the real sizes, whether the entry is a link or encrypted, and bytes that match the archive's CRC-32. It must never expand more than a hard cap, whatever the archive claims.

## 2. What I tested (fflate, the smallest maintained candidate) [tested]

| # | Crafted archive | Result with fflate | Meaning |
|---|---|---|---|
| 1 | Two entries named `a.txt` | `unzipSync` returns one `a.txt` holding the **second** file; the first is lost without a warning. The `filter` callback does see both | A duplicate must be caught by our own scan |
| 2 | Names `../evil.txt`, `a\b.txt`, `/abs.txt` | Returned unchanged | The library does no path safety; `pkPath` must do it |
| 3 | Encryption flag set in the headers | Extracted without complaint (the flag is ignored; `filter` does not expose flags) | Encrypted and link entries cannot be detected through the library API |
| 4 | Declared size 100, real data 5,000,000 bytes | `unzipSync` returns 100 bytes, **no error** (silent truncation). `inflateSync` with a small `out` buffer does the same | A truncated `course.md` or activity would pass unless we check the CRC-32. fflate does not check it |
| 5 | Declared size 4 GB, tiny data | Throws "invalid zip data" | Fails closed |
| 6 | 100 MB of zeros (97 KB archive) | `unzipSync` with no filter: allocates and returns 100 MB (0.7 s). With a `filter` that rejects on declared size: nothing allocated | Declared sizes can be used as a gate, but only honest ones |
| 7 | Same bomb, streaming `Inflate`, cap 1 MB | Compressed input pushed in 1 KB chunks: stops at 1.04 MB. In 64 KB chunks: 67 MB produced before the cap is noticed | A cap is only as tight as the chunk size times about 1000 (the maximum deflate expansion). Use small chunks |
| 8 | Same bomb, native `DecompressionStream('deflate-raw')`, cancel at 1 MB | Stops at 1.0 MB in 9 ms | The native stream enforces a cap precisely |

Conclusion: **no library on its own gives us the guarantees we need.** The policy (duplicates, names, flags, sizes, ratios, CRC, overlap) has to be our own code. The library question is only: what inflates the compressed bytes?

## 3. Options

| | A. fflate `unzipSync`/`Unzip` for everything | B. zip.js 2.28.0 | C. Our own central-directory reader, inflate by native `DecompressionStream` | D. Our own reader, inflate by fflate `Inflate` (streaming, small chunks) |
|---|---|---|---|---|
| Licence | MIT [npm] | BSD-3-Clause [npm] | none needed | MIT [npm] |
| Size added | 34 KB raw, 13 KB gzip (UMD build) [tested] | 212 KB raw, 91 KB gzip (`zip-fs.min.js`) [tested]; the full package is 8.9 MB unpacked [npm] | 0 | 34 KB raw, 13 KB gzip |
| Newest release | 0.8.4, 7 Dec 2026 (14 days old) [npm]; 0.8.3 was 16 May 2026 | 2.28.0, 20 Dec 2026 (1 day old, under the 14-day rule); 2.27.0 is 14 Dec [npm] | n/a | as A |
| Duplicates, flags, CRC, names | **Fails** (tests 1, 3, 4) | Exposes more fields (encrypted, directory, attributes); not tested by me | Ours | Ours |
| Hard cap on real output | Weak (tests 4, 6, 7) | Not tested by me | Precise (test 8) | Good with small chunks (test 7) |
| Browser support | Any browser with ES2015 [assumed] | Uses workers, streams and an optional WebAssembly module [assumed] | `deflate-raw` in `DecompressionStream`: Chrome and Edge 103, Opera 89, Firefox 113, Safari and iOS Safari 16.4, Samsung Internet 20 [rechecked on caniuse, 21 Dec 2026; the first draft said Chrome and Edge 80, which is the older zlib-only support: Chrome 80 to 102 have `DecompressionStream` but throw on `deflate-raw`] | As A |
| Supply chain | One small dependency, pin by hash | Large; bundles workers and a `.wasm` file | None | One small dependency, pin by hash |

## 4. Decision (proposed)

**Option C now, with option D as the documented fallback.**

1. Write our own small central-directory reader in the CORE block: pure, no DOM, no dependency, tested with the same crafted archives as section 2 plus the generator's golden `.olib.zip`. It rejects: more than one end-of-central-directory record or one not at the end; entry count over the limit; entries that overlap or point outside the file; a local header whose name or sizes disagree with the central directory; methods other than stored (0) and deflate (8); the encryption bits (0 and 6); link entries (Unix mode in the external attributes) and directory tricks; ZIP64 (not needed for packages under 100 MB, so reject it for now); duplicate names (also by case); and the declared-size and ratio limits that `pkValidate` already knows.
2. Inflate each entry with `DecompressionStream('deflate-raw')`, cancel at the declared size plus one byte, and require: output length equals the declared size, and CRC-32 equals the header's. A mismatch rejects the whole package. (CRC-32 is about 10 lines of code.)
3. Feed the result to `pkVerify` (which adds the sha256 check), then show a preview and ask the learner to confirm before anything is stored (blueprint 5.3 step 10). Storage is PKG-04.
4. Run the reader in a Web Worker with a time limit, as the blueprint says. **Interaction to settle first:** a worker created from a Blob needs `worker-src blob:` in the Content-Security-Policy (T1.16, `vercel.json`, a gate file). Until T1.16 exists, a same-origin worker file would have to be added to the service-worker shell list (`sw.js`, also a gate file). Both are gate-file changes and need the owner's approval.
5. If a browser in the support matrix (RT-08) lacks `deflate-raw`, use option D: vendor one pinned build of fflate (exact version, file sha256 recorded in `docs/`), and push compressed bytes in chunks of 256 bytes or less so that overshoot stays under about 0.3 MB. Do not add fflate until a real browser needs it.

Why not A or B: tests 1, 3 and 4 show that the library API hides exactly the facts we must check, so we would write option C's reader anyway, and then carry the library for no benefit. zip.js is 7 times larger, has a one-day-old release, and brings workers and a WebAssembly file into an app that is deliberately build-free.

## 5. Consequences and risks

- **No new dependency** in the default path, so no supply-chain exposure, no change to `package.json`, and no new file in the service-worker shell. [assumed until the Blob-worker question in 4.4 is settled]
- **We own a parser.** Parsers are where ZIP bugs live. Mitigations: the reader is small and pure; it is tested with crafted and fuzzed archives (truncated, flipped bytes, huge counts, overlaps, wrong EOCD); a failure rejects the package and never repairs it; the security reviewer reads it before merge. The generator's own `.olib.zip` files are the golden inputs.
- **Old browsers** without `deflate-raw` cannot open packages until option D is added. The app still works with plain Markdown courses, as today.
- **Memory:** an entry is held in memory while it is checked. The 100 MB hard cap and the per-file limits in `pkValidate` bound this; on a low-memory phone the budget may need to be lower. [assumed; to be measured in RT-09]
- This ADR does not cover signing (who holds the publisher key). `pkValidate` reports `signature: 'not-checked'` until that is decided.

## 6. Decisions needed from the owner

1. Accept option C with D as fallback, or ask for D first (vendored fflate now).
2. Worker approach (4.4): allow a CSP change when T1.16 is built, or a same-origin worker file plus a shell-list change in `sw.js`. Until then I would build the reader without a worker and add the worker later.
3. Minimum browser versions to support for opening packages (affects 4.5).

## 7. What I did not check

- zip.js behaviour on the crafted archives (I measured its size and read its metadata only).
- Real-browser behaviour of `DecompressionStream` on iOS Safari and on older Android WebViews. caniuse figures must be rechecked before decision 3.
- fflate on archives larger than 100 MB, ZIP64 and archives with a comment or a prefix (self-extracting stubs).
- Any claim of security: this is a design proposal with the experiments above.

## 8. Decisions (21 December 2026)

The owner asked for the best option on each open item. These follow the recommendations in sections 4 and 6. The owner may overrule any of them; a change is a new dated line here.

1. **Reader and inflate: option C, with option D as the documented fallback.** Our own central-directory reader in CORE, inflate with the native `DecompressionStream('deflate-raw')`, no new dependency. fflate is added (one pinned version, file sha256 recorded in `docs/`) only if the browser matrix (RT-08) shows a supported device without `deflate-raw`.
2. **Worker: a same-origin worker file, not a Blob worker.** The CSP direction for T1.16 is `worker-src 'self'` with no `blob:`, because `blob:` lets the page create its own scripts. Order of work: first the reader as a pure function that runs without a worker; then the worker file and its shell-list entry in `sw.js` as a separate gate-file task, reviewed on its own.
3. **Browsers: detect the feature, do not sniff versions.** If `DecompressionStream('deflate-raw')` is missing, the import screen says so and plain Markdown courses keep working. The floor is what RT-08 confirms. The figures in section 3 (Chrome and Edge 103 [corrected 21 Dec 2026; was 80], Firefox 113, Safari 16.4) are **[recheck]** on caniuse before the reader is merged. **Owner decision, 21 Dec 2026: this floor is accepted for now** (Chrome and Edge 103, Firefox 113, Safari and iOS 16.4); the fflate fallback is not built now and is reconsidered only if the browser matrix (RT-08) shows a supported device without `deflate-raw`.
4. **Limits in `pkValidate`** (400 entries, 100:1 ratio, 1 MB per JSON file, 5 MB for `course.md`) are accepted as pilot defaults and checked against the generator's real packages before PKG-04.
5. **Package signing key (PKG-03 and API-05):** the project owner holds the root publishing key. It lives offline (hardware token or encrypted offline storage) and never in the repository, CI, the browser or a vendor dashboard. The public key is committed with a key id and shipped in the app and the registry. Rotation: a second key id, introduced in a release signed by the first. Revocation: a list kept in the registry (API-05). For the pilot the owner signs first-party packages by hand at release time. The algorithm (Ed25519 or ECDSA P-256) is fixed in the API-05 card after a WebCrypto support check **[recheck]**. Packages that are not signed stay untrusted and follow the blueprint rules; this ADR does not relax them.
