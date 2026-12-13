const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');

const dbPath = path.join(process.env.TEMP || 'C:\\Users\\HP\\AppData\\Local\\Temp', 'kilo', 'scip-migration-audit', 'debug_v2.db');
if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);

const rawDb = new DatabaseSync(dbPath);
rawDb.exec('PRAGMA foreign_keys = ON');

// incidents table only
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

const incidentCols = rawDb.prepare('PRAGMA table_info(incidents)').all();
console.log('Incidents table columns:', incidentCols.length);

// Try insert with explicit null as string 'NULL'
const insertIncident = rawDb.prepare(`
    INSERT INTO incidents (id, title, category_name, description, location_name, latitude, longitude, radius_meters, report_ids_json, severity_key, priority_code, confidence, geographic_confidence, evidence_confidence, status_key, is_ai_generated, human_reviewed, reviewed_by, reviewed_at, review_notes, assigned_department_id, assigned_department_name, assigned_officer_id, assigned_officer_name, resolution_notes, resolved_at, evidence_json, state_id, district_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

const now = '2025-01-01T00:00:00.000Z';
const vals = ['INC-LEGACY-001', 'Sector 4 Road Cluster', 'Roads & Traffic', 'Multiple pothole reports', 'Sector 4', 28.6200, 77.2100, 150, '["REP-LEGACY-002"]', 'medium', 'P2_HIGH', 0.8, 0.85, 0.8, 'in_progress', 1, 1, 'USR-OFF-01', '2025-01-01T02:00:00.000Z', 'Verified', 'DEP-ROADS', 'Roads & Public Works', 'USR-OFF-01', 'Officer One', null, null, '["Multiple reports"]', 'ST-DL', 'DIST-NEW', now, now];

console.log('Values count:', vals.length);
console.log('Values:', vals);

try {
  insertIncident.run(...vals);
  console.log('Incident inserted OK');
} catch (e) {
  console.error('Incident insert failed:', e.message);
}

// Try with all strings
const vals2 = vals.map(v => v === null ? '' : String(v));
console.log('Values2 count:', vals2.length);
try {
  insertIncident.run(...vals2);
  console.log('Incident inserted OK with strings');
} catch (e) {
  console.error('Incident insert failed with strings:', e.message);
}

rawDb.close();