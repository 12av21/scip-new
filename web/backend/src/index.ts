import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createScipApp } from './app.js';
import { validateRuntimeConfig } from './config/env.js';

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
const { app, db } = createScipApp({
  dbPath: config.dbPath,
  uploadDir: config.uploadDir,
  enforceHttps: config.enforceHttps,
  logLevel: config.logLevel,
});

const server = app.listen(config.port, config.host, () => {
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      event: 'server_started',
      service: 'scip-web-backend',
      env: config.nodeEnv,
      host: config.host,
      port: config.port,
      schemaVersion: db.getSchemaVersion(),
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
  server.close(() => {
    db.close();
    console.log(JSON.stringify({ ts: new Date().toISOString(), event: 'server_shutdown_complete', signal }));
    process.exit(0);
  });
  setTimeout(() => {
    db.close();
    process.exit(1);
  }, 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
