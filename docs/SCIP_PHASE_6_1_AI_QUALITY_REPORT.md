# SCIP Phase 6.1 — AI Quality Report

Reported separately as required: (1) deterministic capabilities verified,
(2) live Gemini calls actually completed, (3) natural-language improvements,
(4) security/privacy results, (5) test/build results, (6) provider-outage
fallback, (7) remaining limitations.

## 1. Deterministic AI capabilities verified

All Phase 6 deterministic behaviour still passes unchanged:

- Role-scoped grounded answers (status incl. computed age, priority from the
  recorded assessment + explainable risk factors, department attribution,
  similar/duplicate filtering, recurring issues, hotspots, department
  performance, lifecycle, officer decisions, civic guidance without
  eligibility claims).
- Citizen-response workflow: AI draft → edit → submit → approve/reject,
  self-approval blocked, citizen visibility + notifications.
- Priority consistency: citizen and officer priority answers for the same
  report contain the identical engine priority token (phase61 test 20).
- Restart persistence: conversations/messages survive DB close/reopen
  (phase6 test 20, still passing).

## 2. Live Gemini API calls actually completed

**0 genuine live calls completed.** No valid credentials are provisioned in
this environment: `GEMINI_API_KEY` is empty in `web/backend/.env` and unset
in the process environment (also checked `GOOGLE_API_KEY`: unset;
`SCIP_LLM_PROVIDER`/`SCIP_LLM_MODEL`: unset).

A live-check execution through the real adapter confirmed
`adapter.isConfigured() === false` → `LIVE_UNVERIFIED`, no provider call
made. **Live integration is therefore NOT claimed complete.** The live test
in `phase61.test.ts` (test 14) self-skips without a key and will perform a
genuine validated call when `GEMINI_API_KEY` is present in the test process
environment.

Mocked-provider success (real Gemini response shape) is verified: valid
narrative returned, `maxOutputTokens` honoured, key absent from body,
service explanation rephrased while `directAnswer` stays deterministic.

## 3. Natural-language understanding improvements

Deterministic intent detection was evaluated against the required questions
and expanded (keyword scoring; ties now return `general` → clarification):

| Question | Intent now |
|---|---|
| Why is my complaint taking so long? | `report_status` (answer includes computed days-since-submission) |
| Has anyone reported the same problem? | `similar_reports` |
| Which department is responsible? | `department_assignment` |
| What should the officer do next? | `recommended_actions` |
| Is this issue becoming common in my area? | `recurring_issues` |
| Explain the priority assigned to my report. | `priority_explanation` |
| What changed since my last update? | `lifecycle_events` (answer surfaces latest recorded change) |

Hindi/Hinglish coverage added (roman + Devanagari), e.g. `sthiti/स्थिति`
(status), `prathmikta/प्राथमिकता` (priority), `vibhag/विभाग` (department),
`agla kadam/अगला कदम` (next step), `baar baar/बार-बार` (recurring),
`kya badla/पिछला अपडेट` (lifecycle), `yojana/योजना` (schemes). A citizen
suggested-question chip now includes "Mere report ki sthiti kya hai?".
The LLM is used only for phrasing (and is prompted to reply in the user's
language); it never overrides deterministic assessments.

Verified by tests 15–19 (intent table, Hindi table, ambiguous-tie
clarification, Hindi status answer with grounded age, latest-change answer).

## 4. Security and privacy results

- Prompt injection (English + Hindi patterns) blocked before any data
  lookup; Hindi injection test passes (phase61 test 23).
- Unauthorized-scope answers never call the provider (spy test: 0 calls,
  phase61 test 21) and disclose no record contents.
- Claim validation rejects hallucinated report IDs, hallucinated dates
  (dates must appear in grounded facts), hallucinated priority tokens,
  eligibility/financial-assistance/SLA-compliance/resolution-date claims,
  and email-like PII (tests 8–10).
- No PII or officer notes are sent to the provider: prompt carries only the
  question, intent, deterministic answer, evidence lines and in-scope IDs.
- API key hygiene: backend-only env config; key absent from request body,
  API responses (test 24), logs/audit (only error *kinds* are recorded), and
  the built frontend bundle (0 hits for `GEMINI_API_KEY`,
  `generativelanguage`, `SCIP_LLM` in `dist/assets/*.js`).
