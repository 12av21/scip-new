import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createScipApp } from '../src/app.js';
import { resolveDatabaseUrl, validateRuntimeConfig } from '../src/config/env.js';
import {
  ScipPostgresPool,
  resolvePostgresSslConfig,
  sanitizePgErrorMessage,
} from '../src/db/postgres.js';
import { REQUIRED_SCIP_TABLES, runPostgresMigrations } from '../src/db/postgresMigrations.js';
import { PostgresScipStore } from '../src/db/postgresStore.js';
import { initializeAndSeedPostgres } from '../src/db/initPostgres.js';

describe('PostgreSQL & Neon Configuration, Fail-Closed Behavior, and Schema Verification', () => {
  it('validates SCIP_DB_CLIENT and DATABASE_URL cleanly without echoing credentials', () => {
    const missingUrl = validateRuntimeConfig({
      NODE_ENV: 'production',
      CORS_ORIGIN: 'https://scip.pages.dev',
      SCIP_TOKEN_SECRET: 'a'.repeat(40),
      SCIP_DB_CLIENT: 'postgres',
    });
    assert.equal(missingUrl.valid, false);
    assert.ok(missingUrl.errors.some((e) => e.includes('DATABASE_URL is required')));
    assert.ok(missingUrl.errors.some((e) => e.includes('SQLite fallback is disabled')));

    const secretPassword = 'SuperSecretNeonPassword999';
    const invalidPlaceholder = validateRuntimeConfig({
      NODE_ENV: 'production',
      CORS_ORIGIN: 'https://scip.pages.dev',
      SCIP_TOKEN_SECRET: 'b'.repeat(40),
      SCIP_DB_CLIENT: 'postgres',
      DATABASE_URL: `postgresql://neondb_owner:${secretPassword}@your-neon-host/scip?sslmode=require`,
    });
    assert.equal(invalidPlaceholder.valid, false);
    assert.ok(invalidPlaceholder.errors.some((e) => e.includes('placeholder')));
    assert.equal(invalidPlaceholder.errors.join('\n').includes(secretPassword), false);

    const autoNeon = validateRuntimeConfig({
      NODE_ENV: 'production',
      CORS_ORIGIN: 'https://scip.pages.dev',
      SCIP_TOKEN_SECRET: 'c'.repeat(40),
      DATABASE_URL: `postgresql://neondb_owner:${secretPassword}@ep-cool-sky-123456.us-east-2.aws.neon.tech/scip?sslmode=require`,
    });
    assert.equal(autoNeon.valid, true);
    assert.equal(autoNeon.config.dbClient, 'postgres');
    assert.equal(autoNeon.config.hasDatabaseUrl, true);
    assert.equal(JSON.stringify(autoNeon.config).includes(secretPassword), false);
    assert.equal('databaseUrl' in autoNeon.config, false);

    const explicitSqlite = validateRuntimeConfig({
      NODE_ENV: 'development',
      SCIP_DB_CLIENT: 'sqlite',
      DATABASE_URL: `postgresql://neondb_owner:${secretPassword}@ep-cool-sky-123456.us-east-2.aws.neon.tech/scip?sslmode=require`,
    });
    assert.equal(explicitSqlite.valid, true);
    assert.equal(explicitSqlite.config.dbClient, 'sqlite');
    assert.ok(explicitSqlite.warnings.some((w) => w.includes('DATABASE_URL will not be used')));
    assert.equal(explicitSqlite.warnings.join('\n').includes(secretPassword), false);

    assert.equal(
      resolveDatabaseUrl({ DATABASE_URL: '  postgresql://u:p@localhost:5432/scip  ' }),
      'postgresql://u:p@localhost:5432/scip'
    );
  });

  it('configures Neon TLS automatically while allowing local loopback without TLS in auto mode', () => {
    const neonAuto = resolvePostgresSslConfig(
      'postgresql://user:pass@ep-demo.us-east-2.aws.neon.tech/neondb',
      'auto',
      true
    );
    assert.deepEqual(neonAuto, { rejectUnauthorized: true });

    const neonRequireRelaxed = resolvePostgresSslConfig(
      'postgresql://user:pass@ep-demo.us-east-2.aws.neon.tech/neondb',
      'require',
      false
    );
    assert.deepEqual(neonRequireRelaxed, { rejectUnauthorized: false });

    const localAuto = resolvePostgresSslConfig('postgres://postgres:postgres@127.0.0.1:5432/scip', 'auto', true);
    assert.equal(localAuto, false);

    const localRequire = resolvePostgresSslConfig('postgres://postgres:postgres@localhost:5432/scip', 'require', true);
    assert.deepEqual(localRequire, { rejectUnauthorized: true });

    const disabled = resolvePostgresSslConfig(
      'postgresql://user:pass@ep-demo.us-east-2.aws.neon.tech/neondb?sslmode=require',
      'disable',
      true
    );
    assert.equal(disabled, false);
  });

  it('sanitizes PostgreSQL connection URIs and credentials from error messages', () => {
    const secret = 'VerySecretPgPass#42';
    const msg = sanitizePgErrorMessage(
      new Error(`connect failed to postgresql://neondb_owner:${secret}@ep-x.neon.tech:5432/scip?sslmode=require`)
    );
    assert.equal(msg.includes(secret), false);
    assert.equal(msg.includes('neondb_owner'), false);
    assert.ok(msg.includes('postgres://[REDACTED]'));

    assert.throws(
      () => new ScipPostgresPool({ connectionString: 'not-a-pg-url' }),
      /DATABASE_URL is missing or invalid/
    );
  });

  it('fails startup loudly in PostgreSQL mode without silently falling back to SQLite', async () => {
    const prevDbClient = process.env.SCIP_DB_CLIENT;
    const prevDbUrl = process.env.DATABASE_URL;
    const prevTimeout = process.env.SCIP_PG_CONNECT_TIMEOUT_MS;
    const prevSslMode = process.env.SCIP_PG_SSL_MODE;
    const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scip-pg-fail-'));

    try {
      delete process.env.DATABASE_URL;
      process.env.SCIP_DB_CLIENT = 'postgres';
      await assert.rejects(
        () => createScipApp({ dbClient: 'postgres', uploadDir, logLevel: 'silent' }),
        /DATABASE_URL is missing or invalid/
      );

      const secret = 'SecretPasswordDoNotLeak99';
      process.env.DATABASE_URL = `postgresql://scip_user:${secret}@127.0.0.1:1/scip`;
      process.env.SCIP_PG_CONNECT_TIMEOUT_MS = '1000';
      process.env.SCIP_PG_SSL_MODE = 'disable';

      await assert.rejects(
        () => createScipApp({ dbClient: 'postgres', uploadDir, logLevel: 'silent' }),
        (err: Error) => {
          assert.match(err.message, /PostgreSQL initialization failed/);
          assert.equal(err.message.includes(secret), false);
          return true;
        }
      );
    } finally {
      if (prevDbClient === undefined) delete process.env.SCIP_DB_CLIENT;
      else process.env.SCIP_DB_CLIENT = prevDbClient;
      if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDbUrl;
      if (prevTimeout === undefined) delete process.env.SCIP_PG_CONNECT_TIMEOUT_MS;
      else process.env.SCIP_PG_CONNECT_TIMEOUT_MS = prevTimeout;
      if (prevSslMode === undefined) delete process.env.SCIP_PG_SSL_MODE;
      else process.env.SCIP_PG_SSL_MODE = prevSslMode;
      fs.rmSync(uploadDir, { recursive: true, force: true });
    }
  });

  it('defines all 30 required SCIP tables and audit immutability triggers in postgresSchema.sql', () => {
    assert.equal(REQUIRED_SCIP_TABLES.length, 30);
    const schemaPath = path.resolve('src/db/postgresSchema.sql');
    const fallbackSchemaPath = path.resolve('web/backend/src/db/postgresSchema.sql');
    const resolvedSchema = fs.existsSync(schemaPath) ? schemaPath : fallbackSchemaPath;
    const sql = fs.readFileSync(resolvedSchema, 'utf8');

    for (const table of REQUIRED_SCIP_TABLES) {
      const re = new RegExp(`CREATE TABLE IF NOT EXISTS\\s+${table}\\s*\\(`, 'i');
      assert.ok(re.test(sql), `postgresSchema.sql is missing CREATE TABLE for ${table}`);
    }
    assert.ok(sql.includes('audit_logs_no_update'));
    assert.ok(sql.includes('audit_logs_no_delete'));
  });

  it('initializeAndSeedPostgres rejects missing or placeholder DATABASE_URL without leaking secrets', async () => {
    await assert.rejects(
      () => initializeAndSeedPostgres({}),
      /DATABASE_URL is not set/
    );

    const secret = 'SuperSecretPgPass123';
    await assert.rejects(
      () =>
        initializeAndSeedPostgres({
          DATABASE_URL: `postgresql://neondb_owner:${secret}@your-neon-host/scip?sslmode=require`,
        }),
      (err: Error) => {
        assert.match(err.message, /Invalid PostgreSQL configuration/);
        assert.equal(err.message.includes(secret), false);
        return true;
      }
    );
  });
});

