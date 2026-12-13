import { apiRequest } from './api';

export interface OfficerDecision {
  id: string;
  reportId: string;
  officerId: string;
  decisionType: 'accepted' | 'overridden';
  aiAssessmentId: string | null;
  aiRecommendedPriority: 'P0' | 'P1' | 'P2' | 'P3' | null;
  operationalPriority: 'P0' | 'P1' | 'P2' | 'P3';
  overrideReason: string | null;
  createdAt: string;
}

export interface OfficerDecisionHistory {
  items: OfficerDecision[];
}

export async function acceptAiRecommendation(reportId: string): Promise<OfficerDecision> {
  return apiRequest<OfficerDecision>(`/officer/reports/${encodeURIComponent(reportId)}/decision/accept`, {
    method: 'POST',
  });
}

export async function overrideOperationalPriority(
  reportId: string,
  priority: 'P0' | 'P1' | 'P2' | 'P3',
  reason: string
): Promise<OfficerDecision> {
  return apiRequest<OfficerDecision>(`/officer/reports/${encodeURIComponent(reportId)}/decision/override`, {
    method: 'POST',
    body: JSON.stringify({ priority, reason }),
  });
}

export async function getCurrentOfficerDecision(reportId: string): Promise<OfficerDecision> {
  return apiRequest<OfficerDecision>(`/officer/reports/${encodeURIComponent(reportId)}/decision`);
}

export async function getOfficerDecisionHistory(reportId: string): Promise<OfficerDecisionHistory> {
  return apiRequest<OfficerDecisionHistory>(`/officer/reports/${encodeURIComponent(reportId)}/decision/history`);
}
