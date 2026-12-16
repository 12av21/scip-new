import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { classifyReport, determineSeverity, extractEntities } from '../src/ai/classifier.js';
import { findSimilarAndDuplicateReports } from '../src/ai/duplicateDetector.js';
import { detectIncidentClusters } from '../src/ai/incidentClustering.js';
import { generateIndiaCivicIntelligence, isValidPinCode } from '../src/ai/indiaCivicIntelligence.js';
import { computeExplainableRisk } from '../src/ai/riskScorer.js';
import { TfIdfVectorizer } from '../src/ai/tfidf.js';
import { createScipApp } from '../src/app.js';
import { ScipDatabase } from '../src/db/database.js';
import { exportSqliteToPostgresSql } from '../src/db/exportPostgresMigration.js';
import { SqliteScipStore } from '../src/db/sqliteStore.js';
import { ADMIN_LOCALITIES, SEED_REPORTS } from '../src/db/seedData.js';
import type { Incident, Report } from '../src/models/types.js';
import { escapeCsvCell, isSafeUploadUrl } from '../src/security/auth.js';

let server: http.Server;
let baseUrl = '';
let tempDir = '';
let dbFilePath = '';
let uploadDir = '';
let appDb: SqliteScipStore;

let adminToken = '';
let citizenAToken = '';
let citizenAId = '';
let citizenBToken = '';
let officerToken = '';
let waterDeptToken = '';
let roadsDeptToken = '';
let analystToken = '';
let authorityToken = '';

async function api<T = any>(
  route: string,
  options: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}
): Promise<{ status: number; headers: Headers; data: T }> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token) headers['Authorization'] = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}/api/v1${route}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  return { status: res.status, headers: res.headers, data: data as T };
}

