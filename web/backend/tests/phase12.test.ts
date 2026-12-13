import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createScipApp } from '../src/app.js';
import { validateRuntimeConfig } from '../src/config/env.js';
import { HotspotService } from '../src/ai/hotspotService.js';
import { ScipDatabase } from '../src/db/database.js';
import {
  createBackupSnapshot,
  pruneExpiredBackups,
  restoreBackupSnapshot,
} from '../src/db/backupRecovery.js';

function startServer(app: any): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function stopServer(server: http.Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
}

test('Phase 12: production environment validator fails safely without echoing secrets', () => {
  const shortSecret = 'too-short-secret-value';
  const badProd = validateRuntimeConfig({
    NODE_ENV: 'production',
    PORT: '99999',
    CORS_ORIGIN: '*,http://staging.example.gov',
    SCIP_TOKEN_SECRET: shortSecret,
    SCIP_ADMIN_PASSCODE: 'short',
    DATABASE_URL: 'mysql://bad/db',
    SCIP_BACKUP_RETENTION_DAYS: '0',
  });

  assert.equal(badProd.valid, false);
  assert.ok(badProd.errors.some((e) => e.includes('PORT')));
  assert.ok(badProd.errors.some((e) => e.includes('wildcard "*"')));
  assert.ok(badProd.errors.some((e) => e.includes('must use https://')));
  assert.ok(badProd.errors.some((e) => e.includes('SCIP_TOKEN_SECRET')));
  assert.ok(badProd.errors.some((e) => e.includes('SCIP_ADMIN_PASSCODE')));
  assert.ok(badProd.errors.some((e) => e.includes('DATABASE_URL')));
  assert.ok(badProd.errors.some((e) => e.includes('SCIP_BACKUP_RETENTION_DAYS')));

  // Secret values must NEVER appear in error output
  const combinedErrors = badProd.errors.join('\n');
  assert.equal(combinedErrors.includes(shortSecret), false);

  // Missing secret & placeholder secret rejected in production
  const missingSecret = validateRuntimeConfig({
    NODE_ENV: 'production',
    CORS_ORIGIN: 'https://staging.scip.example.gov',
  });
  assert.equal(missingSecret.valid, false);
  assert.ok(missingSecret.errors.some((e) => e.includes('SCIP_TOKEN_SECRET is required')));

  const placeholderSecret = validateRuntimeConfig({
    NODE_ENV: 'production',
    CORS_ORIGIN: 'https://staging.scip.example.gov',
    SCIP_TOKEN_SECRET: 'change-me-please-this-is-at-least-32-chars',
  });
  assert.equal(placeholderSecret.valid, false);
  assert.ok(placeholderSecret.errors.some((e) => e.includes('placeholder')));

  // Valid staging/production configuration succeeds
  const validProd = validateRuntimeConfig({
    NODE_ENV: 'production',
    PORT: '3001',
    CORS_ORIGIN: 'https://staging.scip.example.gov',
    SCIP_TOKEN_SECRET: crypto.randomBytes(32).toString('hex'),
    SCIP_ADMIN_PASSCODE: 'StrongAdmin#Staging2026!',
    SCIP_BACKUP_RETENTION_DAYS: '14',
  });
  assert.equal(validProd.valid, true);
  assert.equal(validProd.errors.length, 0);
  assert.equal(validProd.config.enforceHttps, true);
  assert.equal(validProd.config.hasTokenSecret, true);
  assert.equal(validProd.config.hasAdminPasscode, true);
  assert.equal(validProd.config.demoSeedEnabled, false);
  assert.equal(
    validateRuntimeConfig({ NODE_ENV: 'production', SCIP_DEMO_SEED: 'sometimes' }).valid,
    false
  );
});

