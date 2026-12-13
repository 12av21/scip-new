# AI & Civic Intelligence Architecture

Every on-device Kotlin AI module in the SCIP Android app is faithfully ported to TypeScript inside `/web/backend/src/ai/` so triage semantics remain deterministic and explainable across clients.

## Module Parity Map

| Android Module (`com.example.ai`) | Web Backend Module (`web/backend/src/ai`) | Responsibility |
| :--- | :--- | :--- |
| `Preprocessor.kt` | `preprocessor.ts` | Bilingual English + Hinglish normalization, tokenization, stopword filtering |
| `TfIdfVectorizer.kt` | `tfidf.ts` | Corpus vocabulary fitting, TF-IDF cosine vectors, top keyword extraction |
| `Classifier.kt` | `classifier.ts` | 8-category domain classification, disambiguation rules, regex/lexicon entity & severity extraction |
| `DuplicateDetector.kt` | `duplicateDetector.ts` | Weighted cosine similarity + Jaccard overlap + Haversine proximity + temporal decay |
| `RiskScorer.kt` | `riskScorer.ts` | 5-factor explainable scoring (`0..100`) mapped to `P1_CRITICAL`..`P4_LOW` |
| `IncidentClustering.kt` | `incidentClustering.ts` | Spatio-temporal DBSCAN grouping same-category observations plus related domain pairs (`Water & Drainage` ↔ `Roads & Traffic`, `Power & Lighting` ↔ `Parks & Environment`) within radius & time window |
| `IndiaCivicIntelligenceEngine.kt` | `indiaCivicIntelligence.ts` | PIN code validation, scheme matching (AMRUT 2.0, SBM-U, RDSS, etc.), ULB escalation matrix |
| `AiRepository.kt` (Agent) | `intelligenceService.ts` | Permission-checked `DecisionSupportAgent` enforcing RBAC & department isolation before tool runs |

## Responsible AI Design Constraints

1. **Separated Confidences**: `priority` / `riskScore` remain independent from `geographicConfidence` and `evidenceConfidence`. Preset or unverified coordinates never downgrade an emergency report's urgency or risk tier.
2. **Non-Overriding Live Preview**: `/api/v1/ai/preview` suggests a predicted category and keywords while preserving the citizen's explicit selection.
3. **Human Verification Gate**: Clustered incidents start as `status = 'potential'`, `isAIGenerated = true`, `humanReviewed = false` and require an authenticated operator review to transition to `confirmed`, `in_progress`, or `resolved`.
4. **Transparent Fallback Notice**: Without external Gemini credentials, `DecisionSupportAgent` runs deterministic tool synthesis and sets `isLocalFallback = true` with an explicit notice stating output is not LLM-generated prose.
