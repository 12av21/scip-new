import path from 'node:path';

export type DbClientType = 'sqlite' | 'postgres';
export type PgSslMode = 'auto' | 'require' | 'verify-full' | 'disable';

export interface RuntimeConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  host: string;
  dbClient: DbClientType;
  dbPath: string;
  uploadDir: string;
  backupDir: string;
  backupRetentionDays: number;
  allowedOrigins: string[];
  enforceHttps: boolean;
  logLevel: 'silent' | 'error' | 'info';
  hasTokenSecret: boolean;
  hasAdminPasscode: boolean;
  hasDatabaseUrl: boolean;
  seedDemoData: boolean;
  pgPoolMax: number;
  pgConnectTimeoutMs: number;
  pgQueryTimeoutMs: number;
  pgIdleTimeoutMs: number;
  pgSslMode: PgSslMode;
  pgSslRejectUnauthorized: boolean;
  hasGeminiApiKey: boolean;
  llmProvider: string;
  llmModel: string;
  llmTimeoutMs: number;
  llmMaxOutputTokens: number;
  llmMaxConcurrent: number;
  storageBackend: 'local' | 'r2';
  r2Config: {
    endpoint: string;
    bucket: string;
    accessKeyId: string;
    secretAccessKey: string;
  } | null;
  hasOtpHmacSecret: boolean;
  hasEmailOtpProvider: boolean;
  hasSmsOtpProvider: boolean;
}

export interface ConfigValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  config: RuntimeConfig;
}

const KNOWN_PLACEHOLDER_PATTERNS = [
  /^change[-_]?me/i,
  /^replace[-_]?me/i,
  /^your[-_]?secret/i,
  /^example/i,
  /^secret$/i,
  /^password$/i,
  /^todo$/i,
  /^123456/,
];

function isLoopbackOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    return (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '::1' ||
      parsed.hostname === '10.0.2.2'
    );
  } catch {
    return false;
  }
}

function parseNodeEnv(raw?: string): 'development' | 'test' | 'production' {
  const normalized = (raw || 'development').trim().toLowerCase();
  if (normalized === 'production' || normalized === 'staging') return 'production';
  if (normalized === 'test') return 'test';
  return 'development';
}

function parseBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === '') return fallback;
  const v = raw.trim().toLowerCase();
  if (v === 'true' || v === '1' || v === 'yes') return true;
  if (v === 'false' || v === '0' || v === 'no') return false;
  return fallback;
}

function validateDatabaseUrlFormat(rawUrl: string): string | null {
  if (!/^postgres(ql)?:\/\//i.test(rawUrl)) {
    return 'DATABASE_URL must start with postgres:// or postgresql:// when set.';
  }
  try {
    const parsed = new URL(rawUrl);
    if (!parsed.hostname) {
      return 'DATABASE_URL must include a valid PostgreSQL hostname.';
    }
    const dbName = parsed.pathname.replace(/^\/+/, '');
    if (!dbName) {
      return 'DATABASE_URL must include a database name in the path (e.g. /scip).';
    }
    if (
      parsed.hostname.toLowerCase() === 'example.com' ||
      parsed.hostname.toLowerCase() === 'your-neon-host'
    ) {
      return 'DATABASE_URL appears to use a placeholder hostname.';
    }
    return null;
  } catch {
    return 'DATABASE_URL is not a valid PostgreSQL connection URI.';
  }
}

/**
 * Returns the backend DATABASE_URL if configured. Never expose to frontend code or logs.
 */
export function resolveDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  return env.DATABASE_URL?.trim() || '';
}

/**
 * Validates backend runtime environment variables without ever printing or returning secret values.
 * In production/staging mode (or when strict=true), missing or weak secrets fail closed.
 */