test('Phase 7.2: demo seeding is opt-in, idempotent, and refuses unmarked databases', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scip-demo-seed-'));
  const demoDir = path.join(tmpDir, 'demo');
  fs.mkdirSync(demoDir, { recursive: true });
  const dbPath = path.join(demoDir, 'scip_demo.sqlite');

  try {
    const seeded = new ScipDatabase(dbPath, { demoSeed: true });
    const reportCount = seeded.listReports().length;
    assert.ok(reportCount > 0);
    const hotspots = new HotspotService().identifyHotspots(seeded.listReports(), {});
    assert.ok(hotspots.hotspots.length > 0);
    assert.ok(
      hotspots.hotspots.some((hotspot) =>
        hotspot.representativeReportIds.some((id) => id.startsWith('REP-DEMO-HOTSPOT-'))
      )
    );
    seeded.close();

    const repeated = new ScipDatabase(dbPath, { demoSeed: true });
    assert.equal(repeated.listReports().length, reportCount);
    repeated.close();

    const unmarkedDir = path.join(tmpDir, 'unmarked', 'demo');
    fs.mkdirSync(unmarkedDir, { recursive: true });
    const unmarkedPath = path.join(unmarkedDir, 'scip_demo.sqlite');
    const raw = new DatabaseSync(unmarkedPath);
    raw.exec('CREATE TABLE production_records (id TEXT PRIMARY KEY);');
    raw.close();

    assert.throws(
      () => new ScipDatabase(unmarkedPath, { demoSeed: true }),
      /not marked as demo/
    );

    const noSeedPath = path.join(tmpDir, 'no-seed.sqlite');
    const noSeed = new ScipDatabase(noSeedPath, { seedSampleData: false });
    assert.equal(noSeed.listReports().length, 0);
    noSeed.close();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 12: HTTPS enforcement rejects plain HTTP API traffic and sets HSTS on HTTPS', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scip-p12-https-'));
  const uploadDir = path.join(tmpDir, 'uploads');
  const { app, db } = createScipApp({
    dbPath: ':memory:',
    uploadDir,
    enforceHttps: true,
    logLevel: 'silent',
  });
  const { server, baseUrl } = await startServer(app);

  try {
    // Loopback health & readiness probes remain accessible over HTTP for container orchestrators
    const healthRes = await fetch(`${baseUrl}/api/v1/health`);
    assert.equal(healthRes.status, 200);
    const healthBody = (await healthRes.json()) as any;
    assert.equal(healthBody.httpsEnforced, true);
    assert.equal(typeof healthBody.uptimeSec, 'number');

    const readyRes = await fetch(`${baseUrl}/api/v1/ready`);
    assert.equal(readyRes.status, 200);
    const readyBody = (await readyRes.json()) as any;
    assert.equal(readyBody.ready, true);
    assert.equal(readyBody.checks.database, 'ok');
    assert.equal(readyBody.checks.uploadStorage, 'ok');

    // Non-health API endpoint over plain HTTP returns 426 Upgrade Required
    const plainApi = await fetch(`${baseUrl}/api/v1/public/overview`);
    assert.equal(plainApi.status, 426);

    // Same endpoint with X-Forwarded-Proto: https succeeds and sets HSTS
    const secureApi = await fetch(`${baseUrl}/api/v1/public/overview`, {
      headers: { 'X-Forwarded-Proto': 'https' },
    });
    assert.equal(secureApi.status, 200);
    assert.match(secureApi.headers.get('strict-transport-security') || '', /max-age=31536000/);
    assert.equal(secureApi.headers.get('x-powered-by'), null);
  } finally {
    await stopServer(server);
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 12: online DB + evidence backup, tampered checksum detection, retention pruning, and interrupted-write recovery', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scip-p12-backup-'));
  const dbPath = path.join(tmpDir, 'live', 'scip.sqlite');
  const uploadDir = path.join(tmpDir, 'live', 'uploads');
  const backupRoot = path.join(tmpDir, 'backups');
  const restoredDbPath = path.join(tmpDir, 'restored', 'scip.sqlite');
  const restoredUploadDir = path.join(tmpDir, 'restored', 'uploads');

  const { app, db } = createScipApp({
    dbPath,
    uploadDir,
    enforceHttps: false,
    logLevel: 'silent',
  });
  const { server, baseUrl } = await startServer(app);

  try {
    // 1. Register citizen, upload genuine PNG evidence, and create a report
    const reg = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Backup Citizen',
        email: 'backup.citizen@example.org',
        password: 'BackupPassword#2026',
      }),
    });
    assert.equal(reg.status, 201);
    const { token } = (await reg.json()) as any;

    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    const form = new FormData();
    form.append('files', new Blob([pngBytes], { type: 'image/png' }), 'evidence.png');
    const upRes = await fetch(`${baseUrl}/api/v1/uploads`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    assert.equal(upRes.status, 201);
    const { files } = (await upRes.json()) as { files: string[] };
    assert.equal(files.length, 1);
    const uploadedFilename = path.basename(files[0]);

    const repRes = await fetch(`${baseUrl}/api/v1/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        title: 'Water main leakage near backup check',
        description: 'Continuous burst pipe near Sector 9 community park flooding lane.',
        category: 'Water & Drainage',
        locationName: 'Sector 9, New Delhi',
        latitude: 28.6139,
        longitude: 77.209,
        urgency: 'high',
        pinCode: '110001',
        images: files,
      }),
    });
    assert.equal(repRes.status, 201);

    // 2. Simulate an interrupted write transaction (rollback must leave DB clean)
    const deptCountBefore = db.listDepartments().length;
    assert.throws(() => {
      db.withTransaction(() => {
        db.upsertDepartment({
          id: 'DEPT-ROLLBACK-TEST',
          code: 'RBT',
          name: 'Should Rollback',
          description: 'Interrupted transaction test',
          headName: 'Tester',
          email: 'rb@scip.gov',
          phone: '0000000000',
          activeIncidentsCount: 0,
          categoriesCovered: ['Other'],
          createdAt: new Date().toISOString(),
        });
        throw new Error('Simulated disk/power interruption mid-transaction');
      });
    }, /Simulated disk\/power interruption/);
    assert.equal(db.listDepartments().length, deptCountBefore);

    // 3. Seed an expired backup folder (30 days old) to test retention pruning
    const oldBackupDir = path.join(backupRoot, 'scip-backup-expired-test');
    fs.mkdirSync(oldBackupDir, { recursive: true });
    const oldDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    fs.writeFileSync(
      path.join(oldBackupDir, 'manifest.json'),
      JSON.stringify({ version: 1, createdAt: oldDate, backupId: 'scip-backup-expired-test' }),
      'utf8'
    );

    // 4. Take online backup snapshot with 14-day retention
    const { backupDir, manifest, prunedBackups } = createBackupSnapshot({
      dbPath,
      uploadDir,
      backupRootDir: backupRoot,
      retentionDays: 14,
      backupId: 'scip-backup-verify-1',
    });

    assert.equal(manifest.integrityCheck, 'ok');
    assert.equal(manifest.foreignKeyViolations, 0);
    assert.equal(manifest.schemaVersion, 5);
    assert.equal(manifest.uploads.length, 1);
    assert.equal(manifest.uploads[0].relativePath, uploadedFilename);
    assert.deepEqual(prunedBackups, ['scip-backup-expired-test']);
    assert.equal(fs.existsSync(oldBackupDir), false);

    // 5. Restore into clean isolated target directory & verify byte-for-byte evidence + table counts
    const restoreReport = restoreBackupSnapshot({
      backupDir,
      targetDbPath: restoredDbPath,
      targetUploadDir: restoredUploadDir,
    });
    assert.equal(restoreReport.integrityCheck, 'ok');
    assert.equal(restoreReport.foreignKeyViolations, 0);
    assert.equal(restoreReport.restoredUploadsCount, 1);
    assert.deepEqual(restoreReport.tableCounts, manifest.tableCounts);

    const restoredPng = fs.readFileSync(path.join(restoredUploadDir, uploadedFilename));
    assert.equal(Buffer.compare(restoredPng, pngBytes), 0);

    // 6. Tamper with a copy of the backup evidence file -> restore must abort on checksum mismatch
    const tamperedDir = path.join(tmpDir, 'tampered-backup');
    fs.cpSync(backupDir, tamperedDir, { recursive: true });
    fs.appendFileSync(path.join(tamperedDir, 'uploads', uploadedFilename), Buffer.from('corrupt'));
    assert.throws(() => {
      restoreBackupSnapshot({
        backupDir: tamperedDir,
        targetDbPath: path.join(tmpDir, 'should-not-exist', 'scip.sqlite'),
        targetUploadDir: path.join(tmpDir, 'should-not-exist', 'uploads'),
      });
    }, /checksum mismatch/i);

    // Verify helper preserves keepBackupId even if expired
    const kept = pruneExpiredBackups(backupRoot, 1, 'scip-backup-verify-1', Date.now() + 10 * 86400_000);
    assert.deepEqual(kept, []);
  } finally {
    await stopServer(server);
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