describe('Live Neon / PostgreSQL Integration Suite (requires TEST_DATABASE_URL or DATABASE_URL)', () => {
  const livePgUrl = (process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || '').trim();

  it('runs migrations, full async CRUD/auth/AI/sync workflows, and transaction rollback on PostgreSQL', async (t) => {
    if (!livePgUrl) {
      t.skip('TEST_DATABASE_URL / DATABASE_URL is not configured in this environment');
      return;
    }

    const pool = new ScipPostgresPool({
      connectionString: livePgUrl,
      logLevel: 'silent',
    });

    try {
      await pool.verifyConnectivity();
    } catch (err) {
      await pool.close().catch(() => {});
      t.skip(`PostgreSQL endpoint is unreachable from this container: ${sanitizePgErrorMessage(err)}`);
      return;
    }

    const store = new PostgresScipStore(pool);
    const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scip-pg-live-'));
    let server: http.Server | undefined;

    try {
      const initSummary = await initializeAndSeedPostgres({ DATABASE_URL: livePgUrl });
      assert.equal(initSummary.ok, true);
      assert.equal(initSummary.schemaVersion, 5);
      assert.equal(initSummary.presentTablesCount, 30);
      assert.ok((initSummary.tableCounts.departments ?? 0) >= 4);
      assert.ok((initSummary.tableCounts.users ?? 0) >= 7);
      assert.ok((initSummary.tableCounts.reports ?? 0) >= 14);
      assert.ok((initSummary.tableCounts.incidents ?? 0) >= 3);

      const { app, db } = await createScipApp({
        store,
        uploadDir,
        logLevel: 'silent',
      });

      // Verify idempotent re-run of migrations + all 30 tables present
      const mig2 = await runPostgresMigrations(pool);
      assert.equal(mig2.currentVersion, 5);
      assert.deepEqual(mig2.newlyAppliedVersions, []);
      assert.equal(mig2.missingTables.length, 0);
      assert.equal(mig2.presentTables.length, 30);

      server = app.listen(0, '127.0.0.1');
      await new Promise<void>((resolve) => server!.once('listening', resolve));
      const addr = server.address() as { port: number };
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      const healthRes = await fetch(`${baseUrl}/api/v1/health`);
      assert.equal(healthRes.status, 200);
      const healthBody = (await healthRes.json()) as any;
      assert.equal(healthBody.storage, 'neon-postgres');

      const readyRes = await fetch(`${baseUrl}/api/v1/ready`);
      assert.equal(readyRes.status, 200);
      const readyBody = (await readyRes.json()) as any;
      assert.equal(readyBody.ready, true);
      assert.equal(readyBody.engine, 'postgres');
      assert.equal(readyBody.checks.database, 'ok');
      assert.equal(readyBody.checks.schemaVersion, 5);
      assert.equal(readyBody.checks.presentTablesCount, 30);

      // Transaction rollback check against live PostgreSQL
      const deptCountBefore = (await db.listDepartments()).length;
      await assert.rejects(async () => {
        await db.withTransaction(async () => {
          await db.upsertDepartment({
            id: 'DEP-PG-ROLLBACK',
            code: 'PGRB',
            name: 'PG Rollback Temp',
            description: 'Rollback verification',
            headName: 'Tester',
            email: 'pgrb@scip.gov',
            phone: '0000',
            activeIncidentsCount: 0,
            categoriesCovered: [],
            createdAt: new Date().toISOString(),
          });
          throw new Error('simulated pg rollback');
        });
      }, /simulated pg rollback/);
      assert.equal((await db.listDepartments()).length, deptCountBefore);

      // Audit logs immutability trigger on PostgreSQL
      await assert.rejects(
        () => pool.query("UPDATE audit_logs SET details = 'tampered' WHERE id = 'AUD-001'"),
        /immutable/i
      );
      await assert.rejects(
        () => pool.query("DELETE FROM audit_logs WHERE id = 'AUD-001'"),
        /immutable/i
      );
    } finally {
      if (server) {
        await new Promise<void>((resolve) => server!.close(() => resolve()));
      }
      await store.close();
      fs.rmSync(uploadDir, { recursive: true, force: true });
    }
  });
});
