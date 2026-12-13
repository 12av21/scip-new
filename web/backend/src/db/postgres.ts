import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool, type PoolClient, type QueryResultRow } from 'pg';

export interface PostgresQueryResult<T = QueryResultRow> {
  rows: T[];
  rowCount: number | null;
}

export interface MigrationRecord {
  version: number;
  name: string;
  applied_at: string;
}

const MIGRATIONS: Array<{ version: number; name: string }> = [
  { version: 1, name: 'initial_shared_schema' },
  { version: 2, name: 'phase10_sync_idempotency_tombstones_token_revocation' },
  { version: 3, name: 'department_performance_intelligence' },
  { version: 4, name: 'department_performance_history_and_effective_dates' },
  { version: 5, name: 'ai_conversations_and_citizen_responses' },
];

export class PostgresDatabase {
  private pool: Pool;
  private schemaPath: string;

  constructor(connectionString: string, schemaPath?: string) {
    this.pool = new Pool({
      connectionString,
      max: 10,
      connectionTimeoutMillis: 10000,
    });
    this.schemaPath = schemaPath ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'postgresSchema.sql');
  }

  async initialize(): Promise<void> {
    await this.ensureSchema();
    await this.recordMigrationsIfMissing();
  }

  private async ensureSchema(): Promise<void> {
    const res = await this.query<{ exists: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'schema_migrations') AS exists`
    );
    if (!res.rows[0]?.exists) {
      const sql = fs.readFileSync(this.schemaPath, 'utf8');
      const client = await this.pool.connect();
      try {
        await client.query(sql);
      } finally {
        client.release();
      }
    }
  }

  private async recordMigrationsIfMissing(): Promise<void> {
    const res = await this.query('SELECT version FROM schema_migrations');
    const versions = new Set(res.rows.map((r) => (r as { version: number }).version));
    for (const m of MIGRATIONS) {
      if (!versions.has(m.version)) {
        await this.query('INSERT INTO schema_migrations (version, name, applied_at) VALUES ($1, $2, $3)', [
          m.version,
          m.name,
          new Date().toISOString(),
        ]);
      }
    }
  }

  async query<T = QueryResultRow>(sql: string, params?: unknown[]): Promise<PostgresQueryResult<T>> {
    const res = await this.pool.query(sql, params ?? []);
    return { rows: res.rows as T[], rowCount: res.rowCount };
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async begin(): Promise<void> {
    await this.pool.query('BEGIN');
  }

  async commit(): Promise<void> {
    await this.pool.query('COMMIT');
  }

  async rollback(): Promise<void> {
    try {
      await this.pool.query('ROLLBACK');
    } catch {
      // ignore rollback failures when the connection is already terminated
    }
  }

  async transaction<T>(fn: (db: PostgresDatabase) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const txDb = this.withClient(client);
      const result = await fn(txDb);
      await client.query('COMMIT');
      client.release();
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // ignore
      }
      client.release();
      throw err;
    }
  }

  private withClient(client: PoolClient): PostgresDatabase {
    return {
      query: (sql: string, params?: unknown[]) => client.query(sql, params ?? []),
      exec: (sql: string) => client.query(sql),
      begin: async () => client.query('BEGIN'),
      commit: async () => client.query('COMMIT'),
      rollback: async () => {
        try {
          await client.query('ROLLBACK');
        } catch {
          // ignore
        }
      },
    } as unknown as PostgresDatabase;
  }

  async getMigrationVersions(): Promise<MigrationRecord[]> {
    const res = await this.query<MigrationRecord>('SELECT version, name, applied_at FROM schema_migrations ORDER BY version');
    return res.rows;
  }

  async checkHealth(): Promise<boolean> {
    try {
      await this.query('SELECT 1 AS ok');
      return true;
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
