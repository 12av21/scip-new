import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createScipApp } from './app.js';
import { validateRuntimeConfig } from './config/env.js';
import { sanitizePgErrorMessage } from './db/postgres.js';

const envFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '.env');
if (fs.existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

async function main(): Promise<void> {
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
  const { app, db } = await createScipApp({
    dbClient: config.dbClient,
    dbPath: config.dbPath,
    seedDemoData: config.seedDemoData,
    uploadDir: config.uploadDir,
    enforceHttps: config.enforceHttps,
    strictConfig: config.nodeEnv === 'production',
    logLevel: config.logLevel,
  });

  const schemaVersion = await db.getSchemaVersion();

  const server = app.listen(config.port, config.host, () => {
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        event: 'server_started',
        service: 'scip-web-backend',
        env: config.nodeEnv,
        host: config.host,
        port: config.port,
        dbEngine: db.engine,
        databaseUrlConfigured: config.hasDatabaseUrl,
        seedDemoData: config.seedDemoData,
        schemaVersion,
        httpsEnforced: config.enforceHttps,
        corsOriginsCount: config.allowedOrigins.length,
        tokenSecretConfigured: config.hasTokenSecret,
        adminPasscodeConfigured: config.hasAdminPasscode,
      })
    );
  });

  let shuttingDown = false;
  function shutdown(signal: string): void {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(JSON.stringify({ ts: new Date().toISOString(), event: 'server_shutdown_start', signal }));

    const forceTimer = setTimeout(async () => {
      await db.close().catch(() => {});
      process.exit(1);
    }, 5000);
    forceTimer.unref();

    server.close(async () => {
      try {
        await db.close();
      } catch (err) {
        console.error(
          JSON.stringify({
            ts: new Date().toISOString(),
            level: 'error',
            event: 'db_close_error',
            message: sanitizePgErrorMessage(err),
          })
        );
      }
      clearTimeout(forceTimer);
      console.log(JSON.stringify({ ts: new Date().toISOString(), event: 'server_shutdown_complete', signal }));
      process.exit(0);
    });
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: 'error',
      event: 'server_startup_failed',
      message: sanitizePgErrorMessage(err),
    })
  );
  process.exit(1);
});
