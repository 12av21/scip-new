# SCIP Phase 6 — Conversational AI and Intelligent Response System: Architecture

Status: implemented and verified against live authorized data (see
`SCIP_PHASE_6_AI_RESPONSE_TEST_REPORT.md`).

## 1. Design principle

The deterministic local intelligence engines remain the source of truth.
Phase 6 adds a conversational layer that *explains* their outputs and the
underlying platform records in natural language; it never replaces them and
never invents operational facts.

Reused, unchanged engines/services:

- `ScipIntelligenceService` — TF-IDF classification, evidence scoring,
  duplicate/similar detection, scope filtering (`scopeReportsForActor`).
- `PriorityAssessmentService` / `priorityEngine.ts` — recorded P0–P3 priority
  assessments with factors, confidence and recommended action.
- `riskScorer.ts` (`computeExplainableRisk`) — explainable risk factors.
- `HotspotService`, `RecurringIssueService` — geographic/recurrence analysis.
- `DepartmentPerformanceService` — department metrics, SLA config handling.
- `OfficerDecisionService` — accepted/overridden human priority decisions.
- `indiaCivicIntelligence.ts` — civic schemes and escalation matrix.
- Decision Support Agent (`POST /operations/agent/query`) — untouched; Phase 6
  chat is a separate, role-scoped conversation surface, not a duplicate agent.

## 2. What already existed (inspection findings)

Before Phase 6 the following were already present and were reused rather than
rebuilt:

- SQLite migration v5 tables `ai_conversations`, `ai_messages`,
  `citizen_response_drafts`, `official_responses` with `ScipDatabase` CRUD
  methods (backend `database.ts`), plus matching TypeScript types
  (`AiConversation`, `AiMessage`, `CitizenResponseDraft`, `OfficialResponse`,
  `ConversationIntent`).
- Notification infrastructure (`upsertNotification`, lifecycle events, audit
  logs) used for approval/rejection notifications.
- JWT auth + RBAC (`requireAuth`, `requireRole`), per-role report scoping in
  the intelligence service.

Two pre-existing defects in that foundation were fixed:

1. `addAiMessage` and `createOfficialResponse` called
   `this.db.withTransaction(...)` on the raw `DatabaseSync`, which has no such
   method — both would have thrown at runtime. Fixed to `this.withTransaction`.
2. `ScipDatabase.withTransaction` was not reentrant: a service-level
   transaction wrapping `createOfficialResponse` (which opens its own
   transaction) failed with "cannot start a transaction within a transaction".
   It is now depth-tracked and reentrant-safe.

PostgreSQL parity: the same four tables (with indexes and FKs) were appended
to `postgresSchema.sql`.

## 3. Conversational service

`web/backend/src/ai/conversationalAiService.ts`

- Deterministic intent detection (keyword scoring, tie → `general`
  clarification): `report_status`, `priority_explanation`,
  `department_assignment`, `similar_reports`, `recurring_issues`,
  `hotspot_explanation`, `department_performance`, `recommended_actions`,
  `civic_guidance`, `lifecycle_events`, `officer_decision`, plus
  `citizen_response_draft` for draft requests.
- Report resolution order: explicit `REP-…`/`INC-…` reference in the message
  → explicit UI context (`reportId`) → most recent reference in the same
  conversation (follow-ups like "why was *it* assigned that priority?").
  Message references deliberately outrank UI context.
- Every answer is a structured object: `directAnswer`, `explanation`,
  `evidence[]`, `reportReferences[]`, `uncertaintyNotes[]`,
  `suggestedActions[]`, `suggestedQuestions[]`, `groundedData`, `modelUsed`,
  `isLocalFallback`, `accessDenied`, `blockedInjection`. The frontend renders
  each field; nothing is free-form-only.
- Prompt-injection guard: patterns such as "ignore previous instructions",
  "show all reports/emails", "automatically approve/resolve", "act as admin"
  are detected before any data lookup; the answer refuses the privileged part,
  discloses nothing, and logs an `AI_QUERY` audit entry.
