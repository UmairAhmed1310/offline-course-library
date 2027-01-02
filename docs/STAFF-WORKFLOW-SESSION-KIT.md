# Staff workflow discovery protocol — BASE-12.N01

**Status:** proposed protocol; no staff sessions have been run.  
**Purpose:** prepare repeatable formative discovery of the minimum administrator/instructor journey. This is not a test report, customer acceptance record or proof that hosted administration is implemented.

## 1. Scope and current-product boundary

The discovery journey is:

1. Provision or invite a learner.
2. Assign the approved course or learning programme.
3. Inspect learner progress.
4. Identify and decide an appropriate intervention.
5. Export or share a permitted progress report.

The current application baseline is a static, local-first PWA. Its public README describes local profiles and progress exports, but it does not describe server accounts, staff roles, tenant-scoped learner administration, invitations, server-side assignments or hosted reporting. The repository's integration and hosted-tenant documents also describe several institutional capabilities as not built, draft or not wired.

Therefore, the protocol separates two evidence lanes:

- **Current-workflow discovery:** observe how staff currently perform the equivalent task using their institution's existing systems and procedures. Record handoffs, workarounds, delays and evidence sources.
- **Future-state concept review:** only if an approved storyboard or prototype is available, ask staff to walk through the proposed product workflow. Label reactions as concept feedback, not implemented-product usability or acceptance.

Do not represent a paper prompt, mock-up, roadmap item or API/database code as a working product feature. Do not ask participants to create real learner accounts, send real invitations, assign real courses, alter real learner records or export identifiable student data for this study.

## 2. Participants and session design

Target **three representative staff participants** across the roles that perform or oversee the workflow, for example:

- administrator / system operator;
- instructor / course lead;
- programme coordinator / student-support lead.

A participant may cover more than one role, but record the role performed for each task. If three distinct roles cannot be recruited, record the sample deviation and the missing perspective; do not imply role coverage that did not occur.

Use the institution's approved consent and research process before any session. Participation is voluntary; participants may skip a task or stop without penalty. Do not begin if required institutional approval or consent is absent. This protocol does not supply legal or ethics approval.

Use role codes such as `S01`, not names, email addresses, staff IDs or student identifiers. Keep any code-to-person key separately in the institution-approved restricted location. Do not record audio/video or capture identifiable screens by default. Any additional recording requires separate approval and consent.

## 3. Session preparation

Before each session, prepare:

- a synthetic learner account/profile and synthetic cohort, if an approved test environment exists;
- one approved, low-risk sample course with a recorded course/version identifier;
- synthetic progress states (for example, not started, in progress, completed, overdue or blocked) where an approved prototype supports them;
- a blank task record and timer;
- an approved storyboard/prototype version, if the future-state lane is included.

Record in the restricted session record:

- session code and local date;
- participant role(s), not name or employer identity unless separately authorised;
- current system(s) and versions demonstrated by the participant;
- app/prototype version, exact commit and environment, or `not applicable`;
- whether the session covers current workflow, future-state concept, or both;
- accessibility accommodations requested and provided, without recording a diagnosis.

Never use real student records in the test fixture. If a participant opens a real system, ask them to use a safe demonstration tenant or synthetic record. Pause observation if identifiable learner data becomes visible.

## 4. Facilitator introduction

Read consistently:

> We are learning how the staff workflow works and where it is difficult. We are testing the process and, if shown, a proposed concept—not you. Please describe what you are trying to do and what information you need. You may skip any question or stop at any time. Please use demonstration or synthetic records only; do not show us identifiable learner information.

Do not teach a proposed interface or lead the participant toward a preferred answer. Ask neutral follow-ups such as “What would you expect to happen next?” and “How do you know that action succeeded?”

## 5. Tasks and prompts

Read only the participant prompt. The facilitator's watch-for notes are not read aloud.

| Step | Participant prompt | Observe and record |
|---|---|---|
| 1 — Provision / invite | “Show how you would give a new learner access to the learning service or course.” | Required identity data, eligibility checks, role selection, invitation/activation, consent and recovery from an invalid or duplicate account. In the current-workflow lane, observe the institution's actual process; in the concept lane, use only the approved prototype. |
| 2 — Assign | “Give this learner or demonstration group access to the selected course or programme.” | How staff select the correct learner/group and course/version, set any due date or cohort rule, confirm the assignment and correct a mistaken assignment. Do not make a real assignment. |
| 3 — Inspect progress | “Find out how this learner is progressing and what evidence supports your view.” | Whether staff can locate the right learner/course, distinguish not-started/in-progress/completed, see assessment/progress evidence and identify missing or stale data. Record which source is authoritative and what the staff member cannot see. |
| 4 — Identify intervention | “Based on the available information, decide whether any follow-up is needed and explain what you would do.” | Signal used, threshold/rationale, uncertainty, safeguarding/escalation route, who may intervene, and how the action would be recorded. Do not contact or intervene with a real learner. |
| 5 — Export / share | “Prepare a progress summary for an authorised colleague or review meeting.” | Purpose, recipient/role, minimum necessary fields, date range, aggregation, consent/notice, access control, export format, audit trail and safe transfer/deletion. Use synthetic data only; do not send or upload a report. |

If no working prototype exists for a future-state task, mark it `concept_not_available`; do not substitute an imagined interface and score it as a completed task. The current product's local progress export may be explored separately only with synthetic data and without implying it is a staff-authorised or tenant-scoped report.

## 6. Task outcomes and evidence

For each task record:

