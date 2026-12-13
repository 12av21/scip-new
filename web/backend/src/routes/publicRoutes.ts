import fs from 'node:fs';
import { Router } from 'express';
import type { ScipIntelligenceService } from '../ai/intelligenceService.js';
import {
  ADMIN_BLOCKS,
  ADMIN_DISTRICTS,
  ADMIN_LOCALITIES,
  ADMIN_STATES,
  ADMIN_SUB_DISTRICTS,
} from '../db/seedData.js';
import type { PublicTrackReport, Report, Incident } from '../models/types.js';

export interface PublicRoutesContext {
  uploadDir?: string;
  enforceHttps?: boolean;
  nodeEnv?: string;
}

export function createPublicRoutes(
  db: any,
  ai: ScipIntelligenceService,
  ctx: PublicRoutesContext = {}
): Router {
  const router = Router();

  router.get('/health', async (_req, res) => {
    if (typeof db.getSchemaVersion === 'function') {
      const reports = db.listReports();
      const incidents = db.listIncidents();
      res.json({
        status: 'ok',
        service: 'scip-web-backend',
        apiVersion: 'v1',
        environment: ctx.nodeEnv ?? 'development',
        httpsEnforced: Boolean(ctx.enforceHttps),
        schemaVersion: db.getSchemaVersion(),
        storage: 'sqlite-shared-schema',
        uptimeSec: Math.round(process.uptime()),
        reportsCount: reports.length,
        incidentsCount: incidents.length,
        timestamp: new Date().toISOString(),
      });
      return;
    }
    let databaseOk = false;
    try {
      databaseOk = await db.checkHealth();
    } catch {
      databaseOk = false;
    }
    res.json({
      status: databaseOk ? 'ok' : 'error',
      service: 'scip-web-backend',
      apiVersion: 'v1',
      environment: ctx.nodeEnv ?? 'development',
      httpsEnforced: Boolean(ctx.enforceHttps),
      storage: 'postgresql',
      uptimeSec: Math.round(process.uptime()),
      database: databaseOk ? 'ok' : 'error',
      timestamp: new Date().toISOString(),
    });
  });

  router.get('/ready', async (_req, res) => {
    try {
      if (typeof db.getSchemaVersion === 'function') {
        const schemaVersion = db.getSchemaVersion();
        let uploadDirWritable = true;
        if (ctx.uploadDir) {
          fs.accessSync(ctx.uploadDir, fs.constants.R_OK | fs.constants.W_OK);
        }
        res.json({
          ready: schemaVersion >= 2 && uploadDirWritable,
          checks: {
            database: 'ok',
            schemaVersion,
            uploadStorage: uploadDirWritable ? 'ok' : 'error',
          },
          timestamp: new Date().toISOString(),
        });
        return;
      }
      if (!(await db.checkHealth())) {
        throw new Error('database unavailable');
      }
      const versions = await db.getMigrationVersions();
      const hasAllMigrations = [1, 2, 3, 4, 5].every((v) => versions.some((r: { version: number }) => r.version === v));
      let uploadDirWritable = true;
      if (ctx.uploadDir) {
        fs.accessSync(ctx.uploadDir, fs.constants.R_OK | fs.constants.W_OK);
      }
      res.json({
        ready: hasAllMigrations && uploadDirWritable,
        checks: {
          database: 'ok',
          schemaVersion: versions.length > 0 ? Math.max(...versions.map((r: { version: number }) => r.version)) : null,
          migrations: hasAllMigrations ? 'complete' : 'incomplete',
          uploadStorage: uploadDirWritable ? 'ok' : 'error',
        },
        timestamp: new Date().toISOString(),
      });
    } catch {
      res.status(503).json({
        ready: false,
        checks: {
          database: 'error',
          uploadStorage: 'error',
        },
        timestamp: new Date().toISOString(),
      });
    }
  });

  router.get('/public/overview', (_req, res) => {
    const reports = db.listReports();
    const incidents = db.listIncidents();
    const clusters = ai.detectClusters(reports);
    const resolvedReports = reports.filter((r: Report) => r.status === 'resolved' || r.status === 'closed').length;
    const activeIncidents = incidents.filter((i: Incident) => i.status !== 'resolved' && i.status !== 'dismissed').length;
    const p1Active = incidents.filter((i: Incident) => i.priority === 'P1_CRITICAL' && i.status !== 'resolved' && i.status !== 'dismissed').length;

    res.json({
      totalObservations: reports.length,
      activeClusters: clusters.length,
      activeIncidents,
      p1CriticalIncidents: p1Active,
      resolvedObservations: resolvedReports,
      departmentsCount: db.listDepartments().length,
    });
  });

  // Privacy-protected public lookup by Reference ID — zero citizen PII exposed
  router.get('/public/track/:id', (req, res) => {
    const id = req.params.id.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,60}$/.test(id)) {
      res.status(400).json({ error: 'Invalid Reference ID format.' });
      return;
    }
    const report = db.getReportById(id);
    if (!report) {
      res.status(404).json({ error: `No report found with Reference ID '${id}'.` });
      return;
    }

    const analysis = db.getAnalysis(report.id) ?? ai.analyzeReport(report, db.listReports());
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
  });

  router.get('/geography', (_req, res) => {
    res.json({
      states: ADMIN_STATES,
      districts: ADMIN_DISTRICTS,
      subDistricts: ADMIN_SUB_DISTRICTS,
      blocks: ADMIN_BLOCKS,
      localities: ADMIN_LOCALITIES,
    });
  });

  router.get('/departments', (_req, res) => {
    res.json({ departments: db.listDepartments() });
  });

  return router;
}