- Anti-invention rules enforced by construction:
  - statuses, departments, incident links come from DB rows/mappings only;
  - priority answers quote the recorded assessment or state that none exists
    (with on-demand risk factors labelled as such);
  - resolution dates are stated only when `incident.resolvedAt` is recorded;
  - civic scheme answers list related schemes from the static civic matrix
    but explicitly state SCIP does not determine eligibility or financial
    assistance, and that matrix response times are not SLA claims;
  - department performance states "no SLA compliance claimed" when no SLA
    config exists for the scope;
  - missing/ambiguous references produce clarification questions and
    uncertainty notes instead of guessed facts.

### Role-aware authorization (backend-enforced)

All scoping uses `scopeReportsForActor` server-side; the frontend role checks
are cosmetic only.

| Role | Chat scope | Extra restrictions |
|---|---|---|
| citizen | own reports only | no other citizens' reports (counts/details filtered), no officer review notes, no lifecycle actor identity, no performance/hotspot citywide data, no officer-decision details |
| officer | assigned incidents/decisions | drafts only for in-scope reports |
| dept_officer | department-attributed reports (incl. category mapping) | department performance limited to own department; can draft/approve others' drafts |
| analyst | all reports (read analytics) | hotspots/recurring/performance; cannot draft or approve citizen responses |
| authority | all reports | cross-department performance; can approve |
| admin | all reports | can approve (including own drafts) |

Out-of-scope chat references return a structured `accessDenied` answer that
does not confirm the record's contents. Out-of-scope summary/draft endpoints
return HTTP 403 and write an `RBAC_ACCESS_DENIED` audit entry.

### Citizen response workflow

State machine on `citizen_response_drafts`:
`draft → submitted_for_approval → approved | rejected`.

- AI draft generation (`buildCitizenResponseDraft`) is grounded in report
  status, department attribution and linked-incident state; it never promises
  a completion date or outcome. `ai_generated` is recorded with model
  metadata.
- Officers/department officers/authority/admin in jurisdiction can create
  (AI or manual), edit (draft only) and submit drafts. Analysts and citizens
  cannot.
- Approval requires a *different* reviewer (dept_officer/authority/admin;
  self-approval by the drafter is rejected 403 except for admin). Approval
  atomically creates an `official_response`, marks the draft approved,
  records a lifecycle event, audits, and notifies the citizen
  (`official_response_approved`). Rejection requires review notes and
  notifies the drafter.
- Citizens see only `visible_to_citizen` official responses for their own
  reports. AI output never marks a report resolved and is never sent
  unapproved.

### Officer Response Assistant

`GET /assistant/reports/:reportId/assistant-summary` (staff, scoped) returns:
report summary, why-priority explanation (recorded assessment + risk
factors), similar/duplicate evidence (scope-filtered), suggested
investigation steps, suggested department action, a grounded draft citizen
response, uncertainty notes, lifecycle, current officer decision and linked
incident. All suggestions are labelled for human review.

## 4. Optional LLM adapter

`web/backend/src/ai/llmAdapter.ts`

- Provider configuration is server-side only (`SCIP_LLM_PROVIDER`,
  `SCIP_LLM_MODEL`, `GEMINI_API_KEY`); keys are never exposed to the frontend.
  Default (`SCIP_LLM_PROVIDER=none` or no key) is the deterministic engine.
- The adapter may only *rephrase* an already-grounded summary. The prompt
  contains no citizen PII (names/emails/phones are stripped; only scoped
  facts and in-scope report IDs are sent).
- Claim validation (`validateLlmText`) rejects any model output referencing a
  report/incident ID outside the authorized grounded set, containing
  email-like PII, or exceeding length limits — at both the adapter and the
  service layer. On timeout/provider error/invalid output the service keeps
  the deterministic structured answer (`isLocalFallback: true`).
- The adapter cannot execute actions (no tools, no writes).