- **Outcome:** `observed_current_workflow`, `concept_walkthrough`, `blocked_by_system`, `concept_not_available`, `not_attempted`.
- **Completion:** `completed`, `partially_completed`, `not_completed`, or `not_applicable`.
- **Elapsed time:** seconds for an actual observed task; use `null` for discussion-only or untimed work.
- **Assistance:** exact neutral prompt or facilitator intervention, or `none`.
- **Handoffs and systems:** role, system and manual transfer involved; no personal identifiers.
- **Errors / workarounds:** observable detours, duplicate entry, missing information, permission failure or uncertainty.
- **Evidence source:** participant demonstration, system screen (redacted/synthetic), policy/document, or participant description.
- **Confidence:** direct observation, corroborated description, single-source description or hypothesis.
- **Participant comment:** short de-identified quotation/paraphrase only if permitted by consent and institutional policy.

Do not treat a participant's description as a directly observed system capability. Distinguish what the system did, what staff believed it did and what the facilitator inferred.

Flag a **critical workflow blocker** if staff cannot determine the correct learner/course, cannot establish authorised access, cannot inspect enough evidence to make a safe decision, cannot identify an escalation route, or cannot share a report without exposing unauthorised data. Record the impact and evidence; do not infer technical cause without confirmation.

## 7. Safety, permissions and data handling

- Use synthetic learner identities and progress data throughout any product/prototype walkthrough.
- Never request passwords, access tokens, student numbers, grades or identifiable student records.
- Do not test permissions by attempting access to a real unauthorised account. Use pre-approved role fixtures and explicit negative test cases in a controlled environment.
- Record role and tenant boundaries as requirements to verify, not as proof of current enforcement.
- Do not email, upload or transmit generated reports. Inspect the synthetic output locally and record only its field categories and observed controls.
- Keep completed session notes, recordings (if separately approved) and any identity key outside public GitHub in the institution-approved restricted location. Apply the institution's retention/deletion schedule.
- If a privacy, safeguarding or security concern arises, stop the task and escalate through the institution's approved contact; do not collect additional details.

## 8. Session record template

Keep completed records in the approved restricted location, not in this repository.

```yaml
protocol: BASE-12.N01-v1
session_code: S01
date_local: YYYY-MM-DD
participant_role_codes:
  - administrator
study_lane:
  - current_workflow
  - future_state_concept
environment:
  current_systems_and_versions: []
  app_or_prototype_version: "not applicable"
  commit: "not applicable"
  synthetic_fixture: true
tasks:
  - id: provision_invite
    outcome: observed_current_workflow
    completion: completed
    elapsed_seconds: null
    assistance: []
    systems_and_handoffs: []
    observations: []
    evidence_source: participant_demonstration
    confidence: direct_observation
  - id: assign
    outcome: not_attempted
    completion: not_applicable
    elapsed_seconds: null
    assistance: []
    systems_and_handoffs: []
    observations: []
    evidence_source: none
    confidence: hypothesis
  - id: inspect_progress
    outcome: not_attempted
    completion: not_applicable
    elapsed_seconds: null
    assistance: []
    systems_and_handoffs: []
    observations: []
    evidence_source: none
    confidence: hypothesis
  - id: identify_intervention
    outcome: not_attempted
    completion: not_applicable
    elapsed_seconds: null
    assistance: []
    systems_and_handoffs: []
    observations: []
    evidence_source: none
    confidence: hypothesis
  - id: export_share
    outcome: not_attempted
    completion: not_applicable
    elapsed_seconds: null
    assistance: []
    systems_and_handoffs: []
    observations: []
    evidence_source: none
    confidence: hypothesis
critical_blockers: []
privacy_or_safeguarding_stops: []
limitations_and_deviations: []
```

Use actual observations only. Do not put participant names, contact details, staff/student identifiers, learner records, credentials or identifiable screenshots in the template or repository.

## 9. Synthesis and handoff

After the sessions, produce a de-identified workflow map with:

1. Three-session count, participant role coverage and any sample deviation.
2. Current-state steps, systems, roles, handoffs and sources of truth.
3. Future-state concept feedback in a separate section, if a reviewed concept was shown.
4. Per-task completion, assistance, time and blocker counts with denominators.
5. Critical privacy, permission, safeguarding and data-export risks.
6. Required role/tenant permissions and audit evidence, with implementation status marked `not built`, `documented`, `implemented_unverified` or `verified` only when supported.
7. Prioritised acceptance criteria and defects, with evidence source and accountable role.
8. Limitations, missing roles/tasks, environment and protocol deviations.

Do not infer demand, institutional acceptance, operational readiness or learning outcomes from three formative sessions. Do not create evidence-ledger IDs until durable, actual session evidence exists.

## 10. Readiness boundary and related materials

- `docs/HOSTED-TENANT.md` describes hosted tenant behavior as draft/not wired and says the deployed app behaves the same on every host name.
- `docs/INTEGRATIONS.md` says no partner integration is available today and lists server-dependent capabilities as not built.
- `docs/TENANT-POLICY.md` says the app does not read the proposed tenant policy.
- `docs/FDE-FIT-GAP.md` provides a customer discovery and fit-gap process; it is not proof that staff workflows exist in the product.
- `docs/EVALUATION.md` concerns learner evaluation and explicitly separates Stage A usability from learning evaluation.

**Maturity:** D — protocol design only. No staff participants, sessions, operational workflows, hosted admin behavior, role enforcement or exports were tested. BASE-12 remains incomplete until at least three representative staff sessions (or an approved sample deviation), a workflow map and acceptance criteria are retained and critical blockers are dispositioned.
