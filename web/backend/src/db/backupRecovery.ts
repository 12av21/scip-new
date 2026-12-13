import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ScipDatabase } from './database.js';

export interface BackupFileEntry {
  relativePath: string;
  sizeBytes: number;
  sha256: string;
}

export interface BackupManifest {
  version: 1;
  createdAt: string;
  backupId: string;
  schemaVersion: number;
  databaseFile: BackupFileEntry;
  uploads: BackupFileEntry[];
  tableCounts: Record<string, number>;
  foreignKeyViolations: number;
  integrityCheck: string;
}

export interface BackupOptions {
  dbPath: string;
  uploadDir: string;
  backupRootDir: string;
  retentionDays?: number;
  backupId?: string;
}

export interface RestoreOptions {
  backupDir: string;
  targetDbPath: string;
  targetUploadDir: string;
}

export interface RestoreReport {
  backupId: string;
  restoredDbPath: string;
  restoredUploadDir: string;
  restoredUploadsCount: number;
  tableCounts: Record<string, number>;
  foreignKeyViolations: number;
  integrityCheck: string;
}

function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const buf = fs.readFileSync(filePath);
  hash.update(buf);
  return hash.digest('hex');
}

function collectSqliteStats(sqlitePath: string): {
  schemaVersion: number;
  tableCounts: Record<string, number>;
  foreignKeyViolations: number;
  integrityCheck: string;
} {
  const db = new DatabaseSync(sqlitePath, { readOnly: true });
  try {
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all() as { name: string }[];

    const tableCounts: Record<string, number> = {};
    for (const { name } of tables) {
      const row = db.prepare(`SELECT COUNT(*) AS cnt FROM "${name}"`).get() as { cnt: number };
      tableCounts[name] = row.cnt;
    }

    const fkRows = db.prepare('PRAGMA foreign_key_check').all();
    const integrityRow = db.prepare('PRAGMA integrity_check').get() as { integrity_check: string };
    let schemaVersion = 0;
    if (tableCounts.schema_migrations !== undefined) {
      const sv = db.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations').get() as { v: number };
      schemaVersion = sv.v;
    }

    return {
      schemaVersion,
      tableCounts,
      foreignKeyViolations: fkRows.length,
      integrityCheck: integrityRow.integrity_check,
    };
  } finally {
    db.close();
  }
}

function assertInsideDir(baseDir: string, candidatePath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedCandidate = path.resolve(candidatePath);
  if (resolvedCandidate !== resolvedBase && !resolvedCandidate.startsWith(resolvedBase + path.sep)) {
    throw new Error(`Path escapes target directory: ${candidatePath}`);
  }
  return resolvedCandidate;
}

/**
 * Creates a consistent online SQLite snapshot (via VACUUM INTO), copies all
 * evidence upload files, writes a SHA-256 manifest, and prunes expired backups.
 */
