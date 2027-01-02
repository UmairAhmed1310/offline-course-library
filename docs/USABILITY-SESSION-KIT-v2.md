# Learner usability protocol — BASE-11.N01

**Status:** proposed protocol; no learner sessions have been run.  
**Purpose:** prepare a repeatable formative usability baseline for the minimum learner journey. This protocol does not establish learning efficacy, accessibility conformance, browser support or production readiness.

## 1. Scope and guardrails

Observe at least five representative learners attempting this journey:

1. Find the assigned course.
2. Open it (and import it from the supplied local course file if it is not already in the library).
3. Study a module.
4. Start and complete a practice activity.
5. Leave the course and resume from the learner's previous position.

The current product is a local-first course library. Do not describe the import of a supplied Markdown course file as a server catalogue download: the app does not provide a remote course-download service. If a future pilot build adds a genuine download step, record it as a separately versioned task rather than silently changing this protocol.

Stage A is formative usability discovery, not a statistically representative study or a learning-outcome evaluation. Do not use completion time alone as evidence of learning.

## 2. Participant and session safeguards

- Recruit at least five people representative of the intended learner group; document the recruitment rationale without collecting unnecessary personal details.
- Participation is voluntary. Use the partner institution's approved consent process before starting. Do not invent or substitute consent wording with this protocol.
- If a participant may be under 18, obtain parent/guardian consent as well as the learner's consent and follow applicable institutional/local requirements. Do not proceed if the required consent is absent.
- Explain that the app is being tested, not the learner; participants may stop at any time without penalty.
- Offer reasonable accessibility accommodations and a suitable device. A participant must not be penalised for lacking a personal device or reliable connectivity.
- Assign a code such as `P01`. Keep any code-to-person key separately with the authorised pilot lead; never place names, contact details, student IDs or identifiable screenshots in the repository.
- Do not record audio/video or capture identifiable screens by default. Any additional recording requires separate approval and consent.
- Store session records outside the public repository in the institution-approved location. Follow the approved retention/deletion rule.

## 3. Before each session

The facilitator records the following in the external session record:

- Session code and local date (no participant name).
- App version and exact commit/deployment URL.
- Browser and version, OS/device model, viewport, input method and relevant assistive technology.
- Network state at start; whether the course is already present in the library.
- Course ID/version and whether the supplied local Markdown file was used.
- Facilitator code and any approved accommodation (describe the accommodation, not a diagnosis).

Prepare a clean test profile and a reviewed, low-risk course suitable for the participant group. Keep the course and its answer key out of view until needed. Confirm the test build and course are the same across sessions where practical. Do not seed progress for the primary run; a separate prepared resume scenario may be used only if the participant's own run cannot reach that state.

## 4. Facilitator introduction

Read this consistently:

> We are testing the app, not you. Please try the tasks as you normally would and say what you are looking for or expecting. I will not guide you unless you ask for help or become stuck. You may pause or stop at any time. There are no marks or penalties.

Do not teach the interface, explain where controls are, or correct a participant's choices during the unaided attempt. If intervention is necessary, record exactly what was said or done.

## 5. Tasks and observation

Allow approximately 35–45 minutes, without rushing. Read only the task prompt; do not reveal the watch-for notes.

| Step | Participant prompt | Observe and record |
|---|---|---|
| 1 — Find | “Find the course called **[course title]**.” | Search/category use, time to locate, wrong turns, whether course identity is understood. |
| 2 — Open / import | “Open this course and get it ready to study.” If it is not present, provide the approved local course file and say, “Add this course to your library, then open it.” | Whether the participant can identify the course action, understand import feedback, recover from errors and reach the course. Record that local-file import was used; do not call it a remote download. |
| 3 — Study | “Find the first lesson and study enough to explain its main idea in your own words.” | Ability to enter the module, navigate/read content, understand progress/next steps and find relevant material. Do not score the explanation as a learning outcome. |
| 4 — Practise | “Find a practice activity for this course and try it.” | Ability to find Practice, start an appropriate test, answer/submit and understand feedback or completion state. Do not coach answers. |
| 5 — Resume | “Return to the library. Later, come back to this course and continue where you left off.” | Whether the participant finds the course again, understands Start/Continue, resumes at the expected location and sees progress retained after a page refresh. If practical, close/reopen the tab and repeat; record this as a separate persistence observation. |

