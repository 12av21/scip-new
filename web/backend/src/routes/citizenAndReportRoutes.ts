import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { OfficerDecisionService } from '../ai/officerDecisionService.js';
import { PriorityAssessmentService } from '../ai/priorityAssessmentService.js';
import {
  RecurringIssueService,
  MAX_DAYS,
  MAX_LIMIT,
  MAX_MIN_REPORTS,
  type RecurringIssueQuery,
} from '../ai/recurringIssueService.js';
import {
  HotspotService,
  MAX_MIN_INDEPENDENT,
  type HotspotQuery,
} from '../ai/hotspotService.js';
import type { ScipIntelligenceService } from '../ai/intelligenceService.js';
import { generateIndiaCivicIntelligence, isValidPinCode } from '../ai/indiaCivicIntelligence.js';
import { computeExplainableRisk } from '../ai/riskScorer.js';
import type { ScipStore } from '../db/store.js';
import { ADMIN_LOCALITIES } from '../db/seedData.js';
import { REPORT_CATEGORIES } from '../models/types.js';
import type { Incident, Report, ReportCategory, ReportStatus, UrgencyLevel } from '../models/types.js';
import { asyncHandler, type AuthenticatedRequest, isSafeUploadUrl } from '../security/auth.js';

// Canonical category values, derived from REPORT_CATEGORIES (models/types.ts)
// so route validation can never drift from the domain definition.
const REPORT_CATEGORY_VALUES = REPORT_CATEGORIES.map((c) => c.displayName) as [
  ReportCategory,
  ...ReportCategory[],
];

const CreateReportSchema = z.object({
  title: z.string().trim().min(5).max(160),
  description: z.string().trim().min(12).max(3000),
  category: z.enum(REPORT_CATEGORY_VALUES),
  urgency: z.enum(['low', 'medium', 'high', 'critical']),
  locationName: z.string().trim().min(2).max(160),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  stateId: z.string().nullable().optional(),
  districtId: z.string().nullable().optional(),
  subDistrictId: z.string().nullable().optional(),
  blockId: z.string().nullable().optional(),
  localityId: z.string().nullable().optional(),
  pinCode: z.string().nullable().optional(),
  locationSource: z.enum(['gps', 'manual_map', 'geocoded', 'preset', 'unverified']).default('preset'),
  locationAccuracyMeters: z.number().nullable().optional(),
  address: z.string().max(240).nullable().optional(),
  landmark: z.string().max(120).nullable().optional(),
  images: z
    .array(z.string().trim().max(240).refine(isSafeUploadUrl, 'Image URL must reference a validated /uploads/ file.'))
    .max(4)
    .default([]),
});

const PreviewSchema = z.object({
  title: z.string().max(200).default(''),
  description: z.string().max(3000).default(''),
});

const RecurringIssuesQuerySchema = z.object({
  category: z.string().trim().optional(),
  days: z.coerce.number().int().min(1).max(MAX_DAYS).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).optional(),
  minReports: z.coerce.number().int().min(1).max(MAX_MIN_REPORTS).optional(),
});

// Strict object: unknown query parameters are rejected with 400 rather than
// silently discarded. Category must be a canonical REPORT_CATEGORIES value
// (case-sensitive); an empty value is preserved and means "all categories"
// (the service treats '' as no filter, matching pre-5B.2 behavior).
const HotspotsQuerySchema = z.strictObject({
  category: z
    .string()
    .trim()
    .optional()
    .refine(
      (v) => v === undefined || v === '' || (REPORT_CATEGORY_VALUES as readonly string[]).includes(v),
      { message: 'Unknown category.' }
    ),
  days: z.coerce.number().int().min(1).max(MAX_DAYS).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).optional(),
  minIndependent: z.coerce.number().int().min(1).max(MAX_MIN_INDEPENDENT).optional(),
  includeUncertain: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});

const ALLOWED_IMAGE_MIMES: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

