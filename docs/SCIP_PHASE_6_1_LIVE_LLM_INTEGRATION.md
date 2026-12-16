# SCIP Phase 6.1 — Live LLM Integration

Status: **Gemini is covered by mocked provider tests; no live Gemini call is
claimed. Ollama/Qwen3 is an optional development-only adapter and was not
tested against a running local model.** Hosted inference is disabled by
default.

## 1. Existing adapter (reused, not duplicated)

Phase 6 already contained `GeminiLlmAdapter` + `DeterministicOnlyAdapter` in
`web/backend/src/ai/llmAdapter.ts`, wired into `ConversationalAiService`
(explanation rephrasing only; deterministic answers remain the source of
truth). The optional Ollama adapter can also rephrase grounded summaries in
development; neither adapter controls priority, authorization, or decisions.

### Hardening added in 6.1

- **Explicit enable/disable:** `SCIP_LLM_PROVIDER=gemini|none|ollama`.
  Default is `none`; `ollama` is development-only. An empty Gemini key always
  yields the deterministic engine. Validated at startup in
  `config/env.ts` (`llmProvider`, `llmModel`, `llmTimeoutMs`,
  `llmMaxOutputTokens`, `llmMaxConcurrent` are now part of `RuntimeConfig`;
  invalid values fail config validation without printing secrets).
- **Configurable limits:** `SCIP_LLM_TIMEOUT_MS` (default 10000, clamped
  1000–30000), `SCIP_LLM_MAX_OUTPUT_TOKENS` (default 400, clamped 64–1024),
  `SCIP_LLM_MAX_CONCURRENT` (default 4, clamped 1–16), `SCIP_LLM_MODEL`
  (default `gemini-3.5-flash-lite`; Ollama defaults to `qwen3:4b`).
- **Retry policy (narrow):** at most 2 attempts, only for transient failures
  (HTTP 429/500/502/503/504 and network throws), 250 ms backoff. No retry on
  timeout abort, 401/403 (invalid key), 404 (model), or invalid model output.
- **Error classification:** `adapter.lastErrorKind` records
  `not_configured | quota_exceeded | invalid_api_key | model_not_found |
  provider_unavailable | provider_error | timeout | invalid_output |
  rate_limited_local`. API keys are never logged (error paths expose only
  HTTP status classes and these kinds).
- **Concurrency cap:** at most `SCIP_LLM_MAX_CONCURRENT` provider calls in
  flight per process; excess concerns return `null` immediately
  (`rate_limited_local`) and use the deterministic answer instead of queueing.
- **Safe cache:** successful, validated narratives are cached for 60 s keyed
  by SHA-256(model + question + exact grounded facts + authorized report IDs).
  Identical scoped grounded answers therefore cost one provider call; any
  change in facts/scope misses the cache. Max 100 entries.
- **Input limits:** question truncated to 500 chars, grounded summary to
  4000 chars, output tokens capped as above, validated output ≤ 4000 chars.
- **Rate limiting:** the existing `/api/v1/assistant` limiter (180 req/min/IP)
  sits in front of the service, so provider calls are bounded by authenticated
  chat traffic as well as the concurrency cap.

### Stronger claim validation (`validateLlmText`)

Model output is rejected (`invalid_output` → deterministic fallback) when it:

- references any `REP-…`/`INC-…` ID outside the authorized grounded set;
- contains email-like PII;
- mentions a date (ISO or `DD/MM/YYYY` style) not present verbatim in the
  grounded summary (hallucinated-date guard);
- mentions a priority token (`P0`–`P3…`) not present in the grounded summary;
- makes unsupported claims absent from the grounded facts: promised
  resolution dates ("will be resolved by…"), eligibility, rupee assistance
  amounts, "SLA met/compliant", resolution guarantees, or approved
  funds/benefits.

The service re-validates with the grounded summary before using any narrative
(defense in depth), and unauthorized-scope answers never reach the adapter at
all (verified by spy test: 0 calls).

### Privacy

