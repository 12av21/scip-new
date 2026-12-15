import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { ScipIntelligenceService } from './ai/intelligenceService.js';
import {
  assertValidRuntimeConfig,
  resolveDatabaseUrl,
  validateRuntimeConfig,
  type DbClientType,
} from './config/env.js';
import { ScipPostgresPool, sanitizePgErrorMessage } from './db/postgres.js';
import { PostgresScipStore } from './db/postgresStore.js';
import { SqliteScipStore } from './db/sqliteStore.js';
import type { ScipStore } from './db/store.js';
import { createAdminRoutes, createAndroidSyncRoutes } from './routes/adminAndSyncRoutes.js';
import { createAssistantRoutes } from './routes/assistantRoutes.js';
import { createAuthRoutes } from './routes/authRoutes.js';
import { createCitizenAndReportRoutes } from './routes/citizenAndReportRoutes.js';
import { createOperationsRoutes } from './routes/operationsRoutes.js';
import { createPublicRoutes } from './routes/publicRoutes.js';
import { createAuthMiddleware, createRateLimiter } from './security/auth.js';
import { OtpVerificationService, type OtpTransport } from './security/otpVerification.js';
import { canActorAccessMedia, ScipMediaStorage } from './storage/mediaStorage.js';
import { FilenameParamSchema, maskEmail } from './validation/schemas.js';

export interface CreateAppOptions {
  dbPath?: string;
  dbClient?: DbClientType;
  seedDemoData?: boolean;
  store?: ScipStore;
  uploadDir?: string;
  frontendDistDir?: string;
  enforceHttps?: boolean;
  strictConfig?: boolean;
  logLevel?: 'silent' | 'error' | 'info';
  otpTransport?: OtpTransport;
  otpHmacSecret?: string;
  mediaStorage?: ScipMediaStorage;
}

function isLoopbackHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  const hostname = hostHeader.split(':')[0].trim().toLowerCase();
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1';
}

/**
 * Central error middleware (Phase 5B.2):
 * - 5xx responses are always a generic 'Internal server error' in every
 *   environment; internal messages and stack traces never reach clients.
 * - Diagnostics (name/message/stack) are logged server-side only, never
 *   with request headers, bodies, credentials, tokens or PII.
 * - Sub-500 errors keep their intentional HTTP messages (e.g. CORS 403,
 *   malformed-JSON 400), preserving existing API behavior.
 */
export function createServerErrorMiddleware(logLevel?: CreateAppOptions['logLevel']) {
  return (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const errRecord = typeof err === 'object' && err !== null ? (err as { status?: number; name?: string; message?: string; stack?: string }) : {};
    const status = errRecord.status || (errRecord.message?.includes('CORS') ? 403 : 500);
    if (status >= 500 && logLevel !== 'silent') {
      console.error(
        JSON.stringify({
          ts: new Date().toISOString(),
          level: 'error',
          status,
          errorName: errRecord.name ?? 'Error',
          errorMessage: sanitizePgErrorMessage(errRecord.message ?? 'Internal server error'),
          stack: errRecord.stack ? sanitizePgErrorMessage(errRecord.stack) : undefined,
        })
      );
    }
    const message = status >= 500 ? 'Internal server error' : errRecord.message || 'Internal server error';
    res.status(status).json({ error: message });
  };
}

