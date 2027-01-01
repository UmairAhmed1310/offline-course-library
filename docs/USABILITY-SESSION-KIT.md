# Usability session kit (Stage A, proposed)

For the sessions in `docs/EVALUATION.md` (5 to 8 learners, T7.16). No session has been run.

## Before any session

1. The pilot lead has the consent step ready, including the rule for learners under 18 (`docs/EVALUATION.md`, section 7). This kit gives no consent wording. No consent, no session.
2. The courses have been reviewed by a subject expert (`docs/REVIEW-WORKFLOW.md`).
3. Give each learner a code (`P01`, `P02`). Keep any list linking codes to people away from the records and the repository.
4. A phone with the app open once while online, and the course package files ready.

## What the facilitator says

"We are testing the app, not you. Please say what you are thinking as you go. I will not help unless you ask or you are stuck. You can stop at any time."

## Tasks (one learner, about 45 minutes, a proposal)

| # | Ask the learner to | Watch for |
|---|---|---|
| 1 | Import the pilot courses and roadmap | Finding Import, error messages |
| 2 | Choose a course and start | Do they know where to begin? |
| 3 | Finish Module 1 (note start and end time) | Reading, activities, the module quiz |
| 4 | Turn on flight mode, close the app, open it and continue | Does it open and keep progress? |
| 5 | Say what they would do next | Is the next step clear? |

## How to record a result

- `unaided`: finished Module 1 with no explanation, pointing or taking the device from the facilitator. Repeating the task sentence is not help.
- `helped`: finished, after any help.
- `not-finished`: stopped or ran out of time.
- `minutes`: time on Module 1, or `null` if not timed.
- `offline_checked`: `true` only if task 4 was done and worked. If it failed, set `false` and record a problem.
- Problems: one line each, with no names. `blocked` (could not continue alone), `slowed`, or `minor`.

## Records file

Keep it outside the repository.

```json
{
  "contract": "olib-usability-sessions/1",
  "sessions": [
    {
      "learner": "P01", "date": "2027-01-15", "device": "phone", "consent": true, "offline_checked": true,
      "courses": [{ "course_id": "safe-browsing-basics", "module1": "unaided", "minutes": 25 }],
      "problems": [{ "step": "import", "severity": "slowed", "what": "Looked for Import in the wrong menu" }]
    }
  ]
}
```

`device`: `phone`, `tablet`, `computer`. `step`: `import`, `start`, `lesson`, `activity`, `quiz`, `offline`, `other`.

## Draft the report

`node tools/usability-report.mjs sessions.json PILOT-REPORT.md` checks the file, counts, and writes a draft. It never overwrites. It reports whether the two session targets are met: at least 5 learners, and Module 1 finished unaided in at least 3 different courses (this reading of "three courses" is a proposal). The pilot lead adds the rest and checks it before it goes into `docs/`.
