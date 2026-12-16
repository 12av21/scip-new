export type AppLanguage = 'EN' | 'HI';

export type UserRole =
  | 'citizen'
  | 'officer'
  | 'dept_officer'
  | 'analyst'
  | 'authority'
  | 'admin';

export type ReportCategory =
  | 'Water & Drainage'
  | 'Roads & Traffic'
  | 'Public Sanitation'
  | 'Power & Lighting'
  | 'Parks & Environment'
  | 'Structural Safety'
  | 'Public Health'
  | 'Noise & Disturbance';

export const REPORT_CATEGORIES: ReportCategory[] = [
  'Water & Drainage',
  'Roads & Traffic',
  'Public Sanitation',
  'Power & Lighting',
  'Parks & Environment',
  'Structural Safety',
  'Public Health',
  'Noise & Disturbance',
];

export type ReportStatus =
  | 'submitted'
  | 'processing'
  | 'analyzed'
  | 'linked'
  | 'under_review'
  | 'assigned'
  | 'resolved'
  | 'closed';

export type UrgencyLevel = 'low' | 'medium' | 'high' | 'critical';
export type IncidentPriority = 'P1_CRITICAL' | 'P2_HIGH' | 'P3_MEDIUM' | 'P4_LOW';
export type IncidentStatus =
  | 'potential'
  | 'under_review'
  | 'confirmed'
  | 'in_progress'
  | 'resolved'
  | 'closed'
  | 'dismissed';
export type LocationSource = 'gps' | 'manual_map' | 'geocoded' | 'preset' | 'unverified';

export interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  departmentId: string | null;
  departmentName: string | null;
  phone: string | null;
  status: 'active' | 'suspended';
  emailVerified: boolean;
  phoneVerified: boolean;
  preferredLanguage: AppLanguage;
  createdAt: string;
  updatedAt: string;
}

export interface Department {
  id: string;
  code: string;
  name: string;
  description: string;
  headName: string;
  email: string;
  phone: string;
  activeIncidentsCount: number;
  categoriesCovered: ReportCategory[];
  createdAt: string;
}

export interface Report {
  id: string;
  title: string;
  description: string;
  category: ReportCategory;
  subcategory: string | null;
  locationName: string;
  latitude: number;
  longitude: number;
  citizenId: string;
  citizenName: string;
  citizenEmail: string;
  status: ReportStatus;
  urgency: UrgencyLevel;
  incidentId: string | null;
  images: string[];
  stateId: string | null;
  districtId: string | null;
  subDistrictId: string | null;
  blockId: string | null;
  localityId: string | null;
  pinCode: string | null;
  locationSource: LocationSource;
  locationAccuracyMeters: number | null;
  address: string | null;
  landmark: string | null;
  geographicConfidence: number;
  evidenceConfidence: number;
  dataIntegrityStatus: 'verified' | 'partial' | 'unverified_coords';
  createdAt: string;
  updatedAt: string;
}

export interface PublicTrackResult {
  report: {
    id: string;
    title: string;
    category: ReportCategory;
    locationName: string;
    pinCode: string | null;
    status: ReportStatus;
    urgency: UrgencyLevel;
    incidentId: string | null;
    createdAt: string;
    updatedAt: string;
    safeSummary: string;
  };
  safeAiSummary: {
    categoryPredicted: ReportCategory;
    categoryConfidence: number;
    riskScore: number;
    verificationStatus: string;
    humanReviewStatus: string;
  };
}

export interface AIAnalysis {
  reportId: string;
  categoryPredicted: ReportCategory;
  categoryConfidence: number;
  keywords: string[];
  entities: {
    locations: string[];
    infrastructure: string[];
    hazards: string[];
    temporal: string[];
  };
  sentiment: string;
  duplicateProbability: number;
  topSimilarReports: Array<{
    reportId: string;
    reportTitle: string;
    category: ReportCategory;
    similarityScore: number;
    distanceMeters: number | null;
    timeDeltaHours: number | null;
    matchingTerms: string[];
    isPotentialDuplicate: boolean;
    duplicateScore: number;
  }>;
  possibleIncident: boolean;
  incidentClusterId: string | null;
  severityIndicator: UrgencyLevel;
  riskScore: number;
  evidenceConfidence: number;
  geographicConfidence: number;
  dataIntegrityNote: string;
  evidence: string[];
  uncertaintyNotes: string | null;
  confidence: number;
  verificationStatus: string;
  humanReviewStatus: string;
  modelUsed: string;
  processedAt: string;
}

