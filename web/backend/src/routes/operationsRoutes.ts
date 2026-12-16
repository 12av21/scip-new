import crypto from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { DepartmentPerformanceService } from '../ai/departmentPerformanceService.js';
import { HotspotService } from '../ai/hotspotService.js';
import { IntelligenceSummaryService } from '../ai/intelligenceSummaryService.js';
import { PredictiveAnalysisService } from '../ai/predictiveAnalysisService.js';
import { RecurringIssueService } from '../ai/recurringIssueService.js';
import type { ScipIntelligenceService } from '../ai/intelligenceService.js';
import { computeExplainableRisk } from '../ai/riskScorer.js';
import type { ScipStore } from '../db/store.js';
import {
  REPORT_CATEGORIES,
  type Incident,
  type IncidentStatus,
  type InspectionRecord,
  type ReportStatus,
  type UserRole,
} from '../models/types.js';
import { asyncHandler, type AuthenticatedRequest, escapeCsvCell } from '../security/auth.js';
import {
  AgentQuerySchema,
  canTransitionIncidentStatus,
  CreateInspectionSchema,
  formatZodError,
  IdParamSchema,
  IncidentsQuerySchema,
  maskEmail,
  REPORT_CATEGORY_VALUES,
  ReviewIncidentSchema,
  VerifyInspectionSchema,
} from '../validation/schemas.js';

const OPS_ROLES: UserRole[] = ['officer', 'dept_officer', 'analyst', 'authority', 'admin'];
const REVIEW_ROLES: UserRole[] = ['officer', 'dept_officer', 'authority', 'admin'];

const PerformanceQuerySchema = z.strictObject({
  departmentId: z.string().trim().min(1).max(80).optional(),
  category: z.enum(REPORT_CATEGORY_VALUES).optional(),
  from: z.string().trim().optional().refine((value) => value === undefined || !Number.isNaN(Date.parse(value))),
  to: z.string().trim().optional().refine((value) => value === undefined || !Number.isNaN(Date.parse(value))),
  status: z.enum(['submitted', 'processing', 'analyzed', 'linked', 'under_review', 'assigned', 'resolved', 'closed']).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
}).refine((value) => !(value.from && value.to) || Date.parse(value.from) <= Date.parse(value.to), {
  message: '`from` must be earlier than or equal to `to`.',
  path: ['from'],
});

export const PredictiveAnalysisQuerySchema = z.strictObject({
  granularity: z.enum(['day', 'week', 'month']).optional().default('week'),
  category: z.enum(REPORT_CATEGORY_VALUES).optional(),
  from: z.string().trim().optional().refine((value) => value === undefined || !Number.isNaN(Date.parse(value))),
  to: z.string().trim().optional().refine((value) => value === undefined || !Number.isNaN(Date.parse(value))),
  limit: z.coerce.number().int().min(1).max(20).optional().default(8),
  includeGeographic: z.enum(['true', 'false']).optional().default('true').transform((value) => value === 'true'),
}).refine((value) => !(value.from && value.to) || Date.parse(value.from) <= Date.parse(value.to), {
  message: '`from` must be earlier than or equal to `to`.',
  path: ['to'],
}).refine((value) => !(value.from && value.to) || Date.parse(value.to) - Date.parse(value.from) <= 730 * 86_400_000, {
  message: 'The predictive date range may not exceed 730 days.',
  path: ['to'],
});

export const IntelligenceSummaryQuerySchema = z.strictObject({
  language: z.enum(['EN', 'HI']).optional().default('EN'),
  category: z.enum(REPORT_CATEGORY_VALUES).optional(),
  from: z.string().trim().optional().refine((value) => value === undefined || !Number.isNaN(Date.parse(value))),
  to: z.string().trim().optional().refine((value) => value === undefined || !Number.isNaN(Date.parse(value))),
  granularity: z.enum(['day', 'week', 'month']).optional().default('week'),
}).refine((value) => !(value.from && value.to) || Date.parse(value.from) <= Date.parse(value.to), {
  message: '`from` must be earlier than or equal to `to`.',
  path: ['to'],
}).refine((value) => !(value.from && value.to) || Date.parse(value.to) - Date.parse(value.from) <= 730 * 86_400_000, {
  message: 'The summary date range may not exceed 730 days.',
  path: ['to'],
});

