export type AppLanguage = 'EN' | 'HI';

export type UserRole =
  | 'citizen'
  | 'officer'
  | 'dept_officer'
  | 'analyst'
  | 'authority'
  | 'admin';

export const ALL_USER_ROLES: UserRole[] = [
  'citizen',
  'officer',
  'dept_officer',
  'analyst',
  'authority',
  'admin',
];

export type ReportCategory =
  | 'Water & Drainage'
  | 'Roads & Traffic'
  | 'Public Sanitation'
  | 'Power & Lighting'
  | 'Parks & Environment'
  | 'Structural Safety'
  | 'Public Health'
  | 'Noise & Disturbance';

export const REPORT_CATEGORIES: { displayName: ReportCategory; code: string; deptId: string }[] = [
  { displayName: 'Water & Drainage', code: 'WSD', deptId: 'DEP-WTR' },
  { displayName: 'Roads & Traffic', code: 'PWD', deptId: 'DEP-ROADS' },
  { displayName: 'Public Sanitation', code: 'MSW', deptId: 'DEP-SANI' },
  { displayName: 'Power & Lighting', code: 'PPL', deptId: 'DEP-ELEC' },
  { displayName: 'Parks & Environment', code: 'PRK', deptId: 'DEP-SANI' },
  { displayName: 'Structural Safety', code: 'STR', deptId: 'DEP-ROADS' },
  { displayName: 'Public Health', code: 'HLT', deptId: 'DEP-SANI' },
  { displayName: 'Noise & Disturbance', code: 'NSE', deptId: 'DEP-ELEC' },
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

export type IncidentSeverity = 'low' | 'medium' | 'high' | 'critical';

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

export type UlbType =
  | 'Municipal Corporation (Nagar Nigam)'
  | 'Municipality (Nagar Palika)'
  | 'Nagar Panchayat'
  | 'Cantonment Board'
  | 'Notified Area Committee';

export type EscalationLevel =
  | 'ward_officer'
  | 'corporator'
  | 'municipal_commissioner'
  | 'district_collector'
  | 'state_secretary'
  | 'chief_minister';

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

export interface DepartmentCategoryMapping {
  category: ReportCategory;
  departmentId: string;
  source: string;
  active: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
  createdAt: string;
  updatedAt: string;
  updatedBy: string | null;
}

export interface ReportDepartmentAttribution {
  reportId: string;
  departmentId: string;
  source: 'legacy_unknown' | 'category_mapping' | 'manual';
  migrationDerived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface LifecycleEvent {
  id: string;
  entityType: 'report' | 'incident';
  entityId: string;
  eventType: string;
  fromStatus: string | null;
  toStatus: string | null;
  departmentId: string | null;
  actorId: string | null;
  actorRole: UserRole | 'system' | null;
  isHuman: boolean;
  eventAt: string;
  metadata: Record<string, unknown>;
}

export interface AssignmentHistory {
  id: string;
  incidentId: string;
  assignmentType: 'department' | 'officer';
  fromAssigneeId: string | null;
  toAssigneeId: string | null;
  actorId: string | null;
  reason: string | null;
  assignedAt: string;
}

export interface SlaConfig {
  id: string;
  departmentId: string;
  category: ReportCategory | null;
  responseTargetHours: number;
  resolutionTargetHours: number;
  timeBasis: 'calendar_hours';
  effectiveFrom: string;
  effectiveTo: string | null;
  version: number;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  updatedBy: string | null;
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

export interface PublicTrackReport {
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
}

export interface SimilarReportMatch {
  reportId: string;
  reportTitle: string;
  category: ReportCategory;
  similarityScore: number;
  distanceMeters: number | null;
  timeDeltaHours: number | null;
  matchingTerms: string[];
  isPotentialDuplicate: boolean;
  duplicateScore: number;
}

export interface ExtractedEntities {
  locations: string[];
  infrastructure: string[];
  hazards: string[];
  temporal: string[];
}

export interface AIAnalysis {
  reportId: string;
  categoryPredicted: ReportCategory;
  categoryConfidence: number;
  keywords: string[];
  entities: ExtractedEntities;
  sentiment: string;
  duplicateProbability: number;
  topSimilarReports: SimilarReportMatch[];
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
  verificationStatus: 'ai_unverified' | 'human_verified' | 'human_overridden';
  humanReviewStatus: 'pending' | 'reviewed';
  modelUsed: string;
  processedAt: string;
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
  severity: IncidentSeverity;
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
  stateId: string | null;
  districtId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InspectionChecklist {
  physicalVerification: boolean;
  safetyHazardAssessed: boolean;
  structuralDamageChecked: boolean;
  utilityImpactVerified: boolean;
}

export interface InspectionRecord {
  id: string;
  incidentId: string;
  officerId: string;
  officerName: string;
  verifiedStatus: 'verified_match' | 'partial' | 'disputed';
  observations: string;
  checklist: InspectionChecklist;
  evidencePhotos: string[];
  recommendedAction: string;
  inspectionDate: string;
  createdAt: string;
  departmentVerified: boolean;
  departmentRemarks: string | null;
  verifiedByOfficerId: string | null;
  verifiedByOfficerName: string | null;
  verifiedAt: string | null;
}

export interface Notification {
  id: string;
  userId: string;
  eventType: string;
  title: string;
  message: string;
  priority: 'low' | 'medium' | 'high';
  read: boolean;
  relatedEntityId: string | null;
  relatedEntityType: string | null;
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

export interface RiskFactor {
  factor: string;
  weight: number;
  score: number;
  description: string;
}

export interface RiskScore {
  id: string;
  entityType: string;
  entityId: string;
  score: number;
  priority: IncidentPriority;
  factors: RiskFactor[];
  explanation: string;
  computedAt: string;
}

export interface AdminState {
  id: string;
  code: string;
  name: string;
  type: 'state' | 'union_territory';
}

export interface AdminDistrict {
  id: string;
  code: string;
  name: string;
  stateId: string;
}

export interface AdminSubDistrict {
  id: string;
  code: string;
  name: string;
  districtId: string;
  stateId: string;
}

export interface AdminBlock {
  id: string;
  code: string;
  name: string;
  subDistrictId: string;
  districtId: string;
  stateId: string;
}

export interface AdminLocality {
  id: string;
  code: string;
  name: string;
  blockId: string;
  subDistrictId: string;
  districtId: string;
  stateId: string;
  type: string;
  pinCode: string | null;
}

export interface SpatioTemporalCluster {
  clusterId: string;
  category: ReportCategory;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  reportIds: string[];
  reportCount: number;
  suggestedTitle: string;
  severity: IncidentSeverity;
  priority: IncidentPriority;
  confidence: number;
  evidence: string[];
  timeSpanHours: number;
}

export interface AgentToolResult {
  toolName: string;
  status: 'success' | 'partial' | 'denied';
  executionTimeMs: number;
  summary: string;
  highlights: string[];
}

export interface AgentBriefing {
  id: string;
  query: string;
  timestamp: string;
  executiveSummary: string;
  confidence: number;
  toolResults: AgentToolResult[];
  recommendedActions: string[];
  uncertaintyDisclaimer: string;
  modelUsed: string;
  isLocalFallback: boolean;
}

export interface CivicScheme {
  id: string;
  code: string;
  name: string;
  fullName: string;
  ministry: string;
  description: string;
  applicableCategories: ReportCategory[];
  helpline: string;
}

export interface CivicEscalationLevel {
  level: EscalationLevel;
  title: string;
  description: string;
  appliesTo: ReportCategory[];
  minSeverity: UrgencyLevel;
  contactRole: string;
  typicalResponseTimeHours: number;
  order: number;
}

export interface IndiaCivicIntelligence {
  reportId: string;
  category: ReportCategory;
  applicableSchemes: CivicScheme[];
  primaryScheme: CivicScheme | null;
  ulbType: UlbType;
  escalationPath: CivicEscalationLevel[];
  recommendedAuthority: string;
  pinMatchedLocalityName: string | null;
  confidence: number;
}

export interface CategoryMetric {
  category: ReportCategory;
  precision: number;
  recall: number;
  f1: number;
  sampleCount: number;
}

export interface ModelEvaluationMetrics {
  modelVersion: string;
  evaluatedAt: string;
  sampleCount: number;
  accuracy: number;
  precision: number;
  recall: number;
  f1Score: number;
  inferenceLatencyMs: number;
  perCategoryMetrics: CategoryMetric[];
  limitationsWarning: string;
}

export interface DataSourceConfig {
  id: string;
  name: string;
  type: 'citizen_web' | 'android_room' | 'telemetry_feed' | 'manual_import';
  status: 'active' | 'paused';
  lastSyncAt: string | null;
  recordCount: number;
  notes: string;
}

export interface SystemSettings {
  platformName: string;
  responsibleAiNotice: string;
  autoClusterRadiusMeters: number;
  autoClusterWindowHours: number;
  allowCitizenRegistration: boolean;
  geminiNarrativeEnabled: boolean;
}

export interface AiConversation {
  id: string;
  userId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface AiMessage {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  metadataJson: string;
  createdAt: string;
}

export interface AiMessageWithMetadata extends AiMessage {
  metadata: {
    intent?: string;
    reportReferences?: string[];
    evidenceReferences?: string[];
    uncertaintyNotes?: string[];
    suggestedActions?: string[];
    groundedData?: Record<string, unknown>;
    modelUsed?: string;
    responseType?: 'status' | 'priority' | 'department' | 'duplicate' | 'recurring' | 'hotspot' | 'performance' | 'civic' | 'lifecycle' | 'general';
  };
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
  visibleToCitizen: boolean;
  createdAt: string;
}

export type ConversationIntent =
  | 'report_status'
  | 'priority_explanation'
  | 'department_assignment'
  | 'similar_reports'
  | 'recurring_issues'
  | 'hotspot_explanation'
  | 'department_performance'
  | 'recommended_actions'
  | 'civic_guidance'
  | 'lifecycle_events'
  | 'officer_decision'
  | 'general';
