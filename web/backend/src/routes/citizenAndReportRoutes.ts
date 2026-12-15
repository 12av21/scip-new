import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router, type RequestHandler } from 'express';
import multer from 'multer';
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
import { generateIndiaCivicIntelligence } from '../ai/indiaCivicIntelligence.js';
import { computeExplainableRisk } from '../ai/riskScorer.js';
import type { ScipStore } from '../db/store.js';
import { ADMIN_LOCALITIES } from '../db/seedData.js';
import { REPORT_CATEGORIES } from '../models/types.js';
import type { Incident, Report, ReportCategory, ReportStatus, UrgencyLevel } from '../models/types.js';
import { asyncHandler, type AuthenticatedRequest } from '../security/auth.js';
import {
  MAX_UPLOAD_FILE_BYTES,
  MAX_UPLOAD_FILE_COUNT,
  ScipMediaStorage,
  wrapMulterArrayUpload,
} from '../storage/mediaStorage.js';
import {
  assessLocationEvidence,
  CreateReportSchema,
  EditReportSchema,
  formatZodError,
  IdParamSchema,
  maskEmail,
  OfficerReportsQuerySchema,
  PreviewSchema,
  PriorityDecisionOverrideSchema,
  REPORT_CATEGORY_VALUES,
  REPORT_EDITABLE_STATUSES,
  ReportIdParamSchema,
  ReportsQuerySchema,
} from '../validation/schemas.js';
import { z } from 'zod';

const RecurringIssuesQuerySchema = z.strictObject({
  category: z.string().trim().max(80).optional(),
  days: z.coerce.number().int().min(1).max(MAX_DAYS).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_LIMIT).optional(),
  minReports: z.coerce.number().int().min(1).max(MAX_MIN_REPORTS).optional(),
});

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

const STAFF_ROLES = ['officer', 'dept_officer', 'analyst', 'authority', 'admin'] as const;

