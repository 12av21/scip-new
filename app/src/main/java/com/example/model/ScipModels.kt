package com.example.model

import kotlinx.serialization.Serializable

enum class AppLanguage { EN, HI }

@Serializable
enum class UserRole(val key: String) {
    CITIZEN("citizen"),
    OFFICER("officer"),
    DEPT_OFFICER("dept_officer"),
    ANALYST("analyst"),
    AUTHORITY("authority"),
    ADMIN("admin")
}

@Serializable
enum class ReportCategory(val displayName: String, val code: String, val deptId: String) {
    WATER_DRAINAGE("Water & Drainage", "WSD", "DEP-WTR"),
    ROADS_TRAFFIC("Roads & Traffic", "PWD", "DEP-ROADS"),
    PUBLIC_SANITATION("Public Sanitation", "MSW", "DEP-SANI"),
    POWER_LIGHTING("Power & Lighting", "PPL", "DEP-ELEC"),
    PARKS_ENVIRONMENT("Parks & Environment", "PRK", "DEP-SANI"),
    STRUCTURAL_SAFETY("Structural Safety", "STR", "DEP-ROADS"),
    PUBLIC_HEALTH("Public Health", "HLT", "DEP-SANI"),
    NOISE_DISTURBANCE("Noise & Disturbance", "NSE", "DEP-ELEC");

    companion object {
        fun fromDisplayName(name: String): ReportCategory =
            entries.firstOrNull { it.displayName.equals(name, ignoreCase = true) || it.name == name }
                ?: WATER_DRAINAGE
    }
}

@Serializable
enum class ReportStatus(val key: String) {
    SUBMITTED("submitted"),
    PROCESSING("processing"),
    ANALYZED("analyzed"),
    LINKED("linked"),
    UNDER_REVIEW("under_review"),
    ASSIGNED("assigned"),
    RESOLVED("resolved"),
    CLOSED("closed");

    companion object {
        fun fromKey(key: String): ReportStatus =
            entries.firstOrNull { it.key.equals(key, ignoreCase = true) || it.name == key } ?: SUBMITTED
    }
}

@Serializable
enum class UrgencyLevel(val key: String, val rank: Int) {
    LOW("low", 1),
    MEDIUM("medium", 2),
    HIGH("high", 3),
    CRITICAL("critical", 4);

    companion object {
        fun fromKey(key: String): UrgencyLevel =
            entries.firstOrNull { it.key.equals(key, ignoreCase = true) || it.name == key } ?: LOW
    }
}

@Serializable
enum class IncidentSeverity(val key: String) {
    LOW("low"),
    MEDIUM("medium"),
    HIGH("high"),
    CRITICAL("critical");

    companion object {
        fun fromKey(key: String): IncidentSeverity =
            entries.firstOrNull { it.key.equals(key, ignoreCase = true) || it.name == key } ?: LOW
    }
}

@Serializable
enum class IncidentPriority(val code: String) {
    P1_CRITICAL("P1_CRITICAL"),
    P2_HIGH("P2_HIGH"),
    P3_MEDIUM("P3_MEDIUM"),
    P4_LOW("P4_LOW");

    companion object {
        fun fromCode(code: String): IncidentPriority =
            entries.firstOrNull { it.code.equals(code, ignoreCase = true) || it.name == code } ?: P4_LOW
    }
}

@Serializable
enum class IncidentStatus(val key: String) {
    POTENTIAL("potential"),
    UNDER_REVIEW("under_review"),
    CONFIRMED("confirmed"),
    IN_PROGRESS("in_progress"),
    RESOLVED("resolved"),
    CLOSED("closed"),
    DISMISSED("dismissed");

    companion object {
        fun fromKey(key: String): IncidentStatus =
            entries.firstOrNull { it.key.equals(key, ignoreCase = true) || it.name == key } ?: POTENTIAL
    }
}

@Serializable
enum class LocationSource(val key: String) {
    GPS("gps"),
    MANUAL_MAP("manual_map"),
    GEOCODED("geocoded"),
    PRESET("preset"),
    UNVERIFIED("unverified");

    companion object {
        fun fromKey(key: String): LocationSource =
            entries.firstOrNull { it.key.equals(key, ignoreCase = true) || it.name == key } ?: PRESET
    }
}

@Serializable
enum class UlbType(val displayName: String) {
    MUNICIPAL_CORPORATION("Municipal Corporation (Nagar Nigam)"),
    MUNICIPALITY("Municipality (Nagar Palika)"),
    NAGAR_PANCHAYAT("Nagar Panchayat"),
    CANTONMENT_BOARD("Cantonment Board"),
    NOTIFIED_AREA("Notified Area Committee")
}

