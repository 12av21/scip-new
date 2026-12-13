export interface PriorityAssessmentInput {
  text: string;
  category: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  locationVerified: boolean;
  evidenceQuality: number; // 0..1
  corroborationCount: number;
  historicalRecurrence: number; // 0..1
  publicSafetyImpact: number; // 0..1
}

export interface PriorityWeights {
  publicSafetyImpact: number;
  incidentSeverity: number;
  corroboration: number;
  geographicImpact: number;
  historicalRecurrence: number;
  evidenceQuality: number;
}

export const DEFAULT_PRIORITY_WEIGHTS: PriorityWeights = {
  publicSafetyImpact: 0.3,
  incidentSeverity: 0.25,
  corroboration: 0.15,
  geographicImpact: 0.1,
  historicalRecurrence: 0.1,
  evidenceQuality: 0.1,
};

export type PriorityLevel = 'P0' | 'P1' | 'P2' | 'P3';

export interface PriorityAssessmentResult {
  priority: PriorityLevel;
  score: number;
  factors: Record<string, number>;
  weights: PriorityWeights;
  confidence: number;
  reasoning: string[];
}

const SEVERITY_SCORE: Record<string, number> = {
  low: 0.1,
  medium: 0.4,
  high: 0.7,
  critical: 1.0,
};

export function assessPriority(
  input: PriorityAssessmentInput,
  weights: PriorityWeights = DEFAULT_PRIORITY_WEIGHTS
): PriorityAssessmentResult {
  // Keyword inflation is intentionally ignored.
  const factors = {
    publicSafetyImpact: clamp01(input.publicSafetyImpact),
    incidentSeverity: SEVERITY_SCORE[input.severity] ?? 0.1,
    corroboration: clamp01(Math.min(1, input.corroborationCount / 3)),
    geographicImpact: input.locationVerified ? clamp01(0.5 + input.publicSafetyImpact * 0.5) : 0.1,
    historicalRecurrence: clamp01(input.historicalRecurrence),
    evidenceQuality: clamp01(input.evidenceQuality),
  };

  const score =
    factors.publicSafetyImpact * weights.publicSafetyImpact +
    factors.incidentSeverity * weights.incidentSeverity +
    factors.corroboration * weights.corroboration +
    factors.geographicImpact * weights.geographicImpact +
    factors.historicalRecurrence * weights.historicalRecurrence +
    factors.evidenceQuality * weights.evidenceQuality;

  // Single credible critical safety report can be P0 without corroboration.
  let priority: PriorityLevel = 'P3';
  if (input.severity === 'critical' && input.publicSafetyImpact >= 0.7) priority = 'P0';
  else if (score >= 0.65) priority = 'P1';
  else if (score >= 0.4) priority = 'P2';
  else priority = 'P3';

  const confidence = Math.min(0.95, 0.5 + factors.evidenceQuality * 0.3 + (input.locationVerified ? 0.2 : 0));

  const reasoning: string[] = [
    `Severity=${input.severity}, publicSafetyImpact=${factors.publicSafetyImpact.toFixed(2)}`,
    `Corroboration=${input.corroborationCount}, locationVerified=${input.locationVerified}`,
    'Critical keyword frequency has no direct weight.',
  ];

  return {
    priority,
    score: Math.round(score * 1000) / 1000,
    factors,
    weights,
    confidence: Math.round(confidence * 100) / 100,
    reasoning,
  };
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}
