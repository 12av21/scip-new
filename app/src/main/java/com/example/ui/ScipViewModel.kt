package com.example.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.example.BuildConfig
import com.example.ai.AiRepository
import com.example.ai.ClassificationResult
import com.example.ai.Classifier
import com.example.ai.IncidentClustering
import com.example.ai.IndiaCivicIntelligenceEngine
import com.example.ai.LocalScipAiRepository
import com.example.data.ScipRepository
import com.example.data.ScipRoomDatabase
import com.example.data.ScipSyncClient
import com.example.data.SeedData
import com.example.data.SyncApiException
import java.util.UUID
import com.example.model.AIAnalysis
import com.example.model.AgentBriefing
import com.example.model.AppLanguage
import com.example.model.AuditLog
import com.example.model.ExtractedEntities
import com.example.model.Incident
import com.example.model.IncidentStatus
import com.example.model.IndiaCivicIntelligence
import com.example.model.InspectionChecklist
import com.example.model.InspectionRecord
import com.example.model.LocationSource
import com.example.model.ModelEvaluationMetrics
import com.example.model.Notification
import com.example.model.Report
import com.example.model.ReportCategory
import com.example.model.RiskScore
import com.example.model.SpatioTemporalCluster
import com.example.model.UrgencyLevel
import com.example.model.User
import com.example.model.UserRole
import com.example.validation.ScipValidators
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

data class LiveAiSuggestion(
    val classification: ClassificationResult,
    val entities: ExtractedEntities,
    val suggestedSeverity: UrgencyLevel
)

data class ReportInspectionBundle(
    val report: Report,
    val analysis: AIAnalysis,
    val riskScore: RiskScore,
    val civicIntelligence: IndiaCivicIntelligence
)

data class SyncStatusState(
    val serverUrl: String = if (BuildConfig.DEBUG) ScipSyncClient.EMULATOR_DEFAULT_BASE_URL else "",
    val isConnected: Boolean = false,
    val isSyncing: Boolean = false,
    val authenticatedEmail: String? = null,
    val authenticatedRole: String? = null,
    val lastSyncedAt: String? = null,
    val lastConflictCount: Int = 0,
    val lastRejectedCount: Int = 0,
    val lastError: String? = null
)

data class ScipUiState(
    val currentUser: User = SeedData.USERS.first(),
    val language: AppLanguage = AppLanguage.EN,
    val highContrast: Boolean = false,
    val fontScale: Float = 1.0f,
    val reports: List<Report> = emptyList(),
    val incidents: List<Incident> = emptyList(),
    val inspections: List<InspectionRecord> = emptyList(),
    val notifications: List<Notification> = emptyList(),
    val auditLogs: List<AuditLog> = emptyList(),
    val clusters: List<SpatioTemporalCluster> = emptyList(),
    val modelMetrics: ModelEvaluationMetrics? = null,
    val selectedReportBundle: ReportInspectionBundle? = null,
    val agentBriefing: AgentBriefing? = null,
    val isAgentLoading: Boolean = false,
    val isSubmitting: Boolean = false,
    val bannerMessage: String? = null,
    val lastSubmittedReportId: String? = null,
    val syncStatus: SyncStatusState = SyncStatusState()
)

class ScipViewModel(application: Application) : AndroidViewModel(application) {

    private val aiRepository: AiRepository = LocalScipAiRepository()
    private val repository = ScipRepository(
        db = ScipRoomDatabase.getInstance(application),
        aiRepository = aiRepository
    )

    private val syncClient = ScipSyncClient()
    private val deviceId = "android-${UUID.randomUUID().toString().take(12)}"
    // Bearer token is intentionally held only in process memory (never persisted to disk)
    private var inMemorySyncToken: String? = null
    private var lastPullCursor: String? = null
    private val pendingWithdrawnIds = mutableSetOf<String>()

    private val _currentUser = MutableStateFlow(SeedData.USERS.first())
    private val _language = MutableStateFlow(AppLanguage.EN)
    private val _highContrast = MutableStateFlow(false)
    private val _fontScale = MutableStateFlow(1.0f)
    private val _selectedReportBundle = MutableStateFlow<ReportInspectionBundle?>(null)
    private val _agentBriefing = MutableStateFlow<AgentBriefing?>(null)
    private val _isAgentLoading = MutableStateFlow(false)
    private val _isSubmitting = MutableStateFlow(false)
    private val _bannerMessage = MutableStateFlow<String?>(null)
    private val _lastSubmittedId = MutableStateFlow<String?>(null)
    private val _syncStatus = MutableStateFlow(SyncStatusState())

