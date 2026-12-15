import assert from 'node:assert/strict';
import express from 'express';
import { after, before, describe, it } from 'node:test';
import { DepartmentPerformanceService } from '../src/ai/departmentPerformanceService.js';
import { ScipIntelligenceService } from '../src/ai/intelligenceService.js';
import { SqliteScipStore } from '../src/db/sqliteStore.js';
import type { ScipStore } from '../src/db/store.js';
import { createOperationsRoutes } from '../src/routes/operationsRoutes.js';
import type { Report, User } from '../src/models/types.js';

let db: ScipStore;
let performance: DepartmentPerformanceService;
let actors: User[];
let trackedReportId = '';
let trackedDepartmentId = '';

describe('department performance intelligence', () => {
  before(async () => {
    db = new SqliteScipStore(':memory:');
    await db.init();
    performance = new DepartmentPerformanceService(db);
    actors = await db.listUsers();
  });

  after(async () => {
    await db.close();
  });

  it('migrates category mappings and legacy attributions idempotently without synthetic lifecycle events', async () => {
    assert.equal(await db.getSchemaVersion(), 6);
    assert.equal((await db.listDepartmentCategoryMappings()).length, 8);

    const reports = await db.listReports();
    assert.ok(reports.length > 0);
    const attributions = await db.listReportDepartmentAttributions();
    assert.equal(attributions.length, reports.length);
    for (const attribution of attributions) {
      assert.equal(attribution.source, 'legacy_unknown');
      assert.equal(attribution.migrationDerived, true);
    }

    assert.equal((await db.listLifecycleEvents()).length, 0);
    assert.equal((await db.listAssignmentHistory()).length, 0);
    const counts = await db.getTableCounts();
    assert.equal(counts.first_human_responses, 0);
    assert.equal(counts.sla_configs, 0);
  });

  it('persists mapping changes and updates mapped report attribution without duplicate rows', async () => {
    const mapping = (await db.listDepartmentCategoryMappings())[0];
    const otherDepartment = (await db.listDepartments()).find((department) => department.id !== mapping.departmentId)!;
    const categoryReport = (await db.listReports()).find((report) => report.category === mapping.category)!;
    const now = new Date().toISOString();

    await db.withTransaction(async () => {
      await db.upsertDepartmentCategoryMapping({
        category: mapping.category,
        departmentId: otherDepartment.id,
        updatedBy: actors.find((actor) => actor.role === 'admin')!.id,
        updatedAt: now,
      });
      await db.reattributeReportsForCategory(mapping.category, otherDepartment.id, now);
    });

    const updated = await db.getDepartmentCategoryMapping(mapping.category);
    assert.equal(updated?.departmentId, otherDepartment.id);
    assert.equal(updated?.source, 'admin');
    assert.equal(
      (await db.getReportDepartmentAttribution(categoryReport.id))?.departmentId,
      otherDepartment.id
    );
    assert.equal((await db.listDepartmentCategoryMappings()).length, 8);
  });

  it('measures first human response, resolution and reopen while gating SLA on eligible configuration', async () => {
    const template = (await db.listReports())[0];
    const mapping = (await db.getDepartmentCategoryMapping(template.category))!;
    const createdAt = '2025-01-01T00:00:00.000Z';
    const tracked: Report = {
      ...template,
      id: 'REP-PERF-METRICS',
      title: 'Performance metrics test record',
      description: 'A focused record used to verify lifecycle performance aggregation.',
      status: 'resolved',
      incidentId: null,
      createdAt,
      updatedAt: createdAt,
    };
    trackedReportId = tracked.id;
    trackedDepartmentId = mapping.departmentId;

    await db.withTransaction(async () => {
      await db.upsertReport(tracked);
      await db.upsertReportDepartmentAttribution({
        reportId: tracked.id,
        departmentId: mapping.departmentId,
        source: 'category_mapping',
        createdAt,
        updatedAt: createdAt,
      });
      await db.recordLifecycleEvent({
        entityType: 'report',
        entityId: tracked.id,
        eventType: 'report_submitted',
        fromStatus: null,
        toStatus: tracked.status,
        departmentId: mapping.departmentId,
        actorId: null,
        actorRole: 'system',
        isHuman: false,
        eventAt: createdAt,
      });
      await db.recordLifecycleEvent({
        entityType: 'report',
        entityId: tracked.id,
        eventType: 'incident_human_reviewed',
        fromStatus: null,
        toStatus: null,
        departmentId: mapping.departmentId,
        actorId: null,
        actorRole: 'system',
        isHuman: false,
        eventAt: '2025-01-01T01:00:00.000Z',
      });
      await db.recordLifecycleEvent({
        entityType: 'report',
        entityId: tracked.id,
        eventType: 'officer_decision',
        fromStatus: null,
        toStatus: 'resolved',
        departmentId: mapping.departmentId,
        actorId: actors.find((actor) => actor.role === 'officer')!.id,
        actorRole: 'officer',
        isHuman: true,
        eventAt: '2025-01-01T02:00:00.000Z',
      });
      await db.recordLifecycleEvent({
        entityType: 'report',
        entityId: tracked.id,
        eventType: 'report_resolved',
        fromStatus: 'assigned',
        toStatus: 'resolved',
        departmentId: mapping.departmentId,
        actorId: actors.find((actor) => actor.role === 'officer')!.id,
        actorRole: 'officer',
        isHuman: true,
        eventAt: '2025-01-01T10:00:00.000Z',
      });
      await db.recordLifecycleEvent({
        entityType: 'report',
        entityId: tracked.id,
        eventType: 'report_reopened',
        fromStatus: 'resolved',
        toStatus: 'under_review',
        departmentId: mapping.departmentId,
        actorId: actors.find((actor) => actor.role === 'officer')!.id,
        actorRole: 'officer',
        isHuman: true,
        eventAt: '2025-01-01T11:00:00.000Z',
      });
    });

    const actor = actors.find((user) => user.role === 'analyst')!;
    const initial = await performance.getPerformance(actor, {
      departmentId: mapping.departmentId,
      category: tracked.category,
      from: '2025-01-01T00:00:00.000Z',
      to: '2025-01-02T00:00:00.000Z',
      status: 'resolved',
    });
    const deptBeforeSla = initial.departments.find((department) => department.department.id === mapping.departmentId)!;
    assert.equal(deptBeforeSla.response.firstResponseEligible, 1);
    assert.equal(deptBeforeSla.response.averageFirstResponseHours, 2);
    assert.equal(deptBeforeSla.response.medianFirstResponseHours, 2);
    assert.equal(deptBeforeSla.resolution.eligible, 1);
    assert.equal(deptBeforeSla.resolution.averageResolutionHours, 10);
    assert.equal(deptBeforeSla.reopen.reopenedReports, 1);
    assert.equal(deptBeforeSla.sla, null);

    await db.upsertSlaConfig({
      departmentId: mapping.departmentId,
      category: tracked.category,
      responseTargetHours: 4,
      resolutionTargetHours: 12,
      enabled: true,
      updatedBy: actors.find((user) => user.role === 'admin')!.id,
      effectiveFrom: '2025-01-01T00:00:00.000Z',
    });
    const configured = await performance.getPerformance(actor, {
      departmentId: mapping.departmentId,
      category: tracked.category,
      from: '2025-01-01T00:00:00.000Z',
      to: '2025-01-02T00:00:00.000Z',
      status: 'resolved',
    });
    const deptWithSla = configured.departments.find((department) => department.department.id === mapping.departmentId)!;
    assert.equal(deptWithSla.sla?.eligible, true);
    assert.equal(deptWithSla.sla?.configs[0].response.compliancePercent, 100);
    assert.equal(deptWithSla.sla?.configs[0].resolution.compliancePercent, 100);
    assert.equal(deptWithSla.sla?.configs[0].response.breached, 0);
    assert.equal(deptWithSla.sla?.configs[0].resolution.breached, 0);
  });

  it('enforces department and officer workload scoping', async () => {
    const ai = new ScipIntelligenceService(db);
    const reports = await db.listReports();
    const incidents = await db.listIncidents();
    const officer = actors.find((user) => user.role === 'officer')!;
    const assignedIncident = incidents.find((incident) => incident.assignedOfficerId !== officer.id)!;
    const deskOfficer = actors.find((user) => user.role === 'dept_officer')!;
    const targetDepartmentId = (await db.listDepartments()).find(
      (department) => department.id !== assignedIncident.assignedDepartmentId
    )!.id;
    const officerIncident = {
      ...assignedIncident,
      assignedOfficerId: officer.id,
      assignedDepartmentId: targetDepartmentId,
    };
    await db.withTransaction(async () => {
      await db.upsertIncident(officerIncident);
      await db.recordIncidentAssignmentChanges(
        assignedIncident,
        officerIncident,
        officer.id,
        officer.role,
        new Date().toISOString()
      );
    });
    assert.equal((await db.listAssignmentHistory(assignedIncident.id)).length, 2);

    const officerReports = await ai.scopeReportsForActor(officer, reports);
    const decisionReportIds = await db.listOfficerDecisionReportIds(officer.id);
    const assignedReportIds = new Set(
      (await db.listIncidents())
        .filter((incident) => incident.assignedOfficerId === officer.id)
        .flatMap((incident) => incident.reportIds)
        .concat(decisionReportIds)
    );
    assert.deepEqual(officerReports.map((report) => report.id).sort(), reports
      .filter((report) => assignedReportIds.has(report.id))
      .map((report) => report.id)
      .sort());
    assert.ok(
      ai.scopeIncidentsForActor(officer, await db.listIncidents())
        .every((incident) => incident.assignedOfficerId === officer.id)
    );

    assert.ok(deskOfficer.departmentId);
    const visible = ai.scopeIncidentsForActor(deskOfficer, [
      { ...assignedIncident, assignedDepartmentId: deskOfficer.departmentId },
      { ...assignedIncident, id: 'INC-OTHER-DEPT', assignedDepartmentId: 'DEP-OTHER' },
    ]);
    assert.deepEqual(visible.map((incident) => incident.assignedDepartmentId), [deskOfficer.departmentId]);
  });

  it('protects the API by role, applies server-side department scope, filters results and omits PII', async () => {
    const app = express();
    app.use(express.json());
    app.use((req: any, _res, next) => {
      const actor = actors.find((user) => user.id === req.header('x-actor-id'));
      if (actor) req.user = actor;
      next();
    });
    const requireRole = (...roles: string[]) => (req: any, res: any, next: any) => {
      if (!req.user || !roles.includes(req.user.role)) {
        res.status(req.user ? 403 : 401).json({ error: 'Access denied.' });
        return;
      }
      next();
    };
    app.use('/operations', createOperationsRoutes({
      db,
      ai: new ScipIntelligenceService(db),
      requireRole: requireRole as any,
    }));

    const server = app.listen(0, '127.0.0.1');
    try {
      await new Promise<void>((resolve) => server.once('listening', resolve));
      const address = server.address();
      assert.ok(address && typeof address === 'object');
      const baseUrl = `http://127.0.0.1:${address.port}`;
      const request = async (actor: string, route: string, method = 'GET', body?: unknown) => {
        const response = await fetch(`${baseUrl}/operations${route}`, {
          method,
          headers: {
            'x-actor-id': actor,
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
        return { status: response.status, text: await response.text() };
      };

      const citizen = actors.find((user) => user.role === 'citizen')!;
      const analyst = actors.find((user) => user.role === 'analyst')!;
      const admin = actors.find((user) => user.role === 'admin')!;
      const deskOfficer = actors.find((user) => user.role === 'dept_officer')!;

      assert.equal((await request(citizen.id, '/departments/performance')).status, 403);
      const trackedReport = (await db.getReportById(trackedReportId))!;
      const query = new URLSearchParams({
        departmentId: trackedDepartmentId,
        category: trackedReport.category,
        from: '2025-01-01',
        to: '2025-01-02',
      });
      const report = await request(analyst.id, `/departments/performance?${query}`);
      assert.equal(report.status, 200);
      assert.equal(report.text.includes('citizenEmail'), false);
      assert.equal(report.text.includes('citizenName'), false);
      assert.equal(report.text.includes('citizenId'), false);
      assert.ok(report.text.includes(trackedDepartmentId));
      const reportData = JSON.parse(report.text);
      assert.equal(
        reportData.departments.find((department: any) => department.department.id === trackedDepartmentId).totals.reports,
        1
      );

      const otherDepartmentId = (await db.listDepartments()).find((department) => department.id !== deskOfficer.departmentId)!.id;
      const crossDepartment = await request(
        deskOfficer.id,
        `/departments/performance?departmentId=${encodeURIComponent(otherDepartmentId)}`
      );
      assert.equal(crossDepartment.status, 403);

      const analystMappingMutation = await request(analyst.id, '/departments/category-mappings', 'POST', {
        category: 'Water & Drainage',
        departmentId: trackedDepartmentId,
      });
      assert.equal(analystMappingMutation.status, 403);

      assert.equal((await request(analyst.id, '/sla-configs')).status, 403);
      assert.equal((await request(admin.id, '/sla-configs')).status, 200);
      const slas = await db.listSlaConfigs();
      assert.equal((await request(admin.id, `/sla-configs/${slas[0].id}`, 'PATCH', {
        enabled: false,
      })).status, 200);

      const incident = (await db.listIncidents())[0];
      const nextDepartmentId = (await db.listDepartments()).find(
        (department) => department.id !== incident.assignedDepartmentId
      )!.id;
      const nextOfficer = actors.find((user) => user.role === 'officer' || user.role === 'dept_officer')!;
      const review = async (status: string) => request(admin.id, `/incidents/${incident.id}/review`, 'PATCH', {
        status,
        notes: `Lifecycle test ${status}`,
        assignedDepartmentId: nextDepartmentId,
        assignedOfficerId: nextOfficer.id,
      });

      assert.equal((await review('in_progress')).status, 200);
      assert.equal((await review('resolved')).status, 200);
      assert.equal((await review('under_review')).status, 200);
      assert.ok((await db.listAssignmentHistory(incident.id)).length > 0);
      const eventTypes = new Set((await db.listLifecycleEvents('incident', incident.id)).map((event) => event.eventType));
      assert.ok(eventTypes.has('incident_human_reviewed'));
      assert.ok(eventTypes.has('incident_assigned') || eventTypes.has('incident_reassigned'));
      assert.ok(eventTypes.has('incident_resolved'));
      assert.ok(eventTypes.has('incident_reopened'));
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    }
  });
});
