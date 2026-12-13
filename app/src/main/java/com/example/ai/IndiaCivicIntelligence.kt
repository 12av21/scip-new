package com.example.ai

import com.example.model.AdminLocality
import com.example.model.CivicEscalationLevel
import com.example.model.CivicScheme
import com.example.model.EscalationLevel
import com.example.model.IndiaCivicIntelligence
import com.example.model.ReportCategory
import com.example.model.UlbType
import com.example.model.UrgencyLevel

/**
 * SCIP India Civic Intelligence Engine
 * Maps municipal categories to Indian schemes, ULB types, PIN validation, and escalation matrices.
 */
object IndiaCivicIntelligenceEngine {

    private val PIN_REGEX = Regex("^[1-9][0-9]{5}$")

    val CIVIC_SCHEMES = listOf(
        CivicScheme(
            id = "SCHEME-SBM",
            code = "SBM",
            name = "Swachh Bharat Mission",
            fullName = "Swachh Bharat Abhiyan (Clean India Mission)",
            ministry = "Ministry of Housing and Urban Affairs (MoHUA)",
            description = "Nation-wide campaign for solid waste management, sanitation, and public cleanliness.",
            applicableCategories = listOf(ReportCategory.PUBLIC_SANITATION, ReportCategory.PUBLIC_HEALTH),
            helpline = "1800-180-1234"
        ),
        CivicScheme(
            id = "SCHEME-JJM",
            code = "JJM",
            name = "Jal Jeevan Mission",
            fullName = "Jal Jeevan Mission (Har Ghar Jal)",
            ministry = "Ministry of Jal Shakti",
            description = "Safe and adequate drinking water infrastructure and supply network upkeep.",
            applicableCategories = listOf(ReportCategory.WATER_DRAINAGE),
            helpline = "1800-180-1234"
        ),
        CivicScheme(
            id = "SCHEME-AMRUT",
            code = "AMRUT",
            name = "AMRUT 2.0",
            fullName = "Atal Mission for Rejuvenation and Urban Transformation",
            ministry = "Ministry of Housing and Urban Affairs (MoHUA)",
            description = "Water supply, sewerage, stormwater drains, green spaces, and non-motorized urban transit.",
            applicableCategories = listOf(
                ReportCategory.WATER_DRAINAGE,
                ReportCategory.ROADS_TRAFFIC,
                ReportCategory.PARKS_ENVIRONMENT
            ),
            helpline = "1800-180-1234"
        ),
        CivicScheme(
            id = "SCHEME-SCM",
            code = "SCM",
            name = "Smart Cities Mission",
            fullName = "Smart Cities Mission",
            ministry = "Ministry of Housing and Urban Affairs (MoHUA)",
            description = "Core urban infrastructure, smart streetlighting, mobility, and clean civic solutions.",
            applicableCategories = listOf(
                ReportCategory.ROADS_TRAFFIC,
                ReportCategory.POWER_LIGHTING,
                ReportCategory.PUBLIC_SANITATION
            ),
            helpline = "1800-180-1234"
        ),
        CivicScheme(
            id = "SCHEME-PMAY",
            code = "PMAY",
            name = "Pradhan Mantri Awas Yojana",
            fullName = "Pradhan Mantri Awas Yojana (Urban Structural Resilience)",
            ministry = "Ministry of Housing and Urban Affairs (MoHUA)",
            description = "Safe urban housing and structural civic safety standards.",
            applicableCategories = listOf(ReportCategory.STRUCTURAL_SAFETY),
            helpline = "1800-180-1234"
        ),
        CivicScheme(
            id = "SCHEME-ABHA",
            code = "ABHA",
            name = "Ayushman Bharat Digital Health",
            fullName = "Ayushman Bharat Health Mission",
            ministry = "Ministry of Health and Family Welfare",
            description = "Public health surveillance, vector control coordination, and community health access.",
            applicableCategories = listOf(ReportCategory.PUBLIC_HEALTH),
            helpline = "1800-180-1234"
        )
    )