@Serializable
enum class EscalationLevel(val key: String) {
    WARD_OFFICER("ward_officer"),
    CORPORATOR("corporator"),
    MUNICIPAL_COMMISSIONER("municipal_commissioner"),
    DISTRICT_COLLECTOR("district_collector"),
    STATE_SECRETARY("state_secretary"),
    CHIEF_MINISTER("chief_minister")
}

data class User(
    val id: String,
    val name: String,
    val email: String,
    val role: UserRole,
    val departmentId: String? = null,
    val departmentName: String? = null,
    val phone: String? = null,
    val status: String = "active",
    val emailVerified: Boolean = false,
    val phoneVerified: Boolean = false
)

data class Department(
    val id: String,
    val code: String,
    val name: String,
    val description: String,
    val headName: String,
    val email: String,
    val phone: String,
    val activeIncidentsCount: Int,
    val categoriesCovered: List<String> = emptyList(),
    val createdAt: String
)

data class Report(
    val id: String,
    val title: String,
    val description: String,
    val category: ReportCategory,
    val subcategory: String? = null,
    val locationName: String,
    val latitude: Double,
    val longitude: Double,
    val citizenId: String,
    val citizenName: String,
    val citizenEmail: String,
    val status: ReportStatus,
    val urgency: UrgencyLevel,
    val incidentId: String? = null,
    val images: List<String> = emptyList(),
    val stateId: String? = null,
    val districtId: String? = null,
    val subDistrictId: String? = null,
    val blockId: String? = null,
    val localityId: String? = null,
    val pinCode: String? = null,
    val locationSource: LocationSource = LocationSource.PRESET,
    val locationAccuracyMeters: Double? = null,
    val address: String? = null,
    val landmark: String? = null,
    val createdAt: String,
    val updatedAt: String
)

@Serializable
data class SimilarReportMatch(
    val reportId: String,
    val reportTitle: String,
    val category: ReportCategory,
    val similarityScore: Double,
    val distanceMeters: Int,
    val timeDeltaHours: Double,
    val matchingTerms: List<String>,
    val isPotentialDuplicate: Boolean,
    val duplicateScore: Double
)

@Serializable
data class ExtractedEntities(
    val locations: List<String>,
    val infrastructure: List<String>,
    val hazards: List<String>,
    val temporal: List<String>
)

data class AIAnalysis(
    val reportId: String,
    val categoryPredicted: ReportCategory,
    val categoryConfidence: Double,
    val keywords: List<String>,
    val entities: ExtractedEntities,
    val sentiment: String,
    val duplicateProbability: Double,
    val topSimilarReports: List<SimilarReportMatch>,
    val possibleIncident: Boolean,
    val incidentClusterId: String? = null,
    val severityIndicator: UrgencyLevel,
    val riskScore: Int,
    val evidence: List<String>,
    val uncertaintyNotes: String? = null,
    val confidence: Double,
    val modelUsed: String,
    val processedAt: String
)

data class Incident(
    val id: String,
    val title: String,
    val category: ReportCategory,
    val description: String,
    val locationName: String,
    val latitude: Double,
    val longitude: Double,
    val radiusMeters: Int,
    val reportIds: List<String>,
    val severity: IncidentSeverity,
    val priority: IncidentPriority,
    val confidence: Double,
    val status: IncidentStatus,
    val isAIGenerated: Boolean,
    val humanReviewed: Boolean,
    val reviewedBy: String? = null,
    val reviewedAt: String? = null,
    val reviewNotes: String? = null,
    val assignedDepartmentId: String? = null,
    val assignedDepartmentName: String? = null,
    val assignedOfficerId: String? = null,
    val assignedOfficerName: String? = null,
    val resolutionNotes: String? = null,
    val resolvedAt: String? = null,
    val evidence: List<String>,
    val stateId: String? = null,
    val districtId: String? = null,
    val createdAt: String,
    val updatedAt: String
)

@Serializable
data class InspectionChecklist(
    val physicalVerification: Boolean = false,
    val safetyHazardAssessed: Boolean = false,
    val structuralDamageChecked: Boolean = false,
    val utilityImpactVerified: Boolean = false
)

data class InspectionRecord(
    val id: String,
    val incidentId: String,
    val officerId: String,
    val officerName: String,
    val verifiedStatus: String,
    val observations: String,
    val checklist: InspectionChecklist,
    val evidencePhotos: List<String> = emptyList(),
    val recommendedAction: String,
    val inspectionDate: String,
    val createdAt: String,
    val departmentVerified: Boolean = false,
    val departmentRemarks: String? = null,
    val verifiedByOfficerId: String? = null,
    val verifiedByOfficerName: String? = null,
    val verifiedAt: String? = null
)

