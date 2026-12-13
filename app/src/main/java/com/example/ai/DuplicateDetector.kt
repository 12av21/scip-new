package com.example.ai

import com.example.model.Report
import com.example.model.SimilarReportMatch
import java.time.Instant
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.round
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

data class DuplicateDetectionResult(
    val topSimilar: List<SimilarReportMatch>,
    val duplicateProbability: Double,
    val highestMatch: SimilarReportMatch?,
    val evidence: List<String>
)

/**
 * SCIP AI/ML Foundation - Spatio-Temporal & Semantic Duplicate Detection Engine
 */
object DuplicateDetector {

    fun calculateHaversineDistance(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Int {
        val earthRadius = 6371000.0
        val dLat = (lat2 - lat1) * PI / 180.0
        val dLon = (lon2 - lon1) * PI / 180.0
        val a = sin(dLat / 2) * sin(dLat / 2) +
            cos(lat1 * PI / 180.0) * cos(lat2 * PI / 180.0) *
            sin(dLon / 2) * sin(dLon / 2)
        val c = 2 * atan2(sqrt(a), sqrt(1 - a))
        return (earthRadius * c).roundToInt()
    }

    fun calculateTimeDeltaHours(timeA: String, timeB: String): Double {
        val msA = parseEpochMillis(timeA)
        val msB = parseEpochMillis(timeB)
        val diffHours = abs(msA - msB) / 3_600_000.0
        return round(diffHours * 10.0) / 10.0
    }

    fun parseEpochMillis(iso: String): Long = try {
        Instant.parse(iso).toEpochMilli()
    } catch (_: Exception) {
        System.currentTimeMillis()
    }

    fun findSimilarAndDuplicateReports(
        targetReport: Report,
        allReports: List<Report>,
        thresholdSimilarity: Double = 0.30
    ): DuplicateDetectionResult {
        val vectorizer = TfIdfVectorizer.global
        val targetText = "${targetReport.title} ${targetReport.description} ${targetReport.locationName}"
        val targetVec = vectorizer.transform(targetText, targetReport.id)

        val matches = mutableListOf<SimilarReportMatch>()

        for (report in allReports) {
            if (report.id == targetReport.id) continue

            val reportText = "${report.title} ${report.description} ${report.locationName}"
            val reportVec = vectorizer.transform(reportText, report.id)

            val textSim = vectorizer.cosineSimilarity(targetVec, reportVec)
            val distanceMeters = calculateHaversineDistance(
                targetReport.latitude, targetReport.longitude,
                report.latitude, report.longitude
            )
            val timeDeltaHours = calculateTimeDeltaHours(targetReport.createdAt, report.createdAt)
            val matchingTerms = vectorizer.getMatchingTerms(targetVec, reportVec, 4)

            val spatialFactor = max(0.0, 1.0 - distanceMeters / 300.0)
            val temporalFactor = max(0.0, 1.0 - timeDeltaHours / 48.0)
            val categoryFactor = if (targetReport.category == report.category) 1.0 else 0.4

            val dupScore = ((textSim * 0.50) + (spatialFactor * 0.35) + (temporalFactor * 0.15)) * categoryFactor
            val isDuplicate = dupScore >= 0.70 || (distanceMeters <= 50 && timeDeltaHours <= 12.0 && textSim >= 0.55)

            if (textSim >= thresholdSimilarity || distanceMeters <= 200) {
                matches.add(
                    SimilarReportMatch(
                        reportId = report.id,
                        reportTitle = report.title,
                        category = report.category,
                        similarityScore = round(textSim * 1000.0) / 1000.0,
                        distanceMeters = distanceMeters,
                        timeDeltaHours = timeDeltaHours,
                        matchingTerms = matchingTerms,
                        isPotentialDuplicate = isDuplicate,
                        duplicateScore = round(dupScore * 10000.0) / 10000.0
                    )
                )
            }
        }

        matches.sortByDescending { it.similarityScore }
        val topSimilar = matches.take(5)
        val highestMatch = topSimilar.firstOrNull { it.isPotentialDuplicate } ?: topSimilar.firstOrNull()

        val evidence = mutableListOf<String>()
        val duplicateProbability: Double

        if (highestMatch != null) {
            if (highestMatch.isPotentialDuplicate) {
                duplicateProbability = round(highestMatch.duplicateScore.coerceIn(0.70, 0.95) * 100.0) / 100.0
                evidence.add("High spatial proximity: ${highestMatch.distanceMeters}m from Report ${highestMatch.reportId}")
                evidence.add("Temporal window: within ${highestMatch.timeDeltaHours} hours of prior submission")
                if (highestMatch.matchingTerms.isNotEmpty()) {
                    evidence.add("Key shared terms: ${highestMatch.matchingTerms.joinToString(", ")}")
                }
                evidence.add("AI Interpretation: Potential duplicate citizen report regarding the same underlying ground event")
            } else {
                duplicateProbability = round(highestMatch.duplicateScore.coerceIn(0.0, 0.69) * 100.0) / 100.0
                evidence.add("Related reports identified in vicinity (${highestMatch.distanceMeters}m), distinct observations")
            }
        } else {
            duplicateProbability = 0.0
            evidence.add("No immediate duplicate reports detected within standard spatial/temporal window.")
        }

        return DuplicateDetectionResult(
            topSimilar = topSimilar,
            duplicateProbability = duplicateProbability,
            highestMatch = highestMatch,
            evidence = evidence
        )
    }
}