export function createBackupSnapshot(options: BackupOptions): {
  backupDir: string;
  manifest: BackupManifest;
  prunedBackups: string[];
} {
  const resolvedDb = path.resolve(options.dbPath);
  if (!fs.existsSync(resolvedDb)) {
    throw new Error(`Source SQLite database not found: ${resolvedDb}`);
  }
  const resolvedUploads = path.resolve(options.uploadDir);
  const resolvedRoot = path.resolve(options.backupRootDir);
  fs.mkdirSync(resolvedRoot, { recursive: true });

  const safeId =
    options.backupId?.replace(/[^a-zA-Z0-9_-]/g, '') ||
    `scip-backup-${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`;
  const backupDir = assertInsideDir(resolvedRoot, path.join(resolvedRoot, safeId));
  const backupUploadsDir = path.join(backupDir, 'uploads');
  fs.mkdirSync(backupUploadsDir, { recursive: true });

  // Use ScipDatabase.backupTo (VACUUM INTO) for WAL-safe online snapshot
  const snapshotDbPath = path.join(backupDir, 'scip_snapshot.sqlite');
  const liveDb = new ScipDatabase(resolvedDb);
  try {
    liveDb.backupTo(snapshotDbPath);
  } finally {
    liveDb.close();
  }

  const stats = collectSqliteStats(snapshotDbPath);
  const dbStat = fs.statSync(snapshotDbPath);

  const uploads: BackupFileEntry[] = [];
  if (fs.existsSync(resolvedUploads)) {
    const entries = fs.readdirSync(resolvedUploads, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const srcFile = assertInsideDir(resolvedUploads, path.join(resolvedUploads, entry.name));
      const dstFile = assertInsideDir(backupUploadsDir, path.join(backupUploadsDir, entry.name));
      fs.copyFileSync(srcFile, dstFile);
      const st = fs.statSync(dstFile);
      uploads.push({
        relativePath: entry.name,
        sizeBytes: st.size,
        sha256: sha256File(dstFile),
      });
    }
    uploads.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  }

  const manifest: BackupManifest = {
    version: 1,
    createdAt: new Date().toISOString(),
    backupId: safeId,
    schemaVersion: stats.schemaVersion,
    databaseFile: {
      relativePath: 'scip_snapshot.sqlite',
      sizeBytes: dbStat.size,
      sha256: sha256File(snapshotDbPath),
    },
    uploads,
    tableCounts: stats.tableCounts,
    foreignKeyViolations: stats.foreignKeyViolations,
    integrityCheck: stats.integrityCheck,
  };

  fs.writeFileSync(path.join(backupDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  const prunedBackups = pruneExpiredBackups(resolvedRoot, options.retentionDays ?? 14, safeId);
  return { backupDir, manifest, prunedBackups };
}

/**
 * Deletes backup directories older than retentionDays (never removes keepBackupId).
 */
export function pruneExpiredBackups(
  backupRootDir: string,
  retentionDays: number,
  keepBackupId?: string,
  nowMs: number = Date.now()
): string[] {
  const resolvedRoot = path.resolve(backupRootDir);
  if (!fs.existsSync(resolvedRoot) || retentionDays < 1) return [];

  const cutoffMs = nowMs - retentionDays * 24 * 60 * 60 * 1000;
  const pruned: string[] = [];

  for (const entry of fs.readdirSync(resolvedRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (keepBackupId && entry.name === keepBackupId) continue;
    const dirPath = assertInsideDir(resolvedRoot, path.join(resolvedRoot, entry.name));
    const manifestPath = path.join(dirPath, 'manifest.json');
    if (!fs.existsSync(manifestPath)) continue;

    let createdMs = fs.statSync(manifestPath).mtimeMs;
    try {
      const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Partial<BackupManifest>;
      if (m.createdAt) {
        const parsed = Date.parse(m.createdAt);
        if (Number.isFinite(parsed)) createdMs = parsed;
      }
    } catch {
      // Fall back to mtime
    }

    if (createdMs < cutoffMs) {
      fs.rmSync(dirPath, { recursive: true, force: true });
      pruned.push(entry.name);
    }
  }
  return pruned;
}

/**
 * Verifies every SHA-256 checksum in manifest.json before performing an atomic
 * temp-file restore of both the SQLite database and evidence uploads directory.
 */
export function restoreBackupSnapshot(options: RestoreOptions): RestoreReport {
  const resolvedBackup = path.resolve(options.backupDir);
  const manifestPath = path.join(resolvedBackup, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Backup manifest not found: ${manifestPath}`);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as BackupManifest;
  const snapshotDbPath = assertInsideDir(resolvedBackup, path.join(resolvedBackup, manifest.databaseFile.relativePath));
  if (!fs.existsSync(snapshotDbPath)) {
    throw new Error(`Backup database snapshot missing: ${snapshotDbPath}`);
  }

  const actualDbHash = sha256File(snapshotDbPath);
  if (actualDbHash !== manifest.databaseFile.sha256) {
    throw new Error('Backup database SHA-256 checksum mismatch; restore aborted.');
  }

  const backupUploadsDir = path.join(resolvedBackup, 'uploads');
  for (const file of manifest.uploads) {
    const src = assertInsideDir(backupUploadsDir, path.join(backupUploadsDir, file.relativePath));
    if (!fs.existsSync(src)) {
      throw new Error(`Backup evidence file missing: ${file.relativePath}`);
    }
    const actualHash = sha256File(src);
    if (actualHash !== file.sha256) {
      throw new Error(`Backup evidence checksum mismatch for ${file.relativePath}; restore aborted.`);
    }
  }

  // Atomic SQLite database swap (also clear stale -wal/-shm sidecars)
  const resolvedTargetDb = path.resolve(options.targetDbPath);
  fs.mkdirSync(path.dirname(resolvedTargetDb), { recursive: true });
  const tempDbPath = `${resolvedTargetDb}.restore-${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.copyFileSync(snapshotDbPath, tempDbPath);
  fs.renameSync(tempDbPath, resolvedTargetDb);
  for (const suffix of ['-wal', '-shm']) {
    const sidecar = `${resolvedTargetDb}${suffix}`;
    if (fs.existsSync(sidecar)) fs.rmSync(sidecar, { force: true });
  }

  // Restore evidence uploads atomically per file
  const resolvedTargetUploads = path.resolve(options.targetUploadDir);
  fs.mkdirSync(resolvedTargetUploads, { recursive: true });
  for (const file of manifest.uploads) {
    const src = assertInsideDir(backupUploadsDir, path.join(backupUploadsDir, file.relativePath));
    const dst = assertInsideDir(resolvedTargetUploads, path.join(resolvedTargetUploads, file.relativePath));
    const tmpDst = `${dst}.restore-${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.copyFileSync(src, tmpDst);
    fs.renameSync(tmpDst, dst);
  }

  const stats = collectSqliteStats(resolvedTargetDb);
  if (stats.integrityCheck !== 'ok') {
    throw new Error(`Restored database failed integrity_check: ${stats.integrityCheck}`);
  }
  if (stats.foreignKeyViolations !== 0) {
    throw new Error(`Restored database has ${stats.foreignKeyViolations} foreign key violation(s).`);
  }

  return {
    backupId: manifest.backupId,
    restoredDbPath: resolvedTargetDb,
    restoredUploadDir: resolvedTargetUploads,
    restoredUploadsCount: manifest.uploads.length,
    tableCounts: stats.tableCounts,
    foreignKeyViolations: stats.foreignKeyViolations,
    integrityCheck: stats.integrityCheck,
  };
}

// CLI entry point
if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const mode = args[0];
  const getArg = (flag: string, fallback: string): string => {
    const i = args.indexOf(flag);
    return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
  };

  if (mode === 'backup') {
    const result = createBackupSnapshot({
      dbPath: getArg('--db', process.env.SCIP_DB_PATH || './data/scip_shared.db'),
      uploadDir: getArg('--uploads', process.env.SCIP_UPLOAD_DIR || './data/uploads'),
      backupRootDir: getArg('--out', process.env.SCIP_BACKUP_DIR || './data/backups'),
      retentionDays: Number(getArg('--retention-days', process.env.SCIP_BACKUP_RETENTION_DAYS || '14')),
    });
    console.log(JSON.stringify(result, null, 2));
  } else if (mode === 'restore') {
    const backupDir = getArg('--from', '');
    if (!backupDir) {
      console.error('Usage: backupRecovery.ts restore --from <backupDir> [--db <path>] [--uploads <dir>]');
      process.exit(1);
    }
    const report = restoreBackupSnapshot({
      backupDir,
      targetDbPath: getArg('--db', process.env.SCIP_DB_PATH || './data/scip_shared.db'),
      targetUploadDir: getArg('--uploads', process.env.SCIP_UPLOAD_DIR || './data/uploads'),
    });
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.error('Usage: backupRecovery.ts <backup|restore> [options]');
    process.exit(1);
  }
}
