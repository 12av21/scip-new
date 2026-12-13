import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createScipApp } from './app.js';
import { validateRuntimeConfig } from './config/env.js';
import { PostgresDatabase } from './db/postgres.js';

const envFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '.env');
if (fs.existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

const validation = validateRuntimeConfig(process.env);
if (!validation.valid) {
  console.error('SCIP Web Backend startup aborted due to invalid environment configuration:');
  for (const err of validation.errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

for (const warn of validation.warnings) {
  console.warn(`[SCIP config warning] ${warn}`);
}

const { config } = validation;

let postgresDb: PostgresDatabase | undefined;
if (config.hasDatabaseUrl) {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    console.error('DATABASE_URL is required in PostgreSQL mode');
    process.exit(1);
  }
  postgresDb = new PostgresDatabase(connectionString);
  try {
    await postgresDb.initialize();
  } catch (err) {
    console.error('SCIP Web Backend startup aborted: PostgreSQL initialization failed');
    console.error(err instanceof Error ? err.message : String(err));
    await postgresDb.close().catch(() => undefined);
    process.exit(1);
  }
}

const { app, db } = createScipApp({
  db: postgresDb,
  dbPath: config.dbPath,
  uploadDir: config.uploadDir,
  enforceHttps: config.enforceHttps,
  logLevel: config.logLevel,
});

const server = app.listen(config.port, config.host, () => {
  const payload: Record<string, unknown> = {
    ts: new Date().toISOString(),
    event: 'server_started',
    service: 'scip-web-backend',
    env: config.nodeEnv,
    host: config.host,
    port: config.port,
    httpsEnforced: config.enforceHttps,
    corsOriginsCount: config.allowedOrigins.length,
    tokenSecretConfigured: config.hasTokenSecret,
    adminPasscodeConfigured: config.hasAdminPasscode,
    demoSeedEnabled: config.demoSeedEnabled,
  };
  if (typeof (db as any)?.getSchemaVersion === 'function') {
    payload.schemaVersion = (db as any).getSchemaVersion();
  }
  console.log(JSON.stringify(payload));
});

let shuttingDown = false;
function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({ ts: new Date().toISOString(), event: 'server_shutdown_start', signal }));
  server.close(() => {
    void db.close();
    console.log(JSON.stringify({ ts: new Date().toISOString(), event: 'server_shutdown_complete', signal }));
    process.exit(0);
  });
  setTimeout(() => {
    void db.close();
    process.exit(1);
  }, 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