export interface RiskScore {
  id: string;
  entityType: string;
  entityId: string;
  score: number;
  priority: IncidentPriority;
  factors: Array<{
    factor: string;
    weight: number;
    score: number;
    description: string;
  }>;
  explanation: string;
  computedAt: string;
}

export interface IndiaCivicIntelligence {
  reportId: string;
  category: ReportCategory;
  applicableSchemes: Array<{
    id: string;
    code: string;
    name: string;
    fullName: string;
    ministry: string;
    helpline: string;
  }>;
  ulbType: string;
  escalationPath: Array<{
    level: string;
    title: string;
    contactRole: string;
    typicalResponseTimeHours: number;
    order: number;
  }>;
  recommendedAuthority: string;
  pinMatchedLocalityName: string | null;
}

export interface Incident {
  id: string;
  title: string;
  category: ReportCategory;
  description: string;
  locationName: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  reportIds: string[];
  severity: UrgencyLevel;
  priority: IncidentPriority;
  confidence: number;
  geographicConfidence: number;
  evidenceConfidence: number;
  status: IncidentStatus;
  isAIGenerated: boolean;
  humanReviewed: boolean;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNotes: string | null;
  assignedDepartmentId: string | null;
  assignedDepartmentName: string | null;
  assignedOfficerId: string | null;
  assignedOfficerName: string | null;
  resolutionNotes: string | null;
  resolvedAt: string | null;
  evidence: string[];
  createdAt: string;
  updatedAt: string;
}

export interface InspectionRecord {
  id: string;
  incidentId: string;
  officerId: string;
  officerName: string;
  verifiedStatus: 'verified_match' | 'partial' | 'disputed';
  observations: string;
  checklist: {
    physicalVerification: boolean;
    safetyHazardAssessed: boolean;
    structuralDamageChecked: boolean;
    utilityImpactVerified: boolean;
  };
  evidencePhotos: string[];
  recommendedAction: string;
  inspectionDate: string;
  createdAt: string;
  departmentVerified: boolean;
  departmentRemarks: string | null;
  verifiedByOfficerName: string | null;
}

export interface NotificationItem {
  id: string;
  userId: string;
  eventType: string;
  title: string;
  message: string;
  priority: 'low' | 'medium' | 'high';
  read: boolean;
  relatedEntityId: string | null;
  createdAt: string;
}

export interface AuditLog {
  id: string;
  action: string;
  module: string;
  recordId: string | null;
  userId: string;
  userEmail: string;
  userRole: UserRole;
  details: string;
  timestamp: string;
}

export interface GeographyData {
  states: Array<{ id: string; code: string; name: string; type: string }>;
  districts: Array<{ id: string; code: string; name: string; stateId: string }>;
  subDistricts: Array<{ id: string; code: string; name: string; districtId: string; stateId: string }>;
  blocks: Array<{ id: string; code: string; name: string; subDistrictId: string; districtId: string; stateId: string }>;
  localities: Array<{ id: string; code: string; name: string; blockId: string; subDistrictId: string; districtId: string; stateId: string; pinCode: string | null }>;
}

export interface AgentBriefing {
  id: string;
  query: string;
  timestamp: string;
  executiveSummary: string;
  confidence: number;
  toolResults: Array<{
    toolName: string;
    status: string;
    executionTimeMs: number;
    summary: string;
    highlights: string[];
  }>;
  recommendedActions: string[];
  uncertaintyDisclaimer: string;
  modelUsed: string;
  isLocalFallback: boolean;
}

