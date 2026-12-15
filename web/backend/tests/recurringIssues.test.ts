import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createScipApp } from '../src/app.js';
import { RecurringIssueService } from '../src/ai/recurringIssueService.js';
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

function recurringIssues(token: string, qs = '') {
  return apiJson(`/analytics/recurring-issues${qs}`, { token });
}

function findIssueContaining(issues: any[], reportId: string) {
  return issues.find((i) => Array.isArray(i.representativeReportIds) && i.representativeReportIds.includes(reportId));
}

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const enc = encodeURIComponent;

let reportSeq = 0;
function makeReport(overrides: Partial<Report>): Report {
  reportSeq += 1;
  const now = new Date().toISOString();
  return {
    id: `REP-REC-${String(reportSeq).padStart(4, '0')}`,
    title: 'Broken water pipeline flooding street',
    description: 'A main water pipeline burst flooding the street near the market causing waterlogging.',
    category: 'Water & Drainage',
    subcategory: null,
    locationName: 'Jaipur Market Road',
    latitude: 26.9124,
    longitude: 75.7873,
    citizenId: citizenAId,
    citizenName: 'Citizen A',
    citizenEmail: 'citizen.a@recurring.test',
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
    geographicConfidence: 0.9,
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

describe('Phase 5A.1 — Recurring Issue Intelligence', () => {
  before(async () => {
    delete process.env.SCIP_ADMIN_PASSCODE;
    tempUploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scip-recurring-test-'));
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
      body: { name: 'Citizen A', email: 'citizen.a@recurring.test', password: 'CitizenPassword#1', preferredLanguage: 'EN' },
    });
    assert.equal(regA.status, 202);
    const loginA = await apiJson('/auth/login', {
      method: 'POST',
      body: { email: 'citizen.a@recurring.test', password: 'CitizenPassword#1' },
    });
    assert.equal(loginA.status, 200);
    citizenAToken = loginA.data.token;
    citizenAId = loginA.data.user.id;

    const regB = await apiJson('/auth/register', {
      method: 'POST',
      body: { name: 'Citizen B', email: 'citizen.b@recurring.test', password: 'CitizenPassword#2', preferredLanguage: 'EN' },
    });
    assert.equal(regB.status, 202);
    const loginB = await apiJson('/auth/login', {
      method: 'POST',
      body: { email: 'citizen.b@recurring.test', password: 'CitizenPassword#2' },
    });
    assert.equal(loginB.status, 200);
    citizenBToken = loginB.data.token;
    citizenBId = loginB.data.user.id;

    const officer = await apiJson('/admin/users', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Water Dept Officer',
        email: 'water.desk@recurring.gov',
        role: 'dept_officer',
        departmentId: 'DEP-WTR',
        password: 'WaterPassword#1',
      },
    });
    assert.equal(officer.status, 201);

    const logged = await apiJson('/auth/login', {
      method: 'POST',
      body: { email: 'water.desk@recurring.gov', password: 'WaterPassword#1' },
    });
    assert.equal(logged.status, 200);
    waterDeptToken = logged.data.token;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.close();
    fs.rmSync(tempUploadDir, { recursive: true, force: true });
  });

  it('1. repeated reports in the same category form a recurring issue', async () => {
    const r1 = await seed({
      title: 'Broken water pipeline flooding street',
      description: 'A main water pipeline burst flooding the street near the market causing waterlogging and stagnation.',
      latitude: 26.9124, longitude: 75.7873, createdAt: daysAgo(1), updatedAt: daysAgo(1),
    });
    const r2 = await seed({
      title: 'Water pipeline leak flooding road',
      description: 'Pipeline leak near market road flooding the street with stagnant water after the burst pipeline.',
      latitude: 26.9126, longitude: 75.7875, createdAt: daysAgo(3), updatedAt: daysAgo(3),
    });
    const r3 = await seed({
      title: 'Burst water pipe causes street flooding',
      description: 'Water pipe burst flooding the street and pavement near the market junction with heavy waterlogging.',
      latitude: 26.9122, longitude: 75.7871, createdAt: daysAgo(5), updatedAt: daysAgo(5),
    });

    const res = await recurringIssues(adminToken, `?category=${enc('Water & Drainage')}&days=90&minReports=2`);
    assert.equal(res.status, 200);
    const issue = findIssueContaining(res.data.issues, r1.id);
    assert.ok(issue, 'expected a recurring issue containing the first seeded report');
    assert.equal(issue.category, 'Water & Drainage');
    assert.ok(issue.totalReportCount >= 3, `expected >=3 total reports, got ${issue.totalReportCount}`);
    assert.ok(findIssueContaining(res.data.issues, r2.id));
    assert.ok(findIssueContaining(res.data.issues, r3.id));
  });

  it('2. similar descriptions with geographic proximity are clustered together', async () => {
    const p1 = await seed({
      title: 'Large pothole damaging vehicles on road',
      description: 'A large pothole on the main road is damaging vehicles and causing accidents near the crossing.',
      category: 'Roads & Traffic',
      latitude: 26.9450, longitude: 75.8620, createdAt: daysAgo(1), updatedAt: daysAgo(1),
    });
    await seed({
      title: 'Dangerous pothole on road surface',
      description: 'Deep pothole crater on road surface damaging vehicle tyres and injuring riders near crossing.',
      category: 'Roads & Traffic',
      latitude: 26.9452, longitude: 75.8622, createdAt: daysAgo(2), updatedAt: daysAgo(2),
    });
    await seed({
      title: 'Pothole filled with water on highway',
      description: 'Water filled pothole on the highway road damaging vehicles passing through the crossing area.',
      category: 'Roads & Traffic',
      latitude: 26.9448, longitude: 75.8618, createdAt: daysAgo(3), updatedAt: daysAgo(3),
    });

    const res = await recurringIssues(adminToken, `?category=${enc('Roads & Traffic')}&days=90&minReports=2`);
    assert.equal(res.status, 200);
    const issue = findIssueContaining(res.data.issues, p1.id);
    assert.ok(issue, 'expected a clustered issue for proximate similar pothole reports');
    assert.equal(issue.category, 'Roads & Traffic');
    assert.ok(issue.totalReportCount >= 3);
    assert.ok(issue.geographicSummary, 'expected geographic summary');
    assert.ok(Math.abs(issue.geographicSummary.centerLat - 26.945) < 0.01, 'center should be near seeded location');
    assert.ok(Math.abs(issue.geographicSummary.centerLon - 75.862) < 0.01);
    assert.ok(issue.independentSupportCount >= 1);
  });

  it('3. potential duplicates are excluded from independent supporting counts', async () => {
    const independent1 = await seed({
      title: 'Overflowing drain waterlogging main chowk',
      description: 'Drain overflow causing severe waterlogging at main chowk intersection flooding the entire crossing area.',
      latitude: 26.9280, longitude: 75.8150, createdAt: hoursAgo(30), updatedAt: hoursAgo(30),
    });
    const duplicate = await seed({
      title: 'Overflowing drain waterlogging main chowk',
      description: 'Drain overflow causing severe waterlogging at main chowk intersection flooding the entire crossing area.',
      latitude: 26.92805, longitude: 75.81505, createdAt: hoursAgo(29), updatedAt: hoursAgo(29),
      citizenId: citizenBId, citizenName: 'Citizen B', citizenEmail: 'citizen.b@recurring.test',
    });
    const independent2 = await seed({
      title: 'Blocked drain causing waterlogging at chowk',
      description: 'Blocked drain near the chowk causing slow waterlogging and dirty stagnant water flooding the crossing.',
      latitude: 26.9283, longitude: 75.8153, createdAt: daysAgo(4), updatedAt: daysAgo(4),
    });

    const res = await recurringIssues(adminToken, `?category=${enc('Water & Drainage')}&days=90&minReports=2`);
    assert.equal(res.status, 200);
    const issue = findIssueContaining(res.data.issues, independent1.id);
    assert.ok(issue, 'expected recurring issue for the drain cluster');
    assert.equal(issue.totalReportCount, 3);
    assert.ok(issue.potentialDuplicateCount >= 1, `expected >=1 potential duplicate, got ${issue.potentialDuplicateCount}`);
    assert.equal(issue.independentSupportCount, issue.totalReportCount - issue.potentialDuplicateCount);
    assert.equal(issue.independentSupportCount, 2);
    assert.equal(issue.potentialDuplicateCount, 1);
    assert.ok(findIssueContaining(res.data.issues, independent2.id));
    assert.ok(duplicate.id, 'duplicate fixture seeded');
  });

  it('4. different categories remain distinguishable', async () => {
    const water = await seed({
      title: 'Sewer water overflowing on street',
      description: 'Sewer water overflowing onto the street flooding homes near the colony park boundary.',
      latitude: 26.9550, longitude: 75.8250, createdAt: daysAgo(2), updatedAt: daysAgo(2),
    });
    await seed({
      title: 'Overflowing sewer flooding lane',
      description: 'Overflowing open sewer flooding the lane and street near colony park with dirty water.',
      latitude: 26.9552, longitude: 75.8252, createdAt: daysAgo(3), updatedAt: daysAgo(3),
    });
    const roads = await seed({
      title: 'Broken road divider creating hazard',
      description: 'Broken concrete road divider scattered on highway creating traffic hazard for vehicles.',
      category: 'Roads & Traffic',
      latitude: 26.9750, longitude: 75.8850, createdAt: daysAgo(2), updatedAt: daysAgo(2),
    });
    await seed({
      title: 'Damaged divider blocks highway lane',
      description: 'Damaged road divider debris blocking highway lane causing traffic jams and hazard.',
      category: 'Roads & Traffic',
      latitude: 26.9752, longitude: 75.8852, createdAt: daysAgo(4), updatedAt: daysAgo(4),
    });

    const all = await recurringIssues(adminToken, `?days=90&minReports=2`);
    assert.equal(all.status, 200);
    const waterIssue = findIssueContaining(all.data.issues, water.id);
    const roadsIssue = findIssueContaining(all.data.issues, roads.id);
    assert.ok(waterIssue && roadsIssue, 'expected both category issues');
    assert.notEqual(waterIssue.issueId, roadsIssue.issueId);
    assert.equal(waterIssue.category, 'Water & Drainage');
    assert.equal(roadsIssue.category, 'Roads & Traffic');

    const onlyRoads = await recurringIssues(adminToken, `?category=${enc('Roads & Traffic')}&days=90&minReports=2`);
    assert.equal(onlyRoads.status, 200);
    assert.ok(onlyRoads.data.issues.length > 0);
    assert.ok(onlyRoads.data.issues.every((i: any) => i.category === 'Roads & Traffic'));
    assert.ok(findIssueContaining(onlyRoads.data.issues, roads.id));

    const onlyWater = await recurringIssues(adminToken, `?category=${enc('Water & Drainage')}&days=90&minReports=2`);
    assert.equal(onlyWater.status, 200);
    assert.ok(onlyWater.data.issues.every((i: any) => i.category === 'Water & Drainage'));
    assert.ok(findIssueContaining(onlyWater.data.issues, water.id));
  });

  it('5. time-window filtering includes recent and excludes old reports', async () => {
    const old1 = await seed({
      title: 'Dry water tap supply disruption',
      description: 'Municipal water tap supply disruption leaving colony without drinking water for days.',
      latitude: 26.9180, longitude: 75.8450, createdAt: daysAgo(200), updatedAt: daysAgo(200),
    });
    await seed({
      title: 'No water supply from taps in colony',
      description: 'No drinking water supply from municipal taps in the colony since pipeline shutdown began.',
      latitude: 26.9182, longitude: 75.8452, createdAt: daysAgo(202), updatedAt: daysAgo(202),
    });
    await seed({
      title: 'Water supply failure affecting households',
      description: 'Complete water supply failure affecting households with dry taps across the colony area.',
      latitude: 26.9178, longitude: 75.8448, createdAt: daysAgo(204), updatedAt: daysAgo(204),
    });

    const narrow = await recurringIssues(adminToken, `?category=${enc('Water & Drainage')}&days=30&minReports=2`);
    assert.equal(narrow.status, 200);
    assert.equal(findIssueContaining(narrow.data.issues, old1.id), undefined, 'old reports must be excluded by a 30-day window');

    const wide = await recurringIssues(adminToken, `?category=${enc('Water & Drainage')}&days=365&minReports=2`);
    assert.equal(wide.status, 200);
    assert.ok(findIssueContaining(wide.data.issues, old1.id), 'old reports must be included by a 365-day window');
  });

  it('6. minimum report threshold gates cluster inclusion', async () => {
    const t1 = await seed({
      title: 'Streetlight failure on main avenue',
      description: 'Streetlight failure leaving main avenue dark and unsafe for pedestrians at night.',
      latitude: 26.9380, longitude: 75.7750, createdAt: daysAgo(1), updatedAt: daysAgo(1),
    });
    await seed({
      title: 'Non functional street lights avenue',
      description: 'Non functional street lights on the avenue causing darkness and safety concerns for residents.',
      latitude: 26.9382, longitude: 75.7752, createdAt: daysAgo(2), updatedAt: daysAgo(2),
    });

    const below = await recurringIssues(adminToken, `?category=${enc('Water & Drainage')}&days=90&minReports=3`);
    assert.equal(below.status, 200);
    assert.equal(findIssueContaining(below.data.issues, t1.id), undefined, 'a 2-report cluster must be excluded when minReports=3');

    const at = await recurringIssues(adminToken, `?category=${enc('Water & Drainage')}&days=90&minReports=2`);
    assert.equal(at.status, 200);
    assert.ok(findIssueContaining(at.data.issues, t1.id));
  });

  it('7. invalid query parameters are rejected and unauthenticated access is denied', async () => {
    for (const qs of ['?days=abc', '?days=0', '?days=99999', '?limit=0', '?limit=200', '?minReports=0', '?minReports=-5']) {
      const res = await recurringIssues(adminToken, qs);
      assert.equal(res.status, 400, `expected 400 for ${qs}, got ${res.status}`);
    }

    const unauth = await apiJson('/analytics/recurring-issues');
    assert.equal(unauth.status, 401);
  });

  it("8. citizen cannot access another citizen's reports through analytics", async () => {
    const a1 = await seed({
      title: 'Overflowing public toilet block',
      description: 'Public toilet block overflowing with sewage spreading foul smell across the market area.',
      latitude: 26.9580, longitude: 75.7950, createdAt: daysAgo(1), updatedAt: daysAgo(1),
      citizenId: citizenAId,
    });
    await seed({
      title: 'Sewage overflow from public toilets',
      description: 'Sewage overflowing from public toilet block flooding market lane with dirty water.',
      latitude: 26.9582, longitude: 75.7952, createdAt: daysAgo(2), updatedAt: daysAgo(2),
      citizenId: citizenAId,
    });
    const b1 = await seed({
      title: 'Clogged public toilet drain',
      description: 'Clogged drain of public toilet block causing overflow near the market entrance area.',
      latitude: 26.9780, longitude: 75.8350, createdAt: daysAgo(1), updatedAt: daysAgo(1),
      citizenId: citizenBId, citizenName: 'Citizen B', citizenEmail: 'citizen.b@recurring.test',
    });
    await seed({
      title: 'Blocked toilet drain overflow market',
      description: 'Blocked toilet drain overflowing near market entrance creating filthy stagnant pools.',
      latitude: 26.9782, longitude: 75.8352, createdAt: daysAgo(2), updatedAt: daysAgo(2),
      citizenId: citizenBId, citizenName: 'Citizen B', citizenEmail: 'citizen.b@recurring.test',
    });

    const asA = await recurringIssues(citizenAToken, `?category=${enc('Water & Drainage')}&days=90&minReports=2`);
    assert.equal(asA.status, 200);
    assert.ok(findIssueContaining(asA.data.issues, a1.id), "citizen A should see own recurring issue");
    assert.equal(findIssueContaining(asA.data.issues, b1.id), undefined, "citizen A must not see citizen B's reports");

    const asB = await recurringIssues(citizenBToken, `?category=${enc('Water & Drainage')}&days=90&minReports=2`);
    assert.equal(asB.status, 200);
    assert.ok(findIssueContaining(asB.data.issues, b1.id), "citizen B should see own recurring issue");
    assert.equal(findIssueContaining(asB.data.issues, a1.id), undefined, "citizen B must not see citizen A's reports");
  });

  it('9. department officer scope is enforced', async () => {
    const w1 = await seed({
      title: 'Burst drinking water pipeline',
      description: 'Drinking water pipeline burst flooding the colony street and wasting treated water supply.',
      latitude: 26.9155, longitude: 75.7620, createdAt: daysAgo(1), updatedAt: daysAgo(1),
    });
    await seed({
      title: 'Ruptured water pipeline flooding colony',
      description: 'Ruptured pipeline flooding colony street with drinking water after the burst main.',
      latitude: 26.9157, longitude: 75.7622, createdAt: daysAgo(2), updatedAt: daysAgo(2),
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
    });

    const res = await recurringIssues(waterDeptToken, `?days=90&minReports=2`);
    assert.equal(res.status, 200);
    assert.ok(findIssueContaining(res.data.issues, w1.id), 'water officer should see water issues');
    assert.equal(findIssueContaining(res.data.issues, r1.id), undefined, 'water officer must not see roads issues');
    assert.ok(res.data.issues.every((i: any) => i.category === 'Water & Drainage'));
  });

  it('10. response contains no PII', async () => {
    const sentinelName = 'SentinelNameXYZ123';
    const sentinelEmail = 'sentinel.xyz123@private.example';
    const s1 = await seed({
      title: 'Contaminated drinking water complaints',
      description: 'Contaminated drinking water complaints rising across the housing society taps and tanks.',
      latitude: 26.9920, longitude: 75.8050, createdAt: daysAgo(1), updatedAt: daysAgo(1),
      citizenName: sentinelName, citizenEmail: sentinelEmail,
    });
    await seed({
      title: 'Dirty water from society taps',
      description: 'Dirty contaminated water flowing from society taps causing illness among residents.',
      latitude: 26.9922, longitude: 75.8052, createdAt: daysAgo(2), updatedAt: daysAgo(2),
      citizenName: sentinelName, citizenEmail: sentinelEmail,
    });

    const res = await recurringIssues(adminToken, `?category=${enc('Water & Drainage')}&days=90&minReports=2`);
    assert.equal(res.status, 200);
    assert.ok(findIssueContaining(res.data.issues, s1.id));
    const serialized = JSON.stringify(res.data);
    assert.ok(!serialized.includes(sentinelName), 'response must not contain citizen name');
    assert.ok(!serialized.includes(sentinelEmail), 'response must not contain citizen email');
    for (const issue of res.data.issues) {
      assert.equal((issue as any).citizenName, undefined);
      assert.equal((issue as any).citizenEmail, undefined);
      assert.equal((issue as any).citizenId, undefined);
    }
  });

  it('11. empty input returns a valid empty result', async () => {
    const service = new RecurringIssueService();
    assert.deepEqual(service.identifyRecurringIssues([], {}), []);

    const res = await recurringIssues(adminToken, `?days=90&minReports=100`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.issues, []);
    assert.equal(res.data.count, 0);
  });

  it('12. missing or unverified geographic information is handled safely', async () => {
    const u1 = await seed({
      title: 'Garbage dump near residential colony',
      description: 'Open garbage dump near residential colony attracting stray animals and spreading stench.',
      latitude: 26.9020, longitude: 75.8150, createdAt: daysAgo(1), updatedAt: daysAgo(1),
      category: 'Public Sanitation',
      locationSource: 'unverified',
      geographicConfidence: 0.15,
      dataIntegrityStatus: 'unverified_coords',
    });
    await seed({
      title: 'Unattended garbage heap colony area',
      description: 'Unattended garbage heap in colony area near residential blocks causing foul smell daily.',
      latitude: 26.9022, longitude: 75.8152, createdAt: daysAgo(2), updatedAt: daysAgo(2),
      category: 'Public Sanitation',
      locationSource: 'unverified',
      geographicConfidence: 0.12,
      dataIntegrityStatus: 'unverified_coords',
    });
    await seed({
      title: 'Waste pile dumped beside colony road',
      description: 'Waste pile dumped beside colony road near homes attracting flies and stray cattle.',
      latitude: 26.9018, longitude: 75.8148, createdAt: daysAgo(3), updatedAt: daysAgo(3),
      category: 'Public Sanitation',
      locationSource: 'preset',
      geographicConfidence: 0.2,
      dataIntegrityStatus: 'partial',
    });

    const res = await recurringIssues(adminToken, `?category=${enc('Public Sanitation')}&days=90&minReports=2`);
    assert.equal(res.status, 200);
    const issue = findIssueContaining(res.data.issues, u1.id);
    assert.ok(issue, 'expected recurring issue for unverified-geo reports');
    assert.equal(issue.geographicSummary.verifiedCoordinateCount, 0);
    assert.ok(issue.geographicSummary.locationSourceBreakdown.unverified >= 1);
    assert.ok(
      issue.dataQuality.uncertaintyWarning || issue.dataQuality.dataQualityNotes.length > 0,
      'expected uncertainty signalling for unverified coordinates'
    );
  });
});