async function assignReportToOfficer(reportId: string): Promise<void> {
  const report = await appDb.getReportById(reportId);
  const officer = await appDb.getUserByEmail('off.p10@scip.gov');
  const template = (await appDb.listIncidents())[0];
  assert.ok(report && officer && template && officer.departmentId);
  const now = new Date().toISOString();
  const incident: Incident = {
    ...template,
    id: `INC-ASSIGN-${reportId}`,
    title: `Officer assignment for ${reportId}`,
    category: report.category,
    reportIds: [reportId],
    status: 'confirmed',
    isAIGenerated: false,
    humanReviewed: false,
    reviewedBy: null,
    reviewedAt: null,
    reviewNotes: null,
    assignedDepartmentId: officer.departmentId,
    assignedDepartmentName: officer.departmentName,
    assignedOfficerId: officer.id,
    assignedOfficerName: officer.name,
    resolutionNotes: null,
    resolvedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  await appDb.withTransaction(async () => {
    await appDb.upsertIncident(incident);
    await appDb.upsertReport({ ...report, incidentId: incident.id, updatedAt: now });
  });
}

describe('SCIP Phase 10 — Sync, Database, Security & AI Verification Suite', () => {
  before(async () => {
    delete process.env.SCIP_ADMIN_PASSCODE;
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scip-phase10-'));
    dbFilePath = path.join(tempDir, 'scip_phase10.db');
    uploadDir = path.join(tempDir, 'uploads');

    appDb = new SqliteScipStore(dbFilePath);
    const created = await createScipApp({
      store: appDb,
      uploadDir,
      frontendDistDir: path.resolve('../frontend/dist'),
    });

    await new Promise<void>((resolve) => {
      server = created.app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    // Bootstrap admin + provision all 6 roles
    const claim = await api('/auth/bootstrap-admin', {
      method: 'POST',
      body: { password: 'Phase10Admin#Password' },
    });
    assert.equal(claim.status, 201);
    adminToken = claim.data.token;

    const regA = await api('/auth/register', {
      method: 'POST',
      body: { name: 'Asha Citizen', email: 'asha.p10@example.com', password: 'CitizenAPassword#1' },
    });
    assert.equal(regA.status, 202);
    const loginA = await api('/auth/login', {
      method: 'POST',
      body: { email: 'asha.p10@example.com', password: 'CitizenAPassword#1' },
    });
    assert.equal(loginA.status, 200);
    citizenAToken = loginA.data.token;
    citizenAId = loginA.data.user.id;

    const regB = await api('/auth/register', {
      method: 'POST',
      body: { name: 'Bikram Citizen', email: 'bikram.p10@example.com', password: 'CitizenBPassword#1' },
    });
    assert.equal(regB.status, 202);
    const loginB = await api('/auth/login', {
      method: 'POST',
      body: { email: 'bikram.p10@example.com', password: 'CitizenBPassword#1' },
    });
    assert.equal(loginB.status, 200);
    citizenBToken = loginB.data.token;

    const staff = [
      { name: 'Officer Vikram', email: 'off.p10@scip.gov', role: 'officer', departmentId: 'DEP-WTR', password: 'OfficerPassword#10' },
      { name: 'Water Desk', email: 'wtr.p10@scip.gov', role: 'dept_officer', departmentId: 'DEP-WTR', password: 'WaterPassword#10' },
      { name: 'Roads Desk', email: 'rds.p10@scip.gov', role: 'dept_officer', departmentId: 'DEP-ROADS', password: 'RoadsPassword#10' },
      { name: 'Data Analyst', email: 'anl.p10@scip.gov', role: 'analyst', departmentId: null, password: 'AnalystPassword#10' },
      { name: 'Civic Authority', email: 'aut.p10@scip.gov', role: 'authority', departmentId: null, password: 'AuthorityPassword#10' },
    ];
    for (const s of staff) {
      const c = await api('/admin/users', { method: 'POST', token: adminToken, body: s });
      assert.equal(c.status, 201);
      const l = await api('/auth/login', { method: 'POST', body: { email: s.email, password: s.password } });
      assert.equal(l.status, 200);
      if (s.email === 'off.p10@scip.gov') officerToken = l.data.token;
      if (s.email === 'wtr.p10@scip.gov') waterDeptToken = l.data.token;
      if (s.email === 'rds.p10@scip.gov') roadsDeptToken = l.data.token;
      if (s.email === 'anl.p10@scip.gov') analystToken = l.data.token;
      if (s.email === 'aut.p10@scip.gov') authorityToken = l.data.token;
    }
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await appDb.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  // -------------------------------------------------------------------------
  // 1. Android <-> Web Bidirectional Sync v1 Contract
  // -------------------------------------------------------------------------
  it('sync v1: bidirectional push/pull, evidence refs, idempotency replay, conflicts, ownership & tombstones', async () => {
    const schema = await api('/sync/schema-version');
    assert.equal(schema.status, 200);
    assert.equal(schema.data.contractVersion, 'v1.0.0');
    assert.equal(schema.data.serverSchemaVersion, 6);
    assert.ok(schema.data.capabilities.includes('idempotency_keys'));
    assert.ok(schema.data.capabilities.includes('withdrawal_tombstones'));

    // Upload valid PNG evidence as Android client
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const form = new FormData();
    form.append('files', new Blob([png], { type: 'image/png' }), 'mobile_photo.png');
    const upRes = await fetch(`${baseUrl}/api/v1/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${citizenAToken}` },
      body: form,
    });
    assert.equal(upRes.status, 201);
    const { files: uploadedUrls } = (await upRes.json()) as { files: string[] };

    // Push report from Android with idempotencyKey
    const idemKey = 'android-retry-key-001';
    const pushPayload = {
      deviceId: 'android-emu-pixel8',
      idempotencyKey: idemKey,
      reports: [
        {
          id: 'REP-MOB-1001',
          title: 'Overflowing storm drain at Block C crossing',
          description: 'Blocked drain grate causing sewage backup across pedestrian footpath since rain.',
          category: 'Water & Drainage',
          locationName: 'Block C Crossing, Sector 7',
          latitude: 28.618,
          longitude: 77.211,
          urgency: 'high',
          pinCode: '110001',
          images: uploadedUrls,
          locationSource: 'gps',
        },
        {
          id: 'REP-MOB-BADPIN',
          title: 'Report with invalid PIN code starting with zero',
          description: 'Testing per-item PIN validation rejection during sync push batch.',
          category: 'Public Sanitation',
          locationName: 'Sector 2',
          latitude: 28.61,
          longitude: 77.21,
          urgency: 'low',
          pinCode: '000123',
          locationSource: 'preset',
        },
      ],
    };

    const push1 = await api('/sync/push', { method: 'POST', token: citizenAToken, body: pushPayload });
    assert.equal(push1.status, 200);
    assert.equal(push1.data.replayed, false);
    assert.deepEqual(push1.data.acceptedIds, ['REP-MOB-1001']);
    assert.deepEqual(push1.data.rejected, [{ id: 'REP-MOB-BADPIN', reason: 'invalid_pin_code' }]);

    // Verify web displays the exact same report + evidence
    const webView = await api('/reports/REP-MOB-1001', { token: citizenAToken });
    assert.equal(webView.status, 200);
    assert.deepEqual(webView.data.report.images, uploadedUrls);

    const publicTrack = await api('/public/track/REP-MOB-1001');
    assert.equal(publicTrack.status, 200);
    assert.equal(publicTrack.data.report.citizenEmail, undefined);

    // Retry with same idempotencyKey -> replayed, zero duplicates
    const pushRetry = await api('/sync/push', { method: 'POST', token: citizenAToken, body: pushPayload });
    assert.equal(pushRetry.status, 200);
    assert.equal(pushRetry.data.replayed, true);
    assert.equal((await appDb.listReports()).filter((r) => r.id === 'REP-MOB-1001').length, 1);

    // Stale clientUpdatedAt triggers server-authoritative conflict detection
    const stalePush = await api('/sync/push', {
      method: 'POST',
      token: citizenAToken,
      body: {
        deviceId: 'android-emu-pixel8',
        reports: [
          {
            id: 'REP-MOB-1001',
            title: 'Stale offline edit that must not overwrite server',
            description: 'This older offline draft has an outdated clientUpdatedAt timestamp.',
            category: 'Water & Drainage',
            locationName: 'Block C Crossing',
            latitude: 28.618,
            longitude: 77.211,
            urgency: 'low',
            locationSource: 'gps',
            clientUpdatedAt: '2020-01-01T00:00:00.000Z',
          },
        ],
      },
    });
    assert.equal(stalePush.status, 200);
    assert.equal(stalePush.data.acceptedIds.length, 0);
    assert.equal(stalePush.data.conflicts.length, 1);
    assert.equal(stalePush.data.conflicts[0].reason, 'server_newer');

    // Citizen B cannot overwrite Citizen A's report via sync push
    const hijackPush = await api('/sync/push', {
      method: 'POST',
      token: citizenBToken,
      body: {
        deviceId: 'android-rogue-device',
        reports: [
          {
            id: 'REP-MOB-1001',
            title: 'Unauthorized overwrite attempt by Citizen B',
            description: 'Attempt to hijack another citizen report through sync endpoint.',
            category: 'Water & Drainage',
            locationName: 'Block C Crossing',
            latitude: 28.618,
            longitude: 77.211,
            urgency: 'low',
            locationSource: 'gps',
          },
        ],
      },
    });
    assert.equal(hijackPush.status, 200);
    assert.equal(hijackPush.data.rejected[0].reason, 'forbidden_ownership');

    // Admin updating via sync push MUST preserve original citizen ownership
    const adminSync = await api('/sync/push', {
      method: 'POST',
      token: adminToken,
      body: {
        deviceId: 'android-admin-tab',
        reports: [
          {
            id: 'REP-MOB-1001',
            title: 'Overflowing storm drain at Block C crossing (clarified)',
            description: 'Blocked drain grate causing sewage backup across pedestrian footpath since rain.',
            category: 'Water & Drainage',
            locationName: 'Block C Crossing, Sector 7',
            latitude: 28.618,
            longitude: 77.211,
            urgency: 'high',
            locationSource: 'gps',
          },
        ],
      },
    });
    assert.equal(adminSync.status, 200);
    assert.equal((await appDb.getReportById('REP-MOB-1001'))?.citizenId, citizenAId);

    // Record cursor before withdrawal
    const pullBefore = await api('/sync/pull?deviceId=android-emu-pixel8', { token: citizenAToken });
    assert.equal(pullBefore.status, 200);
    const cursor = pullBefore.data.nextCursor as string;
    assert.ok(cursor);

    // Withdraw on Web -> Android pulls tombstone cleanly
    await new Promise((r) => setTimeout(r, 15));
    const del = await api('/reports/REP-MOB-1001', { method: 'DELETE', token: citizenAToken });
    assert.equal(del.status, 200);

    const pullAfter = await api(`/sync/pull?deviceId=android-emu-pixel8&since=${encodeURIComponent(cursor)}`, {
      token: citizenAToken,
    });
    assert.equal(pullAfter.status, 200);
    assert.ok(pullAfter.data.deletedReportIds.includes('REP-MOB-1001'));

    // Citizen B does NOT receive Citizen A's withdrawal tombstone
    const pullB = await api(`/sync/pull?since=${encodeURIComponent(cursor)}`, { token: citizenBToken });
    assert.equal(pullB.status, 200);
    assert.equal(pullB.data.deletedReportIds.includes('REP-MOB-1001'), false);

    // Invalid since cursor rejected with 400
    const badCursor = await api('/sync/pull?since=not-a-timestamp', { token: citizenAToken });
    assert.equal(badCursor.status, 400);

    // SRC-ANDROID data source updated to active
    const sources = await api('/admin/data-sources', { token: adminToken });
    const androidSrc = sources.data.dataSources.find((s: any) => s.id === 'SRC-ANDROID');
    assert.equal(androidSrc.status, 'active');
    assert.ok(androidSrc.recordCount >= 1);
  });

  // -------------------------------------------------------------------------
  // 2. Database Production Readiness & PostgreSQL Export Verification
  // -------------------------------------------------------------------------
  it('database: WAL mode, FK integrity, indexes, transaction rollback, audit immutability, backup/restore & PG export', async () => {
    const journal = appDb.sqlite.db.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    assert.equal(journal.journal_mode.toLowerCase(), 'wal');
    assert.equal(await appDb.getSchemaVersion(), 6);
    assert.deepEqual(appDb.sqlite.getForeignKeyViolations(), []);

    // Verify indexes exist
    const indexes = (
      appDb.sqlite.db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%'").all() as {
        name: string;
      }[]
    ).map((r) => r.name);
    assert.ok(indexes.includes('idx_reports_citizen'));
    assert.ok(indexes.includes('idx_incidents_dept'));
    assert.ok(indexes.includes('idx_audit_logs_timestamp'));

    // Transaction rollback leaves zero partial writes
    const countBefore = (await appDb.listDepartments()).length;
    await assert.rejects(async () => {
      await appDb.withTransaction(async () => {
        await appDb.upsertDepartment({
          id: 'DEP-ROLLBACK',
          code: 'RBLK',
          name: 'Temp Dept',
          description: 'Should roll back',
          headName: 'Nobody',
          email: 'tmp@scip.gov',
          phone: '000',
          activeIncidentsCount: 0,
          categoriesCovered: [],
          createdAt: new Date().toISOString(),
        });
        throw new Error('simulated crash');
      });
    });
    assert.equal((await appDb.listDepartments()).length, countBefore);

    // Append-only audit_logs immutability triggers block UPDATE & DELETE
    assert.throws(() => {
      appDb.sqlite.db.prepare("UPDATE audit_logs SET details = 'tampered' WHERE id = 'AUD-001'").run();
    }, /immutable/i);
    assert.throws(() => {
      appDb.sqlite.db.prepare("DELETE FROM audit_logs WHERE id = 'AUD-001'").run();
    }, /immutable/i);

    // Online backup via VACUUM INTO + restore verification
    const backupPath = path.join(tempDir, 'backup_copy.db');
    const sourceCounts = await appDb.getTableCounts();
    appDb.sqlite.backupTo(backupPath);
    const restored = new ScipDatabase(backupPath);
    try {
      assert.deepEqual(restored.getTableCounts(), sourceCounts);
      assert.deepEqual(restored.getForeignKeyViolations(), []);
    } finally {
      restored.close();
    }

    // Monotonic ID sequence: deleting newest report never reuses ID
    const r1 = await api('/reports', {
      method: 'POST',
      token: citizenAToken,
      body: {
        title: 'Monotonic ID sequence check report one',
        description: 'Testing that withdrawn reference IDs are never reused on subsequent submissions.',
        category: 'Public Sanitation',
        urgency: 'low',
        locationName: 'Sector 11 Market',
        latitude: 28.63,
        longitude: 77.22,
        locationSource: 'preset',
      },
    });
    assert.equal(r1.status, 201);
    const id1 = r1.data.report.id;
    await api(`/reports/${id1}`, { method: 'DELETE', token: citizenAToken });

    const r2 = await api('/reports', {
      method: 'POST',
      token: citizenAToken,
      body: {
        title: 'Monotonic ID sequence check report two',
        description: 'Second report after deleting first must receive strictly higher numeric ID.',
        category: 'Public Sanitation',
        urgency: 'low',
        locationName: 'Sector 11 Market',
        latitude: 28.63,
        longitude: 77.22,
        locationSource: 'preset',
      },
    });
    assert.equal(r2.status, 201);
    assert.notEqual(r2.data.report.id, id1);

    // Safe non-destructive SQLite -> PostgreSQL migration dump on backup copy
    const pgSqlPath = path.join(tempDir, 'scip_pg_export.sql');
    const manifest = exportSqliteToPostgresSql(backupPath, pgSqlPath);
    assert.equal(manifest.foreignKeyViolations, 0);
    assert.equal(manifest.tableCounts.reports, sourceCounts.reports);
    assert.equal(manifest.tableCounts.incidents, sourceCounts.incidents);
    assert.equal(manifest.sqlSha256.length, 64);
    const sqlText = fs.readFileSync(pgSqlPath, 'utf8');
    assert.ok(sqlText.startsWith('-- SCIP SQLite -> PostgreSQL Migration Export'));
    assert.ok(sqlText.includes('BEGIN;'));
    assert.ok(sqlText.includes('ON CONFLICT DO NOTHING;'));
    assert.ok(sqlText.trim().endsWith('COMMIT;'));
  });

  // -------------------------------------------------------------------------
  // 3. Security Audit Remediation Tests (All 6 Roles)
  // -------------------------------------------------------------------------
  it('security: blocks cross-dept inspection verify, dept reassignment, CSV injection, image URL injection, token replay & self-lockout', async () => {
    // 3a. Cross-department inspection verification bypass blocked
    const waterIncident = (await appDb.getIncidentById('INC-2026-001'))!;
    const waterDepartment = (await appDb.listDepartments()).find((department) => department.id === 'DEP-WTR')!;
    await appDb.upsertIncident({
      ...waterIncident,
      assignedDepartmentId: waterDepartment.id,
      assignedDepartmentName: waterDepartment.name,
    });
    const waterInsp = await api('/operations/inspections', {
      method: 'POST',
      token: adminToken,
      body: {
        incidentId: 'INC-2026-001',
        verifiedStatus: 'verified_match',
        observations: 'Physical check confirmed pipeline seam leak under manhole cover.',
        recommendedAction: 'Clamp main pipe and drain flooded kerb.',
        checklist: {
          physicalVerification: true,
          safetyHazardAssessed: true,
          structuralDamageChecked: false,
          utilityImpactVerified: true,
        },
      },
    });
    assert.equal(waterInsp.status, 201);
    const inspId = waterInsp.data.inspection.id;

    // Roads dept_officer MUST NOT verify a Water incident inspection
    const crossVerify = await api(`/operations/inspections/${inspId}/verify`, {
      method: 'PATCH',
      token: roadsDeptToken,
      body: { remarks: 'Attempted cross-department sign-off' },
    });
    assert.equal(crossVerify.status, 403);

    // Water dept_officer CAN verify it
    const validVerify = await api(`/operations/inspections/${inspId}/verify`, {
      method: 'PATCH',
      token: waterDeptToken,
      body: { remarks: 'Verified by Water Department Desk.' },
    });
    assert.equal(validVerify.status, 200);

    // 3b. Cross-department reassignment by dept_officer blocked
    const crossReassign = await api('/operations/incidents/INC-2026-001/review', {
      method: 'PATCH',
      token: waterDeptToken,
      body: {
        status: 'under_review',
        notes: 'Trying to push Water incident onto Roads department',
        assignedDepartmentId: 'DEP-ROADS',
      },
    });
    assert.equal(crossReassign.status, 403);

    // 3c. Image URL injection rejected (javascript:, data:, path traversal, external URL)
    assert.equal(isSafeUploadUrl('javascript:alert(1)'), false);
    assert.equal(isSafeUploadUrl('data:image/svg+xml,<svg onload=alert(1)>'), false);
    assert.equal(isSafeUploadUrl('/uploads/../../etc/passwd'), false);
    assert.equal(isSafeUploadUrl('https://evil.example/a.png'), false);

    const badImgReport = await api('/reports', {
      method: 'POST',
      token: citizenAToken,
      body: {
        title: 'Attempt with malicious image URL scheme',
        description: 'Testing strict allowlist validation of uploaded image path references.',
        category: 'Roads & Traffic',
        urgency: 'low',
        locationName: 'MG Road',
        latitude: 28.61,
        longitude: 77.21,
        images: ['javascript:alert(1)'],
      },
    });
    assert.equal(badImgReport.status, 400);

    // 3d. CSV formula injection neutralized
    assert.ok(escapeCsvCell("=CMD|' /C calc'!A0").includes("'=CMD"));
    assert.ok(escapeCsvCell('+SUM(1,2)').startsWith("\"'"));
    assert.ok(escapeCsvCell('@HYPERLINK("http://x")').includes("'@HYPERLINK"));

    const formulaRep = await api('/reports', {
      method: 'POST',
      token: citizenAToken,
      body: {
        title: '=HYPERLINK("http://evil.test","Click") pothole',
        description: 'Testing CSV formula neutralization on exported grievance reports.',
        category: 'Roads & Traffic',
        urgency: 'medium',
        locationName: '+Sector 5',
        latitude: 28.615,
        longitude: 77.212,
        locationSource: 'preset',
      },
    });
    assert.equal(formulaRep.status, 201);
    const csvRes = await api<string>('/operations/export.csv', { token: analystToken });
    assert.equal(csvRes.status, 200);
    assert.ok(csvRes.data.includes("'=HYPERLINK("));
    assert.ok(csvRes.data.includes("'+Sector 5"));

    // 3e. Path traversal / invalid ID format on public track
    const badTrack = await api('/public/track/..%2F..%2Fetc%2Fpasswd');
    assert.ok(badTrack.status === 400 || badTrack.status === 404);

    // 3f. SQL injection in search query safely handled
    const sqli = await api("/reports?search=' OR '1'='1; DROP TABLE reports;--", { token: adminToken });
    assert.equal(sqli.status, 200);
    assert.ok((await appDb.listReports()).length >= 14);

    // 3g. CORS blocks disallowed origin
    const corsRes = await api('/health', { headers: { Origin: 'https://untrusted.example.com' } });
    assert.equal(corsRes.status, 403);

    // 3h. Multi-byte UTF-8 password against SCIP_ADMIN_PASSCODE does not throw 500
    process.env.SCIP_ADMIN_PASSCODE = 'abcd1234'; // length 8 (8 UTF-8 bytes)
    try {
      const utf8Login = await api('/auth/login', {
        method: 'POST',
        body: { email: 'admin@scip.gov', password: 'éééééééé' }, // length 8 (16 UTF-8 bytes)
      });
      assert.equal(utf8Login.status, 401);
    } finally {
      delete process.env.SCIP_ADMIN_PASSCODE;
    }

    // 3i. Token revocation on /auth/logout
    const tmpLogin = await api('/auth/login', {
      method: 'POST',
      body: { email: 'bikram.p10@example.com', password: 'CitizenBPassword#1' },
    });
    assert.equal(tmpLogin.status, 200);
    const revokableToken = tmpLogin.data.token as string;
    const beforeLogout = await api('/auth/me', { token: revokableToken });
    assert.equal(beforeLogout.status, 200);

    const logoutRes = await api('/auth/logout', { method: 'POST', token: revokableToken });
    assert.equal(logoutRes.status, 200);
    const afterLogout = await api('/auth/me', { token: revokableToken });
    assert.equal(afterLogout.status, 401);

    // 3j. Admin password rotation invalidates existing user tokens immediately
    const usersList = await api('/admin/users', { token: adminToken });
    const bikram = usersList.data.users.find((u: any) => u.email === 'bikram.p10@example.com');
    const preResetLogin = await api('/auth/login', {
      method: 'POST',
      body: { email: 'bikram.p10@example.com', password: 'CitizenBPassword#1' },
    });
    const staleToken = preResetLogin.data.token as string;
    const rotate = await api(`/admin/users/${bikram.id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { password: 'CitizenBPassword#2' },
    });
    assert.equal(rotate.status, 200);
    const afterRotate = await api('/auth/me', { token: staleToken });
    assert.equal(afterRotate.status, 401);

    // 3k. Admin self-suspension & last-admin demotion blocked
    const adminRow = usersList.data.users.find((u: any) => u.email === 'admin@scip.gov');
    const selfSuspend = await api(`/admin/users/${adminRow.id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'suspended' },
    });
    assert.equal(selfSuspend.status, 400);

    const lastAdminDemote = await api(`/admin/users/${adminRow.id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { role: 'analyst' },
    });
    assert.equal(lastAdminDemote.status, 400);

    // 3l. RBAC matrix checks across remaining roles
    assert.equal((await api('/operations/export.csv', { token: officerToken })).status, 403);
    assert.equal((await api('/operations/export.csv', { token: waterDeptToken })).status, 403);
    assert.equal((await api('/admin/settings', { token: authorityToken })).status, 403);
    assert.equal((await api('/admin/audit-logs', { token: analystToken })).status, 403);
    assert.equal(
      (
        await api('/operations/incidents/INC-2026-001/review', {
          method: 'PATCH',
          token: analystToken,
          body: { status: 'confirmed', notes: 'Analyst should not mutate incident status' },
        })
      ).status,
      403
    );
  });

  // -------------------------------------------------------------------------
  // 4. AI Engines Verification (Controlled Labelled Fixtures)
  // -------------------------------------------------------------------------
  it('ai engines: verifies TF-IDF classifier accuracy, entities, duplicate detector, 5-factor risk, DBSCAN, India civic & scoped agent', async () => {
    const vec = new TfIdfVectorizer();
    vec.fit(SEED_REPORTS.map((r) => ({ id: r.id, text: `${r.title} ${r.description} ${r.category} ${r.locationName}` })));

    const labelledFixtures: Array<{ text: string; expected: Report['category'] }> = [
      { text: 'Burst drinking water pipe line flooding road with paani leakage near nala', expected: 'Water & Drainage' },
      { text: 'Deep pothole and broken asphalt divider causing traffic jam on highway', expected: 'Roads & Traffic' },
      { text: 'Overflowing garbage dump kachra bin foul smell uncollected waste pile', expected: 'Public Sanitation' },
      { text: 'Streetlight pole dead bijli transformer sparking power outage in lane', expected: 'Power & Lighting' },
      { text: 'Fallen tree branch blocking park walkway damaged green belt bench', expected: 'Parks & Environment' },
      { text: 'Cracked wall and leaning balcony slab dangerous building collapse risk', expected: 'Structural Safety' },
      { text: 'Stagnant mosquito breeding dengue malaria outbreak clinic sanitation alert', expected: 'Public Health' },
      { text: 'Loudspeaker DJ blasting loud noise past midnight near residential block', expected: 'Noise & Disturbance' },
    ];

    let correct = 0;
    for (const fx of labelledFixtures) {
      const res = classifyReport(vec, fx.text, null);
      if (res.predictedCategory === fx.expected) correct += 1;
      assert.ok(res.confidence >= 0 && res.confidence <= 1);
    }
    assert.ok(correct >= 7, `Expected >= 7/8 labelled accuracy, got ${correct}/8`);

    const hindiDrainage = classifyReport(vec, 'मोहल्ले की नाली बंद है और पानी सड़क पर जमा है', null);
    assert.equal(hindiDrainage.predictedCategory, 'Water & Drainage');
    assert.ok(hindiDrainage.topScore > 0);
    assert.equal(determineSeverity('बिजली का जीवित तार सड़क पर गिरा', null), 'critical');

    // Entity extraction
    const ents = extractEntities('Broken water pipe on Sector 4 Main Road near 110001 for 3 days');
    assert.ok(ents.infrastructure.length > 0 || ents.locations.length > 0);

    // Duplicate detector: close similar vs distant unrelated
    const baseRep = SEED_REPORTS[0];
    const nearDup: Report = {
      ...baseRep,
      id: 'REP-FIX-DUP',
      title: 'Water accumulation near Sector 4 Market main road',
      description: 'Heavy water pipe leakage flooding Sector 4 Market crossing and bus stop.',
      latitude: baseRep.latitude + 0.0002,
      longitude: baseRep.longitude + 0.0002,
    };
    const dupRes = findSimilarAndDuplicateReports(vec, nearDup, SEED_REPORTS);
    assert.ok(dupRes.duplicateProbability >= 0.45, `Expected near-dup probability >= 0.45, got ${dupRes.duplicateProbability}`);

    const unrelated: Report = {
      ...baseRep,
      id: 'REP-FIX-UNREL',
      category: 'Noise & Disturbance',
      title: 'Late night generator hum in distant suburb',
      description: 'Backup diesel generator operating outside commercial complex at night.',
      latitude: 12.9716,
      longitude: 77.5946,
    };
    const unrelRes = findSimilarAndDuplicateReports(vec, unrelated, SEED_REPORTS);
    assert.ok(unrelRes.duplicateProbability < 0.35, `Expected low duplicate probability, got ${unrelRes.duplicateProbability}`);

    // 5-factor risk scorer: missing GPS MUST NOT reduce priority/score
    const gpsRep: Report = { ...baseRep, urgency: 'critical', locationSource: 'gps', geographicConfidence: 0.94 };
    const presetRep: Report = { ...baseRep, urgency: 'critical', locationSource: 'unverified', geographicConfidence: 0.55 };
    const rGps = computeExplainableRisk({
      entityType: 'report',
      entityId: 'gps',
      reports: [gpsRep],
      locationName: 'Sector 4 Hospital Road',
      isRecurrentHotspot: true,
      declaredUrgency: 'critical',
      inferredUrgencyFromKeywords: 'critical',
    });
    const rPreset = computeExplainableRisk({
      entityType: 'report',
      entityId: 'preset',
      reports: [presetRep],
      locationName: 'Sector 4 Hospital Road',
      isRecurrentHotspot: true,
      declaredUrgency: 'critical',
      inferredUrgencyFromKeywords: 'critical',
    });
    assert.equal(rGps.score, rPreset.score);
    assert.equal(rGps.priorityTier, rPreset.priorityTier);

    // DBSCAN clustering respects domain-isolation rules (same category or defined related pairs)
    const clusters = detectIncidentClusters(vec, SEED_REPORTS);
    assert.ok(clusters.length >= 1);
    const isAllowedPair = (a: Report['category'], b: Report['category']) =>
      a === b ||
      (a === 'Water & Drainage' && b === 'Roads & Traffic') ||
      (a === 'Roads & Traffic' && b === 'Water & Drainage') ||
      (a === 'Power & Lighting' && b === 'Parks & Environment') ||
      (a === 'Parks & Environment' && b === 'Power & Lighting');
    for (const c of clusters) {
      const members = SEED_REPORTS.filter((r) => c.reportIds.includes(r.id));
      assert.ok(
        members.every((m) => isAllowedPair(m.category, c.category)),
        `Unexpected cross-domain cluster members in ${c.clusterId}: ${members.map((m) => m.category).join(', ')}`
      );
    }

    // Distant report is never pulled into a cluster
    const farClusters = detectIncidentClusters(vec, [SEED_REPORTS[0], unrelated]);
    assert.equal(farClusters.length, 0);

    // Concurrent parallel writes produce unique monotonic IDs without corruption
    const parallelCreates = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        api('/reports', {
          method: 'POST',
          token: citizenAToken,
          body: {
            title: `Concurrent write check report number ${idx + 1}`,
            description: `Verifying SQLite WAL mode and monotonic ID generation under parallel request ${idx + 1}.`,
            category: 'Noise & Disturbance',
            urgency: 'low',
            locationName: `Block ${idx + 1} Colony`,
            latitude: 28.7 + idx * 0.05,
            longitude: 77.3 + idx * 0.05,
            locationSource: 'preset',
          },
        })
      )
    );
    const createdIds = parallelCreates.map((r) => {
      assert.equal(r.status, 201);
      return r.data.report.id as string;
    });
    assert.equal(new Set(createdIds).size, 5);

    // India Civic Intelligence & PIN validation
    assert.equal(isValidPinCode('110001'), true);
    assert.equal(isValidPinCode('011001'), false);
    assert.equal(isValidPinCode('11001'), false);
    const civic = generateIndiaCivicIntelligence({
      reportId: 'REP-2026-001',
      category: 'Water & Drainage',
      severity: 'critical',
      locationName: 'Sector 4 Market, New Delhi',
      pinCode: '110001',
      localities: ADMIN_LOCALITIES,
    });
    assert.ok(civic.applicableSchemes.length > 0);
    assert.ok(civic.escalationPath.length > 0);

    // Decision Support Agent enforces department isolation & honest fallback labeling
    const waterAgent = await api('/operations/agent/query', {
      method: 'POST',
      token: waterDeptToken,
      body: { query: 'Show all active incidents and streetlight outages' },
    });
    assert.equal(waterAgent.status, 200);
    assert.equal(waterAgent.data.briefing.isLocalFallback, true);
    assert.ok(waterAgent.data.briefing.uncertaintyDisclaimer.toLowerCase().includes('not gemini'));
    assert.equal(
      waterAgent.data.briefing.executiveSummary.includes('INC-2026-002'),
      false,
      'Water dept officer briefing must not leak out-of-department INC-2026-002'
    );
  });

  // -------------------------------------------------------------------------
  // 2. Human Officer Decision Workflow
  // -------------------------------------------------------------------------
  it('human officer decision: accept, override, audit, authorization & concurrency', async () => {
    // Create a report as citizen
    const reportRes = await api('/reports', {
      method: 'POST',
      token: citizenAToken,
      body: {
        title: 'Decision workflow test report',
        description: 'A blocked storm drain causing standing water near the market.',
        category: 'Water & Drainage',
        urgency: 'high',
        locationName: 'Sector 4 Market',
        latitude: 28.61,
        longitude: 77.21,
        locationSource: 'gps',
      },
    });
    assert.equal(reportRes.status, 201);
    const reportId = reportRes.data.report.id;
    await assignReportToOfficer(reportId);

    // Generate AI assessment
    const assessRes = await api(`/reports/${reportId}/priority/assess`, {
      method: 'POST',
      token: officerToken,
    });
    assert.equal(assessRes.status, 201);
    assert.ok(['P0', 'P1', 'P2', 'P3'].includes(assessRes.data.priority));

    // Officer retrieves report with assessment
    const officerReports = await api('/officer/reports', { token: officerToken });
    assert.equal(officerReports.status, 200);
    const found = officerReports.data.items.find((r: any) => r.reportId === reportId);
    assert.ok(found, 'Report should appear in officer queue');
    assert.equal(found.assessmentStatus, 'assessed');

    // Accept the AI recommendation
    const acceptRes = await api(`/officer/reports/${reportId}/decision/accept`, {
      method: 'POST',
      token: officerToken,
    });
    assert.equal(acceptRes.status, 201);
    assert.equal(acceptRes.data.decisionType, 'accepted');
    assert.equal(acceptRes.data.operationalPriority, assessRes.data.priority);
    assert.equal(acceptRes.data.aiRecommendedPriority, assessRes.data.priority);

    // Repeated identical acceptance returns existing decision (idempotent)
    const acceptAgain = await api(`/officer/reports/${reportId}/decision/accept`, {
      method: 'POST',
      token: officerToken,
    });
    assert.equal(acceptAgain.status, 201);
    assert.equal(acceptAgain.data.id, acceptRes.data.id);

    // Retrieve current decision
    const currentRes = await api(`/officer/reports/${reportId}/decision`, { token: officerToken });
    assert.equal(currentRes.status, 200);
    assert.equal(currentRes.data.decisionType, 'accepted');

    // Retrieve decision history
    const historyRes = await api(`/officer/reports/${reportId}/decision/history`, { token: officerToken });
    assert.equal(historyRes.status, 200);
    assert.equal(historyRes.data.items.length, 1);

    // Citizen cannot make decisions
    const citizenDecision = await api(`/officer/reports/${reportId}/decision/override`, {
      method: 'POST',
      token: citizenAToken,
      body: { priority: 'P0', reason: 'Citizen override attempt' },
    });
    assert.equal(citizenDecision.status, 403);

    // Override with missing reason
    const noReason = await api(`/officer/reports/${reportId}/decision/override`, {
      method: 'POST',
      token: officerToken,
      body: { priority: 'P0', reason: '' },
    });
    assert.equal(noReason.status, 400);

    // Override with invalid priority
    const badPriority = await api(`/officer/reports/${reportId}/decision/override`, {
      method: 'POST',
      token: officerToken,
      body: { priority: 'P9', reason: 'bad priority' },
    });
    assert.equal(badPriority.status, 400);

    // Cross-jurisdiction: roads dept officer cannot override water category report
    const crossDeptOverride = await api(`/officer/reports/${reportId}/decision/override`, {
      method: 'POST',
      token: roadsDeptToken,
      body: { priority: 'P0', reason: 'Cross-dept override attempt' },
    });
    assert.equal(crossDeptOverride.status, 400);
    assert.ok(crossDeptOverride.data.error.toLowerCase().includes('unauthorized') || crossDeptOverride.data.error.toLowerCase().includes('jurisdiction'));

    // Water dept officer (same department category) can access
    const waterAccess = await api(`/officer/reports/${reportId}/decision`, { token: waterDeptToken });
    assert.equal(waterAccess.status, 200);

    // Unauthenticated access
    const unauth = await api(`/officer/reports/${reportId}/decision`, { token: undefined as any });
    assert.equal(unauth.status, 401);

    // Decision persists after reload (re-fetch current + history)
    const current2 = await api(`/officer/reports/${reportId}/decision`, { token: officerToken });
    assert.equal(current2.status, 200);
    assert.equal(current2.data.decisionType, 'accepted');
    const history2 = await api(`/officer/reports/${reportId}/decision/history`, { token: officerToken });
    assert.equal(history2.data.items.length, 1);

    // Verify report records unchanged
    const reportCheck = await api(`/reports/${reportId}`, { token: officerToken });
    assert.equal(reportCheck.status, 200);
    assert.equal(reportCheck.data.report.id, reportId);
  });

  it('officer decision: override creates decision and preserves history', async () => {
    const reportRes = await api('/reports', {
      method: 'POST',
      token: citizenAToken,
      body: {
        title: 'Override history test',
        description: 'A pothole near the school crossing.',
        category: 'Roads & Traffic',
        urgency: 'medium',
        locationName: 'School Road',
        latitude: 28.62,
        longitude: 77.22,
        locationSource: 'gps',
      },
    });
    assert.equal(reportRes.status, 201);
    const reportId = reportRes.data.report.id;

    await assignReportToOfficer(reportId);
    await api(`/reports/${reportId}/priority/assess`, { method: 'POST', token: officerToken });

    const overrideRes = await api(`/officer/reports/${reportId}/decision/override`, {
      method: 'POST',
      token: roadsDeptToken,
      body: { priority: 'P1', reason: 'Road safety risk to school children.' },
    });
    assert.equal(overrideRes.status, 201);
    assert.equal(overrideRes.data.decisionType, 'overridden');
    assert.equal(overrideRes.data.operationalPriority, 'P1');
    assert.equal(overrideRes.data.overrideReason, 'Road safety risk to school children.');
    assert.ok(overrideRes.data.aiRecommendedPriority !== null);

    // History contains the override
    const historyRes = await api(`/officer/reports/${reportId}/decision/history`, { token: roadsDeptToken });
    assert.equal(historyRes.status, 200);
    assert.equal(historyRes.data.items.length, 1);
    assert.equal(historyRes.data.items[0].decisionType, 'overridden');

    // Attempt second conflicting override should fail
    const secondOverride = await api(`/officer/reports/${reportId}/decision/override`, {
      method: 'POST',
      token: officerToken,
      body: { priority: 'P0', reason: 'Second override attempt' },
    });
    assert.equal(secondOverride.status, 400);
  });

  it('officer decision: missing AI assessment cannot be accepted', async () => {
    const reportRes = await api('/reports', {
      method: 'POST',
      token: citizenAToken,
      body: {
        title: 'No assessment report',
        description: 'Graffiti on community center wall.',
        category: 'Parks & Environment',
        urgency: 'low',
        locationName: 'Community Center',
        latitude: 28.63,
        longitude: 77.23,
        locationSource: 'manual_map',
      },
    });
    assert.equal(reportRes.status, 201);
    const reportId = reportRes.data.report.id;

    await assignReportToOfficer(reportId);
    const acceptRes = await api(`/officer/reports/${reportId}/decision/accept`, {
      method: 'POST',
      token: officerToken,
    });
    assert.equal(acceptRes.status, 400);
    assert.ok(acceptRes.data.error.toLowerCase().includes('no ai assessment'));
  });
});