export interface AiConversation {
  id: string;
  userId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface AiMessageMetadata {
  intent?: string;
  reportReferences?: string[];
  evidenceReferences?: string[];
  uncertaintyNotes?: string[];
  suggestedActions?: string[];
  suggestedQuestions?: string[];
  directAnswer?: string;
  groundedData?: Record<string, unknown>;
  modelUsed?: string;
  isLocalFallback?: boolean;
  accessDenied?: boolean;
  blockedInjection?: boolean;
}

export interface AiMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  metadata: AiMessageMetadata;
  createdAt: string;
}

export interface ConversationalAnswer {
  intent: string;
  directAnswer: string;
  explanation: string;
  evidence: string[];
  reportReferences: string[];
  uncertaintyNotes: string[];
  suggestedActions: string[];
  suggestedQuestions: string[];
  modelUsed: string;
  isLocalFallback: boolean;
  accessDenied: boolean;
  blockedInjection: boolean;
  groundedData: Record<string, unknown>;
}

export interface CitizenResponseDraft {
  id: string;
  reportId: string;
  draftedBy: string;
  content: string;
  status: 'draft' | 'submitted_for_approval' | 'approved' | 'rejected';
  aiGenerated: boolean;
  aiMetadataJson: string | null;
  submittedAt: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNotes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OfficialResponse {
  id: string;
  reportId: string;
  draftId: string | null;
  content: string;
  approvedBy: string;
  approvedAt: string;
  visibleToCitizen?: boolean;
  createdAt?: string;
}

export interface OfficerAssistantSummary {
  reportId: string;
  summary: Record<string, unknown>;
  priorityExplanation: string[];
  similarReports: unknown[];
  suggestedInvestigationSteps: string[];
  suggestedDepartmentAction: string | null;
  draftCitizenResponse: string;
  uncertaintyNotes: string[];
  lifecycle: unknown[];
  officerDecision: unknown;
  incident: Record<string, unknown> | null;
}

export interface OtpProviderChannelStatus {
  configured: boolean;
  provider: string;
}

export interface VerificationStatusPayload {
  emailVerified: boolean;
  phoneVerified: boolean;
  email: string;
  phone: string | null;
  providers: {
    email: OtpProviderChannelStatus;
    sms: OtpProviderChannelStatus;
  };
}

export interface PredictiveTrendObservation {
  periodStart: string;
  periodEnd: string;
  actual: number;
}

export interface CategoryPrediction {
  category: ReportCategory | 'All categories';
  observations: PredictiveTrendObservation[];
  estimatedNextPeriod: number;
  changePercent: number | null;
  trend: 'increasing' | 'stable' | 'decreasing' | 'unusual_activity' | 'emerging_issue' | 'insufficient_historical_data';
  method: 'insufficient_data' | 'moving_average' | 'linear_trend_with_exponential_smoothing';
  confidence: 'low' | 'medium' | 'high';
  explanation: string;
  limitations: string[];
}

export interface GeographicPrediction {
  hotspotId: string;
  category: string;
  centerLat: number;
  centerLon: number;
  radiusMeters: number;
  currentPeriodReports: number;
  priorPeriodReports: number;
  unresolvedReports: number;
  repeatedIncidentCount: number;
  changePercent: number | null;
  risk: 'increasing_risk' | 'stable_risk' | 'decreasing_risk' | 'concentrated_unresolved' | 'insufficient_historical_data';
  explanation: string;
}

export interface PredictiveAnalysisPayload {
  generatedAt: string;
  granularity: 'day' | 'week' | 'month';
  predictionPeriod: { start: string; end: string };
  observationWindow: { start: string; end: string };
  supportingObservationCount: number;
  overall: CategoryPrediction;
  categories: CategoryPrediction[];
  geographic: GeographicPrediction[];
  limitations: string[];
  dataQuality: {
    reportCount: number;
    incidentCount: number;
    datedReportCount: number;
    geographicReportCount: number;
  };
}

export interface IntelligenceSummaryPayload {
  language: AppLanguage;
  generatedAt: string;
  executiveOverview: string;
  keyFindings: string[];
  supportingStatistics: Array<{ label: string; value: string }>;
  geographicObservations: string[];
  emergingRisks: string[];
  recommendedActions: string[];
  confidence: 'low' | 'medium' | 'high';
  limitations: string[];
  evidenceReferences: string[];
}