    private val settingsFlow = combine(
        _currentUser,
        _language,
        _highContrast,
        _fontScale
    ) { user, lang, contrast, scale ->
        Quadruple(user, lang, contrast, scale)
    }

    private val dataFlow = combine(
        repository.reportsFlow,
        repository.incidentsFlow,
        repository.inspectionsFlow,
        repository.notificationsFlow,
        repository.auditLogsFlow
    ) { reports, incidents, inspections, notifications, logs ->
        DataSlice(reports, incidents, inspections, notifications, logs)
    }

    private val transientFlow = combine(
        _selectedReportBundle,
        _agentBriefing,
        _isAgentLoading,
        _isSubmitting,
        _bannerMessage
    ) { bundle, briefing, agentLoading, submitting, banner ->
        TransientSlice(bundle, briefing, agentLoading, submitting, banner)
    }

    val uiState: StateFlow<ScipUiState> = combine(
        settingsFlow,
        dataFlow,
        transientFlow,
        _lastSubmittedId,
        _syncStatus
    ) { settings, data, transient, lastId, syncState ->
        val clusters = if (data.reports.isNotEmpty()) {
            aiRepository.ensureFitted(data.reports)
            IncidentClustering.detectIncidentClusters(data.reports)
        } else emptyList()

        val metrics = if (data.reports.isNotEmpty()) {
            aiRepository.evaluateClassifier(data.reports)
        } else null

        ScipUiState(
            currentUser = settings.first,
            language = settings.second,
            highContrast = settings.third,
            fontScale = settings.fourth,
            reports = data.reports,
            incidents = data.incidents,
            inspections = data.inspections,
            notifications = data.notifications,
            auditLogs = data.auditLogs,
            clusters = clusters,
            modelMetrics = metrics,
            selectedReportBundle = transient.bundle,
            agentBriefing = transient.briefing,
            isAgentLoading = transient.agentLoading,
            isSubmitting = transient.submitting,
            bannerMessage = transient.banner,
            lastSubmittedReportId = lastId,
            syncStatus = syncState
        )
    }.stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(5000L),
        initialValue = ScipUiState()
    )

    init {
        viewModelScope.launch(Dispatchers.IO) {
            repository.ensureSeeded()
        }
    }

    fun toggleLanguage() {
        _language.value = if (_language.value == AppLanguage.EN) AppLanguage.HI else AppLanguage.EN
    }

    fun toggleHighContrast() {
        _highContrast.value = !_highContrast.value
    }

    fun adjustFontScale(delta: Float) {
        _fontScale.value = (_fontScale.value + delta).coerceIn(0.9f, 1.25f)
    }

    fun switchPersona(user: User) {
        _currentUser.value = user
        _bannerMessage.value = "Switched persona to ${user.name} (${user.role.name})"
    }

    fun switchRoleQuick(role: UserRole) {
        val target = SeedData.USERS.firstOrNull { it.role == role } ?: SeedData.USERS.first()
        switchPersona(target)
    }

    fun clearBanner() {
        _bannerMessage.value = null
    }

    fun clearLastSubmitted() {
        _lastSubmittedId.value = null
    }

    fun previewLiveAi(title: String, description: String): LiveAiSuggestion? {
        val combined = "$title $description".trim()
        if (combined.length < 8) return null
        val cls = Classifier.classifyReport(combined)
        val entities = Classifier.extractEntities(combined)
        val sev = Classifier.determineSeverity(combined)
        return LiveAiSuggestion(cls, entities, sev)
    }

    fun openReportDetail(report: Report) {
        viewModelScope.launch {
            val bundle = withContext(Dispatchers.Default) {
                val allReports = uiState.value.reports
                val analysis = aiRepository.analyzeReport(report, allReports)
                val risk = com.example.ai.RiskScorer.computeExplainableRisk(
                    entityType = "report",
                    entityId = report.id,
                    reports = listOf(report),
                    locationName = report.locationName,
                    isRecurrentHotspot = report.locationName.contains("Sector 4", ignoreCase = true),
                    declaredUrgency = report.urgency,
                    inferredUrgencyFromKeywords = analysis.severityIndicator
                )
                val civic = IndiaCivicIntelligenceEngine.generateIndiaCivicIntelligence(
                    reportId = report.id,
                    category = report.category,
                    severity = report.urgency,
                    locationName = report.locationName,
                    pinCode = report.pinCode,
                    localities = SeedData.ADMIN_LOCALITIES
                )
                ReportInspectionBundle(report, analysis, risk, civic)
            }
            _selectedReportBundle.value = bundle
        }
    }

    fun closeReportDetail() {
        _selectedReportBundle.value = null
    }

    fun submitReport(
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
        locationAccuracyMeters: Double?,
        address: String?,
        landmark: String?,
        images: List<String>
    ) {
        if (_isSubmitting.value) return
        viewModelScope.launch {
            _isSubmitting.value = true
            try {
                val (report, analysis) = withContext(Dispatchers.IO) {
                    repository.submitReport(
                        title = title,
                        description = description,
                        category = category,
                        urgency = urgency,
                        locationName = locationName,
                        latitude = latitude,
                        longitude = longitude,
                        stateId = stateId,
                        districtId = districtId,
                        subDistrictId = subDistrictId,
                        blockId = blockId,
                        localityId = localityId,
                        pinCode = pinCode,
                        locationSource = locationSource,
                        locationAccuracyMeters = locationAccuracyMeters,
                        address = address,
                        landmark = landmark,
                        images = images,
                        actor = _currentUser.value
                    )
                }
                _lastSubmittedId.value = report.id
                _bannerMessage.value = "Grievance ${report.id} filed • AI Risk ${analysis.riskScore}/100"
            } catch (e: Exception) {
                _bannerMessage.value = "Submission error: ${e.localizedMessage ?: "Validation failed"}"
            } finally {
                _isSubmitting.value = false
            }
        }
    }

    fun editReport(
        reportId: String,
        title: String,
        description: String,
        category: ReportCategory,
        urgency: UrgencyLevel,
        locationName: String,
        latitude: Double,
        longitude: Double,
        pinCode: String?
    ) {
        if (_isSubmitting.value) return
        viewModelScope.launch {
            _isSubmitting.value = true
            try {
                val (updated, _) = withContext(Dispatchers.IO) {
                    repository.editReport(
                        reportId = reportId,
                        title = title,
                        description = description,
                        category = category,
                        urgency = urgency,
                        locationName = locationName,
                        latitude = latitude,
                        longitude = longitude,
                        pinCode = pinCode,
                        actor = _currentUser.value
                    )
                }
                val token = inMemorySyncToken
                val url = _syncStatus.value.serverUrl
                if (!token.isNullOrBlank() && _syncStatus.value.isConnected) {
                    runCatching {
                        syncClient.editReport(
                            baseUrl = url,
                            bearerToken = token,
                            reportId = updated.id,
                            title = updated.title,
                            description = updated.description,
                            category = updated.category,
                            urgency = updated.urgency,
                            locationName = updated.locationName,
                            latitude = updated.latitude,
                            longitude = updated.longitude,
                            pinCode = updated.pinCode,
                            locationSource = updated.locationSource,
                            locationAccuracyMeters = updated.locationAccuracyMeters
                        )
                    }
                }
                if (_selectedReportBundle.value?.report?.id == updated.id) {
                    openReportDetail(updated)
                }
                _bannerMessage.value = "Grievance ${updated.id} updated."
            } catch (e: Exception) {
                _bannerMessage.value = "Edit failed: ${e.localizedMessage ?: "Validation failed"}"
            } finally {
                _isSubmitting.value = false
            }
        }
    }

    fun withdrawReport(reportId: String) {
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    repository.withdrawReport(reportId, _currentUser.value)
                }
                synchronized(pendingWithdrawnIds) {
                    pendingWithdrawnIds.add(reportId)
                }
                _selectedReportBundle.value = null
                _bannerMessage.value = "Report $reportId withdrawn from active docket."
            } catch (e: Exception) {
                _bannerMessage.value = "Withdraw failed: ${e.localizedMessage ?: "Unauthorized"}"
            }
        }
    }

    fun connectAndSync(serverUrl: String, email: String, password: String) {
        if (_syncStatus.value.isSyncing) return
        val emailErr = ScipValidators.validateEmail(email)
        val passErr = ScipValidators.validatePassword(password, isRegistration = false)
        val urlErr = runCatching { ScipSyncClient.validateBaseUrl(serverUrl) }.exceptionOrNull()?.message
        val preflightErr = urlErr ?: emailErr ?: passErr
        if (preflightErr != null) {
            _syncStatus.value = _syncStatus.value.copy(lastError = preflightErr)
            _bannerMessage.value = "Sync validation failed: $preflightErr"
            return
        }
        viewModelScope.launch {
            _syncStatus.value = _syncStatus.value.copy(serverUrl = serverUrl.trim(), isSyncing = true, lastError = null)
            try {
                syncClient.checkSchemaVersion(serverUrl)
                val auth = syncClient.login(serverUrl, email, password)
                inMemorySyncToken = auth.token
                if (_currentUser.value.email.equals(auth.user.email, ignoreCase = true)) {
                    _currentUser.value = _currentUser.value.copy(
                        emailVerified = auth.user.emailVerified,
                        phoneVerified = auth.user.phoneVerified
                    )
                }
                _syncStatus.value = _syncStatus.value.copy(
                    serverUrl = serverUrl.trim(),
                    isConnected = true,
                    authenticatedEmail = auth.user.email,
                    authenticatedRole = auth.user.role,
                    lastError = null
                )
                performSyncInternal(serverUrl, auth.token)
            } catch (e: Exception) {
                _syncStatus.value = _syncStatus.value.copy(
                    isSyncing = false,
                    isConnected = false,
                    lastError = e.message ?: "Unable to connect to SCIP backend."
                )
                _bannerMessage.value = "Sync sign-in failed: ${e.message ?: "Connection error"}"
            }
        }
    }

    fun syncNow() {
        val token = inMemorySyncToken
        val url = _syncStatus.value.serverUrl
        if (token.isNullOrBlank()) {
            _bannerMessage.value = "Sign in to the SCIP backend first to synchronize."
            return
        }
        viewModelScope.launch {
            _syncStatus.value = _syncStatus.value.copy(isSyncing = true, lastError = null)
            performSyncInternal(url, token)
        }
    }

    fun disconnectSync() {
        val token = inMemorySyncToken
        val url = _syncStatus.value.serverUrl
        inMemorySyncToken = null
        lastPullCursor = null
        _syncStatus.value = SyncStatusState(serverUrl = url)
        if (!token.isNullOrBlank()) {
            viewModelScope.launch(Dispatchers.IO) {
                runCatching { syncClient.logout(url, token) }
            }
        }
        _bannerMessage.value = "Disconnected from SCIP backend sync."
    }

    private suspend fun performSyncInternal(serverUrl: String, token: String) {
        try {
            val localReports = uiState.value.reports.filter { it.id.startsWith("REP-MOB-") }
            val withdrawals = synchronized(pendingWithdrawnIds) { pendingWithdrawnIds.toList() }
            val pushResult = syncClient.pushSync(
                baseUrl = serverUrl,
                bearerToken = token,
                deviceId = deviceId,
                reports = localReports,
                withdrawnIds = withdrawals
            )
            synchronized(pendingWithdrawnIds) {
                pendingWithdrawnIds.removeAll(pushResult.withdrawnAcceptedIds.toSet())
            }
            val pullResult = syncClient.pullSync(
                baseUrl = serverUrl,
                bearerToken = token,
                deviceId = deviceId,
                sinceIso = lastPullCursor
            )
            withContext(Dispatchers.IO) {
                repository.applyPulledSync(pullResult)
            }
            lastPullCursor = pullResult.nextCursor ?: pullResult.pulledAt
            _syncStatus.value = _syncStatus.value.copy(
                isSyncing = false,
                isConnected = true,
                lastSyncedAt = pullResult.pulledAt,
                lastConflictCount = pushResult.conflicts.size,
                lastRejectedCount = pushResult.rejected.size,
                lastError = null
            )
            _bannerMessage.value =
                "Sync complete: pushed ${pushResult.acceptedIds.size}, pulled ${pullResult.reports.size} report(s)" +
                    if (pushResult.conflicts.isNotEmpty()) " (${pushResult.conflicts.size} conflict(s))" else ""
        } catch (e: SyncApiException) {
            if (e.statusCode == 401) {
                inMemorySyncToken = null
                _syncStatus.value = _syncStatus.value.copy(
                    isSyncing = false,
                    isConnected = false,
                    lastError = "Session expired. Please sign in again."
                )
            } else {
                _syncStatus.value = _syncStatus.value.copy(
                    isSyncing = false,
                    lastError = e.message
                )
            }
            _bannerMessage.value = "Sync error (${e.statusCode}): ${e.message}"
        } catch (e: Exception) {
            _syncStatus.value = _syncStatus.value.copy(
                isSyncing = false,
                lastError = e.message ?: "Offline or network unreachable."
            )
            _bannerMessage.value = "Sync deferred (offline): ${e.message ?: "Check network"}"
        }
    }

    fun reviewIncident(
        incident: Incident,
        newStatus: IncidentStatus,
        notes: String,
        departmentId: String? = null,
        officerId: String? = null
    ) {
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    repository.reviewIncident(
                        incident = incident,
                        newStatus = newStatus,
                        notes = notes,
                        assignDepartmentId = departmentId,
                        assignOfficerId = officerId,
                        actor = _currentUser.value
                    )
                }
                _bannerMessage.value = "Incident ${incident.id} updated to ${newStatus.key}"
            } catch (e: Exception) {
                _bannerMessage.value = "Review error: ${e.localizedMessage ?: "Invalid transition"}"
            }
        }
    }

    fun submitFieldInspection(
        incidentId: String,
        verifiedStatus: String,
        observations: String,
        recommendedAction: String,
        checklist: InspectionChecklist
    ) {
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    repository.submitInspection(
                        incidentId = incidentId,
                        verifiedStatus = verifiedStatus,
                        observations = observations,
                        recommendedAction = recommendedAction,
                        checklist = checklist,
                        actor = _currentUser.value
                    )
                }
                _bannerMessage.value = "Field inspection logged for $incidentId"
            } catch (e: Exception) {
                _bannerMessage.value = "Inspection error: ${e.localizedMessage ?: "Validation failed"}"
            }
        }
    }

    fun verifyInspection(inspection: InspectionRecord, remarks: String) {
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    repository.verifyInspection(inspection, remarks, _currentUser.value)
                }
                _bannerMessage.value = "Inspection ${inspection.id} verified by department desk"
            } catch (e: Exception) {
                _bannerMessage.value = "Verification error: ${e.localizedMessage ?: "Validation failed"}"
            }
        }
    }

    fun askAgent(query: String) {
        val queryError = ScipValidators.validateAgentQuery(query)
        if (queryError != null) {
            _bannerMessage.value = queryError
            return
        }
        if (_isAgentLoading.value) return
        viewModelScope.launch {
            _isAgentLoading.value = true
            try {
                val state = uiState.value
                val briefing = withContext(Dispatchers.Default) {
                    aiRepository.generateAgentBriefing(
                        query = query.trim(),
                        role = state.currentUser.role,
                        reports = state.reports,
                        incidents = state.incidents
                    )
                }
                _agentBriefing.value = briefing
            } finally {
                _isAgentLoading.value = false
            }
        }
    }

    fun markNotificationRead(id: String) {
        viewModelScope.launch(Dispatchers.IO) {
            repository.markNotificationRead(id)
        }
    }

    fun markAllNotificationsRead() {
        viewModelScope.launch(Dispatchers.IO) {
            repository.markAllNotificationsRead()
        }
    }

    fun buildCsvExport(): String = repository.buildCsvExport(uiState.value.reports)

    private data class Quadruple<A, B, C, D>(val first: A, val second: B, val third: C, val fourth: D)
    private data class DataSlice(
        val reports: List<Report>,
        val incidents: List<Incident>,
        val inspections: List<InspectionRecord>,
        val notifications: List<Notification>,
        val auditLogs: List<AuditLog>
    )
    private data class TransientSlice(
        val bundle: ReportInspectionBundle?,
        val briefing: AgentBriefing?,
        val agentLoading: Boolean,
        val submitting: Boolean,
        val banner: String?
    )
}
