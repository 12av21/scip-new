package com.example.ai

import com.example.model.AIAnalysis
import com.example.model.AgentBriefing
import com.example.model.AgentToolResult
import com.example.model.CategoryMetric
import com.example.model.Incident
import com.example.model.IncidentPriority
import com.example.model.IncidentStatus
import com.example.model.ModelEvaluationMetrics
import com.example.model.Report
import com.example.model.ReportCategory
import com.example.model.UserRole
import java.time.Instant
import java.util.Locale
import kotlin.math.round

/**
 * Abstraction for SCIP Intelligence & Agentic Briefings.
 * Cloud Gemini LLM synthesis can be plugged into this interface via Firebase AI Logic;
 * when Firebase is unconfigured, [LocalScipAiRepository] executes SCIP's deterministic
 * TF-IDF/DBSCAN/Risk engines alongside a clearly labeled local placeholder briefing.
 */
interface AiRepository {
    fun ensureFitted(reports: List<Report>)
    fun analyzeReport(report: Report, allReports: List<Report>): AIAnalysis
    fun evaluateClassifier(reports: List<Report>): ModelEvaluationMetrics
    suspend fun generateAgentBriefing(
        query: String,
        role: UserRole,
        reports: List<Report>,
        incidents: List<Incident>
    ): AgentBriefing
}

class LocalScipAiRepository : AiRepository {

    private var lastFittedCount = -1

    override fun ensureFitted(reports: List<Report>) {
        if (reports.size == lastFittedCount && lastFittedCount > 0) return
        val docs = reports.map { r ->
            r.id to "${r.title} ${r.description} ${r.category.displayName} ${r.locationName}"
        }
        if (docs.isNotEmpty()) {
            TfIdfVectorizer.global.fit(docs)
            lastFittedCount = reports.size
        }
    }

    override fun analyzeReport(report: Report, allReports: List<Report>): AIAnalysis {
        ensureFitted(allReports + report)
        val combinedText = "${report.title} ${report.description}"
        val cls = Classifier.classifyReport(combinedText, report.category)
        val entities = Classifier.extractEntities(combinedText)
        val severity = Classifier.determineSeverity(combinedText, report.urgency)
        val dupResult = DuplicateDetector.findSimilarAndDuplicateReports(report, allReports)
        val isHotspot = report.locationName.contains("Sector 4", ignoreCase = true) ||
            report.locationName.contains("West Boulevard", ignoreCase = true)

        val risk = RiskScorer.computeExplainableRisk(
            entityType = "report",
            entityId = report.id,
            reports = listOf(report),
            locationName = report.locationName,
            isRecurrentHotspot = isHotspot,
            declaredUrgency = report.urgency,
            inferredUrgencyFromKeywords = severity
        )

        val vec = TfIdfVectorizer.global.transform(combinedText, report.id)
        val keywords = TfIdfVectorizer.global.getTopKeywords(vec, 6)
        val sentiment = when (severity) {
            com.example.model.UrgencyLevel.CRITICAL, com.example.model.UrgencyLevel.HIGH -> "urgent"
            com.example.model.UrgencyLevel.MEDIUM -> "negative"
            else -> "neutral"
        }

        val evidence = mutableListOf<String>()
        evidence.add("TF-IDF Classification: ${cls.predictedCategory.displayName} (confidence ${(cls.confidence * 100).toInt()}%)")
        evidence.addAll(cls.disambiguationApplied)
        evidence.addAll(dupResult.evidence)
        evidence.add(risk.explanation)

        val uncertainty = if (cls.scoreGap < 0.08) {
            "Close category signal between top candidates (gap ${cls.scoreGap}); human officer review advised."
        } else null

        return AIAnalysis(
            reportId = report.id,
            categoryPredicted = cls.predictedCategory,
            categoryConfidence = cls.confidence,
            keywords = keywords,
            entities = entities,
            sentiment = sentiment,
            duplicateProbability = dupResult.duplicateProbability,
            topSimilarReports = dupResult.topSimilar,
            possibleIncident = dupResult.duplicateProbability >= 0.70 || risk.score >= 70,
            incidentClusterId = report.incidentId,
            severityIndicator = severity,
            riskScore = risk.score,
            evidence = evidence,
            uncertaintyNotes = uncertainty,
            confidence = cls.confidence,
            modelUsed = "scip-tfidf-v2.3-local",
            processedAt = Instant.now().toString()
        )
    }