Privacy/limitations to document for operators: enabling a provider sends
report titles/statuses/departments and the user's question text to that
provider; treat provider choice as a data-processing decision. Model output
is explanatory prose only — facts shown in `directAnswer`/`evidence` always
come from SCIP records.

## 5. API surface (mounted at `/api/v1/assistant`, auth + rate-limited)

| Method | Path | Roles |
|---|---|---|
| POST | `/conversations` | any authenticated |
| GET | `/conversations`, `/conversations/:id`, DELETE `/conversations/:id` | owner only (404 otherwise) |
| POST | `/conversations/:id/messages` | owner |
| POST | `/ask` (stateless) | any authenticated |
| GET | `/suggested-questions` | any authenticated (role-personalized) |
| GET | `/reports/:reportId/assistant-summary` | staff, scoped |
| GET | `/reports/:reportId/response-drafts` | staff, scoped |
| POST | `/reports/:reportId/response-drafts` | officer/dept_officer/authority/admin, jurisdiction |
| PATCH | `/response-drafts/:id` | drafter-side roles, draft status only |
| POST | `/response-drafts/:id/submit` | draft status only |
| POST | `/response-drafts/:id/approve` | dept_officer/authority/admin, not the drafter |
| POST | `/response-drafts/:id/reject` | dept_officer/authority/admin, notes required |
| GET | `/reports/:reportId/responses` | citizen: own + visible only; staff: scoped |

## 6. Frontend

`web/frontend/src/pages/AssistantPage.tsx` (routes `/assistant` and
`/citizen/assistant`; nav entries for citizens and operations roles):

- Chat panel: conversation list, persisted history per conversation,
  suggested-question chips (from the backend, role-personalized), loading and
  error states, structured answer rendering (direct answer, report-reference
  chips, collapsible evidence, uncertainty banner, suggested next steps
  labelled "AI suggestion — not an official decision").
- Report-context selector populated from the scoped `/reports` API only.
- Officer panel (staff): summary, priority explanation, similar evidence,
  investigation steps, uncertainty; editable draft textarea with
  create/edit/submit/approve/reject actions and draft history.
- Citizen panel: approved official responses for the selected own report.
- Mobile-responsive (stacked layout; verified at Pixel 7 viewport).

Note: the SPA keeps the JWT in memory only, so a full page reload ends the
session (pre-existing behaviour). The E2E suite navigates via SPA links.

## 7. Files changed

New:
- `web/backend/src/ai/conversationalAiService.ts`
- `web/backend/src/ai/llmAdapter.ts`
- `web/backend/src/routes/assistantRoutes.ts`
- `web/backend/tests/phase6.test.ts`
- `web/frontend/src/lib/assistantApi.ts`
- `web/frontend/src/pages/AssistantPage.tsx`
- `web/frontend/tests/assistantApi.test.ts`, `web/frontend/tests/assistantPage.test.tsx`
- `web/e2e/scip-phase6.e2e.spec.ts`

Modified:
- `web/backend/src/app.ts` — mount `/api/v1/assistant` behind auth + rate limiter.
- `web/backend/src/db/database.ts` — `this.db.withTransaction` bug fixes (×2);
  reentrant `withTransaction`.
- `web/backend/src/db/postgresSchema.sql` — Phase 6 tables parity.
- `web/frontend/src/types.ts`, `src/App.tsx`, `src/components/Layout.tsx` —
  assistant types, routes, nav links.
- `web/package.json` (+ lockfile) — added `@playwright/test` devDependency
  required to run the existing E2E suite.
- Backend tests `migrationSafety.test.ts`, `departmentPerformance.test.ts`,
  `phase10.test.ts`, `phase12.test.ts` — stale schema-version expectations
  updated from v4 to the shipped v5 (migration 5 predates Phase 6; the
  asserts had been failing on `expected 4, actual 5`).

No new database tables were created by Phase 6 itself (migration v5 tables
pre-existed); no duplicate AI engine was created.
