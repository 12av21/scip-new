import { AsyncLocalStorage } from 'node:async_hooks';
import { Pool, type PoolClient, type PoolConfig, type QueryResult, type QueryResultRow } from 'pg';
import type { PgSslMode, RuntimeConfig } from '../config/env.js';

export interface PostgresPoolOptions {
  connectionString: string;
  max?: number;
  connectionTimeoutMillis?: number;
  idleTimeoutMillis?: number;
  queryTimeoutMillis?: number;
  sslMode?: PgSslMode;
  sslRejectUnauthorized?: boolean;
  logLevel?: RuntimeConfig['logLevel'];
}

interface TransactionFrame {
  client: PoolClient;
  depth: number;
}

const CREDENTIAL_URI_RE = /postgres(ql)?:\/\/[^\s'"]+/gi;

export function sanitizePgErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(CREDENTIAL_URI_RE, 'postgres://[REDACTED]');
}

function isLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '::1' || lower === '[::1]';
}

export function resolvePostgresSslConfig(
  connectionString: string,
  sslMode: PgSslMode = 'auto',
  rejectUnauthorized = true
): PoolConfig['ssl'] {
  const parsed = new URL(connectionString);
  const urlSslMode = parsed.searchParams.get('sslmode')?.trim().toLowerCase() ?? '';
  const effectiveMode = sslMode !== 'auto' ? sslMode : urlSslMode;

  if (effectiveMode === 'disable') {
    return false;
  }
  if (effectiveMode === 'require' || effectiveMode === 'verify-full') {
    return { rejectUnauthorized };
  }
  // Auto mode: enable TLS for all non-local hosts (including Neon *.neon.tech)
  if (!isLocalHostname(parsed.hostname)) {
    return { rejectUnauthorized };
  }
  return false;
}

/**
 * Strip query parameters like sslmode from URL only if needed? No — pg Pool accepts
 * connectionString directly and our explicit `ssl` PoolConfig overrides pg-connection-string's ssl parsing.
 */
export class ScipPostgresPool {
  private readonly pool: Pool;
  private readonly txContext = new AsyncLocalStorage<TransactionFrame>();
  private readonly logLevel: RuntimeConfig['logLevel'];
  private closed = false;

  constructor(options: PostgresPoolOptions) {
    if (!options.connectionString || !/^postgres(ql)?:\/\//i.test(options.connectionString.trim())) {
      throw new Error('PostgreSQL connection configuration error: DATABASE_URL is missing or invalid.');
    }

    const parsed = new URL(options.connectionString.trim());
    if (!parsed.hostname || !parsed.pathname.replace(/^\/+/, '')) {
      throw new Error('PostgreSQL connection configuration error: DATABASE_URL must specify host and database name.');
    }

    this.logLevel = options.logLevel ?? 'info';

    const ssl = resolvePostgresSslConfig(
      options.connectionString.trim(),
      options.sslMode ?? 'auto',
      options.sslRejectUnauthorized ?? true
    );

    const queryTimeout = options.queryTimeoutMillis ?? 15_000;

    this.pool = new Pool({
      connectionString: options.connectionString.trim(),
      max: options.max ?? 10,
      connectionTimeoutMillis: options.connectionTimeoutMillis ?? 10_000,
      idleTimeoutMillis: options.idleTimeoutMillis ?? 30_000,
      query_timeout: queryTimeout,
      statement_timeout: queryTimeout,
      application_name: 'scip-web-backend',
      ssl,
    });

    this.pool.on('error', (err) => {
      if (this.logLevel !== 'silent') {
        console.error(
          JSON.stringify({
            ts: new Date().toISOString(),
            level: 'error',
            event: 'postgres_pool_error',
            code: (err as NodeJS.ErrnoException)?.code ?? 'PG_POOL_ERROR',
            message: sanitizePgErrorMessage(err),
          })
        );
      }
    });
  }

  public async query<T extends QueryResultRow = Record<string, unknown>>(
    sql: string,
    params: unknown[] = []
  ): Promise<QueryResult<T>> {
    if (this.closed) {
      throw new Error('PostgreSQL pool has been closed.');
    }
    const frame = this.txContext.getStore();
    if (frame) {
      return frame.client.query<T>(sql, params);
    }
    return this.pool.query<T>(sql, params);
  }

  public async withClient<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    if (this.closed) {
      throw new Error('PostgreSQL pool has been closed.');
    }
    const frame = this.txContext.getStore();
    if (frame) {
      return fn(frame.client);
    }
    const client = await this.pool.connect();
    try {
      return await fn(client);
    } finally {
      client.release();
    }
  }

  /**
   * Executes `fn` inside a PostgreSQL transaction bound to AsyncLocalStorage so all nested
   * repository calls share the same PoolClient. Supports reentrant nesting via SAVEPOINT.
   */
  public async withTransaction<T>(fn: () => Promise<T>): Promise<T> {
    if (this.closed) {
      throw new Error('PostgreSQL pool has been closed.');
    }

    const existing = this.txContext.getStore();
    if (existing) {
      const savepoint = `scip_sp_${existing.depth}`;
      await existing.client.query(`SAVEPOINT ${savepoint}`);
      try {
        const result = await this.txContext.run(
          { client: existing.client, depth: existing.depth + 1 },
          fn
        );
        await existing.client.query(`RELEASE SAVEPOINT ${savepoint}`);
        return result;
      } catch (err) {
        try {
          await existing.client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        } catch {
          // Ignore rollback-to-savepoint failure if outer transaction already aborted.
        }
        throw err;
      }
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await this.txContext.run({ client, depth: 1 }, fn);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback failure if connection dropped mid-transaction.
      }
      throw err;
    } finally {
      client.release();
    }
  }

  public async verifyConnectivity(): Promise<{ serverVersion: string; databaseName: string }> {
    try {
      const res = await this.query<{ server_version: string; database_name: string }>(
        'SELECT version() AS server_version, current_database() AS database_name'
      );
      const row = res.rows[0];
      return {
        serverVersion: String(row?.server_version ?? 'unknown'),
        databaseName: String(row?.database_name ?? 'unknown'),
      };
    } catch (err) {
      throw new Error(`PostgreSQL connectivity check failed: ${sanitizePgErrorMessage(err)}`);
    }
  }

  public async close(): Promise<void> {
    if (!this.closed) {
      this.closed = true;
      await this.pool.end();
    }
  }
}
