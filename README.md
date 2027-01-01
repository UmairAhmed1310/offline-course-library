# Offline Course Library

A single-page, offline-first course library. Import a Markdown course file, then read the locally stored content and practise offline once the app shell and course are available on the device. Progress is kept per browser profile. The hosted app is static: it has no application backend or accounts. Local browser data is not encrypted.

Live: **https://offline-course-library.vercel.app**

## What it does

- **Library** — courses grouped by category, with hours, module count, difficulty rating, stars and progress; search across titles, categories and module titles; optional career roadmaps with per-level progress.
- **Reading** — a small Markdown subset (headings, lists, tables, code, bold/italic) with find-in-course, highlighting and match navigation.
- **Practice tests** — up to 30 random questions, unseen first, optional Starter / Builder / Expert levels driven by Bloom tags in the course file.
- **Module recaps** — 10 questions per module; 80% passes the module, earns stars (80/90/100) and unlocks the next module.
- **Diagnostic** — optional pre-course check that flags domains with repeated misses.
- **Flashcards** — a module's Recall check becomes cards with a 1/3/7/14/30-day review schedule.
- **Profiles** — separate progress per person on the same device, plus public/hidden course visibility (a password lock, not encryption).
- **Import/export** — courses, category packs and roadmaps in Markdown; progress report, library index, PDF and Word export.
- **Achievements and history** — completions and every practice attempt, per profile.

## Run locally

Any static server works:

```bash
npx serve .
# or
python -m http.server 8080
```

Opening `index.html` directly from disk also works, except service-worker caching (the app still runs; progress still saves).

## Deploy on Vercel

The repo is a plain static site. Vercel needs no build settings:

- Framework preset: **Other**
- Build command: none
- Output directory: repository root
- `vercel.json` adds headers, clean URLs and no-cache for `sw.js`.

**Workflow:** every pull request gets a Vercel preview deployment. Merging to `main` (via PR, after CI passes) triggers a production deployment.

```bash
# Manual production deploy (rarely needed):
vercel --prod
```

## Project layout

```
index.html            the whole app (HTML + CSS + JS)
manifest.webmanifest  installable web app metadata
icon.svg              app icon
sw.js                 offline shell cache
vercel.json           hosting config
docs/ANALYSIS.md      technical review, risks and next steps
docs/METRICS.md       product and learning metrics, draft event dictionary
docs/REVIEW-WORKFLOW.md  course review states, checklist and where the state is recorded
docs/EVALUATION.md    pilot evaluation protocol: design, thresholds, consent and data protection
docs/CONTRACTS.md     contracts between the course generator and the app, with versions and known mismatches
docs/LEARNER-MODEL.md  design of topic mastery and the learner model (draft v0.1)
docs/PILOT-EXPORT.md   pilot results file: format, consent text and reader rules (draft v0.2)
docs/DATA-CLASSIFICATION.md  data classification and privacy inventory: what is stored where, who can read it, gaps (draft, STR-05)
```

## Where data lives

State is kept in IndexedDB (`olib-v2`: one record per course and per progress entry), with an in-memory fallback when storage is blocked. Devices that used an earlier version also keep the old copy (`olib` → `kv` → key `s`), which is no longer updated (docs/STORAGE-V2.md). Clearing site data deletes the library, so use the **Backup** screen to save a full backup file and to restore it (merge or replace). **Export** only saves progress reports, categories, roadmaps and a progress-only file.

The app does not transmit course content or progress to an application backend. If you export a backup or report, you choose where to save or share that file. Browser storage and exported files are not encrypted.

## Course file format (short version)

Start from [`examples/sample-course.md`](examples/sample-course.md) — it parses with no errors and covers every question type.

```markdown
# Course title

Intro text with the estimate in parentheses, like (about 2 hours).

## Module 1 · Something
**link:** D1
...notes...

### Recall check
How many bits are in a byte? (1) Eight. (2) Four.

### Remember
A byte is eight bits.

## Practice Lab

**Q1.** Question text (mcq) A. first · B. second · C. third · D. fourth

## Answer Key

| Q | Answer | Domain | Why |
| --- | --- | --- | --- |
| 1 | B | D1 | explanation |

## Library Data

| ID | Kind | Label | Parent | Bloom |
| --- | --- | --- | --- | --- |
| c1 | module | Module 1 | | |
| q1 | question | Q1 | c1 | analyze |
```

Rules the parser enforces:

- The question stem **and its options must be on one line** — the Practice Lab and diagnostic are read line by line. Options on the next line are silently read as "no options", so the question is shown but never scored.
- `A.`–`E.` options, `·` separators optional; at least four are needed for a choice question.
- Question types: `mcq`, `select two`, `numeric` (`32 ± 0` for a tolerance), `short answer`, `rubric`, `code` — the last three are self-check and are never scored.
- `## Library Data` (Schema v1) supplies stable question IDs, module links and Bloom level; without it, difficulty levels are unavailable and modules are matched by question domain.
- The hours estimate is only read when written as `(about N hours)`.

A misread key is reported as a warning and the affected question is excluded from scoring.

## Limitations

- Progress is per browser profile and per device; there is no sync.
- Hidden-course visibility uses a fast non-cryptographic hash. It is a visibility lock, not encryption.
- Data is not encrypted at rest.
- No sync conflicts, no multi-user accounts, no application backend or server-side backup.

## License

MIT License — see [`LICENSE`](LICENSE) for details.