- Existing Phase 6 RBAC/audit behaviour unchanged (full suites green).

## 5. Test and build results

All on isolated databases (`:memory:` / temp files); production DB untouched.

| Check | Result |
|---|---|
| Backend full suite (`web/backend`, `npm test`) | **183 tests: 182 passed, 0 failed, 1 skipped** |
| Phase 6.1 new tests (`tests/phase61.test.ts`) | 24 tests: 23 passed, 1 skipped (live, no key) |
| Phase 6 tests (`tests/phase6.test.ts`) | 20/20 passed (regression) |
| Frontend full suite (`web/frontend`, `npm test`) | **42/42 passed** (6 files) |
| Backend typecheck / build | pass / pass |
| Frontend typecheck / build | pass / pass |
| Browser E2E (Playwright, isolated server :3106) | **6/6 passed** (3 desktop + 3 mobile) |
| Restart/persistence | pass (phase6 test 20) |
| Live Gemini call | **not completed — no credentials provisioned** |

Phase 6.1 required-test matrix (tests/phase61.test.ts):

- Live provider success (mocked, real response shape): test 1; genuine live: test 14 (skipped, no key).
- Provider unavailable: test 2 (network throw, 1 retry, fallback).
- Invalid API key: test 3 (403 → `invalid_api_key`, no retry).
- Timeout: test 5 (abort → `timeout`, no retry).
- Quota exceeded: test 4 (429 ×2 → `quota_exceeded`).
- Unsupported model output: test 7 (empty candidates → `invalid_output`).
- Hallucinated report ID: test 8. Hallucinated date: test 9. Hallucinated priority: test 9. Unsupported benefit claim: test 10.
- Unauthorized requests: test 21 (provider never called) + Phase 6 RBAC tests.
- Prompt injection: test 23 (Hindi) + Phase 6 test 9 (English).
- Hindi & English questions: tests 15, 16, 18.
- Ambiguous questions: test 17 (tie → clarification).
- Deterministic fallback: tests 2–5, 24 (HTTP, provider disabled).
- Consistency with priority engine: test 20.
- Retry-then-success: test 6. Concurrency cap: test 11. Cache: test 12. Config clamps: test 13.

## 6. Provider outage fallback

Every failure path returns `null` from the adapter and the service keeps the
fully-formed deterministic structured answer (`isLocalFallback: true`,
`modelUsed: scip-deterministic-conversational-v1`):

- not configured / disabled → deterministic (default posture);
- quota (429), invalid key (401/403), model missing (404), 5xx outage,
  network throw, timeout → classified in `lastErrorKind`, deterministic answer served;
- invalid/hallucinated model output → rejected, deterministic answer served;
- local concurrency saturation → immediate deterministic answer (no queueing delay).

Verified over HTTP (test 24) and at service level (tests 2–5, 21–22).

## 7. Remaining limitations

1. **Live Gemini integration is unverified** until an operator provisions
   `GEMINI_API_KEY` (+ `SCIP_LLM_PROVIDER=gemini`) and test 14 runs green
   against the real API. The default model name (`gemini-3.5-flash-lite`) and the
   `v1beta` endpoint must be confirmed against current Google availability
   at enablement time; both are env-configurable.
2. Intent understanding remains deterministic keyword scoring (expanded
   EN + Hindi/Hinglish). Unusual phrasings degrade to clarification
   questions rather than guesses; no LLM-based intent classification is used
   (deliberate: avoids extra provider calls and non-deterministic routing).
3. The narrative cache is per-process memory (60 s TTL): restarts clear it
   and multi-instance deployments would duplicate calls across instances.
4. Claim validation is lexical (IDs, dates, priority tokens, claim phrases).
   It cannot catch every possible subtle misstatement; that is why facts in
   `directAnswer`/`evidence` always come from SCIP records and the model may
   only rephrase the explanation.
5. Provider data-processing terms apply to whatever facts are sent (question
   + scoped report facts, no PII); operators should treat enabling the
   provider as a data-processing decision (see integration doc §4 for cost
   controls).