const DepartmentCategoryMappingSchema = z.strictObject({
  category: z.enum(REPORT_CATEGORY_VALUES),
  departmentId: z.string().trim().min(1).max(80),
  active: z.boolean().default(true),
  effectiveFrom: z.string().trim().refine((value) => !Number.isNaN(Date.parse(value))).optional(),
  effectiveTo: z.string().trim().nullable().refine((value) => value === null || !Number.isNaN(Date.parse(value))).optional(),
}).refine((value) => !(value.effectiveFrom && value.effectiveTo) || Date.parse(value.effectiveFrom) <= Date.parse(value.effectiveTo), {
  message: 'effectiveFrom must be earlier than or equal to effectiveTo.',
  path: ['effectiveFrom'],
});

const CreateSlaConfigSchema = z.strictObject({
  departmentId: z.string().trim().min(1).max(80),
  category: z.enum(REPORT_CATEGORY_VALUES).nullable().default(null),
  responseTargetHours: z.number().finite().positive().max(8760),
  resolutionTargetHours: z.number().finite().positive().max(8760),
  enabled: z.boolean().default(true),
  effectiveFrom: z.string().trim().refine((value) => !Number.isNaN(Date.parse(value))).optional(),
  effectiveTo: z.string().trim().nullable().refine((value) => value === null || !Number.isNaN(Date.parse(value))).optional(),
}).refine((value) => !(value.effectiveFrom && value.effectiveTo) || Date.parse(value.effectiveFrom) <= Date.parse(value.effectiveTo), {
  message: 'effectiveFrom must be earlier than or equal to effectiveTo.',
  path: ['effectiveFrom'],
});

const PatchSlaConfigSchema = z.strictObject({
  responseTargetHours: z.number().finite().positive().max(8760).optional(),
  resolutionTargetHours: z.number().finite().positive().max(8760).optional(),
  enabled: z.boolean().optional(),
  effectiveFrom: z.string().trim().refine((value) => !Number.isNaN(Date.parse(value))).optional(),
  effectiveTo: z.string().trim().nullable().refine((value) => value === null || !Number.isNaN(Date.parse(value))).optional(),
}).refine((value) => !(value.effectiveFrom && value.effectiveTo) || Date.parse(value.effectiveFrom) <= Date.parse(value.effectiveTo), {
  message: 'effectiveFrom must be earlier than or equal to effectiveTo.',
  path: ['effectiveFrom'],
});

