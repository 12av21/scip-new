import path from 'node:path';

export interface RuntimeConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  host: string;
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
  hasGeminiApiKey: boolean;
  demoSeedEnabled: boolean;
  llmProvider: string;
  llmModel: string;
  llmTimeoutMs: number;
  llmMaxOutputTokens: number;
  llmMaxConcurrent: number;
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

  const rawDemoSeed = env.SCIP_DEMO_SEED?.trim().toLowerCase();
  if (rawDemoSeed && !['true', 'false', '1', '0', 'yes', 'no'].includes(rawDemoSeed)) {
    errors.push('SCIP_DEMO_SEED must be a boolean value.');
  }
  const demoSeedEnabled = parseBoolean(rawDemoSeed, false);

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

  const databaseUrl = env.DATABASE_URL?.trim() || env.SCIP_DB_CLIENT?.trim() || '';
  const hasDatabaseUrl = databaseUrl.length > 0;
  if (hasDatabaseUrl && !/^postgres(ql)?:\/\//i.test(databaseUrl)) {
    errors.push('DATABASE_URL must start with postgres:// or postgresql:// when set.');
  }

  const hasGeminiApiKey = Boolean(env.GEMINI_API_KEY?.trim());

  const llmProvider = (env.SCIP_LLM_PROVIDER || (hasGeminiApiKey ? 'gemini' : 'none')).trim().toLowerCase();
  if (!['gemini', 'none', ''].includes(llmProvider)) {
    errors.push('SCIP_LLM_PROVIDER must be "gemini" or "none" when set.');
  }
  const llmModel = (env.SCIP_LLM_MODEL || 'gemini-1.5-flash').trim() || 'gemini-1.5-flash';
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
  const llmTimeoutMs = parseBoundedInt('SCIP_LLM_TIMEOUT_MS', 10_000, 1_000, 30_000);
  const llmMaxOutputTokens = parseBoundedInt('SCIP_LLM_MAX_OUTPUT_TOKENS', 400, 64, 1024);
  const llmMaxConcurrent = parseBoundedInt('SCIP_LLM_MAX_CONCURRENT', 4, 1, 16);
  if (llmProvider === 'gemini' && !hasGeminiApiKey) {
    warnings.push('SCIP_LLM_PROVIDER=gemini but GEMINI_API_KEY is unset; deterministic fallback will be used.');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    config: {
      nodeEnv,
      port,
      host,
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
      hasGeminiApiKey,
      demoSeedEnabled,
      llmProvider,
      llmModel,
      llmTimeoutMs,
      llmMaxOutputTokens,
      llmMaxConcurrent,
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
