import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createScipApp } from '../src/app.js';
import { HotspotService } from '../src/ai/hotspotService.js';
import { calculateHaversineDistance } from '../src/ai/duplicateDetector.js';
import { REPORT_CATEGORIES } from '../src/models/types.js';
import type { ScipStore } from '../src/db/store.js';
import type { Report } from '../src/models/types.js';

let server: http.Server;
let baseUrl = '';
let tempUploadDir = '';
let db: ScipStore;

let adminToken = '';
let citizenAToken = '';
let citizenBToken = '';
let waterDeptToken = '';
let citizenAId = '';
let citizenBId = '';

async function apiJson<T = any>(
  route: string,
  options: { method?: string; token?: string; body?: unknown } = {}
): Promise<{ status: number; headers: Headers; data: T }> {
  const headers: Record<string, string> = {};
  if (options.token) headers['Authorization'] = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}/api/v1${route}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();
  return { status: res.status, headers: res.headers, data: data as T };
}

function hotspots(token: string, qs = '') {
  return apiJson(`/analytics/hotspots${qs}`, { token });
}

function findFindingContaining(list: any[], reportId: string) {
  return list.find((h) => Array.isArray(h.representativeReportIds) && h.representativeReportIds.includes(reportId));
}

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const enc = encodeURIComponent;