If a task cannot be attempted because the build, fixture or environment is broken, mark it **blocked by setup** rather than a participant failure. Do not silently substitute a different course or build mid-session.

## 6. Measurement rules

For each task, record:

- **Outcome:** `unaided`, `assisted`, `blocked`, or `not_attempted`.
- **Elapsed time:** seconds from reading the prompt to completion; use `null` if not timed.
- **Assistance:** `none` or a short, neutral description of each facilitator intervention.
- **Errors / detours:** observable wrong turns, repeated actions, misunderstood labels or recovery attempts.
- **Participant comment:** brief, non-identifying quotation or paraphrase only where consent and institutional rules permit.

Definitions:

- **Unaided:** completed without hints, pointing, navigation instructions or the facilitator taking control. Repeating the task prompt is not help.
- **Assisted:** completed after any task-specific hint or facilitator action.
- **Blocked:** could not complete because of a product, environment or access barrier.
- **Not attempted:** task was intentionally skipped or the session ended before it began.

Flag a **critical blocker** when the learner cannot find/open the course, cannot reach study or practice, loses meaningful progress, or cannot resume without facilitator intervention. Record severity and evidence; do not infer a cause that was not observed.

Report counts and denominators (for example, 3/5 unaided). Include task-level times and ranges, not only averages. Separate product issues, course-content issues, environment/setup issues and participant-requested assistance. Do not present five sessions as statistically representative.

## 7. Session record template

Keep completed records in the approved external location, not in this repository. One record per participant:

```yaml
protocol: BASE-11.N01-v1
session_code: P01
date_local: YYYY-MM-DD
app:
  version: "0.1.0"
  commit: "<exact commit>"
  deployment_url: "<exact preview or production URL>"
environment:
  browser: "<name and version>"
  os_device: "<OS and device>"
  viewport: "<width x height>"
  input: "<keyboard / touch / pointer>"
  assistive_technology: "none or exact name/version"
  network_start: "online / offline / constrained"
course:
  id: "<course id>"
  version: "<course version or unknown>"
  already_in_library: true
  local_file_import_used: false
tasks:
  - id: find
    outcome: unaided
    elapsed_seconds: 0
    assistance: []
    observations: []
  - id: open_import
    outcome: not_attempted
    elapsed_seconds: null
    assistance: []
    observations: []
  - id: study
    outcome: not_attempted
    elapsed_seconds: null
    assistance: []
    observations: []
  - id: practise
    outcome: not_attempted
    elapsed_seconds: null
    assistance: []
    observations: []
  - id: resume
    outcome: not_attempted
    elapsed_seconds: null
    assistance: []
    observations: []
critical_blockers: []
session_limitations: []
```

Use actual values only. Do not include names, contact details, student numbers, account identifiers, free-form sensitive information or identifiable images.

## 8. Findings and handoff

After all sessions, publish a de-identified summary containing:

1. Participant count and a high-level description of the sampling approach.
2. Per-task unaided/assisted/blocked counts with denominators.
3. Time ranges and notable detours.
4. Critical blockers, severity, reproducible steps and linked issue/finding IDs where available.
5. Product vs content vs setup classification, with uncertain causes marked uncertain.
6. Accessibility accommodations and any barriers encountered, without inferring diagnoses.
7. Limitations, missing sessions/tasks and deviations from this protocol.
8. Prioritised remediation recommendations and the person/role responsible.

Do not create evidence-ledger IDs until durable, actual session records exist. Do not mark BASE-11 complete until the five-learner evidence and critical-blocker disposition satisfy the Blueprint acceptance criteria.

## 9. Existing materials and known distinction

- `docs/USABILITY-SESSION-KIT.md` is a prior Stage A proposal for importing pilot courses, completing Module 1 and checking offline continuation. This v2 protocol follows the BASE-11 minimum journey and makes the current local-file import boundary explicit.
- `docs/EVALUATION.md` distinguishes Stage A usability from Stage B learning evaluation. Stage B's ethics gate and measurement protocol must not be conflated with these Stage A sessions.
- Existing Playwright tests establish some implemented interaction paths, including course search/open, practice and course-card Continue behavior. Automated tests are not substitutes for observing representative learners.

**Maturity:** D — protocol design only. No participants, live sessions, browser runs or learner outcomes are claimed.