data class Notification(
    val id: String,
    val userId: String,
    val eventType: String,
    val title: String,
    val message: String,
    val priority: String,
    val read: Boolean,
    val relatedEntityId: String? = null,
    val relatedEntityType: String? = null,
    val createdAt: String
)

data class AuditLog(
    val id: String,
    val action: String,
    val module: String,
    val recordId: String? = null,
    val userId: String,
    val userEmail: String,
    val userRole: UserRole,
    val details: String,
    val timestamp: String
)

data class RiskFactor(
    val factor: String,
    val weight: Double,
    val score: Int,
    val description: String
)

data class RiskScore(
    val id: String,
    val entityType: String,
    val entityId: String,
    val score: Int,
    val priority: IncidentPriority,
    val factors: List<RiskFactor>,
    val explanation: String,
    val computedAt: String
)

data class AdminState(
    val id: String,
    val code: String,
    val name: String,
    val type: String
)

data class AdminDistrict(
    val id: String,
    val code: String,
    val name: String,
    val stateId: String
)

data class AdminSubDistrict(
    val id: String,
    val code: String,
    val name: String,
    val districtId: String,
    val stateId: String
)

data class AdminBlock(
    val id: String,
    val code: String,
    val name: String,
    val subDistrictId: String,
    val districtId: String,
    val stateId: String
)

data class AdminLocality(
    val id: String,
    val code: String,
    val name: String,
    val blockId: String,
    val subDistrictId: String,
    val districtId: String,
    val stateId: String,
    val type: String,
    val pinCode: String? = null
)

data class SpatioTemporalCluster(
    val clusterId: String,
    val category: ReportCategory,
    val latitude: Double,
    val longitude: Double,
    val radiusMeters: Int,
    val reportIds: List<String>,
    val reportCount: Int,
    val suggestedTitle: String,
    val severity: IncidentSeverity,
    val priority: IncidentPriority,
    val confidence: Double,
    val evidence: List<String>,
    val timeSpanHours: Double
)

data class AgentToolResult(
    val toolName: String,
    val status: String,
    val executionTimeMs: Long,
    val summary: String,
    val highlights: List<String> = emptyList()
)

data class AgentBriefing(
    val id: String,
    val query: String,
    val timestamp: String,
    val executiveSummary: String,
    val confidence: Double,
    val toolResults: List<AgentToolResult>,
    val recommendedActions: List<String>,
    val uncertaintyDisclaimer: String,
    val modelUsed: String,
    val isLocalFallback: Boolean = true
)

data class CivicScheme(
    val id: String,
    val code: String,
    val name: String,
    val fullName: String,
    val ministry: String,
    val description: String,
    val applicableCategories: List<ReportCategory>,
    val helpline: String
)

data class CivicEscalationLevel(
    val level: EscalationLevel,
    val title: String,
    val description: String,
    val appliesTo: List<ReportCategory>,
    val minSeverity: UrgencyLevel,
    val contactRole: String,
    val typicalResponseTimeHours: Int,
    val order: Int
)

data class IndiaCivicIntelligence(
    val reportId: String,
    val category: ReportCategory,
    val applicableSchemes: List<CivicScheme>,
    val primaryScheme: CivicScheme?,
    val ulbType: UlbType,
    val escalationPath: List<CivicEscalationLevel>,
    val recommendedAuthority: String,
    val pinMatchedLocalityName: String? = null,
    val confidence: Double
)

data class CategoryMetric(
    val category: ReportCategory,
    val precision: Double,
    val recall: Double,
    val f1: Double,
    val sampleCount: Int
)

data class ModelEvaluationMetrics(
    val modelVersion: String,
    val evaluatedAt: String,
    val sampleCount: Int,
    val accuracy: Double,
    val precision: Double,
    val recall: Double,
    val f1Score: Double,
    val inferenceLatencyMs: Long,
    val perCategoryMetrics: List<CategoryMetric>,
    val limitationsWarning: String
)

