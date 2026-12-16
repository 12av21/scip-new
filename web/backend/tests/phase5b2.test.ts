import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createServerErrorMiddleware } from '../src/app.js';
import {
  calculateHaversineDistance,
  calculateTimeDeltaHours,
  findSimilarAndDuplicateReports,
  parseEpochMillis,
} from '../src/ai/duplicateDetector.js';
import { HotspotService } from '../src/ai/hotspotService.js';
import { detectIncidentClusters, type ClusteringConfig } from '../src/ai/incidentClustering.js';
import { TfIdfVectorizer } from '../src/ai/tfidf.js';
import type { Report, ReportCategory, SpatioTemporalCluster } from '../src/models/types.js';

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

function mulberry(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CATEGORIES: ReportCategory[] = [
  'Water & Drainage',
  'Roads & Traffic',
  'Public Sanitation',
  'Power & Lighting',
  'Parks & Environment',
  'Structural Safety',
  'Public Health',
  'Noise & Disturbance',
];

describe('Timestamp evidence handling', () => {
  it('does not fabricate current-time proximity when report timestamps are invalid', () => {
    const invalid = makeReport({ id: 'REP-INVALID-TIME', createdAt: 'not-a-timestamp' });
    const valid = makeReport({ id: 'REP-VALID-TIME', createdAt: daysAgo(1) });
    const vectorizer = new TfIdfVectorizer();
    vectorizer.fit([invalid, valid].map((r) => ({ id: r.id, text: `${r.title} ${r.description} ${r.locationName}` })));

    assert.equal(Number.isNaN(parseEpochMillis(invalid.createdAt)), true);
    assert.equal(Number.isNaN(calculateTimeDeltaHours(invalid.createdAt, valid.createdAt)), true);

    const matches = findSimilarAndDuplicateReports(vectorizer, invalid, [valid]);
    assert.equal(matches.topSimilar[0].timeDeltaHours, null);
    assert.equal(matches.topSimilar[0].isPotentialDuplicate, false);
    assert.ok(matches.evidence.some((line) => line.includes('timestamp unavailable')));
    assert.equal(detectIncidentClusters(vectorizer, [invalid, valid]).length, 0);
  });

  it('does not claim spatial proximity when either report lacks valid coordinates', () => {
    const target = makeReport({ id: 'REP-INVALID-COORDS', latitude: Number.NaN, longitude: 75.78 });
    const candidate = makeReport({ id: 'REP-VALID-COORDS', createdAt: target.createdAt });
    const vectorizer = new TfIdfVectorizer();
    vectorizer.fit([target, candidate].map((r) => ({ id: r.id, text: `${r.title} ${r.description} ${r.locationName}` })));

    const matches = findSimilarAndDuplicateReports(vectorizer, target, [candidate]);
    assert.equal(matches.topSimilar[0].distanceMeters, null);
    assert.equal(matches.topSimilar[0].isPotentialDuplicate, false);
    assert.equal(Number.isFinite(matches.duplicateProbability), true);
    assert.ok(matches.evidence.some((line) => line.includes('coordinates were unavailable')));
  });
});

let seq = 0;
function makeReport(overrides: Partial<Report> = {}): Report {
  seq += 1;
  return {
    id: `REP-5B2-${String(seq).padStart(4, '0')}`,
    title: 'Broken water pipeline flooding street',
    description: 'A main water pipeline burst flooding the street causing waterlogging near the market.',
    category: 'Water & Drainage',
    subcategory: null,
    locationName: 'Test Road',
    latitude: 26.91,
    longitude: 75.78,
    citizenId: 'USER-A',
    citizenName: 'Citizen A',
    citizenEmail: 'a@test.example',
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
    createdAt: daysAgo(1),
    updatedAt: daysAgo(1),
    ...overrides,
  };
}

/**
 * Brute-force reference implementation of the pre-5B.2 detectIncidentClusters
 * (O(n^2) double loop + includes/shift BFS), copied from the original
 * algorithm. Phase 5B.2 grid bucketing must reproduce it exactly.
 */
function referenceDetectIncidentClusters(
  vectorizer: TfIdfVectorizer,
  reports: Report[],
  config: ClusteringConfig = {}
): SpatioTemporalCluster[] {
  const maxSpatialDistanceMeters = config.maxSpatialDistanceMeters ?? 550;
  const maxTemporalDeltaHours = config.maxTemporalDeltaHours ?? 48.0;
  const minSemanticSimilarity = config.minSemanticSimilarity ?? 0.32;
  const minClusterSize = config.minClusterSize ?? 2;

  const activeReports = reports.filter((r) => r.status !== 'resolved' && r.status !== 'closed');
  if (activeReports.length < minClusterSize) return [];

  const vectors = new Map(
    activeReports.map((rep) => [
      rep.id,
      vectorizer.transform(`${rep.title} ${rep.description} ${rep.category}`, rep.id),
    ])
  );

  const neighborsMap = new Map<string, string[]>();
  for (let i = 0; i < activeReports.length; i += 1) {
    const repA = activeReports[i];
    const neighbors: string[] = [];
    for (let j = 0; j < activeReports.length; j += 1) {
      if (i === j) continue;
      const repB = activeReports[j];
      const dist = calculateHaversineDistance(repA.latitude, repA.longitude, repB.latitude, repB.longitude);
      if (dist > maxSpatialDistanceMeters) continue;

      const timeDelta = calculateTimeDeltaHours(repA.createdAt, repB.createdAt);
      if (!Number.isFinite(timeDelta) || timeDelta > maxTemporalDeltaHours) continue;

      const sim = vectorizer.cosineSimilarity(vectors.get(repA.id)!, vectors.get(repB.id)!);
      const isRelatedDomain =
        repA.category === repB.category ||
        (repA.category === 'Water & Drainage' && repB.category === 'Roads & Traffic') ||
        (repA.category === 'Roads & Traffic' && repB.category === 'Water & Drainage') ||
        (repA.category === 'Power & Lighting' && repB.category === 'Parks & Environment');

      if (sim >= minSemanticSimilarity || (dist <= 250 && isRelatedDomain)) {
        neighbors.push(repB.id);
      }
    }
    neighborsMap.set(repA.id, neighbors);
  }

  const visited = new Set<string>();
  const rawClusters: string[][] = [];

  for (const rep of activeReports) {
    if (visited.has(rep.id)) continue;
    visited.add(rep.id);
    const neighbors = neighborsMap.get(rep.id) ?? [];
    if (neighbors.length < minClusterSize - 1) continue;

    const cluster = [rep.id];
    const queue = [...neighbors];
    while (queue.length > 0) {
      const currentId = queue.shift()!;
      if (!visited.has(currentId)) {
        visited.add(currentId);
        const currentNeighbors = neighborsMap.get(currentId) ?? [];
        if (currentNeighbors.length >= minClusterSize - 1) {
          for (const nId of currentNeighbors) {
            if (!queue.includes(nId) && !cluster.includes(nId)) queue.push(nId);
          }
        }
      }
      if (!cluster.includes(currentId)) cluster.push(currentId);
    }

    if (cluster.length >= minClusterSize) rawClusters.push(cluster);
  }

  const byId = new Map(activeReports.map((r) => [r.id, r]));
  const clusters: SpatioTemporalCluster[] = [];

  rawClusters.forEach((ids, index) => {
    const clusterReports = ids.map((id) => byId.get(id)).filter((r): r is Report => Boolean(r));
    if (clusterReports.length === 0) return;

    const avgLat = clusterReports.reduce((s, r) => s + r.latitude, 0) / clusterReports.length;
    const avgLng = clusterReports.reduce((s, r) => s + r.longitude, 0) / clusterReports.length;
    const maxDist = Math.max(
      ...clusterReports.map((r) => calculateHaversineDistance(avgLat, avgLng, r.latitude, r.longitude))
    );
    const radiusMeters = Math.max(80, maxDist);

    const catCounts = new Map<Report['category'], number>();
    for (const r of clusterReports) {
      catCounts.set(r.category, (catCounts.get(r.category) ?? 0) + 1);
    }
    const primaryCategory =
      Array.from(catCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? clusterReports[0].category;

    const times = clusterReports.map((r) => parseEpochMillis(r.createdAt));
    const spanHours = Math.round(((Math.max(...times) - Math.min(...times)) / 3_600_000) * 10) / 10;

    const hasCritical = clusterReports.some((r) => r.urgency === 'critical');
    const hasHigh = clusterReports.some((r) => r.urgency === 'high');

    const severity =
      hasCritical ? 'critical' : hasHigh || clusterReports.length >= 4 ? 'high' : clusterReports.length >= 3 ? 'medium' : 'low';

    const priority =
      severity === 'critical'
        ? 'P1_CRITICAL'
        : severity === 'high'
          ? 'P2_HIGH'
          : severity === 'medium'
            ? 'P3_MEDIUM'
            : 'P4_LOW';

    const confidence = Math.round(Math.min(0.95, 0.65 + clusterReports.length * 0.08) * 100) / 100;
    const primaryLocation = clusterReports[0].locationName;

    clusters.push({
      clusterId: `CLUSTER-${String(index + 1).padStart(3, '0')}`,
      category: primaryCategory,
      latitude: Math.round(avgLat * 1_000_000) / 1_000_000,
      longitude: Math.round(avgLng * 1_000_000) / 1_000_000,
      radiusMeters,
      reportIds: ids,
      reportCount: clusterReports.length,
      suggestedTitle: `Potential Incident: Concentrated ${primaryCategory} Reports at ${primaryLocation}`,
      severity: severity as SpatioTemporalCluster['severity'],
      priority: priority as SpatioTemporalCluster['priority'],
      confidence,
      evidence: [
        `${clusterReports.length} related community observations submitted within ${radiusMeters}m radius`,
        `Temporal correlation: Reported across a ${spanHours > 0 ? spanHours : 0.5}-hour window`,
        `Primary location: ${primaryLocation}`,
        `Correlated observations: ${clusterReports.slice(0, 3).map((r) => `"${r.title}"`).join(', ')}`,
      ],
      timeSpanHours: spanHours,
    });
  });

  return clusters;
}

function buildDatasets(): Record<string, Report[]> {
  const rnd = mulberry(1234);
  const titles = [
    'Broken water pipeline flooding street',
    'Large pothole damaging vehicles',
    'Overflowing drain waterlogging crossing',
    'Streetlight failure avenue darkness',
    'Garbage dump spreading stench colony',
  ];
  const random120: Report[] = [];
  for (let i = 0; i < 120; i += 1) {
    random120.push(
      makeReport({
        title: titles[i % titles.length],
        description: `Report ${i} civic issue flooding damaged road water leakage street market crossing`,
        category: CATEGORIES[Math.floor(rnd() * CATEGORIES.length)],
        latitude: 26.8 + rnd() * 0.3,
        longitude: 75.65 + rnd() * 0.3,
        citizenId: `USER-${i % 9}`,
        status: i % 11 === 0 ? 'resolved' : 'submitted',
        urgency: (['low', 'medium', 'high', 'critical'] as const)[i % 4],
        createdAt: new Date(Date.now() - Math.floor(rnd() * 30) * 86_400_000 - i * 60_000).toISOString(),
        updatedAt: new Date(Date.now() - Math.floor(rnd() * 30) * 86_400_000).toISOString(),
      })
    );
  }

  const antimeridian: Report[] = [
    makeReport({ latitude: 0, longitude: 179.999, title: 'Flooded coastal road', description: 'Coastal road flooding waterlogging submerged lane vehicles' }),
    makeReport({ latitude: 0.001, longitude: -179.999, title: 'Coastal road flooded', description: 'Coastal road flooding waterlogging submerged lane traffic halted' }),
    makeReport({ latitude: 0, longitude: 180, title: 'Flooded coastal highway', description: 'Coastal highway flooding waterlogging submerged service lane near beach' }),
    makeReport({ latitude: -0.001, longitude: -180, title: 'Waterlogged coastal street', description: 'Coastal street waterlogging flooded homes near shoreline embankment' }),
    makeReport({ latitude: 65, longitude: 179.99, title: 'Broken harbour pipeline', description: 'Harbour pipeline burst flooding dock road with seawater leakage' }),
    makeReport({ latitude: 65.001, longitude: -179.99, title: 'Harbour pipeline leak', description: 'Pipeline leak harbour dock flooding road seawater burst main' }),
    makeReport({ latitude: 0, longitude: 0, title: 'Unrelated inland issue', description: 'Inland park bench damaged by fallen tree branch during storm' }),
  ];

  const polar: Report[] = [
    makeReport({ latitude: 89.9, longitude: 0, title: 'Ice blocked polar road', description: 'Polar road blocked by ice sheet vehicles stranded snowdrift' }),
    makeReport({ latitude: 89.99, longitude: 120, title: 'Polar road ice blockage', description: 'Ice blockage polar route snowdrift vehicles stranded blizzard' }),
    makeReport({ latitude: 89.95, longitude: -120, title: 'Snowdrift blocks arctic lane', description: 'Snowdrift arctic lane ice blockage stranded vehicles polar station' }),
    makeReport({ latitude: -89.9, longitude: 45, title: 'Antarctic station road ice', description: 'Antarctic station road ice snowdrift blocked supply vehicles route' }),
    makeReport({ latitude: -89.99, longitude: -45, title: 'Ice sheet station access', description: 'Ice sheet access route station snowdrift blocked vehicles antarctic' }),
  ];

  const outOfRange: Report[] = [
    makeReport({ latitude: 999, longitude: 999, title: 'Broken pipeline flooding', description: 'Pipeline burst flooding street homes waterlogging severe' }),
    makeReport({ latitude: Number.NaN, longitude: 75.78, title: 'Pipeline flooding street', description: 'Pipeline burst flooding street waterlogging homes severe leakage' }),
    makeReport({ latitude: 26.91, longitude: Number.NaN, title: 'Burst pipeline waterlogging', description: 'Burst pipeline flooding street waterlogging leakage homes' }),
    makeReport({ latitude: -999, longitude: 0, title: 'Flooding burst main', description: 'Burst main pipeline flooding street waterlogging severe burst' }),
    makeReport({ latitude: 26.91, longitude: 75.78, title: 'Pipeline burst flooding road', description: 'Pipeline burst flooding road street waterlogging leakage market' }),
    makeReport({ latitude: 26.9105, longitude: 75.7805, title: 'Flooding from burst pipeline', description: 'Flooding burst pipeline road waterlogging street market leakage' }),
  ];

  const lattice: Report[] = [];
  for (let k = 0; k < 5; k += 1) {
    lattice.push(
      makeReport({
        latitude: 26.9 + k * 0.00496,
        longitude: 75.78 + k * 0.0055,
        title: 'Identical lattice civic report',
        description: 'Identical civic report lattice boundary testing spatial cell edges flooding road',
        createdAt: new Date(Date.now() - k * 48 * 3_600_000).toISOString(),
        updatedAt: new Date(Date.now() - k * 48 * 3_600_000).toISOString(),
      })
    );
  }
  lattice.push(
    makeReport({
      latitude: 26.9,
      longitude: 75.78,
      title: 'Completely different park topic',
      description: 'Fallen leaves covering park fountain benches autumn ducks swimming pond',
      category: 'Parks & Environment',
    })
  );

  const asymmetry: Report[] = [
    makeReport({
      category: 'Power & Lighting',
      title: 'Sparking electricity pole',
      description: 'Electricity pole sparking wires showering sparks over footpath near school gate evening',
      latitude: 26.91,
      longitude: 75.78,
    }),
    makeReport({
      category: 'Parks & Environment',
      title: 'Overgrown garden hedge',
      description: 'Untrimmed ornamental hedge shrubs blocking garden fountain view municipal park lawn',
      latitude: 26.911,
      longitude: 75.781,
    }),
    makeReport({
      category: 'Water & Drainage',
      title: 'Burst water pipeline',
      description: 'Water pipeline burst flooding residential street knee deep sewage mixing drinking supply line',
      latitude: 26.93,
      longitude: 75.8,
    }),
    makeReport({
      category: 'Roads & Traffic',
      title: 'Sunken road crater',
      description: 'Deep crater sinkhole collapsing asphalt carriageway buses tilting dangerously near junction',
      latitude: 26.931,
      longitude: 75.801,
      citizenId: 'USER-B',
    }),
  ];

  return { random120, antimeridian, polar, outOfRange, lattice, asymmetry };
}

const CONFIGS: Array<{ name: string; config: ClusteringConfig }> = [
  { name: 'defaults', config: {} },
  { name: 'hotspot', config: { maxSpatialDistanceMeters: 550, maxTemporalDeltaHours: 720, minSemanticSimilarity: 0.3, minClusterSize: 2 } },
  { name: 'recurring', config: { maxSpatialDistanceMeters: 600, maxTemporalDeltaHours: 720, minSemanticSimilarity: 0.3, minClusterSize: 2 } },
  { name: 'strict-time', config: { maxSpatialDistanceMeters: 550, maxTemporalDeltaHours: 48, minSemanticSimilarity: 0.32, minClusterSize: 3 } },
  { name: 'near-only', config: { maxSpatialDistanceMeters: 250, maxTemporalDeltaHours: 48, minSemanticSimilarity: 0.32, minClusterSize: 2 } },
  { name: 'wide', config: { maxSpatialDistanceMeters: 1000, maxTemporalDeltaHours: 720, minSemanticSimilarity: 0.3, minClusterSize: 2 } },
];

describe('Phase 5B.2 — clustering grid equivalence vs brute-force oracle', () => {
  for (const [datasetName, reports] of Object.entries(buildDatasets())) {
    for (const { name, config } of CONFIGS) {
      it(`grid == oracle: ${datasetName} / ${name}`, () => {
        const vectorizer = new TfIdfVectorizer();
        vectorizer.fit(
          reports.map((r) => ({ id: r.id, text: `${r.title} ${r.description} ${r.category} ${r.locationName}` }))
        );
        const actual = detectIncidentClusters(vectorizer, reports, config);
        const expected = referenceDetectIncidentClusters(vectorizer, reports, config);
        assert.deepEqual(actual, expected);
      });
    }
  }
});

describe('Phase 5B.2 — duplicate vector caching equivalence', () => {
  it('precomputed vectors produce identical results to per-pair transforms', () => {
    const reports = [
      makeReport({ title: 'Overflowing drain chowk', description: 'Drain overflow waterlogging chowk flooding crossing area severe' }),
      makeReport({
        title: 'Blocked drain chowk flooding',
        description: 'Blocked drain chowk waterlogging dirty stagnant water flooding crossing junction',
        latitude: 26.9104,
        longitude: 75.7804,
        citizenId: 'USER-B',
      }),
      makeReport({
        title: 'Broken park bench',
        description: 'Park bench slats broken wooden seat vandalised near fountain garden lawn',
        category: 'Parks & Environment',
        latitude: 26.92,
        longitude: 75.79,
      }),
    ];
    const vectorizer = new TfIdfVectorizer();
    vectorizer.fit(reports.map((r) => ({ id: r.id, text: `${r.title} ${r.description} ${r.category} ${r.locationName}` })));
    const vectors = new Map(
      reports.map((r) => [r.id, vectorizer.transform(`${r.title} ${r.description} ${r.locationName}`, r.id)])
    );
    const withoutCache = findSimilarAndDuplicateReports(vectorizer, reports[0], reports, 0.3);
    const withCache = findSimilarAndDuplicateReports(vectorizer, reports[0], reports, 0.3, vectors);
    assert.deepEqual(withCache, withoutCache);
  });
});

describe('Phase 5B.2 — near-default-pin hardening (service level)', () => {
  const jitterNear = (overrides: Partial<Report> = {}) =>
    makeReport({
      category: 'Power & Lighting',
      title: 'Streetlight sparking walkway',
      description: 'Streetlight pole sparking over walkway endangering pedestrians at night near plaza',
      latitude: 28.6145,
      longitude: 77.2091,
      createdAt: daysAgo(4),
      updatedAt: daysAgo(4),
      citizenId: 'USER-B',
      ...overrides,
    });

  const legitTrio = () => [
    makeReport({
      category: 'Power & Lighting',
      title: 'Streetlight pole sparking north plaza',
      description: 'Electric streetlight pole sparking near north plaza walkway endangering pedestrians at night',
      latitude: 28.6152,
      longitude: 77.2091,
      createdAt: daysAgo(1),
      updatedAt: daysAgo(1),
    }),
    makeReport({
      category: 'Power & Lighting',
      title: 'Power pole sparking plaza walkway',
      description: 'Power pole exposed sparking wires plaza walkway threatening passersby after dark',
      latitude: 28.6154,
      longitude: 77.2093,
      createdAt: daysAgo(2),
      updatedAt: daysAgo(2),
      citizenId: 'USER-B',
    }),
    makeReport({
      category: 'Power & Lighting',
      title: 'Spark from electricity pole plaza',
      description: 'Sparks from electricity pole plaza lighting column scaring evening pedestrians daily',
      latitude: 28.615,
      longitude: 77.2089,
      createdAt: daysAgo(3),
      updatedAt: daysAgo(3),
    }),
  ];

  it('exact default point still counts as defaultPin for every source', () => {
    const service = new HotspotService();
    const reports = [
      makeReport({ latitude: 28.6142, longitude: 77.2091, locationSource: 'gps' }),
      makeReport({ latitude: 28.6142, longitude: 77.2091, locationSource: 'preset', locationAccuracyMeters: null }),
    ];
    const result = service.identifyHotspots(reports, { days: 365 });
    assert.equal(result.meta.excludedDefaultPinCount, 2);
    assert.equal(result.meta.excludedNearDefaultPinCount, 0);
    assert.deepEqual(result.hotspots, []);
  });

  it('jittered gps within 50m is downgraded to near-default uncertain, never geometry', () => {
    const service = new HotspotService();
    assert.ok(calculateHaversineDistance(28.6145, 77.2091, 28.6142, 77.2091) <= 50);
    const reports = [
      jitterNear({ latitude: 28.6145, longitude: 77.2091 }),
      jitterNear({ latitude: 28.6142, longitude: 77.2095, citizenId: 'USER-A' }),
      jitterNear({ latitude: 28.614, longitude: 77.2089 }),
    ];
    const result = service.identifyHotspots(reports, { days: 365 });
    assert.equal(result.meta.excludedNearDefaultPinCount, 3);
    assert.equal(result.meta.excludedUncertainCount, 0);
    assert.equal(result.meta.excludedDefaultPinCount, 0);
    assert.deepEqual(result.hotspots, []);
  });

  it('band boundary: 50m jitter downgraded, 56m jitter stays eligible', () => {
    const service = new HotspotService();
    const at50 = service.identifyHotspots(
      [makeReport({ latitude: 28.61465, longitude: 77.2091 })],
      { days: 365 }
    );
    assert.equal(calculateHaversineDistance(28.61465, 77.2091, 28.6142, 77.2091), 50);
    assert.equal(at50.meta.excludedNearDefaultPinCount, 1);

    const at56 = service.identifyHotspots(
      [makeReport({ latitude: 28.6147, longitude: 77.2091 })],
      { days: 365 }
    );
    assert.ok(calculateHaversineDistance(28.6147, 77.2091, 28.6142, 77.2091) > 50);
    assert.equal(at56.meta.excludedNearDefaultPinCount, 0);
    assert.equal(at56.meta.excludedUncertainCount, 0);
  });

  it('preset jitter stays plain uncertain (not near-default counted)', () => {
    const service = new HotspotService();
    const result = service.identifyHotspots(
      [makeReport({ latitude: 28.6145, longitude: 77.2091, locationSource: 'preset', locationAccuracyMeters: null })],
      { days: 365 }
    );
    assert.equal(result.meta.excludedUncertainCount, 1);
    assert.equal(result.meta.excludedNearDefaultPinCount, 0);
  });

  it('legitimate reports outside the band form a hotspot; near-default support never moves geometry', () => {
    const service = new HotspotService();
    const reports = [...legitTrio(), jitterNear()];
    const strict = service.identifyHotspots(reports, { days: 365, minIndependent: 3 });
    assert.equal(strict.hotspots.length, 1);
    assert.equal(strict.hotspots[0].totalReportCount, 3);
    assert.ok(
      calculateHaversineDistance(strict.hotspots[0].centerLat, strict.hotspots[0].centerLon, 28.6142, 77.2091) > 50
    );

    const inclusive = service.identifyHotspots(reports, { days: 365, minIndependent: 3, includeUncertain: true });
    assert.equal(inclusive.hotspots.length, 1);
    assert.ok(inclusive.hotspots[0].totalReportCount >= 4, 'near-default report may attach as uncertain support');
    assert.equal(inclusive.hotspots[0].centerLat, strict.hotspots[0].centerLat);
    assert.equal(inclusive.hotspots[0].centerLon, strict.hotspots[0].centerLon);
    assert.equal(inclusive.hotspots[0].radiusMeters, strict.hotspots[0].radiusMeters);
    assert.ok(
      inclusive.hotspots[0].dataQuality.dataQualityNotes.some((n) => n.includes('default point')),
      'near-default downgrade must be disclosed in data-quality notes'
    );
  });

  it('client-declared accuracy does not rescue a near-default claim', () => {
    const service = new HotspotService();
    const result = service.identifyHotspots(
      [makeReport({ latitude: 28.6145, longitude: 77.2091, locationSource: 'gps', locationAccuracyMeters: 1 })],
      { days: 365 }
    );
    assert.equal(result.meta.excludedNearDefaultPinCount, 1);
  });
});

function mockRes() {
  const res: any = {
    statusCode: 0,
    body: undefined,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
  };
  return res;
}

describe('Phase 5B.2 — server error middleware', () => {
  it('5xx is generic in every environment and never leaks message or stack', () => {
    const secret = 'connect failed db=/var/data/scip.db token=supersecretvalue';
    const original = console.error;
    const captured: string[] = [];
    console.error = (...args: unknown[]) => {
      captured.push(args.map(String).join(' '));
    };
    try {
      for (const level of ['silent', 'info', 'error'] as const) {
        const middleware = createServerErrorMiddleware(level);
        const err = new Error(secret);
        err.stack = `Error: ${secret}\n    at internal (secret.ts:1:1)`;
        const res = mockRes();
        middleware(err, {} as any, res, (() => {}) as any);
        assert.equal(res.statusCode, 500);
        assert.deepEqual(res.body, { error: 'Internal server error' });
        assert.ok(!JSON.stringify(res.body).includes('supersecretvalue'));
        assert.ok(!JSON.stringify(res.body).includes('secret.ts'));
      }
    } finally {
      console.error = original;
    }
    // silent level logs nothing; info/error keep diagnostics server-side only.
    assert.equal(captured.length, 2);
  });

  it('5xx diagnostics go to the server log only (with stack), never the response', () => {
    const middleware = createServerErrorMiddleware('error');
    const captured: string[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
      captured.push(args.map(String).join(' '));
    };
    try {
      const err = new Error('boom internal detail');
      const res = mockRes();
      middleware(err, {} as any, res, (() => {}) as any);
      assert.deepEqual(res.body, { error: 'Internal server error' });
    } finally {
      console.error = original;
    }
    assert.ok(captured.some((line) => line.includes('boom internal detail')), 'server log keeps diagnostics');
    assert.ok(captured.some((line) => line.includes('stack')), 'server log keeps stack for debugging');
  });

  it('sub-500 intentional messages are preserved', () => {
    const middleware = createServerErrorMiddleware('silent');
    const corsRes = mockRes();
    middleware(new Error('Origin not permitted by CORS policy'), {} as any, corsRes, (() => {}) as any);
    assert.equal(corsRes.statusCode, 403);
    assert.deepEqual(corsRes.body, { error: 'Origin not permitted by CORS policy' });

    const badRequest = Object.assign(new Error('Unexpected token in JSON'), { status: 400 });
    const badRes = mockRes();
    middleware(badRequest, {} as any, badRes, (() => {}) as any);
    assert.equal(badRes.statusCode, 400);
    assert.deepEqual(badRes.body, { error: 'Unexpected token in JSON' });
  });
});

describe('Phase 5B.2 — performance smoke', () => {
  it('1,000 geographically spread eligible reports complete quickly (grid bucketing)', () => {
    const rnd = mulberry(42);
    const reports: Report[] = [];
    for (let i = 0; i < 1000; i += 1) {
      const cluster = i % 30;
      reports.push(
        makeReport({
          title: `Broken pipeline flooding street ${i % 20}`,
          description: 'Water pipeline burst flooding street near market causing waterlogging civic issue report',
          category: CATEGORIES[i % CATEGORIES.length],
          latitude: 26.85 + (cluster % 6) * 0.03 + (rnd() - 0.5) * 0.0015,
          longitude: 75.7 + Math.floor(cluster / 6) * 0.03 + (rnd() - 0.5) * 0.0015,
          citizenId: `USER-${i % 25}`,
          locationSource: i % 4 === 0 ? 'manual_map' : 'gps',
          createdAt: daysAgo(Math.floor(rnd() * 60)),
          updatedAt: daysAgo(Math.floor(rnd() * 60)),
        })
      );
    }
    const service = new HotspotService();
    const started = Date.now();
    const result = service.identifyHotspots(reports, { days: 365, minIndependent: 3 });
    const elapsed = Date.now() - started;
    assert.equal(result.meta.scopedReportCount, 1000);
    assert.ok(elapsed < 3_000, `1,000-report hotspot run took ${elapsed}ms`);
  });
});
