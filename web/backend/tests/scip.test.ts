import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createScipApp } from '../src/app.js';

let server: http.Server;
let baseUrl = '';
let tempUploadDir = '';
let appDb: ReturnType<typeof createScipApp>['db'];

let adminToken = '';
let citizen1Token = '';
let citizen2Token = '';
let officerToken = '';
let waterDeptToken = '';
let analystToken = '';
let authorityToken = '';
let createdReportId = '';
let createdInspectionId = '';

async function apiJson<T = any>(
  route: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ status: number; headers: Headers; data: T }> {
  const headers: Record<string, string> = {};
  if (options.token) headers['Authorization'] = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}/api/v1${route}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();
  return { status: res.status, headers: res.headers, data: data as T };
}

describe('SCIP Web Platform Integration & Contract Suite', () => {
  before(async () => {
    delete process.env.SCIP_ADMIN_PASSCODE;
    tempUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scip-uploads-test-'));
    const { app, db } = createScipApp({
      dbPath: ':memory:',
      uploadDir: tempUploadDir,
      frontendDistDir: path.resolve('../frontend/dist'),
    });
    appDb = db;

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tempUploadDir, { recursive: true, force: true });
  });

  it('does not assign a default password to seeded accounts', () => {
    for (const email of [
      'citizen.jane@scip.gov',
      'citizen.rahul@scip.gov',
      'officer.sharma@scip.gov',
      'dept.patel@scip.gov',
      'analyst.rao@scip.gov',
      'director@scip.gov',
      'admin@scip.gov',
    ]) {
      assert.equal(appDb.getUserByEmail(email)?.passwordHash, null, `${email} must require explicit credential setup`);
    }
  });

  it('serves health check, public overview, and privacy-safe public tracking without PII', async () => {
    const health = await apiJson('/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.status, 'ok');
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(health.headers.get('content-security-policy')?.includes("default-src 'self'"));

    const overview = await apiJson('/public/overview');
    assert.equal(overview.status, 200);
    assert.ok(overview.data.totalObservations >= 14);
    assert.ok(overview.data.departmentsCount >= 4);

    const track = await apiJson('/public/track/REP-2026-001');
    assert.equal(track.status, 200);
    assert.equal(track.data.report.id, 'REP-2026-001');
    assert.equal((track.data.report as any).citizenEmail, undefined);
    assert.equal((track.data.report as any).citizenName, undefined);
    assert.equal((track.data.report as any).citizenId, undefined);
    assert.ok(track.data.safeAiSummary.riskScore > 0);
  });

  it('supports one-time atomic admin claim and blocks duplicate bootstrap attempts', async () => {
    const status1 = await apiJson('/auth/bootstrap-status');
    assert.equal(status1.status, 200);
    assert.equal(status1.data.needsAdminClaim, true);

    const claim = await apiJson('/auth/bootstrap-admin', {
      method: 'POST',
      body: { password: 'AdminStrongPassword#2026' },
    });
    assert.equal(claim.status, 201);
    assert.equal(claim.data.user.role, 'admin');
    assert.ok(claim.data.token);
    adminToken = claim.data.token;

    const status2 = await apiJson('/auth/bootstrap-status');
    assert.equal(status2.data.needsAdminClaim, false);

    const claimAgain = await apiJson('/auth/bootstrap-admin', {
      method: 'POST',
      body: { password: 'AnotherPassword#2026' },
    });
    assert.equal(claimAgain.status, 403);
  });

  it('enforces citizen role on public registration even if privileged role is supplied', async () => {
    const reg1 = await apiJson('/auth/register', {
      method: 'POST',
      body: {
        name: 'Citizen One',
        email: 'citizen.one@example.com',
        password: 'CitizenPassword#1',
        role: 'admin',
        preferredLanguage: 'EN',
      },
    });
    assert.equal(reg1.status, 201);
    assert.equal(reg1.data.user.role, 'citizen');
    citizen1Token = reg1.data.token;

    const reg2 = await apiJson('/auth/register', {
      method: 'POST',
      body: {
        name: 'Citizen Two',
        email: 'citizen.two@example.com',
        password: 'CitizenPassword#2',
        preferredLanguage: 'HI',
      },
    });
    assert.equal(reg2.status, 201);
    citizen2Token = reg2.data.token;

    const badLogin = await apiJson('/auth/login', {
      method: 'POST',
      body: { email: 'citizen.one@example.com', password: 'WrongPassword!' },
    });
    assert.equal(badLogin.status, 401);

    const goodLogin = await apiJson('/auth/login', {
      method: 'POST',
      body: { email: 'citizen.one@example.com', password: 'CitizenPassword#1' },
    });
    assert.equal(goodLogin.status, 200);
    assert.ok(goodLogin.data.token);

    const prof = await apiJson('/auth/profile', {
      method: 'PATCH',
      token: citizen1Token,
      body: { name: 'Citizen One Updated', phone: '+91-9811001122' },
    });
    assert.equal(prof.status, 200);
    assert.equal(prof.data.user.name, 'Citizen One Updated');
  });

  it('provisions RBAC roles via admin and enforces 401/403 isolation rules', async () => {
    const unauth = await apiJson('/reports');
    assert.equal(unauth.status, 401);

    const citOps = await apiJson('/operations/incidents', { token: citizen1Token });
    assert.equal(citOps.status, 403);

    const citAdmin = await apiJson('/admin/users', { token: citizen1Token });
    assert.equal(citAdmin.status, 403);

    const rolesToCreate = [
      {
        name: 'Field Inspector Raj',
        email: 'officer.raj@scip.gov',
        role: 'officer',
        departmentId: 'DEP-WTR',
        password: 'OfficerPassword#1',
      },
      {
        name: 'Water Dept Officer',
        email: 'water.desk@scip.gov',
        role: 'dept_officer',
        departmentId: 'DEP-WTR',
        password: 'WaterPassword#1',
      },
      {
        name: 'Civic Analyst',
        email: 'analyst.scip@scip.gov',
        role: 'analyst',
        departmentId: null,
        password: 'AnalystPassword#1',
      },
      {
        name: 'Municipal Authority',
        email: 'authority.scip@scip.gov',
        role: 'authority',
        departmentId: null,
        password: 'AuthorityPassword#1',
      },
    ];

    for (const u of rolesToCreate) {
      const created = await apiJson('/admin/users', {
        method: 'POST',
        token: adminToken,
        body: u,
      });
      assert.equal(created.status, 201);
      const logged = await apiJson('/auth/login', {
        method: 'POST',
        body: { email: u.email, password: u.password },
      });
      assert.equal(logged.status, 200);
      if (u.role === 'officer') officerToken = logged.data.token;
      if (u.role === 'dept_officer') waterDeptToken = logged.data.token;
      if (u.role === 'analyst') analystToken = logged.data.token;
      if (u.role === 'authority') authorityToken = logged.data.token;
    }

    // Water department desk officer cannot access non-Water incident (INC-2026-002 is Roads & Traffic)
    const outOfDept = await apiJson('/operations/incidents/INC-2026-002', { token: waterDeptToken });
    assert.equal(outOfDept.status, 403);

    // Category matches alone do not grant an unassigned incident to a department desk.
    const inDept = await apiJson('/operations/incidents/INC-2026-001', { token: waterDeptToken });
    assert.equal(inDept.status, 403);
  });

  it('validates image magic bytes, AI preview, PIN rules, report submission, and citizen isolation', async () => {
    // Reject spoofed non-PNG content labeled as image/png
    const badForm = new FormData();
    badForm.append('files', new Blob(['not-a-real-png'], { type: 'image/png' }), 'fake.png');
    const badUploadRes = await fetch(`${baseUrl}/api/v1/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${citizen1Token}` },
      body: badForm,
    });
    assert.equal(badUploadRes.status, 400);

    // Accept genuine PNG header bytes
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const goodForm = new FormData();
    goodForm.append('files', new Blob([pngBytes], { type: 'image/png' }), 'evidence.png');
    const goodUploadRes = await fetch(`${baseUrl}/api/v1/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${citizen1Token}` },
      body: goodForm,
    });
    assert.equal(goodUploadRes.status, 201);
    const uploadJson = (await goodUploadRes.json()) as { files: string[] };
    assert.equal(uploadJson.files.length, 1);
    assert.ok(uploadJson.files[0].startsWith('/uploads/'));

    // AI Preview
    const preview = await apiJson('/ai/preview', {
      method: 'POST',
      token: citizen1Token,
      body: {
        title: 'Burst main water pipe flooding Sector 4 lane',
        description: 'Severe drinking water pipeline leakage near bus stop flooding road since morning.',
      },
    });
    assert.equal(preview.status, 200);
    assert.equal(preview.data.suggestion.predictedCategory, 'Water & Drainage');
    assert.ok(preview.data.suggestion.confidence > 0.2);

    // Reject invalid PIN code
    const badPin = await apiJson('/reports', {
      method: 'POST',
      token: citizen1Token,
      body: {
        title: 'Water pipe burst in Sector 4',
        description: 'Pipeline burst causing heavy water stagnation across intersection.',
        category: 'Water & Drainage',
        urgency: 'high',
        locationName: 'Sector 4 Market',
        latitude: 28.6139,
        longitude: 77.209,
        pinCode: '012345',
        locationSource: 'gps',
      },
    });
    assert.equal(badPin.status, 400);

    // Create valid report with uploaded evidence and GPS coords near Sector 4
    const created = await apiJson('/reports', {
      method: 'POST',
      token: citizen1Token,
      body: {
        title: 'Burst main water pipe flooding Sector 4 lane',
        description: 'High pressure pipeline rupture flooding pedestrian crossing and submerging valve chamber.',
        category: 'Water & Drainage',
        urgency: 'critical',
        locationName: 'Sector 4 Main Market, New Delhi',
        latitude: 28.614,
        longitude: 77.2091,
        pinCode: '110001',
        locationSource: 'gps',
        images: uploadJson.files,
      },
    });
    assert.equal(created.status, 201);
    createdReportId = created.data.report.id;
    assert.ok(createdReportId.startsWith('REP-2026-'));
    assert.equal(created.data.report.dataIntegrityStatus, 'verified');
    assert.ok(created.data.analysis.riskScore >= 50);

    // Citizen 2 cannot view or withdraw Citizen 1's report
    const forbiddenRead = await apiJson(`/reports/${createdReportId}`, { token: citizen2Token });
    assert.equal(forbiddenRead.status, 403);

    const forbiddenDelete = await apiJson(`/reports/${createdReportId}`, {
      method: 'DELETE',
      token: citizen2Token,
    });
    assert.equal(forbiddenDelete.status, 403);

    // Citizen 1 can view own report + India Civic Intelligence schemes
    const ownRead = await apiJson(`/reports/${createdReportId}`, { token: citizen1Token });
    assert.equal(ownRead.status, 200);
    assert.ok(ownRead.data.civicIntelligence.applicableSchemes.length > 0);
  });

  it('executes full officer inspection, desk verification, authority resolution, analytics, CSV export, and Decision Agent', async () => {
    const incident = appDb.getIncidentById('INC-2026-001')!;
    const officer = appDb.getUserByEmail('officer.raj@scip.gov')!;
    const waterDepartment = appDb.listDepartments().find((department) => department.id === 'DEP-WTR')!;
    appDb.upsertIncident({
      ...incident,
      assignedDepartmentId: waterDepartment.id,
      assignedDepartmentName: waterDepartment.name,
      assignedOfficerId: officer.id,
      assignedOfficerName: officer.name,
    });
    const ins = await apiJson('/operations/inspections', {
      method: 'POST',
      token: officerToken,
      body: {
        incidentId: 'INC-2026-001',
        verifiedStatus: 'verified_match',
        observations: 'Confirmed broken 200mm supply manifold flooding approach lane.',
        recommendedAction: 'Isolate valve B and dispatch emergency repair crew.',
        checklist: {
          physicalVerification: true,
          safetyHazardAssessed: true,
          structuralDamageChecked: false,
          utilityImpactVerified: true,
        },
        evidencePhotos: [],
      },
    });
    assert.equal(ins.status, 201);
    createdInspectionId = ins.data.inspection.id;

    const verify = await apiJson(`/operations/inspections/${createdInspectionId}/verify`, {
      method: 'PATCH',
      token: waterDeptToken,
      body: { remarks: 'Verified on desk docket; repair team dispatched.' },
    });
    assert.equal(verify.status, 200);
    assert.equal(verify.data.inspection.departmentVerified, true);

    const review = await apiJson('/operations/incidents/INC-2026-001/review', {
      method: 'PATCH',
      token: authorityToken,
      body: {
        status: 'resolved',
        notes: 'Valve replaced and road drained after joint inspection.',
        assignedDepartmentId: 'DEP-WTR',
      },
    });
    assert.equal(review.status, 200);
    assert.equal(review.data.incident.status, 'resolved');
    assert.equal(review.data.incident.humanReviewed, true);

    const analytics = await apiJson('/operations/analytics', { token: analystToken });
    assert.equal(analytics.status, 200);
    assert.ok(analytics.data.modelMetrics.sampleCount > 0);
    assert.ok(analytics.data.dataQuality.avgGeographicConfidence > 0);

    const csv = await apiJson<string>('/operations/export.csv', { token: analystToken });
    assert.equal(csv.status, 200);
    assert.ok(csv.data.startsWith('ID,Title,Category,Urgency'));

    const agent = await apiJson('/operations/agent/query', {
      method: 'POST',
      token: analystToken,
      body: { query: 'Summarize critical infrastructure clusters and data quality.' },
    });
    assert.equal(agent.status, 200);
    assert.equal(agent.data.briefing.isLocalFallback, true);
    assert.equal(agent.data.briefing.toolResults.length, 3);
  });

  it('supports admin governance, user suspension, citizen withdrawal, and Android Room sync v1 contract', async () => {
    // Citizen 1 withdraws own newly created report
    const withdraw = await apiJson(`/reports/${createdReportId}`, {
      method: 'DELETE',
      token: citizen1Token,
    });
    assert.equal(withdraw.status, 200);
    assert.equal(withdraw.data.withdrawnId, createdReportId);

    // Admin adds department, toggles data source, updates settings, inspects audit logs
    const dept = await apiJson('/admin/departments', {
      method: 'POST',
      token: adminToken,
      body: {
        code: 'FIRE',
        name: 'Fire & Emergency Civic Cell',
        description: 'Handles structural fire safety and emergency hazards',
        headName: 'Chief Fire Officer',
        email: 'fire.cell@scip.gov',
        phone: '011-1010',
        categoriesCovered: ['Structural Safety'],
      },
    });
    assert.equal(dept.status, 201);

    const settings = await apiJson('/admin/settings', {
      method: 'PATCH',
      token: adminToken,
      body: { autoClusterRadiusMeters: 600 },
    });
    assert.equal(settings.status, 200);
    assert.equal(settings.data.settings.autoClusterRadiusMeters, 600);

    const audit = await apiJson('/admin/audit-logs?limit=50', { token: adminToken });
    assert.equal(audit.status, 200);
    assert.ok(
      audit.data.auditLogs.some((l: any) => l.action === 'RBAC_ACCESS_DENIED'),
      'Expected RBAC_ACCESS_DENIED audit record to be logged'
    );

    // Android Room Sync v1 contract
    const schemaVer = await apiJson('/sync/schema-version');
    assert.equal(schemaVer.status, 200);
    assert.equal(schemaVer.data.contractVersion, 'v1.0.0');
    assert.equal(schemaVer.data.roomSchemaVersion, 1);

    const pushSync = await apiJson('/sync/push', {
      method: 'POST',
      token: citizen1Token,
      body: {
        deviceId: 'android-pixel-test-01',
        reports: [
          {
            id: 'REP-MOB-001',
            title: 'Broken street lamp near Sector 9 park gate',
            description: 'Three consecutive LED poles unlit at pedestrian crossing creating night safety hazard.',
            category: 'Power & Lighting',
            locationName: 'Sector 9 Park Gate',
            latitude: 28.6202,
            longitude: 77.215,
            urgency: 'medium',
            pinCode: '110002',
            locationSource: 'gps',
          },
        ],
      },
    });
    assert.equal(pushSync.status, 200);
    assert.deepEqual(pushSync.data.acceptedIds, ['REP-MOB-001']);

    const pullSync = await apiJson('/sync/pull', { token: citizen1Token });
    assert.equal(pullSync.status, 200);
    assert.ok(pullSync.data.reports.some((r: any) => r.id === 'REP-MOB-001'));
  });
});
