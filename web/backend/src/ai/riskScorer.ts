import type {
  IncidentPriority,
  Report,
  RiskFactor,
  RiskScore,
  UrgencyLevel,
} from '../models/types.js';
import { parseEpochMillis } from './duplicateDetector.js';

const URGENCY_RANK: Record<UrgencyLevel, number> = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

export function computeExplainableRisk(params: {
  entityType: string;
  entityId: string;
  reports: Report[];
  locationName: string;
  isRecurrentHotspot?: boolean;
  declaredUrgency?: UrgencyLevel | null;
  inferredUrgencyFromKeywords?: UrgencyLevel | null;
}): RiskScore {
  const {
    entityType,
    entityId,
    reports,
    locationName,
    isRecurrentHotspot = false,
    declaredUrgency = null,
    inferredUrgencyFromKeywords = null,
  } = params;

  const count = reports.length;
  const factors: RiskFactor[] = [];

  const hasCritical = reports.some((r) => r.urgency === 'critical');
  const hasHigh = reports.some((r) => r.urgency === 'high');
  const hasMedium = reports.some((r) => r.urgency === 'medium');

  let severityScore = hasCritical ? 95 : hasHigh ? 75 : hasMedium ? 45 : 20;
  const fieldUrgency: UrgencyLevel | null = hasCritical
    ? 'critical'
    : hasHigh
      ? 'high'
      : hasMedium
        ? 'medium'
        : null;

  const candidates = [declaredUrgency, inferredUrgencyFromKeywords, fieldUrgency].filter(
    (x): x is UrgencyLevel => x !== null
  );
  const governingUrgency =
    candidates.sort((a, b) => URGENCY_RANK[b] - URGENCY_RANK[a])[0] ?? 'low';

  if (governingUrgency === 'critical' && severityScore < 95) {
    severityScore = 95;
  }

  const categories = reports.map((r) => r.category);
  if (categories.includes('Power & Lighting') || categories.includes('Structural Safety')) {
    severityScore = Math.min(100, severityScore + 10);
  }

  factors.push({
    factor: 'Inherent Physical Hazard',
    weight: 0.4,
    score: severityScore,
    description:
      governingUrgency === 'critical'
        ? 'Critical urgency indicators detected (electrocution / structural / major flood hazard)'
        : governingUrgency === 'high'
          ? 'High severity conditions reported impacting public safety'
          : 'Standard municipal observation without immediate structural danger',
  });

  const densityScore = count >= 5 ? 95 : count >= 3 ? 75 : count >= 2 ? 50 : 15;
  factors.push({
    factor: 'Community Report Density',
    weight: 0.25,
    score: densityScore,
    description: `${count} independent citizen report(s) in immediate perimeter`,
  });

  const lowerLoc = locationName.toLowerCase();
  const allText = reports.map((r) => `${r.title} ${r.description}`).join(' ').toLowerCase();
  let impactScore = 30;
  let impactReason = 'Standard local residential street or public space';

  if (
    ['hospital', 'school', 'station', 'metro'].some((k) => lowerLoc.includes(k)) ||
    ['ambulance', 'hospital'].some((k) => allText.includes(k))
  ) {
    impactScore = 95;
    impactReason = 'Directly affects emergency access corridor, transit station, or medical/school zone';
  } else if (
    ['market', 'boulevard', 'junction', 'plaza'].some((k) => lowerLoc.includes(k)) ||
    ['traffic jam', 'flooded road'].some((k) => allText.includes(k))
  ) {
    impactScore = 75;
    impactReason = 'Located on primary commercial artery or heavy transit intersection';
  }

  factors.push({
    factor: 'Public Infrastructure Impact',
    weight: 0.2,
    score: impactScore,
    description: impactReason,
  });

  let velocityScore = 20;
  let velocityDesc = 'Steady or single occurrence timeframe';
  if (reports.length >= 2) {
    const times = reports.map((r) => parseEpochMillis(r.createdAt));
    const spanHours = (Math.max(...times) - Math.min(...times)) / 3_600_000;
    if (spanHours <= 3) {
      velocityScore = 90;
      velocityDesc = `Rapid surge: ${reports.length} incoming reports within ${spanHours.toFixed(1)} hours`;
    } else if (spanHours <= 12) {
      velocityScore = 65;
      velocityDesc = 'Escalating reports within past 12 hours';
    }
  }

  factors.push({
    factor: 'Temporal Escalation Velocity',
    weight: 0.1,
    score: velocityScore,
    description: velocityDesc,
  });

  const recurrenceScore = isRecurrentHotspot ? 85 : 20;
  factors.push({
    factor: 'Historical Area Recurrence',
    weight: 0.05,
    score: recurrenceScore,
    description: isRecurrentHotspot
      ? 'Area identified as recurring municipal issue hotspot'
      : 'First documented incident occurrence in recent monitoring window',
  });

  const composite = factors.reduce((sum, f) => sum + f.score * f.weight, 0);
  const criticalFloorApplied = governingUrgency === 'critical';
  let finalScore = Math.min(100, Math.max(10, Math.round(composite)));
  if (criticalFloorApplied && finalScore < 60) {
    finalScore = 60;
  }

  const priority: IncidentPriority =
    finalScore >= 80
      ? 'P1_CRITICAL'
      : finalScore >= 60
        ? 'P2_HIGH'
        : finalScore >= 40
          ? 'P3_MEDIUM'
          : 'P4_LOW';

  const topFactor = [...factors].sort((a, b) => b.score - a.score)[0];
  let explanation = `Priority ${priority} derived from composite risk score ${finalScore}/100. Primary driver: ${topFactor.factor} (${topFactor.score}/100) — ${topFactor.description}.`;
  if (criticalFloorApplied) {
    explanation += ` Critical-hazard floor applied (governing urgency: ${governingUrgency}).`;
  }

  return {
    id: `RISK-${entityId}`,
    entityType,
    entityId,
    score: finalScore,
    priority,
    factors,
    explanation,
    computedAt: new Date().toISOString(),
  };
}
