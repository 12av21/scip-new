import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { createScipApp } from '../src/app.js';
import { ScipPostgresPool } from '../src/db/postgres.js';
import { runPostgresMigrations } from '../src/db/postgresMigrations.js';
import { PostgresScipStore } from '../src/db/postgresStore.js';
import { isSyntheticDemoRecord } from '../src/db/seedData.js';

interface DisposablePgHarness {
  connectionString: string;
  pgLite: PGlite;
  socketServer: PGLiteSocketServer;
  close(): Promise<void>;
}

async function startDisposablePostgres(): Promise<DisposablePgHarness> {
  const pgLite = new PGlite();
  await pgLite.waitReady;
  const socketServer = new PGLiteSocketServer({
    db: pgLite,
    host: '127.0.0.1',
    port: 0,
    maxConnections: 12,
  });
  await socketServer.start();
  const hostPort = socketServer.getServerConn();
  return {
    connectionString: `postgres://postgres:postgres@${hostPort}/postgres`,
    pgLite,
    socketServer,
    async close() {
      await socketServer.stop();
      await pgLite.close();
    },
  };
}

async function jsonFetch(
  url: string,
  options: RequestInit & { token?: string } = {}
): Promise<{ status: number; body: any }> {
  const headers = new Headers(options.headers);
  if (options.token) {
    headers.set('Authorization', `Bearer ${options.token}`);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

// Valid 1x1 transparent PNG
const VALID_PNG_BYTES = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

describe('SCIP Phase 7.8 — Complete PostgreSQL Runtime Integration Suite', () => {
  it('supports clean-mode initialization without demo data or hardcoded admin password', async () => {
    const pg = await startDisposablePostgres();
    const pool = new ScipPostgresPool({
      connectionString: pg.connectionString,
      max: 4,
      sslMode: 'disable',
      logLevel: 'silent',
    });
    const store = new PostgresScipStore(pool, { seedDemoData: false });
    const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scip-pg-clean-'));
    let server: http.Server | undefined;

    try {
      await store.init();
      const health = await store.ping();
      assert.equal(health.ok, true);
      assert.equal(health.engine, 'postgres');
      assert.equal(health.schemaVersion, 6);
      assert.equal(health.presentTablesCount, 31);
      assert.deepEqual(health.missingTables, []);

      const counts = await store.getTableCounts();
      assert.equal(counts.departments, 4);
      assert.equal(counts.department_category_mappings, 8);
      assert.equal(counts.data_sources, 3);
      assert.equal(counts.users, 1);
      assert.equal(counts.reports, 0);
      assert.equal(counts.incidents, 0);
      assert.equal(counts.audit_logs, 1);

      const admin = await store.getUserByEmail('admin@scip.gov');
      assert.equal(admin?.role, 'admin');
      assert.equal(admin?.passwordHash, null);

      const manifest = await store.getSeedManifest();
      assert.equal(manifest?.mode, 'clean');
      assert.equal(manifest?.syntheticDemoData, false);
      assert.equal(manifest?.syntheticDemoMarkers.reportIds.length, 0);

      const sources = await store.listDataSources();
      assert.equal(sources.find((s) => s.id === 'SRC-WEB')?.recordCount, 0);

      const { app } = await createScipApp({ store, uploadDir, logLevel: 'silent' });
      server = app.listen(0, '127.0.0.1');
      await new Promise<void>((resolve) => server!.once('listening', resolve));
      const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;

      const bootStatus = await jsonFetch(`${baseUrl}/auth/bootstrap-status`);
      assert.equal(bootStatus.status, 200);
      assert.equal(bootStatus.body.needsAdminClaim, true);

      const claim = await jsonFetch(`${baseUrl}/auth/bootstrap-admin`, {
        method: 'POST',
        body: JSON.stringify({ password: 'AdminStrongPassword#2026' }),
      });
      assert.equal(claim.status, 201, JSON.stringify(claim.body));
      assert.equal(claim.body.user.email, 'admin@scip.gov');

      // Re-running init in clean mode stays idempotent
      await store.init();
      const counts2 = await store.getTableCounts();
      assert.equal(counts2.departments, 4);
      assert.equal(counts2.users, 1);
      assert.equal(counts2.reports, 0);
    } finally {
      if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
      await store.close();
      await pg.close();
      fs.rmSync(uploadDir, { recursive: true, force: true });
    }
  });

  it('verifies ordered migrations v1..v5, unrelated table preservation, failed migration rollback, and concurrent advisory-lock safety', async () => {
    const pg = await startDisposablePostgres();
    const pool = new ScipPostgresPool({
      connectionString: pg.connectionString,
      max: 6,
      sslMode: 'disable',
      logLevel: 'silent',
    });

    try {
      // Pre-existing unrelated table must never be dropped or overwritten
      await pool.query('CREATE TABLE custom_external_notes (id INTEGER PRIMARY KEY, note TEXT NOT NULL)');
      await pool.query("INSERT INTO custom_external_notes (id, note) VALUES (1, 'preserve me')");

      const first = await runPostgresMigrations(pool);
      assert.deepEqual(first.appliedVersions, [1, 2, 3, 4, 5, 6]);
      assert.deepEqual(first.newlyAppliedVersions, [1, 2, 3, 4, 5, 6]);
      assert.equal(first.currentVersion, 6);
      assert.equal(first.presentTables.length, 31);
      assert.equal(first.missingTables.length, 0);

      const migRows = await pool.query<{ version: number; name: string; applied_at: string }>(
        'SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC'
      );
      assert.deepEqual(
        migRows.rows.map((r) => Number(r.version)),
        [1, 2, 3, 4, 5, 6]
      );
      assert.ok(migRows.rows.every((r) => Boolean(r.applied_at)));

      // Unrelated table remains intact
      const custom = await pool.query<{ note: string }>('SELECT note FROM custom_external_notes WHERE id = 1');
      assert.equal(custom.rows[0]?.note, 'preserve me');

      // Concurrent + repeated initialization is safe & idempotent
      const [r1, r2] = await Promise.all([runPostgresMigrations(pool), runPostgresMigrations(pool)]);
      assert.deepEqual(r1.newlyAppliedVersions, []);
      assert.deepEqual(r2.newlyAppliedVersions, []);

      // Simulate a failing v99 migration transaction -> must roll back cleanly without recording v99
      await assert.rejects(async () => {
        await pool.withClient(async (client) => {
          await client.query('BEGIN');
          try {
            await client.query('CREATE TABLE temp_failed_migration (id INT PRIMARY KEY)');
            await client.query('INSERT INTO non_existent_table_boom VALUES (1)');
            await client.query(
              "INSERT INTO schema_migrations (version, name, applied_at) VALUES (99, 'bad_mig', '2026-01-01T00:00:00Z')"
            );
            await client.query('COMMIT');
          } catch (err) {
            await client.query('ROLLBACK');
            throw err;
          }
        });
      });

      const failedTbl = await pool.query<{ c: string }>(
        "SELECT COUNT(*) AS c FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'temp_failed_migration'"
      );
      assert.equal(Number(failedTbl.rows[0]?.c), 0);
      const fakeMig = await pool.query<{ c: string }>(
        'SELECT COUNT(*) AS c FROM schema_migrations WHERE version = 99'
      );
      assert.equal(Number(fakeMig.rows[0]?.c), 0);
    } finally {
      await pool.close();
      await pg.close();
    }
  });

  describe('Full PostgreSQL Backend Workflows (Auth, RBAC, Ownership, AI, Analytics, Sync)', () => {
    let pg: DisposablePgHarness;
    let pool: ScipPostgresPool;
    let store: PostgresScipStore;
    let server: http.Server;
    let baseUrl: string;
    let uploadDir: string;

    before(async () => {
      pg = await startDisposablePostgres();
      pool = new ScipPostgresPool({
        connectionString: pg.connectionString,
        max: 8,
        sslMode: 'disable',
        logLevel: 'silent',
      });
      store = new PostgresScipStore(pool, { seedDemoData: true });
      uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scip-pg-full-'));

      const built = await createScipApp({
        store,
        uploadDir,
        logLevel: 'silent',
      });
      server = built.app.listen(0, '127.0.0.1');
      await new Promise<void>((resolve) => server.once('listening', resolve));
      baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
    });

    after(async () => {
      if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
      await store.close();
      await pg.close();
      fs.rmSync(uploadDir, { recursive: true, force: true });
    });

    it('verifies demo seeding idempotency, synthetic markers, no hardcoded admin password, and health/readiness', async () => {
      const health = await jsonFetch(`${baseUrl}/health`);
      assert.equal(health.status, 200);
      assert.equal(health.body.storage, 'neon-postgres');
      assert.equal(health.body.schemaVersion, 6);
      assert.equal(health.body.reportsCount, 14);
      assert.equal(health.body.incidentsCount, 3);

      const ready = await jsonFetch(`${baseUrl}/ready`);
      assert.equal(ready.status, 200);
      assert.equal(ready.body.ready, true);
      assert.equal(ready.body.checks.engine, 'postgres');
      assert.equal(ready.body.checks.presentTablesCount, 31);

      // Admin has NO hardcoded password before bootstrap-admin
      assert.equal(await store.hasAnyAdminWithPassword(), false);

      // Seed manifest distinguishes synthetic demo data
      const manifest = await store.getSeedManifest();
      assert.equal(manifest?.mode, 'demo');
      assert.equal(manifest?.syntheticDemoData, true);
      assert.ok(isSyntheticDemoRecord('REP-2026-001'));
      assert.equal(isSyntheticDemoRecord('REP-2026-999'), false);

      // Audit_logs immutability trigger on PostgreSQL
      await assert.rejects(
        () => pool.query("UPDATE audit_logs SET details = 'tampered' WHERE id = 'AUD-001'"),
        /immutable/i
      );
      await assert.rejects(
        () => pool.query("DELETE FROM audit_logs WHERE id = 'AUD-001'"),
        /immutable/i
      );

      // Foreign-key check returns zero violations
      assert.deepEqual(await store.getForeignKeyViolations(), []);
    });

    it('executes complete PostgreSQL end-to-end workflows across all 6 route groups', async () => {
      // 1. Admin bootstrap + role provisioning + login + logout token revocation
      const bootRes = await jsonFetch(`${baseUrl}/auth/bootstrap-admin`, {
        method: 'POST',
        body: JSON.stringify({ password: 'AdminStrongPassword!99' }),
      });
      assert.equal(bootRes.status, 201);
      const adminToken: string = bootRes.body.token;
      assert.ok(adminToken);

      // Duplicate bootstrap rejected
      const dupBoot = await jsonFetch(`${baseUrl}/auth/bootstrap-admin`, {
        method: 'POST',
        body: JSON.stringify({ password: 'AnotherPassword!99' }),
      });
      assert.equal(dupBoot.status, 403);

      // Provision officer (DEP-ROADS), dept_officer (DEP-WTR), analyst
      const offCreate = await jsonFetch(`${baseUrl}/admin/users`, {
        method: 'POST',
        token: adminToken,
        body: JSON.stringify({
          name: 'PG Officer Roads',
          email: 'pg.officer.roads@scip.gov',
          role: 'dept_officer',
          departmentId: 'DEP-ROADS',
          password: 'OfficerPass!99',
        }),
      });
      assert.equal(offCreate.status, 201);

      const deptOffCreate = await jsonFetch(`${baseUrl}/admin/users`, {
        method: 'POST',
        token: adminToken,
        body: JSON.stringify({
          name: 'PG Dept Water',
          email: 'pg.dept.water@scip.gov',
          role: 'dept_officer',
          departmentId: 'DEP-WTR',
          password: 'DeptPass!99',
        }),
      });
      assert.equal(deptOffCreate.status, 201);

      const analystCreate = await jsonFetch(`${baseUrl}/admin/users`, {
        method: 'POST',
        token: adminToken,
        body: JSON.stringify({
          name: 'PG Analyst',
          email: 'pg.analyst@scip.gov',
          role: 'analyst',
          password: 'AnalystPass!99',
        }),
      });
      assert.equal(analystCreate.status, 201);

      // Citizen registration (role escalation attempt ignored -> forced citizen)
      const citAReg = await jsonFetch(`${baseUrl}/auth/register`, {
        method: 'POST',
        body: JSON.stringify({
          name: 'Real Citizen A',
          email: 'real.citizen.a@example.com',
          password: 'CitizenPass!99',
          role: 'admin',
        }),
      });
      assert.equal(citAReg.status, 202);
      const citALogin = await jsonFetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        body: JSON.stringify({ email: 'real.citizen.a@example.com', password: 'CitizenPass!99' }),
      });
      assert.equal(citALogin.status, 200);
      assert.equal(citALogin.body.user.role, 'citizen');
      const citAToken: string = citALogin.body.token;

      const citBReg = await jsonFetch(`${baseUrl}/auth/register`, {
        method: 'POST',
        body: JSON.stringify({
          name: 'Real Citizen B',
          email: 'real.citizen.b@example.com',
          password: 'CitizenPass!99',
        }),
      });
      assert.equal(citBReg.status, 202);
      const citBLogin = await jsonFetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        body: JSON.stringify({ email: 'real.citizen.b@example.com', password: 'CitizenPass!99' }),
      });
      assert.equal(citBLogin.status, 200);
      const citBToken: string = citBLogin.body.token;

      // Logout revokes token in PostgreSQL revoked_tokens
      const citBLogout = await jsonFetch(`${baseUrl}/auth/logout`, {
        method: 'POST',
        token: citBToken,
      });
      assert.equal(citBLogout.status, 200);
      const revokedAttempt = await jsonFetch(`${baseUrl}/auth/me`, { token: citBToken });
      assert.equal(revokedAttempt.status, 401);

      // Login fresh token for Citizen B
      const citBReLogin = await jsonFetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        body: JSON.stringify({ email: 'real.citizen.b@example.com', password: 'CitizenPass!99' }),
      });
      assert.equal(citBReLogin.status, 200);
      const citBToken2: string = citBReLogin.body.token;

      const officerToken = (
        await jsonFetch(`${baseUrl}/auth/login`, {
          method: 'POST',
          body: JSON.stringify({ email: 'pg.officer.roads@scip.gov', password: 'OfficerPass!99' }),
        })
      ).body.token as string;
      const deptWaterToken = (
        await jsonFetch(`${baseUrl}/auth/login`, {
          method: 'POST',
          body: JSON.stringify({ email: 'pg.dept.water@scip.gov', password: 'DeptPass!99' }),
        })
      ).body.token as string;
      const analystToken = (
        await jsonFetch(`${baseUrl}/auth/login`, {
          method: 'POST',
          body: JSON.stringify({ email: 'pg.analyst@scip.gov', password: 'AnalystPass!99' }),
        })
      ).body.token as string;

      // 2. Re-running store seedIfEmpty must NEVER overwrite existing real user or records
      await (store as unknown as { seedIfEmpty(): Promise<void> }).seedIfEmpty();
      const preservedUser = await store.getUserByEmail('real.citizen.a@example.com');
      assert.ok(preservedUser);
      assert.equal(preservedUser.name, 'Real Citizen A');

      // 3. Upload image + AI preview + report creation + priority assessment + ownership enforcement
      const form = new FormData();
      form.append('files', new Blob([VALID_PNG_BYTES], { type: 'image/png' }), 'evidence.png');
      const uploadRes = await fetch(`${baseUrl}/uploads`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${citAToken}` },
        body: form,
      });
      assert.equal(uploadRes.status, 201);
      const uploadJson = (await uploadRes.json()) as { files: string[] };
      assert.equal(uploadJson.files.length, 1);

      const preview = await jsonFetch(`${baseUrl}/ai/preview`, {
        method: 'POST',
        token: citAToken,
        body: JSON.stringify({
          title: 'Deep arterial pothole collapsing pavement',
          description: 'Major asphalt collapse causing cars to swerve near school crossing.',
        }),
      });
      assert.equal(preview.status, 200);

      const createReport = await jsonFetch(`${baseUrl}/reports`, {
        method: 'POST',
        token: citAToken,
        body: JSON.stringify({
          title: 'Deep arterial pothole near Connaught Gate',
          description: 'Large crater pothole filled with rainwater obstructing two lanes of traffic.',
          category: 'Roads & Traffic',
          urgency: 'high',
          locationName: 'Connaught Outer Circle Gate 3',
          latitude: 28.6315,
          longitude: 77.2167,
          pinCode: '110001',
          locationSource: 'gps',
          locationAccuracyMeters: 10,
          images: uploadJson.files,
        }),
      });
      assert.equal(createReport.status, 201);
      const roadReportId: string = createReport.body.report.id;
      assert.ok(roadReportId.startsWith('REP-'));

      // Citizen B ownership isolation -> 403 on read & delete
      const citBRead = await jsonFetch(`${baseUrl}/reports/${roadReportId}`, { token: citBToken2 });
      assert.equal(citBRead.status, 403);
      const citBDelete = await jsonFetch(`${baseUrl}/reports/${roadReportId}`, {
        method: 'DELETE',
        token: citBToken2,
      });
      assert.equal(citBDelete.status, 403);

      // Citizen A can read own report & public track hides PII
      const citARead = await jsonFetch(`${baseUrl}/reports/${roadReportId}`, { token: citAToken });
      assert.equal(citARead.status, 200);
      const publicTrack = await jsonFetch(`${baseUrl}/public/track/${roadReportId}`);
      assert.equal(publicTrack.status, 200);
      assert.equal(publicTrack.body.report.citizenEmail, undefined);

      // 4. Officer jurisdiction enforcement + Priority Assessment + Officer Decisions
      // Water dept officer (DEP-WTR) gets 403 on Roads & Traffic report; Roads officer (DEP-ROADS) gets 200!
      const waterOutOfScope = await jsonFetch(`${baseUrl}/reports/${roadReportId}`, {
        token: deptWaterToken,
      });
      assert.equal(waterOutOfScope.status, 403);

      const assessPriority = await jsonFetch(`${baseUrl}/reports/${roadReportId}/priority/assess`, {
        method: 'POST',
        token: officerToken,
      });
      assert.equal(assessPriority.status, 201);
      assert.ok(assessPriority.body.id);

      const getPriority = await jsonFetch(`${baseUrl}/reports/${roadReportId}/priority`, {
        token: officerToken,
      });
      assert.equal(getPriority.status, 200);
      assert.equal(getPriority.body.reportId, roadReportId);

      // Out-of-jurisdiction officer override must fail
      const waterOverrideDenied = await jsonFetch(`${baseUrl}/officer/reports/${roadReportId}/decision/override`, {
        method: 'POST',
        token: deptWaterToken,
        body: JSON.stringify({
          priority: 'P1',
          reason: 'Out of jurisdiction override attempt.',
        }),
      });
      assert.equal(waterOverrideDenied.status, 400);

      const officerDecision = await jsonFetch(`${baseUrl}/officer/reports/${roadReportId}/decision/override`, {
        method: 'POST',
        token: officerToken,
        body: JSON.stringify({
          priority: 'P1',
          reason: 'Verified school-route arterial traffic bottleneck on PostgreSQL integration check.',
        }),
      });
      assert.equal(officerDecision.status, 201);
      assert.equal(officerDecision.body.operationalPriority, 'P1');
      const decisionHistory = await store.listOfficerDecisions(roadReportId);
      assert.equal(decisionHistory.length, 1);

      // 5. Hotspot & Recurring Issue Analytics
      const hotspots = await jsonFetch(`${baseUrl}/analytics/hotspots`, { token: analystToken });
      assert.equal(hotspots.status, 200);
      assert.ok(Array.isArray(hotspots.body.hotspots));

      const recurring = await jsonFetch(`${baseUrl}/analytics/recurring-issues`, { token: analystToken });
      assert.equal(recurring.status, 200);
      assert.ok(Array.isArray(recurring.body.issues));

      // 6. SLA config + Department Performance Intelligence (CTE + EXTRACT(EPOCH) queries on real PostgreSQL)
      const createSla = await jsonFetch(`${baseUrl}/operations/sla-configs`, {
        method: 'POST',
        token: adminToken,
        body: JSON.stringify({
          departmentId: 'DEP-ROADS',
          category: 'Roads & Traffic',
          responseTargetHours: 4,
          resolutionTargetHours: 48,
          enabled: true,
        }),
      });
      assert.equal(createSla.status, 201);
      const slaId: string = createSla.body.config.id;

      const patchSla = await jsonFetch(`${baseUrl}/operations/sla-configs/${slaId}`, {
        method: 'PATCH',
        token: adminToken,
        body: JSON.stringify({ responseTargetHours: 6 }),
      });
      assert.equal(patchSla.status, 200);
      assert.equal(patchSla.body.config.responseTargetHours, 6);

      const deptPerf = await jsonFetch(`${baseUrl}/operations/departments/performance`, {
        token: analystToken,
      });
      assert.equal(deptPerf.status, 200);
      assert.ok(Array.isArray(deptPerf.body.departments));
      assert.ok(deptPerf.body.departments.length >= 4);

      // 7. AI Conversation persistence (ai_conversations + ai_messages)
      const convCreate = await jsonFetch(`${baseUrl}/assistant/conversations`, {
        method: 'POST',
        token: officerToken,
        body: JSON.stringify({ title: 'Sector 4 & Connaught Triage' }),
      });
      assert.equal(convCreate.status, 201);
      const convId: string = convCreate.body.conversation.id;

      const msgCreate = await jsonFetch(`${baseUrl}/assistant/conversations/${convId}/messages`, {
        method: 'POST',
        token: officerToken,
        body: JSON.stringify({
          message: 'Which P1_CRITICAL incidents are currently open?',
        }),
      });
      assert.equal(msgCreate.status, 201);
      assert.ok(msgCreate.body.assistantMessage?.content);

      const convGet = await jsonFetch(`${baseUrl}/assistant/conversations/${convId}`, {
        token: officerToken,
      });
      assert.equal(convGet.status, 200);
      assert.equal(convGet.body.messages.length, 2);

      // 8. Citizen response draft -> submit -> approve -> visible officialResponse
      const draftCreate = await jsonFetch(`${baseUrl}/assistant/reports/${roadReportId}/response-drafts`, {
        method: 'POST',
        token: officerToken,
        body: JSON.stringify({ content: 'Asphalt repair crew scheduled within 12 hours.' }),
      });
      assert.equal(draftCreate.status, 201);
      const draftId: string = draftCreate.body.draft.id;

      const draftSubmit = await jsonFetch(`${baseUrl}/assistant/response-drafts/${draftId}/submit`, {
        method: 'POST',
        token: officerToken,
      });
      assert.equal(draftSubmit.status, 200);

      const draftApprove = await jsonFetch(`${baseUrl}/assistant/response-drafts/${draftId}/approve`, {
        method: 'POST',
        token: adminToken,
        body: JSON.stringify({ reviewNotes: 'Approved for citizen disclosure.' }),
      });
      assert.equal(draftApprove.status, 201);
      assert.ok(draftApprove.body.officialResponse?.id);

      const citAResponses = await jsonFetch(`${baseUrl}/assistant/reports/${roadReportId}/responses`, {
        token: citAToken,
      });
      assert.equal(citAResponses.status, 200);
      assert.equal(citAResponses.body.responses.length, 1);
      assert.equal(
        citAResponses.body.responses[0].content,
        'Asphalt repair crew scheduled within 12 hours.'
      );

      // 9. Android sync push, idempotency replay & pull tombstones
      const idempKey = 'pg-sync-idem-001';
      const pushPayload = {
        deviceId: 'android-pixel-pg-01',
        idempotencyKey: idempKey,
        reports: [
          {
            id: 'REP-ANDROID-PG-01',
            title: 'Streetlight outage from Android offline sync',
            description: 'Five streetlamps out along Sector 7 service lane since yesterday evening.',
            category: 'Power & Lighting',
            locationName: 'Sector 7 Service Lane',
            latitude: 28.6248,
            longitude: 77.218,
            urgency: 'medium',
            pinCode: '110005',
            locationSource: 'gps',
          },
        ],
        withdrawnIds: [],
      };
      const push1 = await jsonFetch(`${baseUrl}/sync/push`, {
        method: 'POST',
        token: citAToken,
        body: JSON.stringify(pushPayload),
      });
      assert.equal(push1.status, 200);
      assert.deepEqual(push1.body.acceptedIds, ['REP-ANDROID-PG-01']);
      assert.equal(push1.body.replayed, false);

      // Replay with same idempotencyKey -> returns cached response without duplicating report
      const push2 = await jsonFetch(`${baseUrl}/sync/push`, {
        method: 'POST',
        token: citAToken,
        body: JSON.stringify(pushPayload),
      });
      assert.equal(push2.status, 200);
      assert.deepEqual(push2.body.acceptedIds, ['REP-ANDROID-PG-01']);
      assert.equal(push2.body.replayed, true);

      const pull = await jsonFetch(
        `${baseUrl}/sync/pull?since=1970-01-01T00:00:00.000Z&deviceId=android-pixel-pg-01`,
        { token: citAToken }
      );
      assert.equal(pull.status, 200);
      assert.ok(pull.body.reports.some((r: { id: string }) => r.id === 'REP-ANDROID-PG-01'));

      // Withdraw synced report via sync push & confirm tombstone appears in sync pull
      const withdrawPush = await jsonFetch(`${baseUrl}/sync/push`, {
        method: 'POST',
        token: citAToken,
        body: JSON.stringify({
          deviceId: 'android-pixel-pg-01',
          reports: [],
          withdrawnIds: ['REP-ANDROID-PG-01'],
        }),
      });
      assert.equal(withdrawPush.status, 200);
      assert.deepEqual(withdrawPush.body.withdrawnAcceptedIds, ['REP-ANDROID-PG-01']);

      const pullAfterWithdraw = await jsonFetch(
        `${baseUrl}/sync/pull?since=1970-01-01T00:00:00.000Z&deviceId=android-pixel-pg-01`,
        { token: citAToken }
      );
      assert.equal(pullAfterWithdraw.status, 200);
      assert.ok(pullAfterWithdraw.body.deletedReportIds.includes('REP-ANDROID-PG-01'));

      // 10. Incident review + Field Inspection + Notifications + Audit Logs
      const incidentsList = await jsonFetch(`${baseUrl}/operations/incidents`, { token: adminToken });
      assert.equal(incidentsList.status, 200);
      assert.ok(incidentsList.body.incidents.length >= 1);
      const targetIncidentId: string = incidentsList.body.incidents[0].id;

      const incReview = await jsonFetch(`${baseUrl}/operations/incidents/${targetIncidentId}/review`, {
        method: 'PATCH',
        token: adminToken,
        body: JSON.stringify({
          status: 'confirmed',
          notes: 'Confirmed during PostgreSQL integration review.',
          assignedDepartmentId: 'DEP-ROADS',
        }),
      });
      assert.equal(incReview.status, 200);
      assert.equal(incReview.body.incident.status, 'confirmed');

      const createInsp = await jsonFetch(`${baseUrl}/operations/inspections`, {
        method: 'POST',
        token: adminToken,
        body: JSON.stringify({
          incidentId: targetIncidentId,
          verifiedStatus: 'verified_match',
          observations: 'Physical inspection confirmed hazard across carriageway.',
          recommendedAction: 'Deploy asphalt patching team and safety cones.',
          checklist: {
            physicalVerification: true,
            safetyHazardAssessed: true,
            structuralDamageChecked: true,
            utilityImpactVerified: false,
          },
        }),
      });
      assert.equal(createInsp.status, 201);
      const inspId: string = createInsp.body.inspection.id;

      const verifyInsp = await jsonFetch(`${baseUrl}/operations/inspections/${inspId}/verify`, {
        method: 'PATCH',
        token: officerToken,
        body: JSON.stringify({ remarks: 'Department verified field inspection.' }),
      });
      assert.equal(verifyInsp.status, 200);
      assert.equal(verifyInsp.body.inspection.departmentVerified, true);

      const citNotifs = await jsonFetch(`${baseUrl}/notifications`, { token: citAToken });
      assert.equal(citNotifs.status, 200);
      assert.ok(citNotifs.body.notifications.length >= 1);

      const readAllNotifs = await jsonFetch(`${baseUrl}/notifications/read-all`, {
        method: 'POST',
        token: citAToken,
      });
      assert.equal(readAllNotifs.status, 200);

      const auditLogs = await jsonFetch(`${baseUrl}/admin/audit-logs`, { token: adminToken });
      assert.equal(auditLogs.status, 200);
      assert.ok(auditLogs.body.auditLogs.length >= 5);

      // 11. Nested SAVEPOINT transaction rollback check on PostgreSQL
      const deptCountBefore = (await store.listDepartments()).length;
      await assert.rejects(async () => {
        await store.withTransaction(async () => {
          await store.upsertDepartment({
            id: 'DEP-PG-OUTER',
            code: 'PGOT',
            name: 'Outer Dept',
            description: 'Temp outer',
            headName: 'Tester',
            email: 'outer@scip.gov',
            phone: '0000',
            activeIncidentsCount: 0,
            categoriesCovered: [],
            createdAt: new Date().toISOString(),
          });
          await store.withTransaction(async () => {
            throw new Error('nested savepoint abort');
          });
        });
      }, /nested savepoint abort/);
      assert.equal((await store.listDepartments()).length, deptCountBefore);
    });
  });
});
