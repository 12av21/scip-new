export interface DepartmentPerformanceFilters {
  from?: string;
  to?: string;
  departmentId?: string;
  category?: string;
  status?: string;
  page?: number;
  limit?: number;
}

export interface DepartmentPerformanceRow {
  department: { id: string; code: string; name: string };
  totals: {
    reports: number;
    unattributedReports: number;
    incidents: number;
    activeIncidents: number;
    completedReports: number;
    incidentsAssignedToDepartment: number;
    incidentsAssignedToOfficer: number;
    assignmentChanges: number;
  };
  statusBreakdown: Array<{ status: string; count: number }>;
  incidentStatusBreakdown: Array<{ status: string; count: number }>;
  lifecycle: { events: Array<{ eventType: string; count: number }>; totalEvents: number };
  response: { firstResponseEligible: number; medianFirstResponseHours: number | null; averageFirstResponseHours: number | null };
  resolution: { eligible: number; averageResolutionHours: number | null };
  reopen: { reopenedReports: number; ratePercent: number };
  completeness: {
    verifiedLocationReports: number;
    preciseLocationReports: number;
    reportsWithPin: number;
    reportsWithLocationAccuracy: number;
    locationCompletenessPercent: number;
    pinCoveragePercent: number;
  };
  dataQuality: { averageGeographicConfidence: number; averageEvidenceConfidence: number };
  sla: null | {
    eligible: boolean;
    configs: Array<{
      category: string | null;
      response: {
        targetHours: number;
        denominator: number;
        eligible: number;
        met: number;
        breached: number;
        unresolved: number;
        overdue: number;
        ineligibleLegacy: number;
        compliancePercent: number | null;
      };
      resolution: {
        targetHours: number;
        eligible: number;
        met: number;
        breached: number;
        unresolved: number;
        overdue: number;
        ineligibleLegacy: number;
        compliancePercent: number | null;
      };
    }>;
  };
}

export interface DepartmentPerformanceResponse {
  selectedFilters: DepartmentPerformanceFilters;
  metricDefinitionsVersion: string;
  pagination: { page: number; limit: number; total: number; totalPages: number };
  departments: DepartmentPerformanceRow[];
  dataQualityWarnings: string[];
}