export function createOperationsRoutes(params: {
  db: ScipStore;
  ai: ScipIntelligenceService;
  requireRole: (...roles: UserRole[]) => RequestHandler;
}): Router {
  const { db, ai, requireRole } = params;
  const router = Router();
  const performanceService = new DepartmentPerformanceService(db);
  const predictiveService = new PredictiveAnalysisService();
  const summaryService = new IntelligenceSummaryService();
  const hotspotService = new HotspotService();
  const recurringService = new RecurringIssueService();

  router.get(
    '/departments/performance',
    requireRole(...OPS_ROLES),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsed = PerformanceQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid department performance filters.', details: formatZodError(parsed.error) });
        return;
      }

      const actor = req.user!;
      if (
        actor.role === 'dept_officer' &&
        parsed.data.departmentId !== undefined &&
        parsed.data.departmentId !== actor.departmentId
      ) {
        res.status(403).json({ error: 'Department Desk Officers may only view their own department.' });
        return;
      }

      const requested = parsed.data;
      const filters = {
        ...requested,
        from: requested.from
          ? /^\d{4}-\d{2}-\d{2}$/.test(requested.from)
            ? `${requested.from}T00:00:00.000Z`
            : new Date(requested.from).toISOString()
          : undefined,
        to: requested.to
          ? /^\d{4}-\d{2}-\d{2}$/.test(requested.to)
            ? `${requested.to}T23:59:59.999Z`
            : new Date(requested.to).toISOString()
          : undefined,
      };
      const performance = await performanceService.getPerformance(actor, filters);
      if ('scopeDenied' in performance) {
        res.status(403).json({ error: 'Department is outside your assigned workload.' });
        return;
      }
      res.json(performance);
    })
  );

  router.get(
    '/departments/category-mappings',
    requireRole('analyst', 'authority', 'admin'),
    asyncHandler(async (_req, res) => {
      res.json({ mappings: await db.listDepartmentCategoryMappings() });
    })
  );

  router.post(
    '/departments/category-mappings',
    requireRole('admin'),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsed = DepartmentCategoryMappingSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid category mapping.', details: formatZodError(parsed.error) });
        return;
      }
      const departments = await db.listDepartments();
      if (!departments.some((department) => department.id === parsed.data.departmentId)) {
        res.status(400).json({ error: 'Department does not exist.' });
        return;
      }

      const now = new Date().toISOString();
      await db.withTransaction(async () => {
        await db.upsertDepartmentCategoryMapping({
          ...parsed.data,
          updatedBy: req.user!.id,
          updatedAt: now,
        });
        await db.reattributeReportsForCategory(parsed.data.category, parsed.data.departmentId, now);
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'DEPARTMENT_CATEGORY_MAPPING_UPDATED',
          module: 'department_performance',
          recordId: parsed.data.category,
          userId: req.user!.id,
          userEmail: maskEmail(req.user!.email),
          userRole: 'admin',
          details: `Mapped report category ${parsed.data.category} to department ${parsed.data.departmentId}`,
          timestamp: now,
        });
      });
      res.json({ mapping: await db.getDepartmentCategoryMapping(parsed.data.category) });
    })
  );

  router.get(
    '/sla-configs',
    requireRole('admin'),
    asyncHandler(async (_req, res) => {
      res.json({ configs: await db.listSlaConfigs() });
    })
  );

  router.post(
    '/sla-configs',
    requireRole('admin'),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsed = CreateSlaConfigSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid SLA configuration.', details: formatZodError(parsed.error) });
        return;
      }
      const departments = await db.listDepartments();
      if (!departments.some((department) => department.id === parsed.data.departmentId)) {
        res.status(400).json({ error: 'Department does not exist.' });
        return;
      }

      const config = await db.withTransaction(async () => {
        const saved = await db.upsertSlaConfig({ ...parsed.data, updatedBy: req.user!.id });
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'SLA_CONFIG_CREATED',
          module: 'department_performance',
          recordId: saved.id,
          userId: req.user!.id,
          userEmail: maskEmail(req.user!.email),
          userRole: 'admin',
          details: `Configured response/resolution targets for department ${saved.departmentId}`,
          timestamp: saved.updatedAt,
        });
        return saved;
      });
      res.status(201).json({ config });
    })
  );

  router.patch(
    '/sla-configs/:id',
    requireRole('admin'),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsedParam = IdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid SLA configuration ID.' });
        return;
      }
      const current = await db.getSlaConfigById(parsedParam.data.id);
      if (!current) {
        res.status(404).json({ error: 'SLA configuration not found.' });
        return;
      }
      const parsed = PatchSlaConfigSchema.safeParse(req.body);
      if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) {
        res.status(400).json({
          error: 'Invalid SLA configuration update.',
          details: parsed.success ? undefined : formatZodError(parsed.error),
        });
        return;
      }
      const config = await db.withTransaction(async () => {
        const saved = await db.upsertSlaConfig({
          id: current.id,
          departmentId: current.departmentId,
          category: current.category,
          responseTargetHours: parsed.data.responseTargetHours ?? current.responseTargetHours,
          resolutionTargetHours: parsed.data.resolutionTargetHours ?? current.resolutionTargetHours,
          enabled: parsed.data.enabled ?? current.enabled,
          updatedBy: req.user!.id,
          effectiveFrom: parsed.data.effectiveFrom ?? current.effectiveFrom,
          effectiveTo: parsed.data.effectiveTo === undefined ? current.effectiveTo : parsed.data.effectiveTo,
        });
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'SLA_CONFIG_UPDATED',
          module: 'department_performance',
          recordId: saved.id,
          userId: req.user!.id,
          userEmail: maskEmail(req.user!.email),
          userRole: 'admin',
          details: `Updated SLA targets for department ${saved.departmentId}`,
          timestamp: saved.updatedAt,
        });
        return saved;
      });
      res.json({ config });
    })
  );

  router.get(
    '/incidents',
    requireRole(...OPS_ROLES),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsedQuery = IncidentsQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        res.status(400).json({ error: 'Invalid incident query filters.', details: formatZodError(parsedQuery.error) });
        return;
      }

      const actor = req.user!;
      let visible = ai.scopeIncidentsForActor(actor, await db.listIncidents());

      const { status, priority } = parsedQuery.data;
      if (status) visible = visible.filter((i) => i.status === status);
      if (priority) visible = visible.filter((i) => i.priority === priority);

      res.json({ incidents: visible });
    })
  );

  router.get(
    '/incidents/:id',
    requireRole(...OPS_ROLES),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsedParam = IdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid incident ID format.' });
        return;
      }

      const actor = req.user!;
      const incident = await db.getIncidentById(parsedParam.data.id);
      if (!incident) {
        res.status(404).json({ error: 'Incident not found.' });
        return;
      }

      const allowed = ai.scopeIncidentsForActor(actor, [incident]);
      if (allowed.length === 0) {
        res.status(403).json({ error: 'Incident is outside your department or officer assignment scope.' });
        return;
      }

      const [reports, allInspections] = await Promise.all([db.listReports(), db.listInspections()]);
      const allReports = await ai.scopeReportsForActor(actor, reports);
      const linkedReports = allReports.filter((r) => incident.reportIds.includes(r.id));
      const inspections = allInspections.filter((i) => i.incidentId === incident.id);
      const riskScore = computeExplainableRisk({
        entityType: 'incident',
        entityId: incident.id,
        reports: linkedReports,
        locationName: incident.locationName,
        isRecurrentHotspot: linkedReports.some((report) =>
          ai.hasRecurringAreaEvidence(report, allReports)
        ),
      });

      res.json({ incident, linkedReports, inspections, riskScore });
    })
  );

  router.patch(
    '/incidents/:id/review',
    requireRole(...REVIEW_ROLES),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsedParam = IdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid incident ID format.' });
        return;
      }

      const actor = req.user!;
      const incident = await db.getIncidentById(parsedParam.data.id);
      if (!incident) {
        res.status(404).json({ error: 'Incident not found.' });
        return;
      }

      // Enforce fail-closed department/officer scope checks
      if (actor.role === 'dept_officer') {
        if (!actor.departmentId || incident.assignedDepartmentId !== actor.departmentId) {
          await db.insertAuditLog({
            id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
            action: 'RBAC_ACCESS_DENIED',
            module: 'security',
            recordId: incident.id,
            userId: actor.id,
            userEmail: maskEmail(actor.email),
            userRole: actor.role,
            details: `Denied PATCH /operations/incidents/${incident.id}/review outside dept_officer scope`,
            timestamp: new Date().toISOString(),
          });
          res.status(403).json({ error: 'Department Desk Officer may only act on incidents in their department.' });
          return;
        }
      } else if (actor.role === 'officer' && ai.scopeIncidentsForActor(actor, [incident]).length === 0) {
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'RBAC_ACCESS_DENIED',
          module: 'security',
          recordId: incident.id,
          userId: actor.id,
          userEmail: maskEmail(actor.email),
          userRole: actor.role,
          details: `Denied PATCH /operations/incidents/${incident.id}/review outside officer assignment scope`,
          timestamp: new Date().toISOString(),
        });
        res.status(403).json({ error: 'Incident is outside your officer assignment scope.' });
        return;
      }

      const parsed = ReviewIncidentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid review payload.', details: formatZodError(parsed.error) });
        return;
      }

      const newStatus = parsed.data.status as IncidentStatus;
      if (!canTransitionIncidentStatus(incident.status, newStatus)) {
        res.status(409).json({
          error: `Invalid incident status transition from '${incident.status}' to '${newStatus}'.`,
        });
        return;
      }

      if (
        actor.role === 'dept_officer' &&
        parsed.data.assignedDepartmentId &&
        parsed.data.assignedDepartmentId !== actor.departmentId
      ) {
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'RBAC_ACCESS_DENIED',
          module: 'security',
          recordId: incident.id,
          userId: actor.id,
          userEmail: maskEmail(actor.email),
          userRole: actor.role,
          details: `Denied cross-department reassignment (${parsed.data.assignedDepartmentId}) by dept_officer`,
          timestamp: new Date().toISOString(),
        });
        res.status(403).json({ error: 'Department Desk Officers cannot reassign incidents to another department.' });
        return;
      }

      const departments = parsed.data.assignedDepartmentId ? await db.listDepartments() : [];
      const dept = parsed.data.assignedDepartmentId
        ? departments.find((d) => d.id === parsed.data.assignedDepartmentId) ?? null
        : null;
      if (parsed.data.assignedDepartmentId && !dept) {
        res.status(400).json({ error: 'Assigned department does not exist.' });
        return;
      }

      const officer = parsed.data.assignedOfficerId ? await db.getUserById(parsed.data.assignedOfficerId) : null;
      if (
        parsed.data.assignedOfficerId &&
        (!officer || officer.status !== 'active' || (officer.role !== 'officer' && officer.role !== 'dept_officer'))
      ) {
        res.status(400).json({ error: 'Assigned officer must be an active Field Officer or Department Desk Officer.' });
        return;
      }

      const now = new Date().toISOString();
      const updated: Incident = {
        ...incident,
        status: newStatus,
        humanReviewed: true,
        reviewedBy: actor.name,
        reviewedAt: now,
        reviewNotes: parsed.data.notes,
        assignedDepartmentId: dept?.id ?? incident.assignedDepartmentId,
        assignedDepartmentName: dept?.name ?? incident.assignedDepartmentName,
        assignedOfficerId: officer?.id ?? incident.assignedOfficerId,
        assignedOfficerName: officer?.name ?? incident.assignedOfficerName,
        resolutionNotes: newStatus === 'resolved' ? parsed.data.notes : incident.resolutionNotes,
        resolvedAt: newStatus === 'resolved' ? now : incident.resolvedAt,
        updatedAt: now,
      };

      await db.withTransaction(async () => {
        await db.upsertIncident(updated);
        await db.recordIncidentAssignmentChanges(incident, updated, actor.id, actor.role, now, parsed.data.notes);
        const defaultIncDeptId =
          updated.assignedDepartmentId ??
          (await db.getDepartmentCategoryMapping(updated.category))?.departmentId ??
          null;
        await db.recordLifecycleEvent({
          entityType: 'incident',
          entityId: incident.id,
          eventType: 'incident_human_reviewed',
          fromStatus: incident.status,
          toStatus: newStatus,
          departmentId: defaultIncDeptId,
          actorId: actor.id,
          actorRole: actor.role,
          isHuman: true,
          eventAt: now,
          metadata: { reviewed: true },
        });
        if (incident.status !== newStatus) {
          await db.recordLifecycleEvent({
            entityType: 'incident',
            entityId: incident.id,
            eventType: 'incident_status_changed',
            fromStatus: incident.status,
            toStatus: newStatus,
            departmentId: defaultIncDeptId,
            actorId: actor.id,
            actorRole: actor.role,
            isHuman: true,
            eventAt: now,
          });
          if (newStatus === 'resolved' || newStatus === 'closed') {
            await db.recordLifecycleEvent({
              entityType: 'incident',
              entityId: incident.id,
              eventType: newStatus === 'resolved' ? 'incident_resolved' : 'incident_closed',
              fromStatus: incident.status,
              toStatus: newStatus,
              departmentId: defaultIncDeptId,
              actorId: actor.id,
              actorRole: actor.role,
              isHuman: true,
              eventAt: now,
            });
          } else if (
            (incident.status === 'resolved' || incident.status === 'closed') &&
            newStatus !== 'dismissed'
          ) {
            await db.recordLifecycleEvent({
              entityType: 'incident',
              entityId: incident.id,
              eventType: 'incident_reopened',
              fromStatus: incident.status,
              toStatus: newStatus,
              departmentId: defaultIncDeptId,
              actorId: actor.id,
              actorRole: actor.role,
              isHuman: true,
              eventAt: now,
            });
          }
        }

        const targetReportStatus: ReportStatus | null =
          newStatus === 'resolved' || newStatus === 'closed'
            ? 'resolved'
            : newStatus === 'in_progress' || newStatus === 'confirmed'
              ? 'assigned'
              : newStatus === 'under_review'
                ? 'under_review'
                : null;

        if (targetReportStatus) {
          const allReps = await db.listReports();
          const linked = allReps.filter((r) => updated.reportIds.includes(r.id));
          for (const rep of linked) {
            await db.upsertReport({ ...rep, status: targetReportStatus, updatedAt: now });
            if (rep.status !== targetReportStatus) {
              const reopened =
                (rep.status === 'resolved' || rep.status === 'closed') &&
                targetReportStatus !== 'resolved';
              const repDeptId =
                updated.assignedDepartmentId ??
                (await db.getReportDepartmentAttribution(rep.id))?.departmentId ??
                (await db.getDepartmentCategoryMapping(rep.category))?.departmentId ??
                null;
              await db.recordLifecycleEvent({
                entityType: 'report',
                entityId: rep.id,
                eventType: reopened
                  ? 'report_reopened'
                  : targetReportStatus === 'resolved'
                    ? newStatus === 'closed'
                      ? 'report_closed'
                      : 'report_resolved'
                    : 'report_status_changed',
                fromStatus: rep.status,
                toStatus: targetReportStatus,
                departmentId: repDeptId,
                actorId: actor.id,
                actorRole: actor.role,
                isHuman: true,
                eventAt: now,
              });
            }
            await db.upsertNotification({
              id: `NOTIF-${Date.now()}-${crypto.randomInt(100, 999)}`,
              userId: rep.citizenId,
              eventType: 'status_updated',
              title: `Status Update: ${rep.id}`,
              message: `Linked incident ${incident.id} updated to '${newStatus.replace('_', ' ')}' by ${actor.name}.`,
              priority: newStatus === 'resolved' ? 'medium' : 'high',
              read: false,
              relatedEntityId: rep.id,
              relatedEntityType: 'report',
              createdAt: now,
            });
          }
        }

        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action:
            newStatus === 'resolved'
              ? 'INCIDENT_RESOLVED'
              : newStatus === 'dismissed'
                ? 'INCIDENT_DISMISSED'
                : 'INCIDENT_REVIEWED',
          module: 'incidents',
          recordId: incident.id,
          userId: actor.id,
          userEmail: maskEmail(actor.email),
          userRole: actor.role,
          details: `${actor.name} updated ${incident.id} -> ${newStatus}. ${parsed.data.notes.slice(0, 100)}`,
          timestamp: now,
        });
      });

      res.json({ incident: updated });
    })
  );

  router.get(
    '/inspections',
    requireRole(...OPS_ROLES),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      const [all, allIncidents] = await Promise.all([db.listInspections(), db.listIncidents()]);
      const visibleIncidents = new Set(ai.scopeIncidentsForActor(actor, allIncidents).map((i) => i.id));
      res.json({
        inspections: all.filter(
          (ins) =>
            visibleIncidents.has(ins.incidentId) ||
            actor.role === 'admin' ||
            actor.role === 'authority' ||
            actor.role === 'analyst'
        ),
      });
    })
  );

  router.post(
    '/inspections',
    requireRole('officer', 'admin'),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      const parsed = CreateInspectionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid field inspection payload.', details: formatZodError(parsed.error) });
        return;
      }

      const inc = await db.getIncidentById(parsed.data.incidentId);
      if (!inc) {
        res.status(404).json({ error: 'Target incident does not exist.' });
        return;
      }

      if (actor.role === 'officer' && ai.scopeIncidentsForActor(actor, [inc]).length === 0) {
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'RBAC_ACCESS_DENIED',
          module: 'security',
          recordId: inc.id,
          userId: actor.id,
          userEmail: maskEmail(actor.email),
          userRole: actor.role,
          details: `Denied POST /operations/inspections for out-of-scope incident ${inc.id}`,
          timestamp: new Date().toISOString(),
        });
        res.status(403).json({ error: 'You may only log inspections for incidents within your scope.' });
        return;
      }

      const now = new Date().toISOString();
      const record: InspectionRecord = {
        id: `INSP-${Date.now().toString().slice(-6)}-${crypto.randomInt(100, 999)}`,
        incidentId: parsed.data.incidentId,
        officerId: actor.id,
        officerName: actor.name,
        verifiedStatus: parsed.data.verifiedStatus,
        observations: parsed.data.observations,
        checklist: parsed.data.checklist,
        evidencePhotos: parsed.data.evidencePhotos,
        recommendedAction: parsed.data.recommendedAction,
        inspectionDate: now,
        createdAt: now,
        departmentVerified: false,
        departmentRemarks: null,
        verifiedByOfficerId: null,
        verifiedByOfficerName: null,
        verifiedAt: null,
      };

      await db.withTransaction(async () => {
        await db.upsertInspection(record);
        const mapping = inc.assignedDepartmentId
          ? null
          : await db.getDepartmentCategoryMapping(inc.category);
        await db.recordLifecycleEvent({
          entityType: 'incident',
          entityId: record.incidentId,
          eventType: 'inspection_logged',
          fromStatus: null,
          toStatus: null,
          departmentId: inc.assignedDepartmentId ?? mapping?.departmentId ?? null,
          actorId: actor.id,
          actorRole: actor.role,
          isHuman: true,
          eventAt: now,
        });
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'FIELD_INSPECTION_LOGGED',
          module: 'incidents',
          recordId: record.incidentId,
          userId: actor.id,
          userEmail: maskEmail(actor.email),
          userRole: actor.role,
          details: `Field inspection ${record.id} (${record.verifiedStatus}) logged for ${record.incidentId}`,
          timestamp: now,
        });
      });

      res.status(201).json({ inspection: record });
    })
  );

  router.patch(
    '/inspections/:id/verify',
    requireRole('dept_officer', 'authority', 'admin'),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsedParam = IdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid inspection ID format.' });
        return;
      }

      const actor = req.user!;
      const parsed = VerifyInspectionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Verification remarks are required.', details: formatZodError(parsed.error) });
        return;
      }

      const inspections = await db.listInspections();
      const target = inspections.find((i) => i.id === parsedParam.data.id);
      if (!target) {
        res.status(404).json({ error: 'Inspection docket not found.' });
        return;
      }

      const parentIncident = await db.getIncidentById(target.incidentId);
      if (
        actor.role === 'dept_officer' &&
        (!parentIncident || ai.scopeIncidentsForActor(actor, [parentIncident]).length === 0)
      ) {
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'RBAC_ACCESS_DENIED',
          module: 'security',
          recordId: target.id,
          userId: actor.id,
          userEmail: maskEmail(actor.email),
          userRole: actor.role,
          details: `Denied PATCH /operations/inspections/${target.id}/verify outside department scope (${target.incidentId})`,
          timestamp: new Date().toISOString(),
        });
        res.status(403).json({ error: 'Department Desk Officers may only verify inspections in their department.' });
        return;
      }

      const now = new Date().toISOString();
      const updated: InspectionRecord = {
        ...target,
        departmentVerified: true,
        departmentRemarks: parsed.data.remarks,
        verifiedByOfficerId: actor.id,
        verifiedByOfficerName: actor.name,
        verifiedAt: now,
      };
      await db.withTransaction(async () => {
        await db.upsertInspection(updated);
        const mapping =
          !parentIncident?.assignedDepartmentId && parentIncident
            ? await db.getDepartmentCategoryMapping(parentIncident.category)
            : null;
        await db.recordLifecycleEvent({
          entityType: 'incident',
          entityId: updated.incidentId,
          eventType: 'inspection_verified',
          fromStatus: null,
          toStatus: null,
          departmentId: parentIncident?.assignedDepartmentId ?? mapping?.departmentId ?? null,
          actorId: actor.id,
          actorRole: actor.role,
          isHuman: true,
          eventAt: now,
        });
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'INSPECTION_VERIFIED',
          module: 'incidents',
          recordId: updated.incidentId,
          userId: actor.id,
          userEmail: maskEmail(actor.email),
          userRole: actor.role,
          details: `Verified inspection ${updated.id} by ${actor.name}`,
          timestamp: now,
        });
      });

      res.json({ inspection: updated });
    })
  );

  router.get(
    '/analytics',
    requireRole(...OPS_ROLES),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      const [allReports, allIncidents] = await Promise.all([db.listReports(), db.listIncidents()]);
      const reports = await ai.scopeReportsForActor(actor, allReports);
      const incidents = ai.scopeIncidentsForActor(actor, allIncidents);
      const clusters = ai.detectClusters(reports);
      const modelMetrics = ai.evaluateClassifier(reports);

      const categoryBreakdown = REPORT_CATEGORIES.map((c) => ({
        category: c.displayName,
        code: c.code,
        count: reports.filter((r) => r.category === c.displayName).length,
      }));

      const statusBreakdown = ['submitted', 'analyzed', 'linked', 'under_review', 'assigned', 'resolved', 'closed'].map(
        (st) => ({
          status: st,
          count: reports.filter((r) => r.status === st).length,
        })
      );

      const dataQuality = {
        gpsVerifiedCount: reports.filter((r) => r.locationSource === 'gps').length,
        manualMapCount: reports.filter((r) => r.locationSource === 'manual_map').length,
        presetOrPartialCount: reports.filter((r) => r.locationSource === 'preset' || r.locationSource === 'unverified')
          .length,
        avgGeographicConfidence:
          reports.length > 0
            ? Math.round((reports.reduce((s, r) => s + r.geographicConfidence, 0) / reports.length) * 100) / 100
            : 0,
      };

      res.json({
        totals: {
          reports: reports.length,
          incidents: incidents.length,
          clusters: clusters.length,
          p1Critical: incidents.filter((i) => i.priority === 'P1_CRITICAL' && i.status !== 'resolved').length,
          resolvedReports: reports.filter((r) => r.status === 'resolved' || r.status === 'closed').length,
        },
        categoryBreakdown,
        statusBreakdown,
        dataQuality,
        clusters,
        modelMetrics,
      });
    })
  );

  router.get(
    '/analytics/predictive',
    requireRole(...OPS_ROLES),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsed = PredictiveAnalysisQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid predictive analysis filters.',
          details: formatZodError(parsed.error),
        });
        return;
      }
      const actor = req.user!;
      const allReports = await db.listReports();
      const allIncidents = await db.listIncidents();
      const reports = await ai.scopeReportsForActor(actor, allReports);
      const incidents = ai.scopeIncidentsForActor(actor, allIncidents);
      const recurringIssues = recurringService.identifyRecurringIssues(reports, {
        category: parsed.data.category,
        days: 730,
        limit: 20,
        minReports: 2,
      });
      const result = predictiveService.analyze(reports, incidents, parsed.data, recurringIssues);
      res.json(result);
    })
  );

  router.get(
    '/intelligence-summary',
    requireRole(...OPS_ROLES),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsed = IntelligenceSummaryQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid intelligence summary filters.',
          details: formatZodError(parsed.error),
        });
        return;
      }
      const actor = req.user!;
      const allReports = await db.listReports();
      const allIncidents = await db.listIncidents();
      const reports = await ai.scopeReportsForActor(actor, allReports);
      const incidents = ai.scopeIncidentsForActor(actor, allIncidents);
      const query = parsed.data;
      const predictions = predictiveService.analyze(reports, incidents, {
        granularity: query.granularity,
        category: query.category,
        from: query.from,
        to: query.to,
        limit: 8,
        includeGeographic: true,
      });
      const hotspotQuery = {
        category: query.category,
        days: 730,
        limit: 20,
        minIndependent: 2,
        includeUncertain: false,
      };
      const { hotspots } = hotspotService.identifyHotspots(reports, hotspotQuery);
      const recurringIssues = recurringService.identifyRecurringIssues(reports, {
        category: query.category,
        days: 730,
        limit: 20,
        minReports: 2,
      });
      const summary = summaryService.generate({
        reports,
        incidents,
        predictions,
        hotspots,
        recurringIssues,
        language: query.language,
      });
      const now = new Date().toISOString();
      await db.insertAuditLog({
        id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
        action: 'INTELLIGENCE_SUMMARY_GENERATED',
        module: 'predictive_intelligence',
        recordId: 'summary',
        userId: actor.id,
        userEmail: maskEmail(actor.email),
        userRole: actor.role,
        details: `Generated deterministic ${query.language} intelligence summary from ${reports.length} scoped reports and ${incidents.length} scoped incidents`,
        timestamp: now,
      });
      res.json(summary);
    })
  );

  router.get(
    '/export.csv',
    requireRole('analyst', 'authority', 'admin'),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const reports = await ai.scopeReportsForActor(req.user!, await db.listReports());
      const header = 'ID,Title,Category,Urgency,Status,Location,Latitude,Longitude,PIN,LocationSource,GeoConfidence,CreatedAt';
      const rows = reports.map((r) =>
        [
          escapeCsvCell(r.id),
          escapeCsvCell(r.title),
          escapeCsvCell(r.category),
          escapeCsvCell(r.urgency),
          escapeCsvCell(r.status),
          escapeCsvCell(r.locationName),
          escapeCsvCell(r.latitude),
          escapeCsvCell(r.longitude),
          escapeCsvCell(r.pinCode ?? ''),
          escapeCsvCell(r.locationSource),
          escapeCsvCell(r.geographicConfidence),
          escapeCsvCell(r.createdAt),
        ].join(',')
      );

      await db.insertAuditLog({
        id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
        action: 'CSV_EXPORTED',
        module: 'analytics',
        recordId: null,
        userId: req.user!.id,
        userEmail: maskEmail(req.user!.email),
        userRole: req.user!.role,
        details: `Exported ${reports.length} scoped records to CSV`,
        timestamp: new Date().toISOString(),
      });

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="scip-grievance-export.csv"');
      res.send([header, ...rows].join('\n'));
    })
  );

  // Assignable officers directory for ops dialogs
  router.get(
    '/officers',
    requireRole(...OPS_ROLES),
    asyncHandler(async (_req, res) => {
      const users = await db.listUsers();
      const officers = users.filter((u) => u.status === 'active' && (u.role === 'officer' || u.role === 'dept_officer'));
      res.json({ officers });
    })
  );

  // Permission-checked Decision Support Agent
  router.post(
    '/agent/query',
    requireRole(...OPS_ROLES),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsed = AgentQuerySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Please provide a non-empty analytical query (2-500 chars).',
          details: formatZodError(parsed.error),
        });
        return;
      }

      const [allReports, allIncidents] = await Promise.all([db.listReports(), db.listIncidents()]);
      const briefing = await ai.generateAgentBriefing({
        query: parsed.data.query,
        actor: req.user!,
        allReports,
        allIncidents,
      });

      await db.insertAuditLog({
        id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
        action: 'AGENT_BRIEFING_GENERATED',
        module: 'intelligence',
        recordId: briefing.id,
        userId: req.user!.id,
        userEmail: maskEmail(req.user!.email),
        userRole: req.user!.role,
        details: `Permission-checked Decision Agent queried: "${parsed.data.query.slice(0, 80)}"`,
        timestamp: new Date().toISOString(),
      });

      res.json({ briefing });
    })
  );

  return router;
}
