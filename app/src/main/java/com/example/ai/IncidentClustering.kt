package com.example.ai

import com.example.model.IncidentPriority
import com.example.model.IncidentSeverity
import com.example.model.Report
import com.example.model.ReportCategory
import com.example.model.ReportStatus
import com.example.model.SpatioTemporalCluster
import com.example.model.UrgencyLevel
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round
import kotlin.math.roundToInt

/**
 * SCIP AI/ML Foundation - Spatio-Temporal DBSCAN Incident Clustering Engine
 * Adheres to Responsible AI: "A citizen report is an observation. An AI-generated incident is an analytical interpretation."
 */
object IncidentClustering {

    data class Config(
        val maxSpatialDistanceMeters: Int = 550,
        val maxTemporalDeltaHours: Double = 48.0,
        val minSemanticSimilarity: Double = 0.32,
        val minClusterSize: Int = 2
    )

    fun detectIncidentClusters(
        reports: List<Report>,
        config: Config = Config()
    ): List<SpatioTemporalCluster> {
        val activeReports = reports.filter {
            it.status != ReportStatus.RESOLVED && it.status != ReportStatus.CLOSED
        }
        if (activeReports.size < config.minClusterSize) return emptyList()

        val vectorizer = TfIdfVectorizer.global
        val vectors = activeReports.associate { rep ->
            rep.id to vectorizer.transform("${rep.title} ${rep.description} ${rep.category.displayName}", rep.id)
        }

        val neighborsMap = mutableMapOf<String, List<String>>()
        for (i in activeReports.indices) {
            val repA = activeReports[i]
            val neighbors = mutableListOf<String>()
            for (j in activeReports.indices) {
                if (i == j) continue
                val repB = activeReports[j]

                val dist = DuplicateDetector.calculateHaversineDistance(
                    repA.latitude, repA.longitude, repB.latitude, repB.longitude
                )
                if (dist > config.maxSpatialDistanceMeters) continue

                val timeDelta = DuplicateDetector.calculateTimeDeltaHours(repA.createdAt, repB.createdAt)
                if (timeDelta > config.maxTemporalDeltaHours) continue

                val sim = vectorizer.cosineSimilarity(vectors[repA.id]!!, vectors[repB.id]!!)
                val isRelatedDomain = repA.category == repB.category ||
                    (repA.category == ReportCategory.WATER_DRAINAGE && repB.category == ReportCategory.ROADS_TRAFFIC) ||
                    (repA.category == ReportCategory.ROADS_TRAFFIC && repB.category == ReportCategory.WATER_DRAINAGE) ||
                    (repA.category == ReportCategory.POWER_LIGHTING && repB.category == ReportCategory.PARKS_ENVIRONMENT)

                if (sim >= config.minSemanticSimilarity || (dist <= 250 && isRelatedDomain)) {
                    neighbors.add(repB.id)
                }
            }
            neighborsMap[repA.id] = neighbors
        }

        val visited = mutableSetOf<String>()
        val rawClusters = mutableListOf<List<String>>()

        for (rep in activeReports) {
            if (!visited.add(rep.id)) continue
            val neighbors = neighborsMap[rep.id].orEmpty()
            if (neighbors.size < config.minClusterSize - 1) continue

            val cluster = mutableListOf(rep.id)
            val queue = ArrayDeque(neighbors)
            while (queue.isNotEmpty()) {
                val currentId = queue.removeFirst()
                if (visited.add(currentId)) {
                    val currentNeighbors = neighborsMap[currentId].orEmpty()
                    if (currentNeighbors.size >= config.minClusterSize - 1) {
                        for (nId in currentNeighbors) {
                            if (nId !in queue && nId !in cluster) queue.addLast(nId)
                        }
                    }
                }
                if (currentId !in cluster) cluster.add(currentId)
            }
            if (cluster.size >= config.minClusterSize) {
                rawClusters.add(cluster)
            }
        }

        val reportsById = activeReports.associateBy { it.id }
        return rawClusters.mapIndexedNotNull { index, ids ->
            val clusterReports = ids.mapNotNull { reportsById[it] }
            if (clusterReports.isEmpty()) return@mapIndexedNotNull null

            val avgLat = clusterReports.map { it.latitude }.average()
            val avgLng = clusterReports.map { it.longitude }.average()
            val maxDist = clusterReports.maxOfOrNull {
                DuplicateDetector.calculateHaversineDistance(avgLat, avgLng, it.latitude, it.longitude)
            } ?: 80
            val radiusMeters = max(80, maxDist)

            val primaryCategory = clusterReports.groupingBy { it.category }.eachCount()
                .maxByOrNull { it.value }?.key ?: clusterReports.first().category

            val times = clusterReports.map { DuplicateDetector.parseEpochMillis(it.createdAt) }
            val spanHours = round((((times.maxOrNull() ?: 0L) - (times.minOrNull() ?: 0L)) / 3_600_000.0) * 10.0) / 10.0

            val hasCritical = clusterReports.any { it.urgency == UrgencyLevel.CRITICAL }
            val hasHigh = clusterReports.any { it.urgency == UrgencyLevel.HIGH }
            val severity = when {
                hasCritical -> IncidentSeverity.CRITICAL
                hasHigh || clusterReports.size >= 4 -> IncidentSeverity.HIGH
                clusterReports.size >= 3 -> IncidentSeverity.MEDIUM
                else -> IncidentSeverity.LOW
            }
            val priority = when (severity) {
                IncidentSeverity.CRITICAL -> IncidentPriority.P1_CRITICAL
                IncidentSeverity.HIGH -> IncidentPriority.P2_HIGH
                IncidentSeverity.MEDIUM -> IncidentPriority.P3_MEDIUM
                IncidentSeverity.LOW -> IncidentPriority.P4_LOW
            }

            val confidence = round(min(0.95, 0.65 + clusterReports.size * 0.08) * 100.0) / 100.0
            val primaryLocation = clusterReports.first().locationName
            val suggestedTitle = "Potential Incident: Concentrated ${primaryCategory.displayName} Reports at $primaryLocation"
            val evidence = listOf(
                "${clusterReports.size} related community observations submitted within ${radiusMeters}m radius",
                "Temporal correlation: Reported across a ${if (spanHours > 0) spanHours else 0.5}-hour window",
                "Primary location: $primaryLocation",
                "Correlated observations: ${clusterReports.take(3).joinToString(", ") { "\"${it.title}\"" }}"
            )

            SpatioTemporalCluster(
                clusterId = "CLUSTER-${(index + 1).toString().padStart(3, '0')}",
                category = primaryCategory,
                latitude = (avgLat * 1_000_000.0).roundToInt() / 1_000_000.0,
                longitude = (avgLng * 1_000_000.0).roundToInt() / 1_000_000.0,
                radiusMeters = radiusMeters,
                reportIds = ids,
                reportCount = clusterReports.size,
                suggestedTitle = suggestedTitle,
                severity = severity,
                priority = priority,
                confidence = confidence,
                evidence = evidence,
                timeSpanHours = spanHours
            )
        }
    }
}