export function createCitizenAndReportRoutes(params: {
  db: ScipStore;
  ai: ScipIntelligenceService;
  uploadDir: string;
  mediaStorage?: ScipMediaStorage;
  requireAuth: RequestHandler;
  submitRateLimiter: RequestHandler;
}): Router {
  const { db, ai, uploadDir, requireAuth, submitRateLimiter } = params;
  const resolvedUploadDir = path.resolve(uploadDir);
  fs.mkdirSync(resolvedUploadDir, { recursive: true });
  const mediaStorage =
    params.mediaStorage ?? new ScipMediaStorage({ backend: 'local', uploadDir: resolvedUploadDir });

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_UPLOAD_FILE_BYTES, files: MAX_UPLOAD_FILE_COUNT },
  });

  const router = Router();

  // Secure evidence photo upload with MIME + magic bytes check + size limits + local/R2 storage
  router.post(
    '/uploads',
    requireAuth,
    submitRateLimiter,
    wrapMulterArrayUpload(upload, 'files', MAX_UPLOAD_FILE_COUNT),
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (files.length === 0) {
        res.status(400).json({ error: 'No image files received.' });
        return;
      }

      const storedUrls: string[] = [];
      for (const f of files) {
        try {
          const saved = await mediaStorage.saveImage({
            buffer: f.buffer,
            mimeType: f.mimetype,
            ownerId: req.user!.id,
          });
          storedUrls.push(saved.url);
        } catch (err) {
          res.status(400).json({
            error: (err as Error).message || `Unsupported or malformed image file (${f.originalname}). Allowed: JPG, PNG, WEBP.`,
          });
          return;
        }
      }

      res.status(201).json({ files: storedUrls });
    })
  );

  router.post(
    '/ai/preview',
    requireAuth,
    asyncHandler(async (req, res) => {
      const parsed = PreviewSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid preview text payload.', details: formatZodError(parsed.error) });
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
      const parsedQuery = ReportsQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        res.status(400).json({ error: 'Invalid report query parameters.', details: formatZodError(parsedQuery.error) });
        return;
      }

      const actor = req.user!;
      const allReports = await db.listReports();
      let visible = await ai.scopeReportsForActor(actor, allReports);

      const { scope, category, status, urgency } = parsedQuery.data;
      if (scope === 'mine') {
        visible = visible.filter((r) => r.citizenId === actor.id);
      }

      const search = (parsedQuery.data.search ?? '').toLowerCase();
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

      const page = parsedQuery.data.page ?? 1;
      const limit = parsedQuery.data.limit ?? 25;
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
      const parsedParam = IdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid report ID format.', details: formatZodError(parsedParam.error) });
        return;
      }

      const actor = req.user!;
      const report = await db.getReportById(parsedParam.data.id);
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
          userEmail: maskEmail(actor.email),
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
        res.status(400).json({ error: 'Validation failed for grievance submission.', details: formatZodError(parsed.error) });
        return;
      }

      const data = parsed.data;
      const coordAssessment = assessLocationEvidence({
        latitude: data.latitude,
        longitude: data.longitude,
        locationSource: data.locationSource,
        accuracyMeters: data.locationAccuracyMeters,
      });
      if (!coordAssessment.valid) {
        res.status(400).json({
          error: coordAssessment.error || 'Invalid coordinates.',
          details: { latitude: [coordAssessment.error || 'Invalid coordinates.'] },
        });
        return;
      }

      const rawHeaderKey = req.header('idempotency-key')?.trim();
      const idempotencyKey =
        rawHeaderKey && rawHeaderKey.length >= 8 && rawHeaderKey.length <= 128
          ? `web-report:${rawHeaderKey}`
          : data.idempotencyKey
            ? `web-report:${data.idempotencyKey}`
            : null;

      if (idempotencyKey) {
        const cached = await db.getIdempotentSyncResponse(idempotencyKey, actor.id);
        if (cached) {
          res.status(200).json({ ...cached, replayed: true });
          return;
        }
      }

      const existingReportsBeforeTx = await db.listReports();
      const nowMs = Date.now();
      const normalizedTitle = data.title.trim().toLowerCase();
      const recentDuplicate = existingReportsBeforeTx.find(
        (r) =>
          r.citizenId === actor.id &&
          r.category === data.category &&
          r.title.trim().toLowerCase() === normalizedTitle &&
          r.status !== 'resolved' &&
          r.status !== 'closed' &&
          nowMs - Date.parse(r.createdAt) <= 120_000
      );
      if (recentDuplicate) {
        res.status(409).json({
          error: `Duplicate submission detected: report ${recentDuplicate.id} with the same headline and category was already submitted recently.`,
          duplicateReportId: recentDuplicate.id,
        });
        return;
      }

      const now = new Date(nowMs).toISOString();
      const { savedReport, savedAnalysis } = await db.withTransaction(async () => {
        const [existingReports, existingIncidents] = await Promise.all([
          db.listReports(),
          db.listIncidents(),
        ]);
        const reportId = await db.nextSequenceId(
          'REP-2026-',
          existingReports.map((r) => r.id)
        );

        const geoConf = coordAssessment.geographicConfidence;
        const evidenceConf = data.images.length > 0 ? 0.92 : 0.78;
        const integrity = coordAssessment.dataIntegrityStatus;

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
              inc.status !== 'closed' &&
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
          userEmail: maskEmail(actor.email),
          userRole: actor.role,
          details: `Submitted report '${newReport.title.slice(0, 80)}' (${newReport.category}), Risk ${analysis.riskScore}/100, geo=${coordAssessment.locationEvidence}`,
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

        if (idempotencyKey) {
          await db.saveIdempotentSyncResponse(
            idempotencyKey,
            actor.id,
            'web-portal',
            { report: newReport, analysis },
            now
          );
        }

        return { savedReport: newReport, savedAnalysis: analysis };
      });

      res.status(201).json({ report: savedReport, analysis: savedAnalysis });
    })
  );

  router.patch(
    '/reports/:id',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsedParam = IdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid report ID format.', details: formatZodError(parsedParam.error) });
        return;
      }

      const actor = req.user!;
      const existing = await db.getReportById(parsedParam.data.id);
      if (!existing) {
        res.status(404).json({ error: 'Report not found.' });
        return;
      }

      if (existing.citizenId !== actor.id && actor.role !== 'admin') {
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'RBAC_ACCESS_DENIED',
          module: 'security',
          recordId: existing.id,
          userId: actor.id,
          userEmail: maskEmail(actor.email),
          userRole: actor.role,
          details: `Denied PATCH /reports/${existing.id} by non-owner (${actor.role})`,
          timestamp: new Date().toISOString(),
        });
        res.status(403).json({ error: 'Only the report submitter or an administrator can edit this grievance.' });
        return;
      }

      if (!REPORT_EDITABLE_STATUSES.has(existing.status)) {
        res.status(409).json({
          error: `Grievances in '${existing.status}' status can no longer be edited.`,
        });
        return;
      }

      const parsed = EditReportSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Validation failed for report edit.', details: formatZodError(parsed.error) });
        return;
      }

      const patch = parsed.data;
      const nextLat = patch.latitude ?? existing.latitude;
      const nextLng = patch.longitude ?? existing.longitude;
      const nextSource = patch.locationSource ?? existing.locationSource;
      const nextAccuracy =
        patch.locationAccuracyMeters !== undefined
          ? patch.locationAccuracyMeters
          : existing.locationAccuracyMeters;

      const coordAssessment = assessLocationEvidence({
        latitude: nextLat,
        longitude: nextLng,
        locationSource: nextSource,
        accuracyMeters: nextAccuracy,
      });
      if (!coordAssessment.valid) {
        res.status(400).json({
          error: coordAssessment.error || 'Invalid coordinates.',
          details: { latitude: [coordAssessment.error || 'Invalid coordinates.'] },
        });
        return;
      }

      const nextImages = patch.images ?? existing.images;
      const now = new Date().toISOString();
      const updatedReport: Report = {
        ...existing,
        title: patch.title ?? existing.title,
        description: patch.description ?? existing.description,
        category: (patch.category as ReportCategory | undefined) ?? existing.category,
        urgency: (patch.urgency as UrgencyLevel | undefined) ?? existing.urgency,
        locationName: patch.locationName ?? existing.locationName,
        latitude: nextLat,
        longitude: nextLng,
        stateId: patch.stateId !== undefined ? patch.stateId : existing.stateId,
        districtId: patch.districtId !== undefined ? patch.districtId : existing.districtId,
        subDistrictId: patch.subDistrictId !== undefined ? patch.subDistrictId : existing.subDistrictId,
        blockId: patch.blockId !== undefined ? patch.blockId : existing.blockId,
        localityId: patch.localityId !== undefined ? patch.localityId : existing.localityId,
        pinCode: patch.pinCode !== undefined ? patch.pinCode : existing.pinCode,
        locationSource: nextSource,
        locationAccuracyMeters: nextAccuracy,
        address: patch.address !== undefined ? patch.address : existing.address,
        landmark: patch.landmark !== undefined ? patch.landmark : existing.landmark,
        images: nextImages,
        geographicConfidence: coordAssessment.geographicConfidence,
        evidenceConfidence: nextImages.length > 0 ? 0.92 : 0.78,
        dataIntegrityStatus: coordAssessment.dataIntegrityStatus,
        updatedAt: now,
      };

      const savedAnalysis = await db.withTransaction(async () => {
        await db.upsertReport(updatedReport);
        if (updatedReport.category !== existing.category) {
          const mapping = await db.getDepartmentCategoryMapping(updatedReport.category);
          if (mapping) {
            await db.upsertReportDepartmentAttribution({
              reportId: updatedReport.id,
              departmentId: mapping.departmentId,
              source: 'category_mapping',
              createdAt: now,
              updatedAt: now,
            });
          }
        }
        const allReports = await db.listReports();
        const analysis = ai.analyzeReport(updatedReport, allReports.filter((r) => r.id !== updatedReport.id));
        analysis.incidentClusterId = updatedReport.incidentId;
        await db.saveAnalysis(analysis);

        const attr = await db.getReportDepartmentAttribution(updatedReport.id);
        await db.recordLifecycleEvent({
          entityType: 'report',
          entityId: updatedReport.id,
          eventType: 'report_edited',
          fromStatus: existing.status,
          toStatus: updatedReport.status,
          departmentId: attr?.departmentId ?? null,
          actorId: actor.id,
          actorRole: actor.role,
          isHuman: true,
          eventAt: now,
          metadata: { editedFields: Object.keys(patch) },
        });
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'REPORT_EDITED',
          module: 'reports',
          recordId: updatedReport.id,
          userId: actor.id,
          userEmail: maskEmail(actor.email),
          userRole: actor.role,
          details: `Updated report ${updatedReport.id} fields: ${Object.keys(patch).join(', ')}`,
          timestamp: now,
        });
        return analysis;
      });

      res.json({ report: updatedReport, analysis: savedAnalysis });
    })
  );

  router.delete(
    '/reports/:id',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const parsedParam = IdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid report ID format.', details: formatZodError(parsedParam.error) });
        return;
      }

      const actor = req.user!;
      const report = await db.getReportById(parsedParam.data.id);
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
          userEmail: maskEmail(actor.email),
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
          userEmail: maskEmail(actor.email),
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
      const parsedParam = IdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid notification ID format.' });
        return;
      }
      await db.markNotificationRead(parsedParam.data.id, req.user!.id);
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
          details: formatZodError(parsed.error),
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
      const parsedParam = ReportIdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid report ID format.' });
        return;
      }
      const report = await db.getReportById(parsedParam.data.reportId);
      if (!report) {
        res.status(404).json({ error: 'Report not found.' });
        return;
      }
      const visible = await ai.scopeReportsForActor(req.user!, [report]);
      if (visible.length === 0) {
        res.status(403).json({ error: 'You are not authorized to access this report priority.' });
        return;
      }
      const assessment = await priorityService.getLatest(report.id);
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
      const parsedParam = ReportIdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid report ID format.' });
        return;
      }
      const report = await db.getReportById(parsedParam.data.reportId);
      if (!report) {
        res.status(404).json({ error: 'Report not found.' });
        return;
      }
      const visible = await ai.scopeReportsForActor(req.user!, [report]);
      if (visible.length === 0) {
        res.status(403).json({ error: 'You are not authorized to access this report priority history.' });
        return;
      }
      res.json({ items: await priorityService.getHistory(report.id) });
    })
  );

  router.post(
    '/reports/:reportId/priority/assess',
    requireAuth,
    asyncHandler(async (req: AuthenticatedRequest, res) => {
      const actor = req.user!;
      if (!STAFF_ROLES.includes(actor.role as (typeof STAFF_ROLES)[number])) {
        res.status(403).json({ error: 'Only authorized staff may trigger priority assessment.' });
        return;
      }
      const parsedParam = ReportIdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid report ID format.' });
        return;
      }
      const report = await db.getReportById(parsedParam.data.reportId);
      if (!report) {
        res.status(404).json({ error: 'Report not found.' });
        return;
      }
      if ((await ai.scopeReportsForActor(actor, [report])).length === 0) {
        res.status(403).json({ error: 'Report is outside your authorized scope.' });
        return;
      }
      try {
        const assessment = await priorityService.assessReport(report.id);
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
      if (!STAFF_ROLES.includes(actor.role as (typeof STAFF_ROLES)[number])) {
        res.status(403).json({ error: 'Insufficient permissions for this operation.' });
        return;
      }
      const parsedQuery = OfficerReportsQuerySchema.safeParse(req.query);
      if (!parsedQuery.success) {
        res.status(400).json({ error: 'Invalid officer queue query parameters.', details: formatZodError(parsedQuery.error) });
        return;
      }
      const all = await ai.scopeReportsForActor(actor, await db.listReports());
      const search = (parsedQuery.data.search ?? '').toLowerCase();
      const status = parsedQuery.data.status ?? '';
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
      const priorityFilter = parsedQuery.data.priority ?? '';
      const withAssessments = await Promise.all(
        visible.map(async (r) => ({ report: r, assessment: await priorityService.getLatest(r.id) }))
      );
      const filtered = priorityFilter
        ? withAssessments.filter((x) => x.assessment?.priority === priorityFilter)
        : withAssessments;
      const page = parsedQuery.data.page ?? 1;
      const limit = parsedQuery.data.limit ?? 25;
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
      if (!STAFF_ROLES.includes(actor.role as (typeof STAFF_ROLES)[number])) {
        res.status(403).json({ error: 'Insufficient permissions for this operation.' });
        return;
      }
      const parsedParam = ReportIdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid report ID format.' });
        return;
      }
      try {
        const decision = await decisionService.acceptRecommendation(parsedParam.data.reportId, actor.id);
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
      if (!STAFF_ROLES.includes(actor.role as (typeof STAFF_ROLES)[number])) {
        res.status(403).json({ error: 'Insufficient permissions for this operation.' });
        return;
      }
      const parsedParam = ReportIdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid report ID format.' });
        return;
      }
      const parsed = PriorityDecisionOverrideSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid override decision payload.', details: formatZodError(parsed.error) });
        return;
      }
      try {
        const decision = await decisionService.overridePriority(
          parsedParam.data.reportId,
          actor.id,
          parsed.data.priority,
          parsed.data.reason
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
      if (!STAFF_ROLES.includes(actor.role as (typeof STAFF_ROLES)[number])) {
        res.status(403).json({ error: 'Insufficient permissions for this operation.' });
        return;
      }
      const parsedParam = ReportIdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid report ID format.' });
        return;
      }
      const decision = await decisionService.getCurrentDecision(parsedParam.data.reportId, actor.id);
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
      if (!STAFF_ROLES.includes(actor.role as (typeof STAFF_ROLES)[number])) {
        res.status(403).json({ error: 'Insufficient permissions for this operation.' });
        return;
      }
      const parsedParam = ReportIdParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid report ID format.' });
        return;
      }
      res.json({ items: await decisionService.getDecisionHistory(parsedParam.data.reportId, actor.id) });
    })
  );

  return router;
}
