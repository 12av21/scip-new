const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');

const dbPath = path.join(process.env.TEMP || 'C:\\Users\\HP\\AppData\\Local\\Temp', 'kilo', 'scip-migration-audit', 'debug_v2.db');
if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);

const rawDb = new DatabaseSync(dbPath);
rawDb.exec('PRAGMA foreign_keys = ON');
rawDb.exec('PRAGMA journal_mode = WAL');
rawDb.exec('PRAGMA busy_timeout = 5000');

// v1 schema - exact copy from test
rawDb.exec(`
    CREATE TABLE IF NOT EXISTS departments (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      head_name TEXT,
      email TEXT,
      phone TEXT,
      active_incidents_count INTEGER DEFAULT 0,
      categories_covered_json TEXT DEFAULT '[]',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('citizen', 'officer', 'dept_officer', 'analyst', 'admin')),
      department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
      department_name TEXT,
      phone TEXT,
      status TEXT DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'suspended')),
      email_verified INTEGER DEFAULT 0,
      phone_verified INTEGER DEFAULT 0,
      preferred_language TEXT DEFAULT 'EN',
      password_hash TEXT,
      token_not_before_ms INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT,
      category_name TEXT NOT NULL,
      subcategory TEXT,
      location_name TEXT,
      latitude REAL,
      longitude REAL,
      citizen_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      citizen_name TEXT,
      citizen_email TEXT,
      status_key TEXT NOT NULL DEFAULT 'submitted' CHECK (status_key IN ('submitted', 'acknowledged', 'assigned', 'in_progress', 'resolved', 'closed', 'rejected')),
      urgency_key TEXT NOT NULL DEFAULT 'medium' CHECK (urgency_key IN ('low', 'medium', 'high', 'critical')),
      incident_id TEXT REFERENCES incidents(id) ON DELETE SET NULL,
      images_json TEXT DEFAULT '[]',
      state_id TEXT,
      district_id TEXT,
      sub_district_id TEXT,
      block_id TEXT,
      locality_id TEXT,
      pin_code TEXT,
      location_source_key TEXT CHECK (location_source_key IN ('gps', 'manual_map', 'preset', 'landmark', 'cell_tower', 'wifi')),
      location_accuracy_meters REAL,
      address TEXT,
      landmark TEXT,
      geographic_confidence REAL,
      evidence_confidence REAL,
      data_integrity_status TEXT DEFAULT 'verified' CHECK (data_integrity_status IN ('verified', 'partial', 'unverified_coords')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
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
    CREATE TABLE IF NOT EXISTS lifecycle_events (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL CHECK (entity_type IN ('report', 'incident', 'task', 'sla')),
      entity_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      from_status TEXT,
      to_status TEXT,
      department_id TEXT REFERENCES departments(id),
      actor_id TEXT REFERENCES users(id),
      actor_role TEXT NOT NULL,
      is_human INTEGER NOT NULL DEFAULT 0,
      event_at TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
    INSERT OR IGNORE INTO schema_migrations VALUES (1, 'initial', datetime('now')), (2, 'phase10', datetime('now'));
`);

const incidentCols = rawDb.prepare('PRAGMA table_info(incidents)').all();
console.log('Incidents table columns:', incidentCols.length);
incidentCols.forEach(c => console.log(' ', c.name));

const userCols = rawDb.prepare('PRAGMA table_info(users)').all();
console.log('Users table columns:', userCols.length);
userCols.forEach(c => console.log(' ', c.name));

const reportCols = rawDb.prepare('PRAGMA table_info(reports)').all();
console.log('Reports table columns:', reportCols.length);
reportCols.forEach(c => console.log(' ', c.name));

// Try the insert
const now = '2025-01-01T00:00:00.000Z';
const insertDept = rawDb.prepare(`
    INSERT INTO departments (id, code, name, description, head_name, email, phone, active_incidents_count, categories_covered_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
insertDept.run('DEP-WTR', 'WSD', 'Water & Drainage Department', 'Water supply and drainage', 'Water Head', 'water@city.gov', '111-1111', 0, JSON.stringify(['Water & Drainage']), now);
insertDept.run('DEP-ROADS', 'PWD', 'Roads & Public Works', 'Roads and traffic', 'Roads Head', 'roads@city.gov', '222-2222', 0, JSON.stringify(['Roads & Traffic', 'Structural Safety']), now);
insertDept.run('DEP-SANI', 'MSW', 'Sanitation Department', 'Public sanitation', 'Sanitation Head', 'sani@city.gov', '333-3333', 0, JSON.stringify(['Public Sanitation', 'Parks & Environment', 'Public Health']), now);
insertDept.run('DEP-ELEC', 'PPL', 'Power & Lighting Department', 'Power and lighting', 'Power Head', 'power@city.gov', '444-4444', 0, JSON.stringify(['Power & Lighting', 'Noise & Disturbance']), now);

const insertUser = rawDb.prepare(`
    INSERT INTO users (id, name, email, role, department_id, department_name, phone, status, email_verified, phone_verified, preferred_language, password_hash, token_not_before_ms, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
insertUser.run('USR-ADMIN-01', 'Admin User', 'admin@city.gov', 'admin', null, null, null, 'active', 1, 1, 'EN', null, 0, now, now);
insertUser.run('USR-ANALYST-01', 'Analyst User', 'analyst@city.gov', 'analyst', null, null, null, 'active', 1, 1, 'EN', null, 0, now, now);
insertUser.run('USR-OFF-01', 'Officer One', 'off1@city.gov', 'officer', 'DEP-WTR', 'Water & Drainage Department', '555-1111', 'active', 1, 1, 'EN', null, 0, now, now);
insertUser.run('USR-DEPT-01', 'Dept Officer One', 'dept1@city.gov', 'dept_officer', 'DEP-WTR', 'Water & Drainage Department', '555-2222', 'active', 1, 1, 'EN', null, 0, now, now);
insertUser.run('USR-CIT-01', 'Citizen One', 'cit1@example.com', 'citizen', null, null, '555-3333', 'active', 1, 1, 'EN', null, 0, now, now);

console.log('Departments and users inserted OK');

// Insert incidents FIRST
const insertIncident = rawDb.prepare(`
    INSERT INTO incidents (id, title, category_name, description, location_name, latitude, longitude, radius_meters, report_ids_json, severity_key, priority_code, confidence, geographic_confidence, evidence_confidence, status_key, is_ai_generated, human_reviewed, reviewed_by, reviewed_at, review_notes, assigned_department_id, assigned_department_name, assigned_officer_id, assigned_officer_name, resolution_notes, resolved_at, evidence_json, state_id, district_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
try {
  insertIncident.run('INC-LEGACY-001', 'Sector 4 Road Cluster', 'Roads & Traffic', 'Multiple pothole reports', 'Sector 4', 28.6200, 77.2100, 150, '["REP-LEGACY-002"]', 'medium', 'P2_HIGH', 0.8, 0.85, 0.8, 'in_progress', 1, 1, 'USR-OFF-01', '2025-01-01T02:00:00.000Z', 'Verified', 'DEP-ROADS', 'Roads & Public Works', 'USR-OFF-01', 'Officer One', null, null, '["Multiple reports"]', 'ST-DL', 'DIST-NEW', now, now);
  console.log('Incident inserted OK');
} catch (e) {
  console.error('Incident insert failed:', e.message);
}

rawDb.close();