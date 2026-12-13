package com.example.ai

import com.example.model.IncidentPriority
import com.example.model.Report
import com.example.model.ReportCategory
import com.example.model.RiskFactor
import com.example.model.RiskScore
import com.example.model.UrgencyLevel
import java.time.Instant
import java.util.Locale
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * SCIP AI/ML Foundation - Explainable Priority & Risk Scoring Engine
 */
object RiskScorer {

    fun computeExplainableRisk(
        entityType: String,
        entityId: String,
        reports: List<Report>,
        locationName: String,
        isRecurrentHotspot: Boolean = false,
        declaredUrgency: UrgencyLevel? = null,
        inferredUrgencyFromKeywords: UrgencyLevel? = null
    ): RiskScore {
        val count = reports.size
        val factors = mutableListOf<RiskFactor>()

        // Factor 1: Inherent Physical Hazard (40%)
        val hasCritical = reports.any { it.urgency == UrgencyLevel.CRITICAL }
        val hasHigh = reports.any { it.urgency == UrgencyLevel.HIGH }
        val hasMedium = reports.any { it.urgency == UrgencyLevel.MEDIUM }

        var severityScore = when {
            hasCritical -> 95
            hasHigh -> 75
            hasMedium -> 45
            else -> 20
        }

        val fieldUrgency = when {
            hasCritical -> UrgencyLevel.CRITICAL
            hasHigh -> UrgencyLevel.HIGH
            hasMedium -> UrgencyLevel.MEDIUM
            else -> null
        }

        val candidates = listOfNotNull(declaredUrgency, inferredUrgencyFromKeywords, fieldUrgency)
        val governingUrgency = candidates.maxByOrNull { it.rank } ?: UrgencyLevel.LOW

        if (governingUrgency == UrgencyLevel.CRITICAL && severityScore < 95) {
            severityScore = 95
        }

        val categories = reports.map { it.category }
        if (ReportCategory.POWER_LIGHTING in categories || ReportCategory.STRUCTURAL_SAFETY in categories) {
            severityScore = min(100, severityScore + 10)
        }

        factors.add(
            RiskFactor(
                factor = "Inherent Physical Hazard",
                weight = 0.40,
                score = severityScore,
                description = when (governingUrgency) {
                    UrgencyLevel.CRITICAL -> "Critical urgency indicators detected (electrocution / structural / major flood hazard)"
                    UrgencyLevel.HIGH -> "High severity conditions reported impacting public safety"
                    else -> "Standard municipal observation without immediate structural danger"
                }
            )
        )

        // Factor 2: Community Report Density (25%)
        val densityScore = when {
            count >= 5 -> 95
            count >= 3 -> 75
            count >= 2 -> 50
            else -> 15
        }
        factors.add(
            RiskFactor(
                factor = "Community Report Density",
                weight = 0.25,
                score = densityScore,
                description = "$count independent citizen report(s) in immediate perimeter"
            )
        )

        // Factor 3: Public Infrastructure Impact (20%)
        val lowerLoc = locationName.lowercase()
        val allText = reports.joinToString(" ") { "${it.title} ${it.description}" }.lowercase()
        val impactScore: Int
        val impactReason: String

        if (listOf("hospital", "school", "station", "metro").any { lowerLoc.contains(it) } ||
            listOf("ambulance", "hospital").any { allText.contains(it) }
        ) {
            impactScore = 95
            impactReason = "Directly affects emergency access corridor, transit station, or medical/school zone"
        } else if (listOf("market", "boulevard", "junction", "plaza").any { lowerLoc.contains(it) } ||
            listOf("traffic jam", "flooded road").any { allText.contains(it) }
        ) {
            impactScore = 75
            impactReason = "Located on primary commercial artery or heavy transit intersection"
        } else {
            impactScore = 30
            impactReason = "Standard local residential street or public space"
        }

        factors.add(
            RiskFactor(
                factor = "Public Infrastructure Impact",
                weight = 0.20,
                score = impactScore,
                description = impactReason
            )
        )

        // Factor 4: Temporal Escalation Velocity (10%)
        var velocityScore = 20
        var velocityDesc = "Steady or single occurrence timeframe"
        if (reports.size >= 2) {
            val times = reports.map { DuplicateDetector.parseEpochMillis(it.createdAt) }
            val spanHours = ((times.maxOrNull() ?: 0L) - (times.minOrNull() ?: 0L)) / 3_600_000.0
            if (spanHours <= 3.0) {
                velocityScore = 90
                velocityDesc = String.format(Locale.US, "Rapid surge: %d incoming reports within %.1f hours", reports.size, spanHours)
            } else if (spanHours <= 12.0) {
                velocityScore = 65
                velocityDesc = "Escalating reports within past 12 hours"
            }
        }
        factors.add(
            RiskFactor(
                factor = "Temporal Escalation Velocity",
                weight = 0.10,
                score = velocityScore,
                description = velocityDesc
            )
        )

        // Factor 5: Historical Recurrence (5%)
        val recurrenceScore = if (isRecurrentHotspot) 85 else 20
        factors.add(
            RiskFactor(
                factor = "Historical Area Recurrence",
                weight = 0.05,
                score = recurrenceScore,
                description = if (isRecurrentHotspot) {
                    "Area identified as recurring municipal issue hotspot"
                } else {
                    "First documented incident occurrence in recent monitoring window"
                }
            )
        )

        val composite = factors.sumOf { it.score * it.weight }
        val criticalFloorApplied = governingUrgency == UrgencyLevel.CRITICAL
        var finalScore = composite.roundToInt().coerceIn(10, 100)
        if (criticalFloorApplied && finalScore < 60) {
            finalScore = 60
        }

        val priority = when {
            finalScore >= 80 -> IncidentPriority.P1_CRITICAL
            finalScore >= 60 -> IncidentPriority.P2_HIGH
            finalScore >= 40 -> IncidentPriority.P3_MEDIUM
            else -> IncidentPriority.P4_LOW
        }

        val topFactor = factors.maxByOrNull { it.score }!!
        val explanation = buildString {
            append("Priority ${priority.code} derived from composite risk score $finalScore/100. ")
            append("Primary driver: ${topFactor.factor} (${topFactor.score}/100) — ${topFactor.description}.")
            if (criticalFloorApplied) {
                append(" Critical-hazard floor applied (governing urgency: ${governingUrgency.key}).")
            }
        }

        return RiskScore(
            id = "RISK-$entityId",
            entityType = entityType,
            entityId = entityId,
            score = finalScore,
            priority = priority,
            factors = factors,
            explanation = explanation,
            computedAt = Instant.now().toString()
        )
    }
}