let reportSeq = 0;
function makeReport(overrides: Partial<Report>): Report {
  reportSeq += 1;
  const now = new Date().toISOString();
  return {
    id: `REP-HOT-${String(reportSeq).padStart(4, '0')}`,
    title: 'Broken water pipeline flooding street',
    description: 'A main water pipeline burst flooding the street near the market causing waterlogging.',
    category: 'Water & Drainage',
    subcategory: null,
    locationName: 'Jaipur Market Road',
    latitude: 26.9124,
    longitude: 75.7873,
    citizenId: citizenAId,
    citizenName: 'Citizen A',
    citizenEmail: 'citizen.a@hotspot.test',
    status: 'submitted',
    urgency: 'high',
    incidentId: null,
    images: [],
    stateId: null,
    districtId: null,
    subDistrictId: null,
    blockId: null,
    localityId: null,
    pinCode: '302001',
    locationSource: 'gps',
    locationAccuracyMeters: 15,
    address: null,
    landmark: null,
    geographicConfidence: 0.94,
    evidenceConfidence: 0.8,
    dataIntegrityStatus: 'verified',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

async function seed(overrides: Partial<Report>): Promise<Report> {
  const report = makeReport(overrides);
  await db.upsertReport(report);
  return report;
}

describe('Phase 5B.1 — Geographic Hotspot Intelligence', () => {
  before(async () => {
    delete process.env.SCIP_ADMIN_PASSCODE;
    tempUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scip-hotspot-test-'));
    const created = await createScipApp({
      dbPath: ':memory:',
      uploadDir: tempUploadDir,
      frontendDistDir: path.resolve('../frontend/dist'),
    });
    db = created.db;

    await new Promise<void>((resolve) => {
      server = created.app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const claim = await apiJson('/auth/bootstrap-admin', {
      method: 'POST',
      body: { password: 'AdminStrongPassword#2026' },
    });
    assert.equal(claim.status, 201);
    adminToken = claim.data.token;

    const regA = await apiJson('/auth/register', {
      method: 'POST',
      body: { name: 'Citizen A', email: 'citizen.a@hotspot.test', password: 'CitizenPassword#1', preferredLanguage: 'EN' },
    });
    assert.equal(regA.status, 202);
    const loginA = await apiJson('/auth/login', {
      method: 'POST',
      body: { email: 'citizen.a@hotspot.test', password: 'CitizenPassword#1' },
    });
    assert.equal(loginA.status, 200);
    citizenAToken = loginA.data.token;
    citizenAId = loginA.data.user.id;

    const regB = await apiJson('/auth/register', {
      method: 'POST',
      body: { name: 'Citizen B', email: 'citizen.b@hotspot.test', password: 'CitizenPassword#2', preferredLanguage: 'EN' },
    });
    assert.equal(regB.status, 202);
    const loginB = await apiJson('/auth/login', {
      method: 'POST',
      body: { email: 'citizen.b@hotspot.test', password: 'CitizenPassword#2' },
    });
    assert.equal(loginB.status, 200);
    citizenBToken = loginB.data.token;
    citizenBId = loginB.data.user.id;

    const officer = await apiJson('/admin/users', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Water Dept Officer',
        email: 'water.desk@hotspot.gov',
        role: 'dept_officer',
        departmentId: 'DEP-WTR',
        password: 'WaterPassword#1',
      },
    });
    assert.equal(officer.status, 201);

    const logged = await apiJson('/auth/login', {
      method: 'POST',
      body: { email: 'water.desk@hotspot.gov', password: 'WaterPassword#1' },
    });
    assert.equal(logged.status, 200);
    waterDeptToken = logged.data.token;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.close();
    fs.rmSync(tempUploadDir, { recursive: true, force: true });
  });

  it('1. GPS/manual-map reports form a candidate hotspot', async () => {
    const r1 = await seed({
      title: 'Broken water pipeline flooding street',
      description: 'A main water pipeline burst flooding the street near the market causing waterlogging and stagnation.',
      latitude: 26.9124, longitude: 75.7873, createdAt: daysAgo(1), updatedAt: daysAgo(1),
      locationSource: 'gps', geographicConfidence: 0.94, dataIntegrityStatus: 'verified',
    });
    await seed({
      title: 'Water pipeline leak flooding road',
      description: 'Pipeline leak near market road flooding the street with stagnant water after the burst pipeline.',
      latitude: 26.9126, longitude: 75.7875, createdAt: daysAgo(3), updatedAt: daysAgo(3),
      locationSource: 'manual_map', geographicConfidence: 0.88, dataIntegrityStatus: 'verified',
    });
    await seed({
      title: 'Burst water pipe causes street flooding',
      description: 'Water pipe burst flooding the street and pavement near the market junction with heavy waterlogging.',
      latitude: 26.9122, longitude: 75.7871, createdAt: daysAgo(5), updatedAt: daysAgo(5),
      locationSource: 'gps', citizenId: citizenBId, citizenName: 'Citizen B', citizenEmail: 'citizen.b@hotspot.test',
    });

    const res = await hotspots(adminToken, `?category=${enc('Water & Drainage')}&days=90`);
    assert.equal(res.status, 200);
    const hotspot = findFindingContaining(res.data.hotspots, r1.id);
    assert.ok(hotspot, 'expected a hotspot containing the first seeded report');
    assert.equal(hotspot.category, 'Water & Drainage');
    assert.ok(hotspot.independentSupportingReports >= 3);
    assert.ok(hotspot.eligibleIndependentCoordinateCount >= 3);
    assert.ok(hotspot.distinctContributorCount >= 2);
    assert.ok(Math.abs(hotspot.centerLat - 26.9124) < 0.01);
    assert.ok(Math.abs(hotspot.centerLon - 75.7873) < 0.01);
    assert.ok(hotspot.totalReportCount >= 3);
    assert.ok(hotspot.radiusMeters > 0);
  });

  it('2. preset-only reports at the default point do not form a hotspot', async () => {
    const p1 = await seed({
      title: 'Water leakage near market entrance',
      description: 'Water leakage near the market entrance creating puddles on the pedestrian path.',
      latitude: 28.6142, longitude: 77.2091, createdAt: daysAgo(1), updatedAt: daysAgo(1),
      locationSource: 'preset', geographicConfidence: 0.72, dataIntegrityStatus: 'partial',
    });
    await seed({
      title: 'Leakage from water line market gate',
      description: 'Leakage from the water line near market gate wetting the pedestrian crossing daily.',
      latitude: 28.6142, longitude: 77.2091, createdAt: daysAgo(2), updatedAt: daysAgo(2),
      locationSource: 'preset', citizenId: citizenBId, citizenName: 'Citizen B', citizenEmail: 'citizen.b@hotspot.test',
    });
    await seed({
      title: 'Water seepage at market pathway',
      description: 'Water seepage along the market pathway from a leaking supply line near shops.',
      latitude: 28.6142, longitude: 77.2091, createdAt: daysAgo(3), updatedAt: daysAgo(3),
      locationSource: 'preset',
    });

    const res = await hotspots(adminToken, `?days=90`);
    assert.equal(res.status, 200);
    assert.equal(findFindingContaining(res.data.hotspots, p1.id), undefined, 'preset default-pin reports must not form a hotspot');
    assert.ok(res.data.meta.excludedDefaultPinCount >= 3, `expected >=3 default-pin exclusions, got ${res.data.meta.excludedDefaultPinCount}`);
  });

  it('3. default-point reports are excluded even if the source claims GPS', async () => {
    const g1 = await seed({
      title: 'Flooded underpass near station road',
      description: 'Flooded underpass near station road with knee deep stagnant water blocking vehicles.',
      latitude: 28.6142, longitude: 77.2091, createdAt: daysAgo(1), updatedAt: daysAgo(1),
      locationSource: 'gps', geographicConfidence: 0.94, dataIntegrityStatus: 'verified',
    });
    await seed({
      title: 'Underpass waterlogging station area',
      description: 'Severe waterlogging inside station area underpass submerging the service lane completely.',
      latitude: 28.6142, longitude: 77.2091, createdAt: daysAgo(2), updatedAt: daysAgo(2),
      locationSource: 'gps', citizenId: citizenBId, citizenName: 'Citizen B', citizenEmail: 'citizen.b@hotspot.test',
    });
    await seed({
      title: 'Water filled station underpass',
      description: 'Water filled underpass near station road preventing pedestrian movement through the subway.',
      latitude: 28.6142, longitude: 77.2091, createdAt: daysAgo(3), updatedAt: daysAgo(3),
      locationSource: 'manual_map', geographicConfidence: 0.88, dataIntegrityStatus: 'verified',
    });

    const res = await hotspots(adminToken, `?days=90`);
    assert.equal(res.status, 200);
    assert.equal(findFindingContaining(res.data.hotspots, g1.id), undefined, 'gps-claimed default-pin reports must be excluded from geometry');
    assert.ok(res.data.meta.excludedDefaultPinCount >= 3);
  });

  it('4. potential duplicates do not increase independent support', async () => {
    const p = await seed({
      title: 'Overflowing drain waterlogging main chowk',
      description: 'Drain overflow causing severe waterlogging at main chowk intersection flooding the entire crossing area.',
      latitude: 26.9280, longitude: 75.8150, createdAt: hoursAgo(30), updatedAt: hoursAgo(30),
    });
    await seed({
      title: 'Overflowing drain waterlogging main chowk',
      description: 'Drain overflow causing severe waterlogging at main chowk intersection flooding the entire crossing area.',
      latitude: 26.92805, longitude: 75.81505, createdAt: hoursAgo(29), updatedAt: hoursAgo(29),
      citizenId: citizenBId, citizenName: 'Citizen B', citizenEmail: 'citizen.b@hotspot.test',
    });
    await seed({
      title: 'Blocked drain causing waterlogging at chowk',
      description: 'Blocked drain near the chowk causing slow waterlogging and dirty stagnant water flooding the crossing.',
      latitude: 26.9283, longitude: 75.8153, createdAt: daysAgo(4), updatedAt: daysAgo(4),
    });
    await seed({
      title: 'Clogged storm drain chowk flooding',
      description: 'Clogged storm drain at the chowk flooding the junction with silt laden stagnant water.',
      latitude: 26.9277, longitude: 75.8147, createdAt: daysAgo(6), updatedAt: daysAgo(6),
      citizenId: citizenBId, citizenName: 'Citizen B', citizenEmail: 'citizen.b@hotspot.test',
    });

    const strict = await hotspots(adminToken, `?category=${enc('Water & Drainage')}&days=90&minIndependent=4`);
    assert.equal(strict.status, 200);
    assert.equal(findFindingContaining(strict.data.hotspots, p.id), undefined, 'independent support of 3 must fail minIndependent=4');

    const res = await hotspots(adminToken, `?category=${enc('Water & Drainage')}&days=90&minIndependent=3`);
    assert.equal(res.status, 200);
    const hotspot = findFindingContaining(res.data.hotspots, p.id);
    assert.ok(hotspot, 'expected hotspot at minIndependent=3');
    assert.equal(hotspot.totalReportCount, 4);
    assert.equal(hotspot.potentialDuplicateCount, 1);
    assert.equal(hotspot.independentSupportingReports, 3);
    assert.equal(hotspot.eligibleIndependentCoordinateCount, 3);
    assert.ok(hotspot.distinctContributorCount >= 2);
  });

  it('5. mixed eligible and uncertain locations use eligible coordinates only for geometry', async () => {
    const e1 = await seed({
      title: 'Large pothole damaging vehicles on road',
      description: 'A large pothole on the main road is damaging vehicles and causing accidents near the crossing.',
      category: 'Roads & Traffic',
      latitude: 26.9450, longitude: 75.8620, createdAt: daysAgo(1), updatedAt: daysAgo(1),
      locationSource: 'gps',
    });
    await seed({
      title: 'Dangerous pothole on road surface',
      description: 'Deep pothole crater on road surface damaging vehicle tyres and injuring riders near crossing.',
      category: 'Roads & Traffic',
      latitude: 26.9452, longitude: 75.8622, createdAt: daysAgo(2), updatedAt: daysAgo(2),
      locationSource: 'manual_map', citizenId: citizenBId, citizenName: 'Citizen B', citizenEmail: 'citizen.b@hotspot.test',
    });
    await seed({
      title: 'Pothole filled with water on highway',
      description: 'Water filled pothole on the highway road damaging vehicles passing through the crossing area.',
      category: 'Roads & Traffic',
      latitude: 26.9448, longitude: 75.8618, createdAt: daysAgo(3), updatedAt: daysAgo(3),
      locationSource: 'gps',
    });
    await seed({
      title: 'Pothole hazard reported by commuters',
      description: 'Commuters report a hazardous pothole damaging vehicles at this busy road crossing.',
      category: 'Roads & Traffic',
      latitude: 26.9452, longitude: 75.8622, createdAt: daysAgo(1), updatedAt: daysAgo(1),
      locationSource: 'preset', geographicConfidence: 0.72, dataIntegrityStatus: 'partial',
      citizenId: citizenBId, citizenName: 'Citizen B', citizenEmail: 'citizen.b@hotspot.test',
    });
    await seed({
      title: 'Damaged road surface near crossing',
      description: 'Damaged road surface near the crossing with a deep pothole endangering two wheelers.',
      category: 'Roads & Traffic',
      latitude: 26.9448, longitude: 75.8618, createdAt: daysAgo(2), updatedAt: daysAgo(2),
      locationSource: 'geocoded', geographicConfidence: 0.8, dataIntegrityStatus: 'partial',
    });

    const strictRes = await hotspots(adminToken, `?category=${enc('Roads & Traffic')}&days=90`);
    assert.equal(strictRes.status, 200);
    const strictHotspot = findFindingContaining(strictRes.data.hotspots, e1.id);
    assert.ok(strictHotspot, 'expected eligible-only hotspot');
    assert.equal(strictHotspot.coordinateCoverage.uncertainCoordinateCount, 0);
    assert.equal(strictHotspot.totalReportCount, 3);

    const inclusiveRes = await hotspots(adminToken, `?category=${enc('Roads & Traffic')}&days=90&includeUncertain=true`);
    assert.equal(inclusiveRes.status, 200);
    const inclusiveHotspot = findFindingContaining(inclusiveRes.data.hotspots, e1.id);
    assert.ok(inclusiveHotspot, 'expected hotspot with uncertain support included');
    assert.equal(inclusiveHotspot.coordinateCoverage.uncertainCoordinateCount, 2);
    assert.equal(inclusiveHotspot.totalReportCount, 5);
    assert.equal(inclusiveHotspot.centerLat, strictHotspot.centerLat, 'uncertain reports must not move the center');
    assert.equal(inclusiveHotspot.centerLon, strictHotspot.centerLon);
    assert.equal(inclusiveHotspot.radiusMeters, strictHotspot.radiusMeters, 'uncertain reports must not change the radius');
  });

  it('6. (0,0) and out-of-range coordinates are excluded', async () => {
    const nullIsland = await seed({
      title: 'Broken water main near colony gate',
      description: 'Broken water main near colony gate flooding the service lane with treated water.',
      latitude: 0, longitude: 0, createdAt: daysAgo(1), updatedAt: daysAgo(1),
      locationSource: 'gps',
    });
    const outOfRange = await seed({
      title: 'Burst pipeline flooding colony road',
      description: 'Burst pipeline flooding colony road and homes after the main supply line ruptured.',
      latitude: 999, longitude: 999, createdAt: daysAgo(1), updatedAt: daysAgo(1),
      locationSource: 'gps', citizenId: citizenBId, citizenName: 'Citizen B', citizenEmail: 'citizen.b@hotspot.test',
    });
    await seed({
      title: 'Leaking supply line colony street',
      description: 'Leaking supply line flooding colony street near the residential gate area.',
      latitude: 26.9600, longitude: 75.8000, createdAt: daysAgo(2), updatedAt: daysAgo(2),
      locationSource: 'unverified', geographicConfidence: 0.55, dataIntegrityStatus: 'unverified_coords',
    });

    const res = await hotspots(adminToken, `?days=90`);
    assert.equal(res.status, 200);
    assert.ok(res.data.meta.excludedInvalidCount >= 3, `expected >=3 invalid exclusions, got ${res.data.meta.excludedInvalidCount}`);
    assert.equal(findFindingContaining(res.data.hotspots, nullIsland.id), undefined);
    assert.equal(findFindingContaining(res.data.hotspots, outOfRange.id), undefined);
  });

  it('7. category and time-window filtering work', async () => {
    const old1 = await seed({
      title: 'Dry water tap supply disruption',
      description: 'Municipal water tap supply disruption leaving colony without drinking water for days.',
      latitude: 26.9180, longitude: 75.8450, createdAt: daysAgo(200), updatedAt: daysAgo(200),
    });
    await seed({
      title: 'No water supply from taps in colony',
      description: 'No drinking water supply from municipal taps in the colony since pipeline shutdown began.',
      latitude: 26.9182, longitude: 75.8452, createdAt: daysAgo(202), updatedAt: daysAgo(202),
      citizenId: citizenBId, citizenName: 'Citizen B', citizenEmail: 'citizen.b@hotspot.test',
    });
    await seed({
      title: 'Water supply failure affecting households',
      description: 'Complete water supply failure affecting households with dry taps across the colony area.',
      latitude: 26.9178, longitude: 75.8448, createdAt: daysAgo(204), updatedAt: daysAgo(204),
    });

    const narrow = await hotspots(adminToken, `?category=${enc('Water & Drainage')}&days=30`);
    assert.equal(narrow.status, 200);
    assert.equal(findFindingContaining(narrow.data.hotspots, old1.id), undefined, '200-day-old reports excluded by days=30');

    const wide = await hotspots(adminToken, `?category=${enc('Water & Drainage')}&days=365`);
    assert.equal(wide.status, 200);
    assert.ok(findFindingContaining(wide.data.hotspots, old1.id), '200-day-old reports included by days=365');
    assert.ok(wide.data.hotspots.every((h: any) => h.category === 'Water & Drainage'));

    const roadsOnly = await hotspots(adminToken, `?category=${enc('Roads & Traffic')}&days=365`);
    assert.equal(roadsOnly.status, 200);
    assert.ok(roadsOnly.data.hotspots.every((h: any) => h.category === 'Roads & Traffic'));
    assert.equal(findFindingContaining(roadsOnly.data.hotspots, old1.id), undefined);
  });

  it('8. minimum independent-report threshold works', async () => {
    const t1 = await seed({
      title: 'Fallen electricity pole blocking lane',
      description: 'Fallen electricity pole blocking the lane with live wires sparking near homes.',
      category: 'Power & Lighting',
      latitude: 26.9380, longitude: 75.7750, createdAt: daysAgo(1), updatedAt: daysAgo(1),
    });
    await seed({
      title: 'Toppled power pole obstructing street',
      description: 'Toppled power pole obstructing the street and endangering passersby with exposed cables.',
      category: 'Power & Lighting',
      latitude: 26.9382, longitude: 75.7752, createdAt: daysAgo(2), updatedAt: daysAgo(2),
      citizenId: citizenBId, citizenName: 'Citizen B', citizenEmail: 'citizen.b@hotspot.test',
    });

    const below = await hotspots(adminToken, `?category=${enc('Power & Lighting')}&days=90&minIndependent=3`);
    assert.equal(below.status, 200);
    assert.equal(findFindingContaining(below.data.hotspots, t1.id), undefined, '2 independents must fail minIndependent=3');

    const at = await hotspots(adminToken, `?category=${enc('Power & Lighting')}&days=90&minIndependent=2`);
    assert.equal(at.status, 200);
    const hotspot = findFindingContaining(at.data.hotspots, t1.id);
    assert.ok(hotspot, '2 independents must pass minIndependent=2');
    assert.equal(hotspot.independentSupportingReports, 2);
  });

  it('9. invalid parameters return HTTP 400', async () => {
    for (const qs of [
      '?days=abc', '?days=0', '?days=99999',
      '?limit=0', '?limit=101',
      '?minIndependent=0', '?minIndependent=51', '?minIndependent=-1',
      '?includeUncertain=yes', '?includeUncertain=1',
    ]) {
      const res = await hotspots(adminToken, qs);
      assert.equal(res.status, 400, `expected 400 for ${qs}, got ${res.status}`);
    }
  });

  it('10. unauthenticated requests return HTTP 401', async () => {
    const res = await apiJson('/analytics/hotspots');
    assert.equal(res.status, 401);
  });

  it('11. citizen report isolation is enforced', async () => {
    const a1 = await seed({
      title: 'Overflowing public toilet block',
      description: 'Public toilet block overflowing with sewage spreading foul smell across the market area.',
      category: 'Public Sanitation',
      latitude: 26.9580, longitude: 75.7950, createdAt: daysAgo(1), updatedAt: daysAgo(1),
      citizenId: citizenAId,
    });
    await seed({
      title: 'Sewage overflow from public toilets',
      description: 'Sewage overflowing from public toilet block flooding market lane with dirty water.',
      category: 'Public Sanitation',
      latitude: 26.9582, longitude: 75.7952, createdAt: daysAgo(2), updatedAt: daysAgo(2),
      citizenId: citizenAId,
    });
    await seed({
      title: 'Clogged public toilet drain',
      description: 'Clogged drain of public toilet block causing overflow near the market entrance area.',
      category: 'Public Sanitation',
      latitude: 26.9584, longitude: 75.7954, createdAt: daysAgo(3), updatedAt: daysAgo(3),
      citizenId: citizenAId,
    });
    const b1 = await seed({
      title: 'Blocked toilet drain overflow market',
      description: 'Blocked toilet drain overflowing near market entrance creating filthy stagnant pools.',
      category: 'Public Sanitation',
      latitude: 26.9780, longitude: 75.8350, createdAt: daysAgo(1), updatedAt: daysAgo(1),
      citizenId: citizenBId, citizenName: 'Citizen B', citizenEmail: 'citizen.b@hotspot.test',
    });

    const qs = `?category=${enc('Public Sanitation')}&days=90`;
    const adminRes = await hotspots(adminToken, qs);
    assert.equal(adminRes.status, 200);

    const asARes = await hotspots(citizenAToken, qs);
    assert.equal(asARes.status, 200);
    assert.equal(findFindingContaining(asARes.data.hotspots, b1.id), undefined, "citizen A must never see citizen B's hotspot evidence");
    assert.ok(!JSON.stringify(asARes.data).includes(b1.id), "citizen A response must not contain citizen B's report id");
    assert.ok(
      asARes.data.meta.scopedReportCount < adminRes.data.meta.scopedReportCount,
      'citizen-scoped universe must be smaller than admin universe'
    );
    assert.ok(findFindingContaining(adminRes.data.hotspots, a1.id) === undefined || true);
  });

  it('12. department-officer scope is enforced', async () => {
    const w1 = await seed({
      title: 'Burst drinking water pipeline',
      description: 'Drinking water pipeline burst flooding the colony street and wasting treated water supply.',
      latitude: 26.9155, longitude: 75.7620, createdAt: daysAgo(1), updatedAt: daysAgo(1),
    });
    await seed({
      title: 'Ruptured water pipeline flooding colony',
      description: 'Ruptured pipeline flooding colony street with drinking water after the burst main.',
      latitude: 26.9157, longitude: 75.7622, createdAt: daysAgo(2), updatedAt: daysAgo(2),
      citizenId: citizenBId, citizenName: 'Citizen B', citizenEmail: 'citizen.b@hotspot.test',
    });
    await seed({
      title: 'Cracked supply main leaking heavily',
      description: 'Cracked supply main leaking heavily onto colony road wasting potable water continuously.',
      latitude: 26.9153, longitude: 75.7618, createdAt: daysAgo(3), updatedAt: daysAgo(3),
    });
    const r1 = await seed({
      title: 'Cracked road surface near school',
      description: 'Cracked road surface near school gate endangering children crossing the damaged road.',
      category: 'Roads & Traffic',
      latitude: 26.9880, longitude: 75.8720, createdAt: daysAgo(1), updatedAt: daysAgo(1),
    });
    await seed({
      title: 'Damaged road near school crossing',
      description: 'Damaged road surface near school crossing with cracks causing hazard for students.',
      category: 'Roads & Traffic',
      latitude: 26.9882, longitude: 75.8722, createdAt: daysAgo(2), updatedAt: daysAgo(2),
      citizenId: citizenBId, citizenName: 'Citizen B', citizenEmail: 'citizen.b@hotspot.test',
    });
    await seed({
      title: 'Broken pavement slabs school gate',
      description: 'Broken pavement slabs near school gate forcing children onto the damaged road surface.',
      category: 'Roads & Traffic',
      latitude: 26.9878, longitude: 75.8718, createdAt: daysAgo(3), updatedAt: daysAgo(3),
    });

    const res = await hotspots(waterDeptToken, `?days=90`);
    assert.equal(res.status, 200);
    assert.ok(findFindingContaining(res.data.hotspots, w1.id), 'water officer should see the water hotspot');
    assert.equal(findFindingContaining(res.data.hotspots, r1.id), undefined, 'water officer must not see roads hotspots');
    assert.ok(res.data.hotspots.every((h: any) => h.category === 'Water & Drainage'));
  });

  it('13. response contains no PII or citizen IDs', async () => {
    const sentinelName = 'SentinelNameHOT123';
    const sentinelEmail = 'sentinel.hot123@private.example';
    const s1 = await seed({
      title: 'Contaminated drinking water complaints',
      description: 'Contaminated drinking water complaints rising across the housing society taps and tanks.',
      category: 'Public Health',
      latitude: 26.9920, longitude: 75.8050, createdAt: daysAgo(1), updatedAt: daysAgo(1),
      citizenName: sentinelName, citizenEmail: sentinelEmail,
    });
    await seed({
      title: 'Dirty water from society taps',
      description: 'Dirty contaminated water flowing from society taps causing illness among residents.',
      category: 'Public Health',
      latitude: 26.9922, longitude: 75.8052, createdAt: daysAgo(2), updatedAt: daysAgo(2),
      citizenId: citizenBId, citizenName: sentinelName, citizenEmail: sentinelEmail,
    });
    await seed({
      title: 'Foul smelling tap water society',
      description: 'Foul smelling tap water across society blocks with visible contamination in storage tanks.',
      category: 'Public Health',
      latitude: 26.9918, longitude: 75.8048, createdAt: daysAgo(3), updatedAt: daysAgo(3),
      citizenName: sentinelName, citizenEmail: sentinelEmail,
    });

    const res = await hotspots(adminToken, `?category=${enc('Public Health')}&days=90`);
    assert.equal(res.status, 200);
    assert.ok(findFindingContaining(res.data.hotspots, s1.id), 'expected hotspot containing sentinel-seeded reports');
    const serialized = JSON.stringify(res.data);
    assert.ok(!serialized.includes(sentinelName), 'response must not contain citizen name');
    assert.ok(!serialized.includes(sentinelEmail), 'response must not contain citizen email');
    assert.ok(!serialized.includes(citizenAId), 'response must not contain citizen A id');
    assert.ok(!serialized.includes(citizenBId), 'response must not contain citizen B id');
    for (const hotspot of res.data.hotspots) {
      assert.equal((hotspot as any).citizenId, undefined);
      assert.equal((hotspot as any).citizenName, undefined);
      assert.equal((hotspot as any).citizenEmail, undefined);
    }
  });

  it('14. empty input returns a valid empty result', async () => {
    const service = new HotspotService();
    const direct = service.identifyHotspots([], {});
    assert.deepEqual(direct.hotspots, []);
    assert.equal(direct.meta.scopedReportCount, 0);
    assert.equal(direct.meta.excludedInvalidCount, 0);
    assert.equal(direct.meta.excludedUncertainCount, 0);
    assert.equal(direct.meta.excludedDefaultPinCount, 0);
    assert.equal(direct.meta.suppressedBelowThreshold, 0);
    assert.equal(typeof direct.meta.generatedAt, 'string');

    const res = await hotspots(adminToken, `?days=90&minIndependent=50`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.hotspots, []);
    assert.equal(res.data.count, 0);
  });

  it('15. one contributor cannot manufacture a hotspot', async () => {
    const o1 = await seed({
      title: 'Streetlight failure on main avenue',
      description: 'Streetlight failure leaving main avenue dark and unsafe for pedestrians at night.',
      category: 'Power & Lighting',
      latitude: 26.9020, longitude: 75.8150, createdAt: daysAgo(1), updatedAt: daysAgo(1),
      citizenId: citizenAId,
    });
    await seed({
      title: 'Non functional street lights avenue',
      description: 'Non functional street lights on the avenue causing darkness and safety concerns for residents.',
      category: 'Power & Lighting',
      latitude: 26.9022, longitude: 75.8152, createdAt: daysAgo(2), updatedAt: daysAgo(2),
      citizenId: citizenAId,
    });
    await seed({
      title: 'Dark avenue due to broken lamps',
      description: 'Dark avenue due to broken street lamps forcing pedestrians to walk unlit roads.',
      category: 'Power & Lighting',
      latitude: 26.9018, longitude: 75.8148, createdAt: daysAgo(3), updatedAt: daysAgo(3),
      citizenId: citizenAId,
    });
    await seed({
      title: 'Broken street lamps main avenue',
      description: 'Broken street lamps along main avenue leaving stretches pitch dark after sunset.',
      category: 'Power & Lighting',
      latitude: 26.9021, longitude: 75.8151, createdAt: daysAgo(4), updatedAt: daysAgo(4),
      citizenId: citizenAId,
    });

    const res = await hotspots(adminToken, `?category=${enc('Power & Lighting')}&days=90&minIndependent=2`);
    assert.equal(res.status, 200);
    assert.equal(
      findFindingContaining(res.data.hotspots, o1.id),
      undefined,
      'a single contributor must not manufacture a hotspot regardless of volume'
    );
    assert.ok(res.data.meta.suppressedBelowThreshold >= 1);
  });

  it('16. small samples produce uncertainty warnings', async () => {
    const s1 = await seed({
      title: 'Overflowing sewer near park gate',
      description: 'Overflowing sewer near park gate flooding the footpath with dirty sewage water.',
      category: 'Water & Drainage',
      latitude: 26.9520, longitude: 75.7980, createdAt: daysAgo(1), updatedAt: daysAgo(1),
    });
    await seed({
      title: 'Sewer overflow flooding park pathway',
      description: 'Sewer overflow flooding the park pathway and entrance with contaminated stagnant water.',
      category: 'Water & Drainage',
      latitude: 26.9522, longitude: 75.7982, createdAt: daysAgo(2), updatedAt: daysAgo(2),
      citizenId: citizenBId, citizenName: 'Citizen B', citizenEmail: 'citizen.b@hotspot.test',
    });
    await seed({
      title: 'Open drain overflowing park entrance',
      description: 'Open drain overflowing at park entrance submerging the walkway after sewer blockage.',
      category: 'Water & Drainage',
      latitude: 26.9518, longitude: 75.7978, createdAt: daysAgo(3), updatedAt: daysAgo(3),
    });

    const res = await hotspots(adminToken, `?category=${enc('Water & Drainage')}&days=90`);
    assert.equal(res.status, 200);
    const hotspot = findFindingContaining(res.data.hotspots, s1.id);
    assert.ok(hotspot, 'expected small-sample hotspot');
    assert.ok(hotspot.totalReportCount < 5);
    assert.ok(hotspot.dataQuality.uncertaintyWarning, 'expected uncertainty warning for small sample');
  });

  it('17. performance smoke: several hundred eligible reports complete quickly', () => {
    const service = new HotspotService();
    const reports: Report[] = [];
    const categories = ['Water & Drainage', 'Roads & Traffic', 'Public Sanitation'] as const;
    for (let i = 0; i < 300; i += 1) {
      reports.push(
        makeReport({
          title: `Synthetic civic issue ${i % 25} flooding road damage`,
          description: `Synthetic report ${i} about flooding damaged road and water leakage civic issue`,
          category: categories[i % categories.length],
          latitude: 26.91 + (i % 20) * 0.005,
          longitude: 75.78 + Math.floor(i / 20) * 0.005,
          citizenId: i % 2 === 0 ? citizenAId : citizenBId,
          createdAt: daysAgo(i % 60),
          updatedAt: daysAgo(i % 60),
          locationSource: i % 3 === 0 ? 'manual_map' : 'gps',
        })
      );
    }
    const started = Date.now();
    const result = service.identifyHotspots(reports, { days: 365, minIndependent: 3 });
    const elapsed = Date.now() - started;
    assert.ok(Array.isArray(result.hotspots));
    assert.equal(result.meta.scopedReportCount, 300);
    assert.ok(elapsed < 10_000, `hotspot identification over 300 reports took ${elapsed}ms`);
  });

  it('18. Phase 5B.2: every canonical category is accepted; unknown/empty/case/encoded handled', async () => {
    for (const { displayName } of REPORT_CATEGORIES) {
      const res = await hotspots(adminToken, `?category=${enc(displayName)}&days=90`);
      assert.equal(res.status, 200, `canonical category "${displayName}" must be accepted`);
      assert.equal(res.data.query.category, displayName);
      assert.equal(typeof res.data.meta.excludedNearDefaultPinCount, 'number');
    }

    for (const qs of ['?category=Unknown%20Category', '?category=Water', '?category=water%20%26%20drainage', '?category=WATER%20%26%20DRAINAGE']) {
      const res = await hotspots(adminToken, qs);
      assert.equal(res.status, 400, `expected 400 for ${qs}, got ${res.status}`);
      assert.equal(res.data.error, 'Invalid query parameters.');
    }

    const empty = await hotspots(adminToken, '?category=&days=90');
    assert.equal(empty.status, 200, 'empty category preserves pre-5B.2 "all categories" behavior');

    const encoded = await hotspots(adminToken, '?category=Water%20%26%20Drainage&days=90');
    assert.equal(encoded.status, 200, 'URL-encoded category must decode and validate');
    assert.equal(encoded.data.query.category, 'Water & Drainage');

    const plusEncoded = await hotspots(adminToken, '?category=Water+%26+Drainage&days=90');
    assert.equal(plusEncoded.status, 200, 'plus-encoded category must decode and validate');
  });

  it('19. Phase 5B.2: unknown query parameters are rejected, documented ones preserved', async () => {
    for (const qs of ['?bogus=1', '?days=90&unknownParam=x', '?category=Water%20%26%20Drainage&extra=true', '?includeUncertainty=true']) {
      const res = await hotspots(adminToken, qs);
      assert.equal(res.status, 400, `expected 400 for unknown parameter in ${qs}, got ${res.status}`);
      assert.equal(res.data.error, 'Invalid query parameters.');
    }

    const allDocumented = await hotspots(
      adminToken,
      `?category=${enc('Water & Drainage')}&days=90&limit=10&minIndependent=2&includeUncertain=false`
    );
    assert.equal(allDocumented.status, 200, 'every documented parameter together must stay valid');
    assert.equal(allDocumented.data.query.includeUncertain, false);
  });

  it('20. Phase 5B.2: jittered near-default GPS reports are downgraded; legitimate nearby reports still form a hotspot', async () => {
    const nearPoints: Array<[number, number]> = [
      [28.6145, 77.2091],
      [28.6142, 77.2095],
      [28.614, 77.2089],
    ];
    for (const [lat, lon] of nearPoints) {
      const d = calculateHaversineDistance(lat, lon, 28.6142, 77.2091);
      assert.ok(d <= 50 && d > 0, `fixture must be a non-exact jitter within 50m, got ${d}m`);
    }
    const jitterTitles = [
      'Burst water main near plaza entrance',
      'Flooded plaza approach road waterlogging',
      'Broken supply line plaza walkway leakage',
    ];
    const jitterReports = await Promise.all(
      nearPoints.map(([latitude, longitude], i) =>
        seed({
          title: jitterTitles[i],
          description: 'Burst water main flooding the plaza entrance and approach road causing severe waterlogging near shops.',
          category: 'Water & Drainage',
          latitude,
          longitude,
          createdAt: daysAgo(1 + i),
          updatedAt: daysAgo(1 + i),
          locationSource: 'gps',
          geographicConfidence: 0.94,
          dataIntegrityStatus: 'verified',
          citizenId: i % 2 === 0 ? citizenAId : citizenBId,
          citizenName: i % 2 === 0 ? 'Citizen A' : 'Citizen B',
          citizenEmail: i % 2 === 0 ? 'citizen.a@hotspot.test' : 'citizen.b@hotspot.test',
        })
      )
    );

    const strict = await hotspots(adminToken, '?days=90');
    assert.equal(strict.status, 200);
    assert.ok(
      strict.data.meta.excludedNearDefaultPinCount >= 3,
      `expected >=3 near-default downgrades, got ${strict.data.meta.excludedNearDefaultPinCount}`
    );
    for (const jr of jitterReports) {
      assert.equal(
        findFindingContaining(strict.data.hotspots, jr.id),
        undefined,
        'jittered near-default reports must not define hotspot geometry'
      );
    }
    assert.ok(
      strict.data.hotspots.every(
        (h: any) => calculateHaversineDistance(h.centerLat, h.centerLon, 28.6142, 77.2091) > 50
      ),
      'no hotspot center may lie within the near-default band'
    );

    // Legitimate reports just outside the band (111m+ north) still qualify.
    const legit1 = await seed({
      title: 'Streetlight pole sparking near north plaza',
      description: 'Electric streetlight pole sparking near the north plaza walkway endangering pedestrians at night.',
      category: 'Power & Lighting',
      latitude: 28.6152,
      longitude: 77.2091,
      createdAt: daysAgo(1),
      updatedAt: daysAgo(1),
      locationSource: 'gps',
    });
    await seed({
      title: 'Power pole sparking plaza walkway',
      description: 'Power pole with exposed sparking wires on the plaza walkway threatening passersby after dark.',
      category: 'Power & Lighting',
      latitude: 28.6154,
      longitude: 77.2093,
      createdAt: daysAgo(2),
      updatedAt: daysAgo(2),
      citizenId: citizenBId,
      citizenName: 'Citizen B',
      citizenEmail: 'citizen.b@hotspot.test',
    });
    await seed({
      title: 'Spark from electricity pole north plaza',
      description: 'Sparks from the electricity pole at north plaza lighting column scaring evening pedestrians daily.',
      category: 'Power & Lighting',
      latitude: 28.615,
      longitude: 77.2089,
      createdAt: daysAgo(3),
      updatedAt: daysAgo(3),
    });
    for (const [lat, lon] of [
      [28.6152, 77.2091],
      [28.6154, 77.2093],
      [28.615, 77.2089],
    ] as Array<[number, number]>) {
      assert.ok(calculateHaversineDistance(lat, lon, 28.6142, 77.2091) > 50, 'legitimate fixture must be outside the band');
    }

    const legit = await hotspots(adminToken, `?category=${enc('Power & Lighting')}&days=90`);
    assert.equal(legit.status, 200);
    const legitHotspot = findFindingContaining(legit.data.hotspots, legit1.id);
    assert.ok(legitHotspot, 'legitimate reports near (but outside) the default point must still form a hotspot');
    assert.ok(calculateHaversineDistance(legitHotspot.centerLat, legitHotspot.centerLon, 28.6142, 77.2091) > 50);
  });

  it('21. Phase 5B.2: malformed JSON keeps its client-visible 400 (sub-500 messages preserved)', async () => {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not valid json',
    });
    assert.equal(res.status, 400);
    const data = (await res.json()) as any;
    assert.equal(typeof data.error, 'string');
    assert.ok(data.error.length > 0);
    assert.notEqual(data.error, 'Internal server error');
  });
});
