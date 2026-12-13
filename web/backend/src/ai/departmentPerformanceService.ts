import type { DepartmentPerformanceFilters, ScipStore } from '../db/store.js';
import type { User } from '../models/types.js';

export interface DepartmentPerformanceQuery {
  departmentId?: string;
  category?: string;
  from?: string;
  to?: string;
  status?: string;
  page?: number;
  limit?: number;
}

function numberValue(value: unknown): number {
  return value === null || value === undefined ? 0 : Number(value);
}

function round(value: number, places = 2): number {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

export class DepartmentPerformanceService {
  constructor(private readonly db: ScipStore) {}

  public async getPerformance(actor: User, query: DepartmentPerformanceQuery = {}) {
    const filters: DepartmentPerformanceFilters = {
      departmentId: query.departmentId,
      category: query.category,
      from: query.from,
      to: query.to,
      status: query.status,
    };

    if (actor.role === 'dept_officer') {
      if (!actor.departmentId || (query.departmentId && query.departmentId !== actor.departmentId)) {
        return { filters: query, departments: [], slaAvailable: false };
      }
      filters.departmentId = actor.departmentId;
    } else if (actor.role === 'officer') {
      const [allIncidents, officerDecisionReportIds] = await Promise.all([
        this.db.listIncidents(),
        this.db.listOfficerDecisionReportIds(actor.id),
      ]);
      const assignedIncidents = allIncidents.filter((incident) => incident.assignedOfficerId === actor.id);
      const reportIds = new Set(officerDecisionReportIds);
      for (const incident of assignedIncidents) {
        for (const reportId of incident.reportIds) reportIds.add(reportId);
      }
      filters.reportIds = Array.from(reportIds);
      filters.incidentIds = assignedIncidents.map((incident) => incident.id);
      if (query.departmentId) {
        const attributions = await Promise.all(
          Array.from(reportIds).map((id) => this.db.getReportDepartmentAttribution(id))
        );
        const ownedDepartments = new Set(
          [
            ...assignedIncidents.map((incident) => incident.assignedDepartmentId),
            ...attributions.map((attr) => attr?.departmentId ?? null),
          ].filter((id): id is string => Boolean(id))
        );
        if (!ownedDepartments.has(query.departmentId)) {
          return { filters: query, departments: [], slaAvailable: false, scopeDenied: true };
        }
      }
    }

    const [rows, statusRows, incidentStatusRows, lifecycleRows, slaRows, durationRows] = await Promise.all([
      this.db.getDepartmentPerformanceRows(filters),
      this.db.getDepartmentPerformanceStatusRows(filters),
      this.db.getDepartmentIncidentStatusRows(filters),
      this.db.getDepartmentLifecycleRows(filters),
      this.db.getDepartmentSlaPerformanceRows(filters),
      this.db.getDepartmentFirstResponseDurations(filters),
    ]);
    const statusesByDepartment = new Map<string, { status: string; count: number }[]>();
    for (const row of statusRows) {
      const departmentId = String(row.department_id);
      const statuses = statusesByDepartment.get(departmentId) ?? [];
      statuses.push({ status: String(row.status_key), count: numberValue(row.count) });
      statusesByDepartment.set(departmentId, statuses);
    }
    const incidentStatusesByDepartment = new Map<string, { status: string; count: number }[]>();
    for (const row of incidentStatusRows) {
      const departmentId = String(row.department_id);
      const statuses = incidentStatusesByDepartment.get(departmentId) ?? [];
      statuses.push({ status: String(row.status_key), count: numberValue(row.count) });
      incidentStatusesByDepartment.set(departmentId, statuses);
    }
    const lifecycleByDepartment = new Map<string, { eventType: string; count: number }[]>();
    for (const row of lifecycleRows) {
      const departmentId = String(row.department_id);
      const events = lifecycleByDepartment.get(departmentId) ?? [];
      events.push({ eventType: String(row.event_type), count: numberValue(row.event_count) });
      lifecycleByDepartment.set(departmentId, events);
    }

    const durationsByDepartment = new Map<string, number[]>();
    for (const row of durationRows) {
      const departmentId = String(row.department_id);
      const duration = Number(row.response_hours);
      if (Number.isFinite(duration) && duration >= 0) {
        const durations = durationsByDepartment.get(departmentId) ?? [];
        durations.push(duration);
        durationsByDepartment.set(departmentId, durations);
      }
    }
    const slaByDepartment = new Map<string, Record<string, unknown>[]>();
    for (const row of slaRows) {
      const departmentId = String(row.department_id);
      const configs = slaByDepartment.get(departmentId) ?? [];
      configs.push(row);
      slaByDepartment.set(departmentId, configs);
    }

    const departments = rows.map((row) => {
      const departmentId = String(row.department_id);
      const reports = numberValue(row.report_count);
      const unattributed = numberValue(row.unattributed_reports);
      const responseEligible = numberValue(row.first_response_eligible);
      const resolutionEligible = numberValue(row.resolution_eligible);
      const reopenedReports = numberValue(row.reopened_reports);
      const slaConfigs = slaByDepartment.get(departmentId) ?? [];
      const responseDurations = durationsByDepartment.get(departmentId) ?? [];
      const medianResponse = median(responseDurations);
      return {
        department: {
          id: departmentId,
          code: String(row.department_code),
          name: String(row.department_name),
        },
        totals: {
          reports,
          unattributedReports: unattributed,
          incidents: numberValue(row.incident_count),
          activeIncidents: numberValue(row.active_incidents),
          completedReports: numberValue(row.completed_reports),
          incidentsAssignedToDepartment: numberValue(row.department_assigned_incidents),
          incidentsAssignedToOfficer: numberValue(row.officer_assigned_incidents),
          assignmentChanges: numberValue(row.assignment_changes),
        },
        statusBreakdown: statusesByDepartment.get(departmentId) ?? [],
        incidentStatusBreakdown: incidentStatusesByDepartment.get(departmentId) ?? [],
        lifecycle: {
          events: lifecycleByDepartment.get(departmentId) ?? [],
          totalEvents: (lifecycleByDepartment.get(departmentId) ?? []).reduce((total, event) => total + event.count, 0),
        },
        response: {
          firstResponseEligible: responseEligible,
          medianFirstResponseHours: medianResponse === null ? null : round(medianResponse),
          averageFirstResponseHours:
            row.average_first_response_hours === null ? null : round(numberValue(row.average_first_response_hours)),
        },
        resolution: {
          eligible: resolutionEligible,
          averageResolutionHours:
            row.average_resolution_hours === null ? null : round(numberValue(row.average_resolution_hours)),
        },
        reopen: {
          reopenedReports,
          ratePercent: reports > 0 ? round((reopenedReports / reports) * 100) : 0,
        },
        completeness: {
          verifiedLocationReports: numberValue(row.verified_location_reports),
          preciseLocationReports: numberValue(row.precise_location_reports),
          reportsWithPin: numberValue(row.reports_with_pin),
          reportsWithLocationAccuracy: numberValue(row.reports_with_location_accuracy),
          locationCompletenessPercent:
            reports > 0 ? round((numberValue(row.reports_with_location_accuracy) / reports) * 100) : 0,
          pinCoveragePercent: reports > 0 ? round((numberValue(row.reports_with_pin) / reports) * 100) : 0,
        },
        dataQuality: {
          averageGeographicConfidence: round(numberValue(row.average_geographic_confidence), 4),
          averageEvidenceConfidence: round(numberValue(row.average_evidence_confidence), 4),
        },
        sla:
          slaConfigs.length > 0
            ? {
                eligible: true,
                configs: slaConfigs.map((config) => {
                  const responseCount = numberValue(config.response_eligible);
                  const resolutionCount = numberValue(config.resolution_eligible);
                  return {
                    category: config.category_name ? String(config.category_name) : null,
                    response: {
                      targetHours: numberValue(config.response_target_hours),
                      denominator: numberValue(config.response_denominator),
                      eligible: responseCount,
                      met: numberValue(config.response_met),
                      breached: numberValue(config.response_breached),
                      unresolved: numberValue(config.response_unresolved),
                      overdue: numberValue(config.response_overdue),
                      ineligibleLegacy: numberValue(config.ineligible_legacy),
                      compliancePercent:
                        responseCount > 0 ? round((numberValue(config.response_met) / responseCount) * 100) : null,
                    },
                    resolution: {
                      targetHours: numberValue(config.resolution_target_hours),
                      eligible: resolutionCount,
                      met: numberValue(config.resolution_met),
                      breached: numberValue(config.resolution_breached),
                      unresolved: numberValue(config.resolution_unresolved),
                      overdue: numberValue(config.resolution_overdue),
                      ineligibleLegacy: numberValue(config.ineligible_legacy),
                      compliancePercent:
                        resolutionCount > 0
                          ? round((numberValue(config.resolution_met) / resolutionCount) * 100)
                          : null,
                    },
                  };
                }),
              }
            : null,
      };
    });

    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const total = departments.length;
    const start = (page - 1) * limit;
    const pagedDepartments = departments.slice(start, start + limit);
    return {
      selectedFilters: query,
      metricDefinitionsVersion: 'scip-department-performance-v1',
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      departments: pagedDepartments,
      dataQualityWarnings:
        departments.length > 0
          ? ['Counts are current-state or event-supported only; legacy records are excluded from unsupported time metrics.']
          : [],
      slaAvailable: departments.some((department) => department.sla !== null),
    };
  }
}
