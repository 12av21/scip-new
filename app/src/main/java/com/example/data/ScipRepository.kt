package com.example.data

import com.example.ai.AiRepository
import com.example.ai.IncidentClustering
import com.example.model.AIAnalysis
import com.example.model.AuditLog
import com.example.model.Incident
import com.example.model.IncidentStatus
import com.example.model.InspectionChecklist
import com.example.model.InspectionRecord
import com.example.model.LocationSource
import com.example.model.Notification
import com.example.model.Report
import com.example.model.ReportCategory
import com.example.model.ReportStatus
import com.example.model.UrgencyLevel
import com.example.model.User
import com.example.model.UserRole
import com.example.validation.ScipValidators
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import java.time.Duration
import java.time.Instant
import java.util.UUID

class ScipRepository(
    private val db: ScipRoomDatabase,
    private val aiRepository: AiRepository
) {
    val reportsFlow: Flow<List<Report>> =
        db.reportDao().observeAll().map { list -> list.map { it.toDomain() } }

    val incidentsFlow: Flow<List<Incident>> =
        db.incidentDao().observeAll().map { list -> list.map { it.toDomain() } }

    val inspectionsFlow: Flow<List<InspectionRecord>> =
        db.inspectionDao().observeAll().map { list -> list.map { it.toDomain() } }

    val notificationsFlow: Flow<List<Notification>> =
        db.notificationDao().observeAll().map { list -> list.map { it.toDomain() } }

    val auditLogsFlow: Flow<List<AuditLog>> =
        db.auditLogDao().observeAll().map { list -> list.map { it.toDomain() } }

    suspend fun ensureSeeded() {
        if (db.reportDao().count() == 0) {
            db.reportDao().upsertAll(SeedData.REPORTS.map { it.toEntity() })
            db.incidentDao().upsertAll(SeedData.INCIDENTS.map { it.toEntity() })
            db.inspectionDao().upsertAll(SeedData.INSPECTIONS.map { it.toEntity() })
            db.notificationDao().upsertAll(SeedData.NOTIFICATIONS.map { it.toEntity() })
            db.auditLogDao().insertAll(SeedData.AUDIT_LOGS.map { it.toEntity() })
        }
        val currentReports = reportsFlow.first()
        aiRepository.ensureFitted(currentReports)
    }

    suspend fun submitReport(
        title: String,
        description: String,
        category: ReportCategory,
        urgency: UrgencyLevel,
        locationName: String,
        latitude: Double,
        longitude: Double,
        stateId: String?,
        districtId: String?,
        subDistrictId: String?,
        blockId: String?,
        localityId: String?,
        pinCode: String?,
        locationSource: LocationSource,
        locationAccuracyMeters: Double? = null,
        address: String?,
        landmark: String?,
        images: List<String>,
        actor: User
    ): Pair<Report, AIAnalysis> {
        val resolvedLocationName = locationName.trim().ifEmpty { "Selected Municipal Location" }
        val validationErrors = ScipValidators.validateReportInput(
            title = title,
            description = description,
            locationName = resolvedLocationName,
            latitude = latitude,
            longitude = longitude,
            pinCode = pinCode,
            accuracyMeters = locationAccuracyMeters,
            address = address,
            landmark = landmark,
            imagesCount = images.size
        )
        if (validationErrors.isNotEmpty()) {
            throw IllegalArgumentException(validationErrors.values.first())
        }

        val normalizedSource = if (ScipValidators.isSuspiciousDefaultPin(latitude, longitude, locationSource, locationAccuracyMeters)) {
            LocationSource.PRESET
        } else {
            locationSource
        }

        val nowInstant = Instant.now()
        val now = nowInstant.toString()
        val existingReports = reportsFlow.first()
        val recentDup = existingReports.firstOrNull { rep ->
            rep.citizenId == actor.id &&
                rep.category == category &&
                rep.title.trim().equals(title.trim(), ignoreCase = true) &&
                runCatching { Duration.between(Instant.parse(rep.createdAt), nowInstant).seconds in 0..120 }.getOrDefault(false)
        }
        if (recentDup != null) {
            throw IllegalStateException("Duplicate submission detected within 120 seconds (existing report ${recentDup.id}).")
        }

        val existingIncidents = incidentsFlow.first()
        val reportId = "REP-MOB-${UUID.randomUUID().toString().take(8).uppercase()}"

        var newReport = Report(
            id = reportId,
            title = title.trim(),
            description = description.trim(),
            category = category,
            locationName = resolvedLocationName,
            latitude = latitude,
            longitude = longitude,
            citizenId = actor.id,
            citizenName = actor.name,
            citizenEmail = actor.email,
            status = ReportStatus.ANALYZED,
            urgency = urgency,
            images = images,
            stateId = stateId,
            districtId = districtId,
            subDistrictId = subDistrictId,
            blockId = blockId,
            localityId = localityId,
            pinCode = pinCode?.trim()?.ifEmpty { null },
            locationSource = normalizedSource,
            locationAccuracyMeters = locationAccuracyMeters,
            address = address?.trim()?.ifEmpty { null },
            landmark = landmark?.trim()?.ifEmpty { null },
            createdAt = now,
            updatedAt = now
        )

        val analysis = aiRepository.analyzeReport(newReport, existingReports)

        // Check DBSCAN clustering on active reports including the newly submitted report
        val allActiveWithNew = existingReports + newReport
        val clusters = IncidentClustering.detectIncidentClusters(allActiveWithNew)
        val matchedCluster = clusters.firstOrNull { reportId in it.reportIds }

        if (matchedCluster != null) {
            // Link to an existing non-resolved incident if overlapping, else propose new Potential Incident
            val matchingIncident = existingIncidents.firstOrNull { inc ->
                inc.status != IncidentStatus.RESOLVED && inc.status != IncidentStatus.DISMISSED &&
                    inc.reportIds.any { it in matchedCluster.reportIds }
            }
            if (matchingIncident != null) {
                val updatedIncident = matchingIncident.copy(
                    reportIds = (matchingIncident.reportIds + reportId).distinct(),
                    updatedAt = now
                )
                db.incidentDao().upsert(updatedIncident.toEntity())
                newReport = newReport.copy(status = ReportStatus.LINKED, incidentId = updatedIncident.id)
            } else {
                val incNum = (existingIncidents.size + 1).toString().padStart(3, '0')
                val newIncId = "INC-2026-$incNum"
                val proposedIncident = Incident(
                    id = newIncId,
                    title = matchedCluster.suggestedTitle,
                    category = matchedCluster.category,
                    description = "AI DBSCAN spatio-temporal cluster detected ${matchedCluster.reportCount} correlated reports within ${matchedCluster.radiusMeters}m.",
                    locationName = newReport.locationName,
                    latitude = matchedCluster.latitude,
                    longitude = matchedCluster.longitude,
                    radiusMeters = matchedCluster.radiusMeters,
                    reportIds = matchedCluster.reportIds,
                    severity = matchedCluster.severity,
                    priority = matchedCluster.priority,
                    confidence = matchedCluster.confidence,
                    status = IncidentStatus.POTENTIAL,
                    isAIGenerated = true,
                    humanReviewed = false,
                    evidence = matchedCluster.evidence,
                    stateId = stateId,
                    districtId = districtId,
                    createdAt = now,
                    updatedAt = now
                )
                db.incidentDao().upsert(proposedIncident.toEntity())
                newReport = newReport.copy(status = ReportStatus.LINKED, incidentId = newIncId)
                db.auditLogDao().insert(
                    AuditLog(
                        id = "AUD-${System.currentTimeMillis() % 100000}",
                        action = "INCIDENT_DETECTED",
                        module = "incidents",
                        recordId = newIncId,
                        userId = "SYSTEM_AI",
                        userEmail = "ai.agent@scip.internal",
                        userRole = UserRole.ADMIN,
                        details = "Proposed Potential Incident $newIncId from ${matchedCluster.reportCount} clustered observations",
                        timestamp = now
                    ).toEntity()
                )
            }
        }

        db.reportDao().upsert(newReport.toEntity())
        db.auditLogDao().insert(
            AuditLog(
                id = "AUD-${(System.currentTimeMillis() + 1) % 100000}",
                action = "REPORT_CREATED",
                module = "reports",
                recordId = reportId,
                userId = actor.id,
                userEmail = ScipValidators.maskEmail(actor.email),
                userRole = actor.role,
                details = "Submitted report '${newReport.title.take(80)}' (${category.displayName}), Risk ${analysis.riskScore}/100",
                timestamp = now
            ).toEntity()
        )
        db.notificationDao().upsert(
            Notification(
                id = "NOTIF-${System.currentTimeMillis() % 100000}",
                userId = actor.id,
                eventType = "report_submitted",
                title = "Grievance Registered: $reportId",
                message = "Your observation '${newReport.title}' was processed by SCIP AI (${analysis.categoryPredicted.displayName}, Risk ${analysis.riskScore}/100).",
                priority = if (analysis.riskScore >= 75) "high" else "medium",
                read = false,
                relatedEntityId = reportId,
                relatedEntityType = "report",
                createdAt = now
            ).toEntity()
        )

        return newReport to analysis
    }

    suspend fun editReport(
        reportId: String,
        title: String,
        description: String,
        category: ReportCategory,
        urgency: UrgencyLevel,
        locationName: String,
        latitude: Double,
        longitude: Double,
        pinCode: String?,
        actor: User
    ): Pair<Report, AIAnalysis> {
        val existingReports = reportsFlow.first()
        val existing = existingReports.firstOrNull { it.id == reportId }
            ?: throw IllegalArgumentException("Report $reportId not found.")
        if (existing.citizenId != actor.id && actor.role != UserRole.ADMIN) {
            throw SecurityException("Only the report owner or an administrator may edit this report.")
        }
        val editErrors = ScipValidators.validateReportEditInput(
            report = existing,
            title = title,
            description = description,
            locationName = locationName,
            latitude = latitude,
            longitude = longitude,
            pinCode = pinCode
        )
        if (editErrors.isNotEmpty()) {
            throw IllegalArgumentException(editErrors.values.first())
        }

        val now = Instant.now().toString()
        val updated = existing.copy(
            title = title.trim(),
            description = description.trim(),
            category = category,
            urgency = urgency,
            locationName = locationName.trim(),
            latitude = latitude,
            longitude = longitude,
            pinCode = pinCode?.trim()?.ifEmpty { null },
            updatedAt = now
        )
        db.reportDao().upsert(updated.toEntity())
        val analysis = aiRepository.analyzeReport(updated, existingReports.filter { it.id != reportId })
        db.auditLogDao().insert(
            AuditLog(
                id = "AUD-${System.currentTimeMillis() % 100000}",
                action = "REPORT_EDITED",
                module = "reports",
                recordId = reportId,
                userId = actor.id,
                userEmail = ScipValidators.maskEmail(actor.email),
                userRole = actor.role,
                details = "Updated report $reportId (${category.displayName}, ${urgency.key})",
                timestamp = now
            ).toEntity()
        )
        return updated to analysis
    }

    suspend fun withdrawReport(reportId: String, actor: User) {
        val existing = reportsFlow.first().firstOrNull { it.id == reportId }
        if (existing != null && existing.citizenId != actor.id && actor.role != UserRole.ADMIN) {
            throw SecurityException("Only the report owner or an administrator may withdraw this report.")
        }
        val now = Instant.now().toString()
        db.reportDao().deleteById(reportId)
        db.auditLogDao().insert(
            AuditLog(
                id = "AUD-${System.currentTimeMillis() % 100000}",
                action = "REPORT_WITHDRAWN",
                module = "reports",
                recordId = reportId,
                userId = actor.id,
                userEmail = ScipValidators.maskEmail(actor.email),
                userRole = actor.role,
                details = "Citizen withdrew report $reportId",
                timestamp = now
            ).toEntity()
        )
    }

    suspend fun reviewIncident(
        incident: Incident,
        newStatus: IncidentStatus,
        notes: String,
        assignDepartmentId: String?,
        assignOfficerId: String?,
        actor: User
    ) {
        ScipValidators.validateIncidentTransition(incident.status, newStatus)?.let {
            throw IllegalStateException(it)
        }
        ScipValidators.validateReviewNotes(notes)?.let {
            throw IllegalArgumentException(it)
        }
        val now = Instant.now().toString()
        val dept = SeedData.DEPARTMENTS.firstOrNull { it.id == assignDepartmentId }
        val officer = SeedData.USERS.firstOrNull { it.id == assignOfficerId }

        val updated = incident.copy(
            status = newStatus,
            humanReviewed = true,
            reviewedBy = actor.name,
            reviewedAt = now,
            reviewNotes = notes.ifBlank { incident.reviewNotes },
            assignedDepartmentId = dept?.id ?: incident.assignedDepartmentId,
            assignedDepartmentName = dept?.name ?: incident.assignedDepartmentName,
            assignedOfficerId = officer?.id ?: incident.assignedOfficerId,
            assignedOfficerName = officer?.name ?: incident.assignedOfficerName,
            resolutionNotes = if (newStatus == IncidentStatus.RESOLVED) notes.ifBlank { "Resolved by ${actor.name}" } else incident.resolutionNotes,
            resolvedAt = if (newStatus == IncidentStatus.RESOLVED) now else incident.resolvedAt,
            updatedAt = now
        )
        db.incidentDao().upsert(updated.toEntity())

        // Cascade report status updates for linked reports
        val allReports = reportsFlow.first()
        val targetReportStatus = when (newStatus) {
            IncidentStatus.RESOLVED, IncidentStatus.CLOSED -> ReportStatus.RESOLVED
            IncidentStatus.IN_PROGRESS, IncidentStatus.CONFIRMED -> ReportStatus.ASSIGNED
            IncidentStatus.UNDER_REVIEW -> ReportStatus.UNDER_REVIEW
            else -> null
        }
        if (targetReportStatus != null) {
            allReports.filter { it.id in updated.reportIds }.forEach { rep ->
                db.reportDao().upsert(rep.copy(status = targetReportStatus, updatedAt = now).toEntity())
            }
        }

        db.auditLogDao().insert(
            AuditLog(
                id = "AUD-${System.currentTimeMillis() % 100000}",
                action = when (newStatus) {
                    IncidentStatus.RESOLVED -> "INCIDENT_RESOLVED"
                    IncidentStatus.DISMISSED -> "INCIDENT_DISMISSED"
                    else -> "INCIDENT_REVIEWED"
                },
                module = "incidents",
                recordId = incident.id,
                userId = actor.id,
                userEmail = ScipValidators.maskEmail(actor.email),
                userRole = actor.role,
                details = "${actor.name} updated ${incident.id} -> ${newStatus.key}. ${notes.take(100)}",
                timestamp = now
            ).toEntity()
        )
    }

    suspend fun submitInspection(
        incidentId: String,
        verifiedStatus: String,
        observations: String,
        recommendedAction: String,
        checklist: InspectionChecklist,
        actor: User
    ) {
        val errors = ScipValidators.validateInspectionInput(verifiedStatus, observations, recommendedAction)
        if (errors.isNotEmpty()) {
            throw IllegalArgumentException(errors.values.first())
        }
        val now = Instant.now().toString()
        val id = "INSP-${System.currentTimeMillis() % 100000}"
        val record = InspectionRecord(
            id = id,
            incidentId = incidentId,
            officerId = actor.id,
            officerName = actor.name,
            verifiedStatus = verifiedStatus,
            observations = observations.trim(),
            checklist = checklist,
            recommendedAction = recommendedAction.trim(),
            inspectionDate = now,
            createdAt = now
        )
        db.inspectionDao().upsert(record.toEntity())
        db.auditLogDao().insert(
            AuditLog(
                id = "AUD-${System.currentTimeMillis() % 100000}",
                action = "INCIDENT_REVIEWED",
                module = "incidents",
                recordId = incidentId,
                userId = actor.id,
                userEmail = ScipValidators.maskEmail(actor.email),
                userRole = actor.role,
                details = "Field Inspection $id logged ($verifiedStatus) for $incidentId",
                timestamp = now
            ).toEntity()
        )
    }

    suspend fun verifyInspection(inspection: InspectionRecord, remarks: String, actor: User) {
        ScipValidators.validateVerificationRemarks(remarks)?.let {
            throw IllegalArgumentException(it)
        }
        val now = Instant.now().toString()
        val updated = inspection.copy(
            departmentVerified = true,
            departmentRemarks = remarks.trim(),
            verifiedByOfficerId = actor.id,
            verifiedByOfficerName = actor.name,
            verifiedAt = now
        )
        db.inspectionDao().upsert(updated.toEntity())
    }

    suspend fun markNotificationRead(id: String) = db.notificationDao().markRead(id)

    suspend fun markAllNotificationsRead() = db.notificationDao().markAllRead()

    suspend fun applyPulledSync(pull: SyncPullResponse) {
        if (pull.reports.isNotEmpty()) {
            db.reportDao().upsertAll(pull.reports.map { it.toDomain().toEntity() })
        }
        if (pull.incidents.isNotEmpty()) {
            db.incidentDao().upsertAll(pull.incidents.map { it.toDomain().toEntity() })
        }
        if (pull.notifications.isNotEmpty()) {
            db.notificationDao().upsertAll(pull.notifications.map { it.toDomain().toEntity() })
        }
        pull.deletedReportIds.forEach { deletedId ->
            db.reportDao().deleteById(deletedId)
        }
        val currentReports = reportsFlow.first()
        if (currentReports.isNotEmpty()) {
            aiRepository.ensureFitted(currentReports)
        }
    }

    private fun escapeCsvCell(raw: String?): String {
        if (raw.isNullOrEmpty()) return ""
        var cleaned = raw.replace("\r\n", " ").replace("\r", " ").replace("\n", " ")
        if (cleaned.first() in charArrayOf('=', '+', '-', '@', '\t')) {
            cleaned = "'$cleaned"
        }
        return if (cleaned.contains(',') || cleaned.contains('"') || cleaned.contains('\'')) {
            "\"${cleaned.replace("\"", "\"\"")}\""
        } else {
            cleaned
        }
    }

    fun buildCsvExport(reports: List<Report>): String {
        val header = "ID,Title,Category,Urgency,Status,Location,Latitude,Longitude,PIN,CreatedAt"
        val rows = reports.map { r ->
            listOf(
                escapeCsvCell(r.id),
                escapeCsvCell(r.title),
                escapeCsvCell(r.category.displayName),
                escapeCsvCell(r.urgency.key),
                escapeCsvCell(r.status.key),
                escapeCsvCell(r.locationName),
                r.latitude.toString(),
                r.longitude.toString(),
                escapeCsvCell(r.pinCode),
                escapeCsvCell(r.createdAt)
            ).joinToString(",")
        }
        return (listOf(header) + rows).joinToString("\n")
    }
}