    val ESCALATION_MATRIX = listOf(
        CivicEscalationLevel(
            level = EscalationLevel.WARD_OFFICER,
            title = "Ward Officer / Sanitary Inspector",
            description = "First point of contact for ward-level civic issues (garbage, streetlights, local drains).",
            appliesTo = listOf(
                ReportCategory.PUBLIC_SANITATION,
                ReportCategory.POWER_LIGHTING,
                ReportCategory.WATER_DRAINAGE,
                ReportCategory.NOISE_DISTURBANCE
            ),
            minSeverity = UrgencyLevel.LOW,
            contactRole = "Ward Officer",
            typicalResponseTimeHours = 24,
            order = 1
        ),
        CivicEscalationLevel(
            level = EscalationLevel.CORPORATOR,
            title = "Corporator / Ward Councillor",
            description = "Elected ward representative who escalates unresolved issues to municipal commissioner.",
            appliesTo = listOf(
                ReportCategory.PUBLIC_SANITATION,
                ReportCategory.ROADS_TRAFFIC,
                ReportCategory.WATER_DRAINAGE,
                ReportCategory.PARKS_ENVIRONMENT
            ),
            minSeverity = UrgencyLevel.MEDIUM,
            contactRole = "Corporator",
            typicalResponseTimeHours = 48,
            order = 2
        ),
        CivicEscalationLevel(
            level = EscalationLevel.MUNICIPAL_COMMISSIONER,
            title = "Municipal Commissioner / Chief Officer",
            description = "Head of Urban Local Body; final authority for ULB-level civic issues.",
            appliesTo = listOf(
                ReportCategory.WATER_DRAINAGE,
                ReportCategory.ROADS_TRAFFIC,
                ReportCategory.PUBLIC_SANITATION,
                ReportCategory.POWER_LIGHTING,
                ReportCategory.STRUCTURAL_SAFETY
            ),
            minSeverity = UrgencyLevel.HIGH,
            contactRole = "Municipal Commissioner",
            typicalResponseTimeHours = 72,
            order = 3
        ),
        CivicEscalationLevel(
            level = EscalationLevel.DISTRICT_COLLECTOR,
            title = "District Collector / District Magistrate",
            description = "District administrative head; intervenes when ULB action is insufficient.",
            appliesTo = listOf(
                ReportCategory.STRUCTURAL_SAFETY,
                ReportCategory.PUBLIC_HEALTH,
                ReportCategory.WATER_DRAINAGE,
                ReportCategory.ROADS_TRAFFIC
            ),
            minSeverity = UrgencyLevel.CRITICAL,
            contactRole = "District Collector",
            typicalResponseTimeHours = 96,
            order = 4
        ),
        CivicEscalationLevel(
            level = EscalationLevel.STATE_SECRETARY,
            title = "State Secretary (Urban / Rural Development)",
            description = "State department secretary; cross-district and policy-level escalation.",
            appliesTo = listOf(
                ReportCategory.WATER_DRAINAGE,
                ReportCategory.ROADS_TRAFFIC,
                ReportCategory.PUBLIC_HEALTH
            ),
            minSeverity = UrgencyLevel.CRITICAL,
            contactRole = "Principal Secretary",
            typicalResponseTimeHours = 120,
            order = 5
        )
    )

    fun isValidPinCode(pin: String?): Boolean = !pin.isNullOrBlank() && PIN_REGEX.matches(pin.trim())

    fun getSchemesForCategory(category: ReportCategory): List<CivicScheme> =
        CIVIC_SCHEMES.filter { category in it.applicableCategories }

    fun getEscalationPath(category: ReportCategory, severity: UrgencyLevel): List<CivicEscalationLevel> =
        ESCALATION_MATRIX
            .filter { category in it.appliesTo && it.minSeverity.rank <= severity.rank }
            .sortedBy { it.order }

    fun determineUlbType(localityName: String): UlbType {
        val name = localityName.lowercase()
        val metros = listOf("mumbai", "delhi", "bangalore", "bengaluru", "chennai", "kolkata", "hyderabad", "pune", "ahmedabad", "lucknow")
        return if (metros.any { name.contains(it) }) UlbType.MUNICIPAL_CORPORATION else UlbType.NAGAR_PANCHAYAT
    }

    fun generateIndiaCivicIntelligence(
        reportId: String,
        category: ReportCategory,
        severity: UrgencyLevel,
        locationName: String,
        pinCode: String?,
        localities: List<AdminLocality>
    ): IndiaCivicIntelligence {
        val schemes = getSchemesForCategory(category)
        val path = getEscalationPath(category, severity)
        val pinMatch = if (isValidPinCode(pinCode)) {
            localities.firstOrNull { it.pinCode == pinCode?.trim() }
        } else null

        val ulbType = determineUlbType(pinMatch?.name ?: locationName)
        return IndiaCivicIntelligence(
            reportId = reportId,
            category = category,
            applicableSchemes = schemes,
            primaryScheme = schemes.firstOrNull(),
            ulbType = ulbType,
            escalationPath = path,
            recommendedAuthority = path.firstOrNull()?.contactRole ?: "Municipal Commissioner",
            pinMatchedLocalityName = pinMatch?.name,
            confidence = if (schemes.isNotEmpty() && path.isNotEmpty()) 0.90 else 0.60
        )
    }
}
