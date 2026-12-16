import type {
  IncidentPriority,
  IncidentSeverity,
  Report,
  SpatioTemporalCluster,
} from '../models/types.js';
import { calculateHaversineDistance, calculateTimeDeltaHours, parseEpochMillis } from './duplicateDetector.js';
import type { TfIdfVectorizer } from './tfidf.js';

export interface ClusteringConfig {
  maxSpatialDistanceMeters?: number;
  maxTemporalDeltaHours?: number;
  minSemanticSimilarity?: number;
  minClusterSize?: number;
}

export function detectIncidentClusters(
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

  // Spatial grid bucketing (Phase 5B.2): the neighbor predicate below
  // requires haversine distance <= maxSpatialDistanceMeters BEFORE any
  // temporal or semantic check, so TF-IDF similarity cannot connect a pair
  // farther apart than that. Any connectable pair therefore satisfies
  // |dLat| <= reach and |dLon| <= reach / cos(boundLat) (see the asin safety
  // factor below), so its reports lie in the same or an adjacent grid cell
  // (longitude wraps at the antimeridian). Checking only the 3x3 neighboring
  // cells is a superset of the original O(n^2) candidate pairs, and every
  // candidate is still evaluated with the exact original predicate, in the
  // exact original (index) order. Reports with non-finite or out-of-range
  // coordinates cannot occur via ingestion-validated paths; they are kept
  // in an overflow set compared against every report, so the original
  // predicate is still evaluated for them bit-for-bit.
  const reachMeters = maxSpatialDistanceMeters + 1; // haversine() rounds to the nearest metre
  const latCellDeg = (reachMeters / 6371000) * (180 / Math.PI);
  let maxAbsLatDeg = 0;
  for (const rep of activeReports) {
    if (Number.isFinite(rep.latitude) && Math.abs(rep.latitude) <= 90) {
      maxAbsLatDeg = Math.max(maxAbsLatDeg, Math.abs(rep.latitude));
    }
  }
  const lonBoundLatDeg = Math.min(90, maxAbsLatDeg + latCellDeg);
  const cosMin = Math.cos((lonBoundLatDeg * Math.PI) / 180);
  // sin(dLon/2) <= sin(reach/2R)/cosMin; for cosMin >= 0.01 the asin
  // correction is < 1.00001, far inside the 1.05 factor. Near the poles
  // (cosMin < 0.01) fall back to a single longitude cell: always safe.
  const rawLonCellDeg = cosMin >= 0.01 ? (latCellDeg * 1.05) / cosMin : 360;
  const lonCellCount = Math.max(1, Math.floor(360 / rawLonCellDeg));
  const lonCellDeg = 360 / lonCellCount;

  const grid = new Map<string, number[]>();
  const overflowIndices: number[] = [];
  const cellOf = (rep: Report): { latCell: number; lonCell: number } | null => {
    if (
      !Number.isFinite(rep.latitude) ||
      !Number.isFinite(rep.longitude) ||
      rep.latitude < -90 ||
      rep.latitude > 90 ||
      rep.longitude < -180 ||
      rep.longitude > 180
    ) {
      return null;
    }
    const normalizedLon = (((rep.longitude + 540) % 360) + 360) % 360 - 180;
    const lonCell = Math.min(lonCellCount - 1, Math.max(0, Math.floor((normalizedLon + 180) / lonCellDeg)));
    return { latCell: Math.floor(rep.latitude / latCellDeg), lonCell };
  };
  const cells: Array<{ latCell: number; lonCell: number } | null> = activeReports.map((rep, index) => {
    const cell = cellOf(rep);
    if (!cell) {
      overflowIndices.push(index);
      return null;
    }
    const key = `${cell.latCell},${cell.lonCell}`;
    const bucket = grid.get(key);
    if (bucket) bucket.push(index);
    else grid.set(key, [index]);
    return cell;
  });

  const neighborsMap = new Map<string, string[]>();
  for (let i = 0; i < activeReports.length; i += 1) {
    const repA = activeReports[i];
    const cell = cells[i];
    // Overflow reports compare against every report; valid reports compare
    // against overflow reports plus their 3x3 neighboring cells.
    const candidateIndices = cell
      ? new Set<number>(overflowIndices)
      : new Set<number>(activeReports.map((_, idx) => idx));
    if (cell) {
      const lonCells = new Set<number>();
      for (let dLon = -1; dLon <= 1; dLon += 1) {
        lonCells.add((((cell.lonCell + dLon) % lonCellCount) + lonCellCount) % lonCellCount);
      }
      for (let dLat = -1; dLat <= 1; dLat += 1) {
        for (const lonCell of lonCells) {
          const bucket = grid.get(`${cell.latCell + dLat},${lonCell}`);
          if (bucket) for (const idx of bucket) candidateIndices.add(idx);
        }
      }
    }
    candidateIndices.delete(i);
    const orderedCandidates = [...candidateIndices].sort((a, b) => a - b);

    const neighbors: string[] = [];
    for (const j of orderedCandidates) {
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
    const clusterSet = new Set<string>(cluster);
    // Set mirrors the original queue.includes()/cluster.includes() checks
    // (their union) and an index pointer replaces shift(); dequeue order,
    // push order and cluster contents are unchanged.
    const queue = [...neighbors];
    const queuedOrClustered = new Set<string>([...queue, ...cluster]);
    let queueHead = 0;
    while (queueHead < queue.length) {
      const currentId = queue[queueHead];
      queueHead += 1;
      if (!visited.has(currentId)) {
        visited.add(currentId);
        const currentNeighbors = neighborsMap.get(currentId) ?? [];
        if (currentNeighbors.length >= minClusterSize - 1) {
          for (const nId of currentNeighbors) {
            if (!queuedOrClustered.has(nId)) {
              queue.push(nId);
              queuedOrClustered.add(nId);
            }
          }
        }
      }
      if (!clusterSet.has(currentId)) {
        cluster.push(currentId);
        clusterSet.add(currentId);
      }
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
    if (times.some((time) => !Number.isFinite(time))) return;
    const spanHours = Math.round(((Math.max(...times) - Math.min(...times)) / 3_600_000) * 10) / 10;

    const hasCritical = clusterReports.some((r) => r.urgency === 'critical');
    const hasHigh = clusterReports.some((r) => r.urgency === 'high');

    const severity: IncidentSeverity = hasCritical
      ? 'critical'
      : hasHigh || clusterReports.length >= 4
        ? 'high'
        : clusterReports.length >= 3
          ? 'medium'
          : 'low';

    const priority: IncidentPriority =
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
      severity,
      priority,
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