function hasValidImageMagicBytes(buf: Buffer, mime: string): boolean {
  if (buf.length < 12) return false;
  if (mime === 'image/jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (mime === 'image/png') return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (mime === 'image/webp') {
    return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  return false;
}

export function createCitizenAndReportRoutes(params: {
  db: ScipStore;
  ai: ScipIntelligenceService;
  uploadDir: string;
  requireAuth: (req: AuthenticatedRequest, res: any, next: any) => void;
  submitRateLimiter: any;
}): Router {
  const { db, ai, uploadDir, requireAuth, submitRateLimiter } = params;
  const resolvedUploadDir = path.resolve(uploadDir);
  fs.mkdirSync(resolvedUploadDir, { recursive: true });

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024, files: 4 },
  });

  const router = Router();

  // Secure evidence photo upload with MIME + magic bytes check + path confinement
  router.post('/uploads', requireAuth, submitRateLimiter, upload.array('files', 4), (req: AuthenticatedRequest, res) => {
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    if (files.length === 0) {
      res.status(400).json({ error: 'No image files received.' });
      return;
    }

    const storedUrls: string[] = [];
    for (const f of files) {
      const ext = ALLOWED_IMAGE_MIMES[f.mimetype];
      if (!ext || !hasValidImageMagicBytes(f.buffer, f.mimetype)) {
        res.status(400).json({ error: `Unsupported or malformed image file (${f.originalname}). Allowed: JPG, PNG, WEBP.` });
        return;
      }
      const filename = `${crypto.randomUUID()}${ext}`;
      const targetPath = path.resolve(resolvedUploadDir, filename);
      if (!targetPath.startsWith(resolvedUploadDir + path.sep)) {
        res.status(400).json({ error: 'Invalid upload destination.' });
        return;
      }
      fs.writeFileSync(targetPath, f.buffer);
      storedUrls.push(`/uploads/${filename}`);
    }

    res.status(201).json({ files: storedUrls });
  });

  router.post(
    '/ai/preview',
    requireAuth,
    asyncHandler(async (req, res) => {
      const parsed = PreviewSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid preview text payload.' });
        return;
      }
      const combined = `${parsed.data.title} ${parsed.data.description}`.trim();
      if (combined.length < 8) {
        res.json({ suggestion: null });
        return;
      }
      ai.ensureFitted(await db.listReports());
      res.json({ suggestion: ai.previewText(parsed.data.title, parsed.data.description) });
    })
  );

  // Paginated, filtered, RBAC-scoped list
  router.get(
    '/reports',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      const allReports = await db.listReports();
      let visible = await ai.scopeReportsForActor(actor, allReports);

      const scope = String(req.query.scope ?? '');
      if (scope === 'mine') {
        visible = visible.filter((r) => r.citizenId === actor.id);
      }

      const search = String(req.query.search ?? '').trim().toLowerCase();
      const category = String(req.query.category ?? '').trim();
      const status = String(req.query.status ?? '').trim();
      const urgency = String(req.query.urgency ?? '').trim();

      if (search) {
        visible = visible.filter(
          (r) =>
            r.id.toLowerCase().includes(search) ||
            r.title.toLowerCase().includes(search) ||
            r.description.toLowerCase().includes(search) ||
            r.locationName.toLowerCase().includes(search) ||
            (r.pinCode?.includes(search) ?? false)
        );
      }
      if (category) visible = visible.filter((r) => r.category === category);
      if (status) visible = visible.filter((r) => r.status === status);
      if (urgency) visible = visible.filter((r) => r.urgency === urgency);

      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
      const total = visible.length;
      const start = (page - 1) * limit;
      const items = visible.slice(start, start + limit);

      res.json({
        items,
        pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      });
    })
  );

  router.get(
    '/reports/:id',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      const report = await db.getReportById(String(req.params.id));
      if (!report) {
        res.status(404).json({ error: 'Report not found.' });
        return;
      }

      const allowed = await ai.scopeReportsForActor(actor, [report]);
      if (allowed.length === 0) {
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'RBAC_ACCESS_DENIED',
          module: 'security',
          recordId: report.id,
          userId: actor.id,
          userEmail: actor.email,
          userRole: actor.role,
          details: `Denied GET /reports/${report.id} outside actor scope (${actor.role})`,
          timestamp: new Date().toISOString(),
        });
        res.status(403).json({ error: 'You are not authorized to inspect this grievance record.' });
        return;
      }

      const [existingAnalysis, allReports] = await Promise.all([
        db.getAnalysis(report.id),
        db.listReports(),
      ]);
      const analysis = existingAnalysis ?? ai.analyzeReport(report, allReports);
      const riskScore = computeExplainableRisk({
        entityType: 'report',
        entityId: report.id,
        reports: [report],
        locationName: report.locationName,
        isRecurrentHotspot: report.locationName.toLowerCase().includes('sector 4'),
        declaredUrgency: report.urgency,
        inferredUrgencyFromKeywords: analysis.severityIndicator,
      });
      const civicIntelligence = generateIndiaCivicIntelligence({
        reportId: report.id,
        category: report.category,
        severity: report.urgency,
        locationName: report.locationName,
        pinCode: report.pinCode,
        localities: ADMIN_LOCALITIES,
      });

      res.json({ report, analysis, riskScore, civicIntelligence });
    })
  );

  router.post(
    '/reports',
    requireAuth,
    submitRateLimiter,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      const parsed = CreateReportSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation failed for grievance submission.', details: parsed.error.flatten() });
        return;
      }

      const data = parsed.data;
      if (data.pinCode && !isValidPinCode(data.pinCode)) {
        res.status(400).json({ error: 'PIN code must be a valid 6-digit Indian postal code (cannot start with 0).' });
        return;
      }

      const now = new Date().toISOString();
      const { savedReport, savedAnalysis } = await db.withTransaction(async () => {
        const [existingReports, existingIncidents] = await Promise.all([
          db.listReports(),
          db.listIncidents(),
        ]);
        const reportId = await db.nextSequenceId(
          'REP-2026-',
          existingReports.map((r) => r.id)
        );

        // Heuristic weights for the client-declared locationSource. A declared
        // 'gps' value is supplied by the client app and is NOT independently
        // authenticated positioning; treat these as source-trust weights only.
        const geoConf =
          data.locationSource === 'gps'
            ? 0.94
            : data.locationSource === 'manual_map'
              ? 0.88
              : data.locationSource === 'geocoded'
                ? 0.8
                : data.locationSource === 'preset'
                  ? 0.72
                  : 0.55;

        const evidenceConf = data.images.length > 0 ? 0.92 : 0.78;
        const integrity: Report['dataIntegrityStatus'] =
          data.locationSource === 'gps' || data.locationSource === 'manual_map'
            ? 'verified'
            : data.locationSource === 'unverified'
              ? 'unverified_coords'
              : 'partial';

        let newReport: Report = {
          id: reportId,
          title: data.title,
          description: data.description,
          category: data.category as ReportCategory,
          subcategory: null,
          locationName: data.locationName,
          latitude: data.latitude,
          longitude: data.longitude,
          citizenId: actor.id,
          citizenName: actor.name,
          citizenEmail: actor.email,
          status: 'analyzed' as ReportStatus,
          urgency: data.urgency as UrgencyLevel,
          incidentId: null,
          images: data.images,
          stateId: data.stateId ?? null,
          districtId: data.districtId ?? null,
          subDistrictId: data.subDistrictId ?? null,
          blockId: data.blockId ?? null,
          localityId: data.localityId ?? null,
          pinCode: data.pinCode ?? null,
          locationSource: data.locationSource,
          locationAccuracyMeters: data.locationAccuracyMeters ?? null,
          address: data.address ?? null,
          landmark: data.landmark ?? null,
          geographicConfidence: geoConf,
          evidenceConfidence: evidenceConf,
          dataIntegrityStatus: integrity,
          createdAt: now,
          updatedAt: now,
        };

        const analysis = ai.analyzeReport(newReport, existingReports);
        const settings = await db.getSystemSettings();
        const clusters = ai.detectClusters(
          [...existingReports, newReport],
          settings.autoClusterRadiusMeters,
          settings.autoClusterWindowHours
        );
        const matchedCluster = clusters.find((c) => c.reportIds.includes(reportId));

        if (matchedCluster) {
          const matchingIncident = existingIncidents.find(
            (inc) =>
              inc.status !== 'resolved' &&
              inc.status !== 'dismissed' &&
              inc.reportIds.some((id) => matchedCluster.reportIds.includes(id))
          );

          if (matchingIncident) {
            const updatedInc: Incident = {
              ...matchingIncident,
              reportIds: Array.from(new Set([...matchingIncident.reportIds, reportId])),
              updatedAt: now,
            };
            await db.upsertIncident(updatedInc);
            newReport = { ...newReport, status: 'linked', incidentId: updatedInc.id };
          } else {
            const newIncId = await db.nextSequenceId(
              'INC-2026-',
              existingIncidents.map((i) => i.id)
            );
            const proposedInc: Incident = {
              id: newIncId,
              title: matchedCluster.suggestedTitle,
              category: matchedCluster.category,
              description: `AI DBSCAN spatio-temporal cluster detected ${matchedCluster.reportCount} correlated reports within ${matchedCluster.radiusMeters}m.`,
              locationName: newReport.locationName,
              latitude: matchedCluster.latitude,
              longitude: matchedCluster.longitude,
              radiusMeters: matchedCluster.radiusMeters,
              reportIds: matchedCluster.reportIds,
              severity: matchedCluster.severity,
              priority: matchedCluster.priority,
              confidence: matchedCluster.confidence,
              geographicConfidence: geoConf,
              evidenceConfidence: evidenceConf,
              status: 'potential',
              isAIGenerated: true,
              humanReviewed: false,
              reviewedBy: null,
              reviewedAt: null,
              reviewNotes: null,
              assignedDepartmentId: null,
              assignedDepartmentName: null,
              assignedOfficerId: null,
              assignedOfficerName: null,
              resolutionNotes: null,
              resolvedAt: null,
              evidence: matchedCluster.evidence,
              stateId: newReport.stateId,
              districtId: newReport.districtId,
              createdAt: now,
              updatedAt: now,
            };
            await db.upsertIncident(proposedInc);
            const incMapping = await db.getDepartmentCategoryMapping(proposedInc.category);
            await db.recordLifecycleEvent({
              entityType: 'incident',
              entityId: proposedInc.id,
              eventType: 'incident_created',
              fromStatus: null,
              toStatus: proposedInc.status,
              departmentId: proposedInc.assignedDepartmentId ?? incMapping?.departmentId ?? null,
              actorId: null,
              actorRole: 'system',
              isHuman: false,
              eventAt: now,
              metadata: { generatedBy: 'ai_cluster_detection' },
            });
            await db.recordIncidentAssignmentChanges(null, proposedInc, null, 'system', now);
            newReport = { ...newReport, status: 'linked', incidentId: newIncId };
            await db.insertAuditLog({
              id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
              action: 'INCIDENT_DETECTED',
              module: 'incidents',
              recordId: newIncId,
              userId: 'SYSTEM_AI',
              userEmail: 'ai.agent@scip.internal',
              userRole: 'admin',
              details: `Proposed Potential Incident ${newIncId} from ${matchedCluster.reportCount} clustered observations`,
              timestamp: now,
            });
          }
        }

        await db.upsertReport(newReport);
        const mapping = await db.getDepartmentCategoryMapping(newReport.category);
        if (mapping) {
          await db.upsertReportDepartmentAttribution({
            reportId: newReport.id,
            departmentId: mapping.departmentId,
            source: 'category_mapping',
            createdAt: now,
            updatedAt: now,
          });
        }
        await db.recordLifecycleEvent({
          entityType: 'report',
          entityId: newReport.id,
          eventType: 'report_submitted',
          fromStatus: null,
          toStatus: newReport.status,
          departmentId: mapping?.departmentId ?? null,
          actorId: actor.id,
          actorRole: actor.role,
          isHuman: false,
          eventAt: now,
        });
        analysis.incidentClusterId = newReport.incidentId;
        await db.saveAnalysis(analysis);

        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'REPORT_CREATED',
          module: 'reports',
          recordId: reportId,
          userId: actor.id,
          userEmail: actor.email,
          userRole: actor.role,
          details: `Submitted report '${newReport.title}' (${newReport.category}), Risk ${analysis.riskScore}/100`,
          timestamp: now,
        });

        await db.upsertNotification({
          id: `NOTIF-${Date.now()}-${crypto.randomInt(100, 999)}`,
          userId: actor.id,
          eventType: 'report_submitted',
          title: `Grievance Registered: ${reportId}`,
          message: `Your observation '${newReport.title}' was processed by SCIP AI (${analysis.categoryPredicted}, Risk ${analysis.riskScore}/100).`,
          priority: analysis.riskScore >= 75 ? 'high' : 'medium',
          read: false,
          relatedEntityId: reportId,
          relatedEntityType: 'report',
          createdAt: now,
        });

        return { savedReport: newReport, savedAnalysis: analysis };
      });

      res.status(201).json({ report: savedReport, analysis: savedAnalysis });
    })
  );

  router.delete(
    '/reports/:id',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      const report = await db.getReportById(String(req.params.id));
      if (!report) {
        res.status(404).json({ error: 'Report not found.' });
        return;
      }
      if (report.citizenId !== actor.id && actor.role !== 'admin') {
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'RBAC_ACCESS_DENIED',
          module: 'security',
          recordId: report.id,
          userId: actor.id,
          userEmail: actor.email,
          userRole: actor.role,
          details: `Denied DELETE /reports/${report.id} by non-owner (${actor.role})`,
          timestamp: new Date().toISOString(),
        });
        res.status(403).json({ error: 'Only the report submitter or an administrator can withdraw a grievance.' });
        return;
      }
      if (report.status === 'resolved' || report.status === 'closed') {
        res.status(400).json({ error: 'Resolved or closed grievances cannot be withdrawn.' });
        return;
      }

      await db.withTransaction(async () => {
        await db.deleteReportById(report.id);
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'REPORT_WITHDRAWN',
          module: 'reports',
          recordId: report.id,
          userId: actor.id,
          userEmail: actor.email,
          userRole: actor.role,
          details: `${actor.name} withdrew report ${report.id}`,
          timestamp: new Date().toISOString(),
        });
      });
      res.json({ ok: true, withdrawnId: report.id });
    })
  );

  router.get(
    '/notifications',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      res.json({ notifications: await db.listNotificationsForUser(req.user!.id) });
    })
  );

  router.patch(
    '/notifications/:id/read',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      await db.markNotificationRead(String(req.params.id), req.user!.id);
      res.json({ ok: true });
    })
  );

  router.post(
    '/notifications/read-all',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      await db.markAllNotificationsRead(req.user!.id);
      res.json({ ok: true });
    })
  );

  const priorityService = new PriorityAssessmentService(db);
  const decisionService = new OfficerDecisionService(db, ai);
  const recurringIssueService = new RecurringIssueService();
  const hotspotService = new HotspotService();

  router.get(
    '/analytics/recurring-issues',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      const parsed = RecurringIssuesQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid query parameters.',
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }
      const query: RecurringIssueQuery = parsed.data;
      const reports = await ai.scopeReportsForActor(actor, await db.listReports());
      const issues = recurringIssueService.identifyRecurringIssues(reports, query);
      res.json({
        issues,
        count: issues.length,
        query,
      });
    })
  );

  router.get(
    '/analytics/hotspots',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      const parsed = HotspotsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        const flat = parsed.error.flatten();
        res.status(400).json({
          error: 'Invalid query parameters.',
          details:
            flat.formErrors.length > 0 ? { ...flat.fieldErrors, _form: flat.formErrors } : flat.fieldErrors,
        });
        return;
      }
      const query: HotspotQuery = parsed.data;
      const reports = await ai.scopeReportsForActor(actor, await db.listReports());
      const { hotspots, meta } = hotspotService.identifyHotspots(reports, query);
      res.json({
        hotspots,
        count: hotspots.length,
        query,
        meta,
      });
    })
  );

  router.get(
    '/reports/:reportId/priority',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const assessment = await priorityService.getLatest(String(req.params.reportId));
      if (!assessment) {
        res.status(404).json({ error: 'Assessment not found.' });
        return;
      }
      res.json(assessment);
    })
  );

  router.get(
    '/reports/:reportId/priority/history',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      res.json({ items: await priorityService.getHistory(String(req.params.reportId)) });
    })
  );

  router.post(
    '/reports/:reportId/priority/assess',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      try {
        const assessment = await priorityService.assessReport(String(req.params.reportId));
        res.status(201).json(assessment);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message || 'Assessment failed.' });
      }
    })
  );

  router.get(
    '/officer/reports',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      if (!['officer', 'dept_officer', 'analyst', 'authority', 'admin'].includes(actor.role)) {
        res.status(403).json({ error: 'Insufficient permissions for this operation.' });
        return;
      }
      const all = await ai.scopeReportsForActor(actor, await db.listReports());
      const search = String(req.query.search ?? '').trim().toLowerCase();
      const status = String(req.query.status ?? '').trim();
      let visible = all;
      if (search) {
        visible = visible.filter(
          (r) =>
            r.title.toLowerCase().includes(search) ||
            r.description.toLowerCase().includes(search) ||
            r.locationName.toLowerCase().includes(search)
        );
      }
      if (status) visible = visible.filter((r) => r.status === status);
      const priorityFilter = String(req.query.priority ?? '').trim();
      const withAssessments = await Promise.all(
        visible.map(async (r) => ({ report: r, assessment: await priorityService.getLatest(r.id) }))
      );
      const filtered = priorityFilter
        ? withAssessments.filter((x) => x.assessment?.priority === priorityFilter)
        : withAssessments;
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
      const total = filtered.length;
      const start = (page - 1) * limit;
      const items = filtered.slice(start, start + limit).map(({ report: r, assessment }) => ({
        reportId: r.id,
        title: r.title,
        description: r.description,
        category: r.category,
        location: r.locationName,
        submittedAt: r.createdAt,
        status: r.status,
        assessmentStatus: assessment ? 'assessed' : 'pending',
        priority: assessment?.priority ?? null,
        severity: assessment?.severity ?? null,
        urgency: assessment?.urgency ?? null,
        confidence: assessment?.confidence ?? null,
        assessmentTimestamp: assessment?.createdAt ?? null,
        assessmentExplanation: assessment?.explanation ?? null,
      }));
      res.json({ items, pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } });
    })
  );

  router.post(
    '/officer/reports/:reportId/decision/accept',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      if (!['officer', 'dept_officer', 'analyst', 'authority', 'admin'].includes(actor.role)) {
        res.status(403).json({ error: 'Insufficient permissions for this operation.' });
        return;
      }
      try {
        const decision = await decisionService.acceptRecommendation(String(req.params.reportId), actor.id);
        res.status(201).json(decision);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message || 'Decision failed.' });
      }
    })
  );

  router.post(
    '/officer/reports/:reportId/decision/override',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      if (!['officer', 'dept_officer', 'analyst', 'authority', 'admin'].includes(actor.role)) {
        res.status(403).json({ error: 'Insufficient permissions for this operation.' });
        return;
      }
      const priority = String(req.body?.priority ?? '').trim();
      const reason = String(req.body?.reason ?? '').trim();
      if (!['P0', 'P1', 'P2', 'P3'].includes(priority)) {
        res.status(400).json({ error: 'Invalid priority.' });
        return;
      }
      if (!reason) {
        res.status(400).json({ error: 'Override reason is required.' });
        return;
      }
      try {
        const decision = await decisionService.overridePriority(
          String(req.params.reportId),
          actor.id,
          priority as 'P0' | 'P1' | 'P2' | 'P3',
          reason
        );
        res.status(201).json(decision);
      } catch (err) {
        res.status(400).json({ error: (err as Error).message || 'Decision failed.' });
      }
    })
  );

  router.get(
    '/officer/reports/:reportId/decision',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      if (!['officer', 'dept_officer', 'analyst', 'authority', 'admin'].includes(actor.role)) {
        res.status(403).json({ error: 'Insufficient permissions for this operation.' });
        return;
      }
      const decision = await decisionService.getCurrentDecision(String(req.params.reportId), actor.id);
      if (!decision) {
        res.status(404).json({ error: 'No decision found.' });
        return;
      }
      res.json(decision);
    })
  );

  router.get(
    '/officer/reports/:reportId/decision/history',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      if (!['officer', 'dept_officer', 'analyst', 'authority', 'admin'].includes(actor.role)) {
        res.status(403).json({ error: 'Insufficient permissions for this operation.' });
        return;
      }
      res.json({ items: await decisionService.getDecisionHistory(String(req.params.reportId), actor.id) });
    })
  );

  return router;
}
