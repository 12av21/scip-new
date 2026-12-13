import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDatabaseUrl, validateRuntimeConfig } from '../config/env.js';
import { ScipPostgresPool, sanitizePgErrorMessage } from './postgres.js';
import { PostgresScipStore } from './postgresStore.js';

export interface InitPostgresSummary {
  ok: boolean;
  engine: 'postgres';
  seedMode: 'clean' | 'demo';
  schemaVersion: number;
  presentTablesCount: number;
  missingTables: string[];
  tableCounts: Record<string, number>;
}

/**
 * Connects to Neon / PostgreSQL using DATABASE_URL, executes advisory-locked
 * versioned migrations (v1..v5, 30 SCIP tables), seeds initial records when
 * empty, and returns verified table counts without ever logging credentials.
 */
export async function initializeAndSeedPostgres(
  env: NodeJS.ProcessEnv = process.env,
  options: { seedDemoData?: boolean } = {}
): Promise<InitPostgresSummary> {
  const databaseUrl = resolveDatabaseUrl(env);
  if (!databaseUrl) {
    throw new Error(
      'DATABASE_URL is not set. Configure DATABASE_URL in your backend environment (Render / AI Studio Secrets / web/backend/.env) and retry.'
    );
  }

  const validation = validateRuntimeConfig(
    { ...env, SCIP_DB_CLIENT: 'postgres', DATABASE_URL: databaseUrl },
    { strict: false }
  );
  if (!validation.valid) {
    throw new Error(`Invalid PostgreSQL configuration:\n${validation.errors.map((e) => `  - ${e}`).join('\n')}`);
  }

  const { config } = validation;
  const pg = new ScipPostgresPool({
    connectionString: databaseUrl,
    max: config.pgPoolMax,
    connectionTimeoutMillis: config.pgConnectTimeoutMs,
    queryTimeoutMillis: config.pgQueryTimeoutMs,
    idleTimeoutMillis: config.pgIdleTimeoutMs,
    sslMode: config.pgSslMode,
    sslRejectUnauthorized: config.pgSslRejectUnauthorized,
    logLevel: 'error',
  });

  const seedDemoData = options.seedDemoData ?? config.seedDemoData;
  const store = new PostgresScipStore(pg, { seedDemoData });
  try {
    await store.init();
    const health = await store.ping();
    const tableCounts = await store.getTableCounts();
    const manifest = await store.getSeedManifest();
    return {
      ok: health.ok,
      engine: 'postgres',
      seedMode: manifest?.mode ?? (seedDemoData ? 'demo' : 'clean'),
      schemaVersion: health.schemaVersion,
      presentTablesCount: health.presentTablesCount,
      missingTables: health.missingTables,
      tableCounts,
    };
  } finally {
    await store.close().catch(() => {});
  }
}

async function runCli(): Promise<void> {
  const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const envFile = path.join(backendRoot, '.env');
  if (fs.existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }

  const args = process.argv.slice(2);
  const seedDemoData = args.includes('--clean') ? false : args.includes('--demo') ? true : undefined;
  const summary = await initializeAndSeedPostgres(process.env, { seedDemoData });
  console.log(JSON.stringify(summary, null, 2));
  if (!summary.ok) {
    process.exitCode = 1;
  }
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  runCli().catch((err) => {
    console.error(`PostgreSQL initialization failed: ${sanitizePgErrorMessage(err)}`);
    process.exit(1);
  });
}
