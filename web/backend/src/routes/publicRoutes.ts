import fs from 'node:fs';
import { Router } from 'express';
import type { ScipStore } from '../db/store.js';
import type { ScipIntelligenceService } from '../ai/intelligenceService.js';
import {
  ADMIN_BLOCKS,
  ADMIN_DISTRICTS,
  ADMIN_LOCALITIES,
  ADMIN_STATES,
  ADMIN_SUB_DISTRICTS,
} from '../db/seedData.js';
import type { PublicTrackReport } from '../models/types.js';
import { asyncHandler } from '../security/auth.js';

import type { ScipMediaStorage } from '../storage/mediaStorage.js';

export interface PublicRoutesContext {
  uploadDir?: string;
  mediaStorage?: ScipMediaStorage;
  enforceHttps?: boolean;
  nodeEnv?: string;
}

export function createPublicRoutes(
  db: ScipStore,
  ai: ScipIntelligenceService,
  ctx: PublicRoutesContext = {}
): Router {
  const router = Router();

  router.get(
    '/health',
    asyncHandler(async (_req, res) => {
      const [reports, incidents, schemaVersion] = await Promise.all([
        db.listReports(),
        db.listIncidents(),
        db.getSchemaVersion(),
      ]);
      res.json({
        status: 'ok',
        service: 'scip-web-backend',
        apiVersion: 'v1',
        environment: ctx.nodeEnv ?? 'development',
        httpsEnforced: Boolean(ctx.enforceHttps),
        schemaVersion,
        storage: db.engine === 'postgres' ? 'neon-postgres' : 'sqlite-shared-schema',
        uptimeSec: Math.round(process.uptime()),
        reportsCount: reports.length,
        incidentsCount: incidents.length,
        timestamp: new Date().toISOString(),
      });
    })
  );

  router.get(
    '/ready',
    asyncHandler(async (_req, res) => {
      try {
        const ping = await db.ping();
        let uploadDirWritable = true;
        if (ctx.mediaStorage) {
          uploadDirWritable = ctx.mediaStorage.isReady();
        } else if (ctx.uploadDir) {
          fs.accessSync(ctx.uploadDir, fs.constants.R_OK | fs.constants.W_OK);
        }
        const ready = ping.ok && uploadDirWritable;
        res.status(ready ? 200 : 503).json({
          ready,
          checks: {
            database: ping.ok ? 'ok' : 'error',
            engine: ping.engine,
            schemaVersion: ping.schemaVersion,
            presentTablesCount: ping.presentTablesCount,
            missingTablesCount: ping.missingTables.length,
            uploadStorage: uploadDirWritable ? 'ok' : 'error',
          },
          timestamp: new Date().toISOString(),
        });
      } catch {
        res.status(503).json({
          ready: false,
          checks: {
            database: 'error',
            engine: db.engine,
            uploadStorage: 'error',
          },
          timestamp: new Date().toISOString(),
        });
      }
    })
  );

  router.get(
    '/public/overview',
    asyncHandler(async (_req, res) => {
      const [reports, incidents, departments] = await Promise.all([
        db.listReports(),
        db.listIncidents(),
        db.listDepartments(),
      ]);
      const clusters = ai.detectClusters(reports);
      const resolvedReports = reports.filter((r) => r.status === 'resolved' || r.status === 'closed').length;
      const activeIncidents = incidents.filter((i) => i.status !== 'resolved' && i.status !== 'dismissed').length;
      const p1Active = incidents.filter(
        (i) => i.priority === 'P1_CRITICAL' && i.status !== 'resolved' && i.status !== 'dismissed'
      ).length;

      res.json({
        totalObservations: reports.length,
        activeClusters: clusters.length,
        activeIncidents,
        p1CriticalIncidents: p1Active,
        resolvedObservations: resolvedReports,
        departmentsCount: departments.length,
      });
    })
  );

  // Privacy-protected public lookup by Reference ID — zero citizen PII exposed
  router.get(
    '/public/track/:id',
    asyncHandler(async (req, res) => {
      const id = String(req.params.id).trim().toUpperCase();
      if (!/^[A-Z0-9_-]{3,60}$/.test(id)) {
        res.status(400).json({ error: 'Invalid Reference ID format.' });
        return;
      }
      const report = await db.getReportById(id);
      if (!report) {
        res.status(404).json({ error: `No report found with Reference ID '${id}'.` });
        return;
      }

      const existingAnalysis = await db.getAnalysis(report.id);
      const analysis = existingAnalysis ?? ai.analyzeReport(report, await db.listReports());
      const safeReport: PublicTrackReport = {
        id: report.id,
        title: report.title,
        category: report.category,
        locationName: report.locationName,
        pinCode: report.pinCode,
        status: report.status,
        urgency: report.urgency,
        incidentId: report.incidentId,
        createdAt: report.createdAt,
        updatedAt: report.updatedAt,
        safeSummary: `Categorized under ${report.category} (${Math.round(analysis.categoryConfidence * 100)}% AI confidence). ${analysis.humanReviewStatus === 'reviewed' ? 'Human reviewed.' : 'Pending/undergoing municipal verification.'}`,
      };

      res.json({
        report: safeReport,
        safeAiSummary: {
          categoryPredicted: analysis.categoryPredicted,
          categoryConfidence: analysis.categoryConfidence,
          riskScore: analysis.riskScore,
          verificationStatus: analysis.verificationStatus,
          humanReviewStatus: analysis.humanReviewStatus,
        },
      });
    })
  );

  router.get('/geography', (_req, res) => {
    res.json({
      states: ADMIN_STATES,
      districts: ADMIN_DISTRICTS,
      subDistricts: ADMIN_SUB_DISTRICTS,
      blocks: ADMIN_BLOCKS,
      localities: ADMIN_LOCALITIES,
    });
  });

  router.get(
    '/departments',
    asyncHandler(async (_req, res) => {
      res.json({ departments: await db.listDepartments() });
    })
  );

  return router;
}