    override fun evaluateClassifier(reports: List<Report>): ModelEvaluationMetrics {
        val startMs = System.currentTimeMillis()
        ensureFitted(reports)

        val predictions = reports.map { rep ->
            val result = Classifier.classifyReport("${rep.title} ${rep.description}", declaredCategory = null)
            rep.category to result.predictedCategory
        }

        val correct = predictions.count { it.first == it.second }
        val accuracy = if (predictions.isNotEmpty()) correct.toDouble() / predictions.size else 0.0

        val perCategory = ReportCategory.entries.map { cat ->
            val tp = predictions.count { it.first == cat && it.second == cat }
            val fp = predictions.count { it.first != cat && it.second == cat }
            val fn = predictions.count { it.first == cat && it.second != cat }
            val support = predictions.count { it.first == cat }
            val p = if (tp + fp > 0) tp.toDouble() / (tp + fp) else 0.0
            val r = if (tp + fn > 0) tp.toDouble() / (tp + fn) else 0.0
            val f1 = if (p + r > 0) (2 * p * r) / (p + r) else 0.0
            CategoryMetric(
                category = cat,
                precision = round(p * 100.0) / 100.0,
                recall = round(r * 100.0) / 100.0,
                f1 = round(f1 * 100.0) / 100.0,
                sampleCount = support
            )
        }.filter { it.sampleCount > 0 }

        val macroP = if (perCategory.isNotEmpty()) perCategory.map { it.precision }.average() else 0.0
        val macroR = if (perCategory.isNotEmpty()) perCategory.map { it.recall }.average() else 0.0
        val macroF1 = if (perCategory.isNotEmpty()) perCategory.map { it.f1 }.average() else 0.0
        val elapsed = (System.currentTimeMillis() - startMs).coerceAtLeast(1L)

        return ModelEvaluationMetrics(
            modelVersion = "scip-tfidf-centroid-v2.3",
            evaluatedAt = Instant.now().toString(),
            sampleCount = reports.size,
            accuracy = round(accuracy * 100.0) / 100.0,
            precision = round(macroP * 100.0) / 100.0,
            recall = round(macroR * 100.0) / 100.0,
            f1Score = round(macroF1 * 100.0) / 100.0,
            inferenceLatencyMs = elapsed,
            perCategoryMetrics = perCategory,
            limitationsWarning = if (reports.size < 30) {
                "Development corpus (${reports.size} reports): Metrics reflect live in-app records; expand labeled corpus >= 30 records per class for production significance."
            } else {
                "Evaluated across ${reports.size} active civic records."
            }
        )
    }

