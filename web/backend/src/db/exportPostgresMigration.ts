import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Safe, non-destructive SQLite -> PostgreSQL migration exporter.
 *
 * Reads a SQLite database file in read-only mode (never alters production data,
 * never executes against PostgreSQL automatically), checks foreign key integrity,
 * and emits an idempotent transactional SQL dump plus a SHA-256 verification manifest.
 */

const ORDERED_TABLES = [
  'schema_migrations',
  'departments',
  'users',
  'incidents',
  'reports',
  'ai_analyses',
  'priority_assessments',
  'officer_decisions',
  'inspections',
  'notifications',
  'audit_logs',
  'data_sources',
  'system_settings',
  'sync_checkpoints',
  'sync_idempotency',
  'deleted_records',
  'revoked_tokens',
  'id_sequences',
  'department_category_mappings',
  'report_department_attributions',
  'lifecycle_events',
  'assignment_history',
  'sla_configs',
  'department_category_mapping_history',
  'report_department_attribution_history',
  'first_human_responses',
  'ai_conversations',
  'ai_messages',
  'citizen_response_drafts',
  'official_responses',
  'verification_challenges',
] as const;

export interface ExportManifest {
  exportedAt: string;
  sourceDbPath: string;
  outputSqlPath: string;
  sqlSha256: string;
  foreignKeyViolations: number;
  tableCounts: Record<string, number>;
}

function sqlLiteral(val: unknown): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL';
  if (typeof val === 'bigint') return val.toString();
  const str = String(val).replace(/'/g, "''");
  return `'${str}'`;
}

export function exportSqliteToPostgresSql(sourceDbPath: string, outputSqlPath: string): ExportManifest {
  const resolvedSource = path.resolve(sourceDbPath);
  if (!fs.existsSync(resolvedSource)) {
    throw new Error(`Source SQLite database not found: ${resolvedSource}`);
  }

  const db = new DatabaseSync(resolvedSource, { readOnly: true });
  try {
    const fkViolations = db.prepare('PRAGMA foreign_key_check').all();
    const tableCounts: Record<string, number> = {};
    const lines: string[] = [
      '-- SCIP SQLite -> PostgreSQL Migration Export',
      `-- Exported at: ${new Date().toISOString()}`,
      `-- Source: ${path.basename(resolvedSource)}`,
      '-- Review carefully before applying with: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f <this-file>',
      'BEGIN;',
      '',
    ];

    const existingTables = new Set(
      (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name)
    );

    for (const table of ORDERED_TABLES) {
      if (!existingTables.has(table)) {
        tableCounts[table] = 0;
        continue;
      }
      const rows = db.prepare(`SELECT * FROM "${table}"`).all() as Record<string, unknown>[];
      tableCounts[table] = rows.length;
      if (rows.length === 0) continue;

      lines.push(`-- Table: ${table} (${rows.length} rows)`);
      const columns = Object.keys(rows[0]);
      const colList = columns.map((c) => `"${c}"`).join(', ');
      for (const row of rows) {
        const vals = columns.map((c) => sqlLiteral(row[c])).join(', ');
        lines.push(`INSERT INTO "${table}" (${colList}) VALUES (${vals}) ON CONFLICT DO NOTHING;`);
      }
      lines.push('');
    }

    lines.push('COMMIT;');
    const sqlContent = lines.join('\n') + '\n';

    const resolvedOut = path.resolve(outputSqlPath);
    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
    fs.writeFileSync(resolvedOut, sqlContent, 'utf8');

    const sqlSha256 = crypto.createHash('sha256').update(sqlContent, 'utf8').digest('hex');
    const manifest: ExportManifest = {
      exportedAt: new Date().toISOString(),
      sourceDbPath: resolvedSource,
      outputSqlPath: resolvedOut,
      sqlSha256,
      foreignKeyViolations: fkViolations.length,
      tableCounts,
    };
    fs.writeFileSync(`${resolvedOut}.manifest.json`, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    return manifest;
  } finally {
    db.close();
  }
}

// CLI entry point
if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const srcIdx = args.indexOf('--source');
  const outIdx = args.indexOf('--out');
  const source = srcIdx >= 0 ? args[srcIdx + 1] : process.env.SCIP_DB_PATH || './data/scip_shared.db';
  const out = outIdx >= 0 ? args[outIdx + 1] : './data/scip_postgres_export.sql';
  const manifest = exportSqliteToPostgresSql(source, out);
  console.log(JSON.stringify(manifest, null, 2));
}