export function validateRuntimeConfig(
  env: NodeJS.ProcessEnv = process.env,
  options: { strict?: boolean } = {}
): ConfigValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const nodeEnv = parseNodeEnv(env.NODE_ENV);
  const strict = options.strict ?? (nodeEnv === 'production' || parseBoolean(env.SCIP_STRICT_CONFIG, false));

  const rawPort = env.PORT?.trim();
  const port = rawPort ? Number(rawPort) : 3001;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    errors.push('PORT must be an integer between 1 and 65535.');
  }

  const host = (env.HOST || '0.0.0.0').trim() || '0.0.0.0';
  const dbPath = (env.SCIP_DB_PATH || './data/scip_shared.db').trim();
  const uploadDir = path.resolve((env.SCIP_UPLOAD_DIR || './data/uploads').trim());
  const backupDir = path.resolve((env.SCIP_BACKUP_DIR || './data/backups').trim());

  const rawRetention = env.SCIP_BACKUP_RETENTION_DAYS?.trim();
  const backupRetentionDays = rawRetention ? Number(rawRetention) : 14;
  if (!Number.isInteger(backupRetentionDays) || backupRetentionDays < 1 || backupRetentionDays > 3650) {
    errors.push('SCIP_BACKUP_RETENTION_DAYS must be an integer between 1 and 3650.');
  }

  const enforceHttps = parseBoolean(env.SCIP_ENFORCE_HTTPS, nodeEnv === 'production');

  const rawLogLevel = (env.SCIP_LOG_LEVEL || (nodeEnv === 'test' ? 'silent' : 'info')).trim().toLowerCase();
  const logLevel: 'silent' | 'error' | 'info' =
    rawLogLevel === 'silent' || rawLogLevel === 'error' ? rawLogLevel : 'info';

  const rawCors = env.CORS_ORIGIN?.trim();
  const allowedOrigins = (rawCors || 'http://localhost:5173,http://127.0.0.1:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  if (allowedOrigins.includes('*')) {
    errors.push('CORS_ORIGIN must not contain wildcard "*" for authenticated endpoints.');
  }

  for (const origin of allowedOrigins) {
    if (origin === '*') continue;
    try {
      const parsed = new URL(origin);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        errors.push(`CORS_ORIGIN entry "${origin}" must use http:// or https://.`);
      } else if (strict && enforceHttps && parsed.protocol === 'http:' && !isLoopbackOrigin(origin)) {
        errors.push(`CORS_ORIGIN entry "${origin}" must use https:// when SCIP_ENFORCE_HTTPS is enabled.`);
      }
    } catch {
      errors.push(`CORS_ORIGIN entry "${origin}" is not a valid URL origin.`);
    }
  }

  if (strict && !rawCors) {
    errors.push('CORS_ORIGIN must be explicitly configured in staging/production mode.');
  }

  // Secret validation (never include raw values in errors or warnings)
  const tokenSecret = env.SCIP_TOKEN_SECRET?.trim() || '';
  const hasTokenSecret = tokenSecret.length > 0;
  if (strict) {
    if (!hasTokenSecret) {
      errors.push('SCIP_TOKEN_SECRET is required in staging/production mode (minimum 32 characters).');
    } else if (tokenSecret.length < 32) {
      errors.push('SCIP_TOKEN_SECRET must be at least 32 characters long in staging/production mode.');
    } else if (KNOWN_PLACEHOLDER_PATTERNS.some((re) => re.test(tokenSecret))) {
      errors.push('SCIP_TOKEN_SECRET appears to be a placeholder value; generate a random CSPRNG secret.');
    }
  } else if (!hasTokenSecret) {
    warnings.push('SCIP_TOKEN_SECRET is unset; using an ephemeral per-process CSPRNG signing key.');
  }

  const adminPasscode = env.SCIP_ADMIN_PASSCODE?.trim() || '';
  const hasAdminPasscode = adminPasscode.length > 0;
  if (hasAdminPasscode && strict) {
    if (adminPasscode.length < 12) {
      errors.push('SCIP_ADMIN_PASSCODE must be at least 12 characters long in staging/production mode.');
    } else if (KNOWN_PLACEHOLDER_PATTERNS.some((re) => re.test(adminPasscode))) {
      errors.push('SCIP_ADMIN_PASSCODE appears to be a placeholder value.');
    }
  } else if (!hasAdminPasscode && strict) {
    warnings.push(
      'SCIP_ADMIN_PASSCODE is unset; ensure the first-run /api/v1/auth/bootstrap-admin claim is completed immediately after boot.'
    );
  }

  const parseBoundedInt = (name: string, fallback: number, min: number, max: number): number => {
    const raw = env[name]?.trim();
    if (!raw) return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < min || n > max) {
      errors.push(`${name} must be a number between ${min} and ${max}.`);
      return fallback;
    }
    return Math.trunc(n);
  };

  // Database engine & PostgreSQL configuration (credentials never included in logs or errors)
  const databaseUrl = resolveDatabaseUrl(env);
  const hasDatabaseUrl = databaseUrl.length > 0;
  const rawDbClient = env.SCIP_DB_CLIENT?.trim().toLowerCase() || '';
  if (rawDbClient) {
    if (/^postgres(ql)?:\/\//i.test(rawDbClient) || rawDbClient.includes('://')) {
      errors.push(
        'SCIP_DB_CLIENT selects the database engine ("sqlite" or "postgres") and must not be a connection string; put the connection URI in DATABASE_URL.'
      );
    } else if (rawDbClient !== 'sqlite' && rawDbClient !== 'postgres') {
      errors.push('SCIP_DB_CLIENT must be "sqlite" or "postgres" when set.');
    }
  }

  const dbClient: DbClientType =
    rawDbClient === 'sqlite'
      ? 'sqlite'
      : rawDbClient === 'postgres' || hasDatabaseUrl
        ? 'postgres'
        : 'sqlite';

  const seedDemoData = parseBoolean(env.SCIP_SEED_DEMO_DATA, nodeEnv !== 'production');

  if (dbClient === 'postgres') {
    if (!hasDatabaseUrl) {
      errors.push('DATABASE_URL is required when SCIP_DB_CLIENT=postgres. SQLite fallback is disabled.');
    } else {
      const dbUrlError = validateDatabaseUrlFormat(databaseUrl);
      if (dbUrlError) {
        errors.push(dbUrlError);
      }
    }
  } else if (hasDatabaseUrl) {
    const dbUrlError = validateDatabaseUrlFormat(databaseUrl);
    if (dbUrlError) {
      errors.push(dbUrlError);
    } else {
      warnings.push('SCIP_DB_CLIENT=sqlite is selected; configured DATABASE_URL will not be used.');
    }
  } else if (strict) {
    warnings.push('DATABASE_URL is unset; running in local SQLite mode. Set DATABASE_URL for Neon PostgreSQL.');
  }

  const pgPoolMax = parseBoundedInt('SCIP_PG_POOL_MAX', 10, 1, 100);
  const pgConnectTimeoutMs = parseBoundedInt('SCIP_PG_CONNECT_TIMEOUT_MS', 10_000, 1_000, 60_000);
  const pgQueryTimeoutMs = parseBoundedInt('SCIP_PG_QUERY_TIMEOUT_MS', 15_000, 1_000, 120_000);
  const pgIdleTimeoutMs = parseBoundedInt('SCIP_PG_IDLE_TIMEOUT_MS', 30_000, 1_000, 300_000);

  const rawSslMode = (env.SCIP_PG_SSL_MODE || 'auto').trim().toLowerCase();
  const pgSslMode: PgSslMode =
    rawSslMode === 'require' || rawSslMode === 'verify-full' || rawSslMode === 'disable' || rawSslMode === 'auto'
      ? rawSslMode
      : 'auto';
  if (rawSslMode && !['auto', 'require', 'verify-full', 'disable'].includes(rawSslMode)) {
    errors.push('SCIP_PG_SSL_MODE must be one of "auto", "require", "verify-full", or "disable".');
  }
  const pgSslRejectUnauthorized = parseBoolean(env.SCIP_PG_SSL_REJECT_UNAUTHORIZED, true);

  const hasGeminiApiKey = Boolean(env.GEMINI_API_KEY?.trim());

  const llmProvider = (env.SCIP_LLM_PROVIDER || 'none').trim().toLowerCase();
  if (!['gemini', 'ollama', 'none', ''].includes(llmProvider)) {
    errors.push('SCIP_LLM_PROVIDER must be "gemini", "ollama", or "none" when set.');
  }
  if (llmProvider === 'ollama' && nodeEnv === 'production') {
    errors.push('SCIP_LLM_PROVIDER=ollama is only allowed outside production.');
  }
  const defaultLlmModel = llmProvider === 'ollama' ? 'qwen3:4b' : 'gemini-3.5-flash-lite';
  const llmModel = (env.SCIP_LLM_MODEL || defaultLlmModel).trim() || defaultLlmModel;
  const llmTimeoutMs = parseBoundedInt('SCIP_LLM_TIMEOUT_MS', 10_000, 1_000, 30_000);
  const llmMaxOutputTokens = parseBoundedInt('SCIP_LLM_MAX_OUTPUT_TOKENS', 400, 64, 1024);
  const llmMaxConcurrent = parseBoundedInt('SCIP_LLM_MAX_CONCURRENT', 4, 1, 16);
  if (llmProvider === 'gemini' && !hasGeminiApiKey) {
    warnings.push('SCIP_LLM_PROVIDER=gemini but GEMINI_API_KEY is unset; deterministic fallback will be used.');
  }

  const rawStorageBackend = (env.SCIP_STORAGE_BACKEND || 'local').trim().toLowerCase();
  if (rawStorageBackend && rawStorageBackend !== 'local' && rawStorageBackend !== 'r2') {
    errors.push('SCIP_STORAGE_BACKEND must be "local" or "r2" when set.');
  }
  const storageBackend: 'local' | 'r2' = rawStorageBackend === 'r2' ? 'r2' : 'local';
  const r2AccountId = env.SCIP_R2_ACCOUNT_ID?.trim() || '';
  const r2Endpoint =
    env.SCIP_R2_ENDPOINT?.trim() ||
    (r2AccountId ? `https://${r2AccountId}.r2.cloudflarestorage.com` : '');
  const r2Bucket = env.SCIP_R2_BUCKET?.trim() || '';
  const r2AccessKeyId = env.SCIP_R2_ACCESS_KEY_ID?.trim() || '';
  const r2SecretAccessKey = env.SCIP_R2_SECRET_ACCESS_KEY?.trim() || '';
  let r2Config: RuntimeConfig['r2Config'] = null;
  if (storageBackend === 'r2') {
    if (!r2Endpoint || !r2Bucket || !r2AccessKeyId || !r2SecretAccessKey) {
      errors.push(
        'SCIP_STORAGE_BACKEND=r2 requires SCIP_R2_BUCKET, SCIP_R2_ACCESS_KEY_ID, SCIP_R2_SECRET_ACCESS_KEY, and SCIP_R2_ENDPOINT (or SCIP_R2_ACCOUNT_ID).'
      );
    } else {
      r2Config = {
        endpoint: r2Endpoint,
        bucket: r2Bucket,
        accessKeyId: r2AccessKeyId,
        secretAccessKey: r2SecretAccessKey,
      };
    }
  } else if (strict) {
    warnings.push('SCIP_STORAGE_BACKEND is "local"; configure SCIP_STORAGE_BACKEND=r2 for Cloudflare R2 object storage in production.');
  }

  const rawOtpEmailConfigured = Boolean(
    env.SCIP_OTP_EMAIL_HOST?.trim() &&
      env.SCIP_OTP_EMAIL_FROM?.trim() &&
      env.SCIP_OTP_EMAIL_USER?.trim() &&
      env.SCIP_OTP_EMAIL_PASS?.trim()
  );
  const otpEmailPort = Number(env.SCIP_OTP_EMAIL_PORT?.trim() || '465');
  const hasOtpHmacSecret = Buffer.byteLength(env.SCIP_OTP_HMAC_SECRET?.trim() || '', 'utf8') >= 32;
  const hasEmailOtpProvider =
    hasOtpHmacSecret &&
    rawOtpEmailConfigured &&
    Number.isInteger(otpEmailPort) &&
    otpEmailPort > 0 &&
    otpEmailPort <= 65535;
  const smsMode = env.SCIP_OTP_SMS_PROVIDER?.trim().toLowerCase() || '';
  let hasHttpsSmsWebhook = false;
  try {
    const webhook = new URL(env.SCIP_OTP_SMS_WEBHOOK_URL?.trim() || '');
    hasHttpsSmsWebhook = webhook.protocol === 'https:' && !webhook.username && !webhook.password;
  } catch {
    hasHttpsSmsWebhook = false;
  }
  const rawSmsOtpConfigured =
    (smsMode === 'twilio' &&
      Boolean(
        env.SCIP_OTP_SMS_ACCOUNT_SID?.trim() &&
          env.SCIP_OTP_SMS_AUTH_TOKEN?.trim() &&
          env.SCIP_OTP_SMS_FROM?.trim()
      )) ||
    (smsMode === 'webhook' &&
        Boolean(hasHttpsSmsWebhook && env.SCIP_OTP_SMS_AUTH_TOKEN?.trim()));
  const hasSmsOtpProvider = hasOtpHmacSecret && rawSmsOtpConfigured;

  if (strict && (rawOtpEmailConfigured || rawSmsOtpConfigured) && !hasOtpHmacSecret) {
    warnings.push('OTP delivery providers are configured, but SCIP_OTP_HMAC_SECRET must contain at least 32 bytes before OTP can be enabled.');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    config: {
      nodeEnv,
      port,
      host,
      dbClient,
      dbPath,
      uploadDir,
      backupDir,
      backupRetentionDays,
      allowedOrigins,
      enforceHttps,
      logLevel,
      hasTokenSecret,
      hasAdminPasscode,
      hasDatabaseUrl,
      seedDemoData,
      pgPoolMax,
      pgConnectTimeoutMs,
      pgQueryTimeoutMs,
      pgIdleTimeoutMs,
      pgSslMode,
      pgSslRejectUnauthorized,
      hasGeminiApiKey,
      llmProvider,
      llmModel,
      llmTimeoutMs,
      llmMaxOutputTokens,
      llmMaxConcurrent,
      storageBackend,
      r2Config,
      hasOtpHmacSecret,
      hasEmailOtpProvider,
      hasSmsOtpProvider,
    },
  };
}

export function assertValidRuntimeConfig(
  env: NodeJS.ProcessEnv = process.env,
  options: { strict?: boolean } = {}
): RuntimeConfig {
  const result = validateRuntimeConfig(env, options);
  if (!result.valid) {
    const message = [
      'SCIP Backend startup aborted due to invalid runtime configuration:',
      ...result.errors.map((e) => `  - ${e}`),
    ].join('\n');
    throw new Error(message);
  }
  return result.config;
}