    override suspend fun generateAgentBriefing(
        query: String,
        role: UserRole,
        reports: List<Report>,
        incidents: List<Incident>
    ): AgentBriefing {
        ensureFitted(reports)
        val t0 = System.currentTimeMillis()
        val tools = mutableListOf<AgentToolResult>()

        // Tool 1: Spatio-Temporal DBSCAN Clustering
        val cStart = System.currentTimeMillis()
        val clusters = IncidentClustering.detectIncidentClusters(reports)
        tools.add(
            AgentToolResult(
                toolName = "ClusteringEngine (DBSCAN)",
                status = if (clusters.isNotEmpty()) "success" else "partial",
                executionTimeMs = (System.currentTimeMillis() - cStart).coerceAtLeast(1L),
                summary = "${clusters.size} active spatio-temporal cluster(s) detected across ${reports.size} reports.",
                highlights = clusters.take(3).map {
                    "${it.clusterId}: ${it.category.displayName} (${it.reportCount} reports, ${it.radiusMeters}m radius, ${it.priority.code})"
                }
            )
        )

        // Tool 2: Category & Priority Distribution
        val tStart = System.currentTimeMillis()
        val topCategory = reports.groupingBy { it.category }.eachCount().maxByOrNull { it.value }
        val p1Incidents = incidents.filter { it.priority == IncidentPriority.P1_CRITICAL && it.status != IncidentStatus.RESOLVED }
        val pendingHumanReview = incidents.filter { !it.humanReviewed && it.status == IncidentStatus.POTENTIAL }
        tools.add(
            AgentToolResult(
                toolName = "Risk & SLA Analyzer",
                status = "success",
                executionTimeMs = (System.currentTimeMillis() - tStart).coerceAtLeast(1L),
                summary = "${p1Incidents.size} active P1 Critical incident(s), ${pendingHumanReview.size} awaiting human verification.",
                highlights = buildList {
                    if (topCategory != null) {
                        add("Top complaint domain: ${topCategory.key.displayName} (${topCategory.value} reports)")
                    }
                    p1Incidents.take(2).forEach { inc ->
                        add("Active P1: ${inc.id} — ${inc.locationName} (${inc.status.key})")
                    }
                }
            )
        )

        // Tool 3: India Civic Intelligence & Query Match
        val qStart = System.currentTimeMillis()
        val cls = Classifier.classifyReport(query)
        val matchingReports = reports.filter {
            it.title.contains(query, ignoreCase = true) ||
                it.description.contains(query, ignoreCase = true) ||
                it.locationName.contains(query, ignoreCase = true) ||
                it.category == cls.predictedCategory
        }.take(4)
        val schemes = IndiaCivicIntelligenceEngine.getSchemesForCategory(cls.predictedCategory)
        tools.add(
            AgentToolResult(
                toolName = "Authorized Corpus & Scheme Lookup",
                status = if (matchingReports.isNotEmpty()) "success" else "partial",
                executionTimeMs = (System.currentTimeMillis() - qStart).coerceAtLeast(1L),
                summary = "Matched ${matchingReports.size} record(s) with query domain '${cls.predictedCategory.displayName}'.",
                highlights = buildList {
                    matchingReports.forEach { add("${it.id}: ${it.title} (${it.status.key})") }
                    if (schemes.isNotEmpty()) {
                        add("Relevant Govt Schemes: ${schemes.joinToString(", ") { it.code }}")
                    }
                }
            )
        )

        val totalMs = (System.currentTimeMillis() - t0).coerceAtLeast(1L)
        val summary = buildString {
            append("[Sample Local Intelligence Briefing — Cloud Gemini synthesis requires Firebase AI Logic] ")
            append("Query analyzed under ${role.name} scope (${totalMs}ms). ")
            append("Across ${reports.size} total reports and ${incidents.size} tracked incidents, ")
            append("DBSCAN identified ${clusters.size} spatial-temporal clusters with ${p1Incidents.size} unresolved P1 Critical emergencies. ")
            if (pendingHumanReview.isNotEmpty()) {
                append("${pendingHumanReview.size} AI-proposed incident(s) require human officer verification before dispatch. ")
            }
            if (topCategory != null) {
                append("Highest volume category: ${topCategory.key.displayName} (${topCategory.value} reports). ")
            }
            if (matchingReports.isNotEmpty()) {
                append("Closest records for \"${query.take(60)}\": ${matchingReports.joinToString("; ") { "${it.id} (${it.locationName})" }}.")
            }
        }

        val recommendations = buildList {
            if (pendingHumanReview.isNotEmpty()) {
                add("Verify ${pendingHumanReview.first().id} via Human Review Workflow before authorizing dispatch.")
            }
            if (p1Incidents.isNotEmpty()) {
                add("Prioritize P1 Critical response at ${p1Incidents.first().locationName} within 24h Critical SLA.")
            }
            if (schemes.isNotEmpty()) {
                add("Align remediation funding/reporting with ${schemes.first().name} (${schemes.first().ministry}).")
            }
            if (isEmpty()) {
                add("Continue routine geospatial monitoring across active municipal sectors.")
            }
        }

        return AgentBriefing(
            id = "BRF-${System.currentTimeMillis() % 100000}",
            query = query,
            timestamp = Instant.now().toString(),
            executiveSummary = summary,
            confidence = String.format(Locale.US, "%.2f", cls.confidence).toDouble(),
            toolResults = tools,
            recommendedActions = recommendations,
            uncertaintyDisclaimer = "AI-generated intelligence summary computed locally from deterministic SCIP tools. Cloud Gemini narrative generation requires enabling Firebase AI Logic. Human verification is mandatory before enforcement.",
            modelUsed = "scip-local-agent-fallback (Firebase AI Logic unconfigured)",
            isLocalFallback = true
        )
    }
}
