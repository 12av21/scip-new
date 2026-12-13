import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const dbPath = path.join(process.env.TEMP || 'C:\\Users\\HP\\AppData\\Local\\Temp', 'kilo', 'scip-migration-audit', 'v2-to-v4-upgrade-test.db');
if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);

const rawDb = new DatabaseSync(dbPath);
rawDb.exec('PRAGMA foreign_keys = ON');

// v1 schema - incidents table only
rawDb.exec(`
CREATE TABLE IF NOT EXISTS incidents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category_name TEXT NOT NULL,
  description TEXT,
  location_name TEXT,
  latitude REAL,
  longitude REAL,
  radius_meters INTEGER DEFAULT 100,
  report_ids_json TEXT DEFAULT '[]',
  severity_key TEXT NOT NULL DEFAULT 'medium' CHECK (severity_key IN ('low', 'medium', 'high', 'critical')),
  priority_code TEXT NOT NULL DEFAULT 'P3_NORMAL' CHECK (priority_code IN ('P1_CRITICAL', 'P2_HIGH', 'P3_NORMAL', 'P4_LOW')),
  confidence REAL DEFAULT 0.5,
  geographic_confidence REAL,
  evidence_confidence REAL,
  status_key TEXT NOT NULL DEFAULT 'detected' CHECK (status_key IN ('detected', 'in_progress', 'resolved', 'closed')),
  is_ai_generated INTEGER DEFAULT 1,
  human_reviewed INTEGER DEFAULT 0,
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TEXT,
  review_notes TEXT,
  assigned_department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
  assigned_department_name TEXT,
  assigned_officer_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  assigned_officer_name TEXT,
  resolution_notes TEXT,
  resolved_at TEXT,
  evidence_json TEXT DEFAULT '[]',
  state_id TEXT,
  district_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`);

const cols = rawDb.prepare('PRAGMA table_info(incidents)').all();
console.log('Columns in incidents table:', cols.length);
cols.forEach(c => console.log(' ', c.name, c.type));

rawDb.close();