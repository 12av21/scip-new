import { ApiError, apiRequest } from './api';

export interface PriorityAssessment {
  id: string;
  reportId: string;
  priority: 'P0' | 'P1' | 'P2' | 'P3';
  severity: string;
  urgency: string;
  confidence: number;
  factors: Record<string, number>;
  evidence: unknown[];
  explanation: string;
  recommendedAction: string;
  assessmentVersion: string;
  processingStatus: string;
  reviewStatus: string;
  createdAt: string;
}

export interface PriorityAssessmentHistory {
  items: PriorityAssessment[];
}

export async function getLatestPriorityAssessment(reportId: string): Promise<PriorityAssessment> {
  return apiRequest<PriorityAssessment>(`/reports/${encodeURIComponent(reportId)}/priority`);
}

export async function getPriorityAssessmentHistory(reportId: string): Promise<PriorityAssessmentHistory> {
  return apiRequest<PriorityAssessmentHistory>(`/reports/${encodeURIComponent(reportId)}/priority/history`);
}

export async function requestPriorityAssessment(reportId: string): Promise<PriorityAssessment> {
  return apiRequest<PriorityAssessment>(`/reports/${encodeURIComponent(reportId)}/priority/assess`, {
    method: 'POST',
  });
}

export { ApiError };