The prompt contains only: the user's question (≤500 chars), intent label, the
deterministic direct answer, evidence strings, and in-scope report IDs.
The raw user question and account name/email/phone fields are not included in
the hosted request; the question is used only to select English or
Hindi/Hinglish. A scoped generated summary is sent, so operators must still
review the data content and the provider's current terms before opting in.
The key travels only in the server-side request URL to Google's API, not the
request body, responses, audit logs, or frontend bundle.

## 2. How to enable (operator steps)

1. Set `GEMINI_API_KEY` in the backend environment / secret manager
   (backend `.env` is loaded by `src/index.ts` via `process.loadEnvFile`).
2. Set `SCIP_LLM_PROVIDER=gemini` and optionally `SCIP_LLM_MODEL`,
   `SCIP_LLM_TIMEOUT_MS`, `SCIP_LLM_MAX_OUTPUT_TOKENS`,
   `SCIP_LLM_MAX_CONCURRENT` (see `.env.example`).
3. Restart the backend. Calls include the Gemini API version in the request
   path (`v1beta`); if Google retires the configured model, rotate
   `SCIP_LLM_MODEL` — 404s classify as `model_not_found` and fall back.
4. For local experimentation, install Ollama, run `ollama pull qwen3:4b`,
   then set `SCIP_LLM_PROVIDER=ollama` outside production. To verify live
   Gemini behaviour in CI, run `tests/phase61.test.ts` test 14 with
   `GEMINI_API_KEY` present in the process environment (it self-skips
   otherwise).

## 3. Live verification result (honest status)

A genuine live check was executed in this environment (adapter loaded with
backend `.env` via `process.loadEnvFile`):

```text
GEMINI_API_KEY present (backend .env): false
SCIP_LLM_PROVIDER: none
RESULT: LIVE_UNVERIFIED — no valid key configured; deterministic fallback is used. No provider call made.
```

- `GEMINI_API_KEY` in `web/backend/.env`: present = empty (length 0).
- `GEMINI_API_KEY` / `GOOGLE_API_KEY` in the process environment: unset.
- `SCIP_LLM_PROVIDER`: `none`; no model request is made.

**Genuine live Gemini API calls completed: 0.** Live integration therefore
remains unverified until an operator provisions a key; everything else
(request construction, limits, retry, classification, validation, fallback)
is verified against mocked provider responses that reproduce the real API
response shape (`candidates[0].content.parts[].text`).

## 4. Cost and usage controls (estimates)

No prices are asserted here (provider pricing changes); cost scales with
calls actually made, bounded as follows per chat answer:

- input ≈ ≤500 chars question + ≤4000 chars grounded facts (≈ ≤1.5k tokens
  worst case, typically far less — grounded summaries are short fact lists);
- output ≤ `SCIP_LLM_MAX_OUTPUT_TOKENS` (default 400);
- calls ≤ authenticated chat requests (180/min/IP limiter), ≤4 concurrent,
  deduplicated by the 60 s grounded-facts cache, at most 2 attempts on
  transient errors, and **zero calls** when the provider is disabled, the
  answer is access-denied/injection-blocked, or the cache hits.

Operators can estimate spend as: `(billable input tokens + output tokens) ×
provider unit price` using Google AI Studio / Vertex pricing for the chosen
model, and hard-cap exposure by lowering `SCIP_LLM_MAX_CONCURRENT` /
`SCIP_LLM_MAX_OUTPUT_TOKENS` or disabling the provider.

## 5. Files changed in 6.1

- `web/backend/src/ai/llmAdapter.ts` — hardened adapter (retry, error kinds,
  concurrency, cache, env-parsed limits, date/priority/claim validation).
- `web/backend/src/ai/conversationalAiService.ts` — pass grounded summary to
  the validator; expanded English + Hindi/Hinglish intent keywords;
  tie ⇒ clarification; status answers include computed submission age;
  lifecycle answers surface the latest change; Hindi suggested question.
- `web/backend/src/config/env.ts` — LLM provider/model/limit fields with
  validation (no secret values exposed).
- `web/backend/.env.example` — documented `SCIP_LLM_*` variables.
- `web/backend/tests/phase61.test.ts` — new (24 tests; live test self-skips
  without a key).

No Phase 6 behaviour was removed: with the provider disabled (the default
here) every Phase 6 answer is byte-for-byte the deterministic one.