export async function createScipApp(options: CreateAppOptions = {}) {
  const runtimeConfig =
    options.strictConfig === true
      ? assertValidRuntimeConfig(process.env, { strict: true })
      : validateRuntimeConfig(process.env, { strict: false }).config;

  const enforceHttps = options.enforceHttps ?? runtimeConfig.enforceHttps;
  const logLevel = options.logLevel ?? runtimeConfig.logLevel;

  const selectedClient: DbClientType =
    options.store?.engine ?? options.dbClient ?? (options.dbPath ? 'sqlite' : runtimeConfig.dbClient);

  let db: ScipStore;
  if (options.store) {
    db = options.store;
    await db.init();
  } else if (selectedClient === 'postgres') {
    const databaseUrl = resolveDatabaseUrl(process.env);
    const pg = new ScipPostgresPool({
      connectionString: databaseUrl,
      max: runtimeConfig.pgPoolMax,
      connectionTimeoutMillis: runtimeConfig.pgConnectTimeoutMs,
      queryTimeoutMillis: runtimeConfig.pgQueryTimeoutMs,
      idleTimeoutMillis: runtimeConfig.pgIdleTimeoutMs,
      sslMode: runtimeConfig.pgSslMode,
      sslRejectUnauthorized: runtimeConfig.pgSslRejectUnauthorized,
      logLevel,
    });
    const pgStore = new PostgresScipStore(pg, {
      seedDemoData: options.seedDemoData ?? runtimeConfig.seedDemoData,
    });
    try {
      await pgStore.init();
    } catch (err) {
      await pg.close().catch(() => {});
      throw new Error(`PostgreSQL initialization failed: ${sanitizePgErrorMessage(err)}`);
    }
    db = pgStore;
  } else {
    db = new SqliteScipStore(options.dbPath ?? runtimeConfig.dbPath);
    await db.init();
  }

  const ai = new ScipIntelligenceService(db);
  ai.ensureFitted(await db.listReports());

  const { requireAuth, requireRole } = createAuthMiddleware(db);
  const authRateLimiter = createRateLimiter(60_000, 30);
  const otpRateLimiter = createRateLimiter(60_000, 12);
  const submitRateLimiter = createRateLimiter(60_000, 20);
  const assistantRateLimiter = createRateLimiter(60_000, 180);

  const uploadDir = path.resolve(options.uploadDir || runtimeConfig.uploadDir);
  const mediaStorage =
    options.mediaStorage ??
    new ScipMediaStorage({
      backend: options.uploadDir ? 'local' : runtimeConfig.storageBackend,
      uploadDir,
      r2Config: options.uploadDir ? null : runtimeConfig.r2Config,
    });
  const otpService = new OtpVerificationService(db, options.otpTransport, options.otpHmacSecret);

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  const allowedOrigins = runtimeConfig.allowedOrigins;

  // Structured request logging (never logs Authorization headers, cookies, or request bodies)
  if (logLevel !== 'silent') {
    app.use((req, res, next) => {
      const requestId = crypto.randomUUID().slice(0, 8);
      res.setHeader('X-Request-Id', requestId);
      const start = Date.now();
      res.on('finish', () => {
        if (logLevel === 'error' && res.statusCode < 500) return;
        const entry = {
          ts: new Date().toISOString(),
          level: res.statusCode >= 500 ? 'error' : 'info',
          requestId,
          method: req.method,
          path: req.path,
          status: res.statusCode,
          durationMs: Date.now() - start,
        };
        if (res.statusCode >= 500) {
          console.error(JSON.stringify(entry));
        } else {
          console.log(JSON.stringify(entry));
        }
      });
      next();
    });
  }

  // HTTPS enforcement for staging/production behind TLS termination proxy
  if (enforceHttps) {
    app.use((req, res, next) => {
      const forwardedProto = req.headers['x-forwarded-proto'];
      const proto = Array.isArray(forwardedProto)
        ? forwardedProto[0].split(',')[0].trim().toLowerCase()
        : (forwardedProto || '').split(',')[0].trim().toLowerCase();
      const isSecure = req.secure || proto === 'https';

      if (isSecure) {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
        next();
        return;
      }

      // Allow internal container health probes on loopback over HTTP
      if ((req.path === '/api/v1/health' || req.path === '/api/v1/ready') && isLoopbackHost(req.headers.host)) {
        next();
        return;
      }

      res.status(426).json({
        error: 'HTTPS is required in staging/production mode. Use an https:// endpoint.',
      });
    });
  }

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(), microphone=()');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self';"
    );
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  // Authenticated, scope-checked evidence retrieval (local disk or Cloudflare R2)
  app.get('/uploads/:filename', requireAuth, async (req, res, next) => {
    try {
      const parsedParam = FilenameParamSchema.safeParse(req.params);
      if (!parsedParam.success) {
        res.status(400).json({ error: 'Invalid upload filename.' });
        return;
      }
      const { filename } = parsedParam.data;
      const meta = mediaStorage.getMetadata(filename);
      const loaded = await mediaStorage.readImage(filename);
      if (!loaded) {
        res.status(404).json({ error: 'Evidence file not found.' });
        return;
      }
      const authReq = req as import('./security/auth.js').AuthenticatedRequest;
      const actor = authReq.user!;
      const allowed = await canActorAccessMedia({
        db,
        ai,
        actor,
        filename,
        uploaderId: loaded.ownerId ?? meta?.ownerId ?? null,
      });
      if (!allowed) {
        await db.insertAuditLog({
          id: `AUD-${Date.now()}-${crypto.randomInt(100, 999)}`,
          action: 'RBAC_ACCESS_DENIED',
          module: 'media',
          recordId: filename,
          userId: actor.id,
          userEmail: maskEmail(actor.email),
          userRole: actor.role,
          details: `Denied access to evidence file ${filename} outside actor scope (${actor.role})`,
          timestamp: new Date().toISOString(),
        });
        res.status(403).json({ error: 'You are not authorized to view this evidence file.' });
        return;
      }
      res.setHeader('Content-Type', loaded.contentType);
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(loaded.buffer);
    } catch (err) {
      next(err);
    }
  });

  // CORS for API routes: allow configured origins plus same-origin requests
  // (the compiled frontend is served by this same backend).
  app.use('/api/v1', (req, res, next) => {
    const origin = req.headers.origin;
    const isAllowed =
      !origin ||
      allowedOrigins.includes(origin) ||
      (() => {
        try {
          return new URL(origin).host === (req.headers.host || '').toLowerCase();
        } catch {
          return false;
        }
      })();

    if (!isAllowed) {
      res.status(403).json({ error: 'Origin not permitted by CORS policy' });
      return;
    }

    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Idempotency-Key');

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use('/api/v1/auth', authRateLimiter, createAuthRoutes(db, requireAuth, { otpService, otpRateLimiter }));
  app.use(
    '/api/v1',
    createPublicRoutes(db, ai, { uploadDir, mediaStorage, enforceHttps, nodeEnv: runtimeConfig.nodeEnv })
  );
  app.use(
    '/api/v1',
    createCitizenAndReportRoutes({ db, ai, uploadDir, mediaStorage, requireAuth, submitRateLimiter })
  );
  app.use('/api/v1/operations', requireAuth, createOperationsRoutes({ db, ai, requireRole }));
  app.use('/api/v1/assistant', requireAuth, assistantRateLimiter, createAssistantRoutes({ db, ai, requireRole }));
  app.use('/api/v1/admin', requireAuth, createAdminRoutes({ db, requireRole }));
  app.use('/api/v1/sync', createAndroidSyncRoutes({ db, ai, requireAuth }));

  // Serve compiled frontend static bundle when present
  const distDir = options.frontendDistDir ? path.resolve(options.frontendDistDir) : path.resolve('../frontend/dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get(/^(?!\/api\/|\/uploads\/).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use(createServerErrorMiddleware(logLevel));

  return { app, db, ai, config: runtimeConfig };
}