object ScipStrings {
    private val map: Map<String, Pair<String, String>> = mapOf(
        "nav.home" to ("Home" to "होम"),
        "nav.file_grievance" to ("File Grievance" to "शिकायत दर्ज करें"),
        "nav.track_grievance" to ("Track & Reports" to "शिकायत स्थिति"),
        "nav.operations" to ("Operations Hub" to "संचालन केंद्र"),
        "nav.intelligence" to ("Map & Agent" to "मानचित्र व एजेंट"),
        "util.platform_title" to ("Smart Community Intelligence Platform" to "स्मार्ट कम्युनिटी इंटेलिजेंस प्लेटफॉर्म"),
        "util.portal_subtitle" to ("Citizen Engagement & Municipal Decision Support Portal" to "नागरिक सेवा एवं नगर निकाय निर्णय समर्थन पोर्टल"),
        "util.helpline" to ("Helpline: 1912" to "हेल्पलाइन: 1912"),
        "header.gov_edition" to ("Government Edition" to "शासकीय संस्करण"),
        "header.tagline" to ("Connecting Communities • Enabling Better Governance" to "समुदायों को जोड़ना • सुशासन को सशक्त बनाना"),
        "role.citizen" to ("Citizen" to "नागरिक"),
        "role.officer" to ("Field Officer" to "फील्ड अधिकारी"),
        "role.dept_officer" to ("Dept Desk Officer" to "विभागीय डेस्क अधिकारी"),
        "role.analyst" to ("Data & AI Analyst" to "डेटा एवं एआई विश्लेषक"),
        "role.authority" to ("Authority Director" to "प्राधिकरण निदेशक"),
        "role.admin" to ("Super Administrator" to "मुख्य प्रशासक"),
        "charter.banner" to (
            "Responsible AI Charter: A citizen report is an observation. An AI-generated incident is an analytical interpretation subject to human verification." to
                "उत्तरदायी ए.आई. अधिकार पत्र: नागरिक रिपोर्ट एक अवलोकन है। ए.आई. द्वारा निर्मित घटना एक विश्लेषणात्मक व्याख्या है जो मानव सत्यापन के अधीन है।"
            ),
        "action.submit" to ("Submit Grievance" to "शिकायत जमा करें"),
        "action.track" to ("Track Status" to "स्थिति ट्रैक करें"),
        "action.refresh" to ("Refresh" to "ताज़ा करें"),
        "action.export_csv" to ("Export CSV" to "सीएसवी निर्यात करें")
    )

    fun t(key: String, lang: AppLanguage, fallback: String = key): String {
        val pair = map[key] ?: return fallback
        return if (lang == AppLanguage.HI) pair.second else pair.first
    }

    fun roleLabel(role: UserRole, lang: AppLanguage): String = t("role.${role.key}", lang, role.name)

    fun categoryLabel(cat: ReportCategory, lang: AppLanguage): String {
        if (lang == AppLanguage.EN) return cat.displayName
        return when (cat) {
            ReportCategory.WATER_DRAINAGE -> "जल एवं जल निकासी"
            ReportCategory.ROADS_TRAFFIC -> "सड़क एवं यातायात"
            ReportCategory.PUBLIC_SANITATION -> "सार्वजनिक स्वच्छता"
            ReportCategory.POWER_LIGHTING -> "विद्युत एवं प्रकाश व्यवस्था"
            ReportCategory.PARKS_ENVIRONMENT -> "उद्यान एवं पर्यावरण"
            ReportCategory.STRUCTURAL_SAFETY -> "संरचनात्मक सुरक्षा"
            ReportCategory.PUBLIC_HEALTH -> "सार्वजनिक स्वास्थ्य"
            ReportCategory.NOISE_DISTURBANCE -> "ध्वनि एवं उपद्रव नियंत्रण"
        }
    }

    fun statusLabel(status: ReportStatus, lang: AppLanguage): String {
        if (lang == AppLanguage.EN) return status.key.replace('_', ' ').replaceFirstChar { it.uppercase() }
        return when (status) {
            ReportStatus.SUBMITTED -> "दर्ज किया गया"
            ReportStatus.PROCESSING -> "प्रक्रियाधीन"
            ReportStatus.ANALYZED -> "ए.आई. विश्लेषित"
            ReportStatus.LINKED -> "घटना से संबद्ध"
            ReportStatus.UNDER_REVIEW -> "समीक्षाधीन"
            ReportStatus.ASSIGNED -> "आवंटित"
            ReportStatus.RESOLVED -> "निवारित"
            ReportStatus.CLOSED -> "बंद"
        }
    }

    fun incidentStatusLabel(status: IncidentStatus, lang: AppLanguage): String {
        if (lang == AppLanguage.EN) return status.key.replace('_', ' ').replaceFirstChar { it.uppercase() }
        return when (status) {
            IncidentStatus.POTENTIAL -> "संभावित घटना"
            IncidentStatus.UNDER_REVIEW -> "समीक्षाधीन"
            IncidentStatus.CONFIRMED -> "पुष्टीकृत"
            IncidentStatus.IN_PROGRESS -> "प्रगति पर"
            IncidentStatus.RESOLVED -> "निवारित"
            IncidentStatus.CLOSED -> "बंद"
            IncidentStatus.DISMISSED -> "खारिज"
        }
    }
}
