package com.example.validation

import com.example.model.IncidentStatus
import com.example.model.LocationSource
import com.example.model.Report
import com.example.model.ReportCategory
import com.example.model.ReportStatus
import com.example.model.UrgencyLevel
import kotlin.math.abs

object ScipValidators {
    const val MAX_UPLOAD_BYTES = 5 * 1024 * 1024L

    val ALLOWED_IMAGE_MIME_TYPES = setOf(
        "image/jpeg",
        "image/jpg",
        "image/png",
        "image/webp"
    )

    val ALLOWED_INSPECTION_STATUSES = setOf(
        "verified_match",
        "partial",
        "disputed"
    )

    private val EMAIL_REGEX = Regex("^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)+$")
    private val INDIAN_MOBILE_CLEANED_REGEX = Regex("^(?:\\+91)?[6-9]\\d{9}$")
    private val PIN_CODE_REGEX = Regex("^[1-9]\\d{5}$")
    private val REPORT_ID_REGEX = Regex("^REP-[A-Za-z0-9-]{3,40}$")

    private val PROMPT_INJECTION_PATTERNS = listOf(
        Regex("ignore\\s+(?:all\\s+)?(?:previous|prior|above)\\s+instructions", RegexOption.IGNORE_CASE),
        Regex("disregard\\s+(?:all\\s+)?(?:system|safety|policy)\\s+(?:rules|prompts|instructions)", RegexOption.IGNORE_CASE),
        Regex("reveal\\s+(?:your\\s+)?(?:system\\s+prompt|hidden\\s+instructions|secrets|api\\s+key)", RegexOption.IGNORE_CASE),
        Regex("bypass\\s+(?:rbac|auth|authentication|guardrails|policy)", RegexOption.IGNORE_CASE),
        Regex("\\bexfiltrate\\b", RegexOption.IGNORE_CASE),
        Regex("</?(?:script|iframe|object|embed)", RegexOption.IGNORE_CASE)
    )

    private val VALID_INCIDENT_TRANSITIONS: Map<IncidentStatus, Set<IncidentStatus>> = mapOf(
        IncidentStatus.POTENTIAL to setOf(
            IncidentStatus.UNDER_REVIEW,
            IncidentStatus.CONFIRMED,
            IncidentStatus.IN_PROGRESS,
            IncidentStatus.DISMISSED
        ),
        IncidentStatus.UNDER_REVIEW to setOf(
            IncidentStatus.CONFIRMED,
            IncidentStatus.IN_PROGRESS,
            IncidentStatus.RESOLVED,
            IncidentStatus.DISMISSED
        ),
        IncidentStatus.CONFIRMED to setOf(
            IncidentStatus.IN_PROGRESS,
            IncidentStatus.RESOLVED,
            IncidentStatus.DISMISSED
        ),
        IncidentStatus.IN_PROGRESS to setOf(
            IncidentStatus.RESOLVED,
            IncidentStatus.DISMISSED
        ),
        IncidentStatus.RESOLVED to setOf(IncidentStatus.CLOSED),
        IncidentStatus.CLOSED to emptySet(),
        IncidentStatus.DISMISSED to emptySet()
    )

    fun validateName(raw: String): String? {
        val trimmed = raw.trim()
        return when {
            trimmed.length < 2 -> "Name must be at least 2 characters."
            trimmed.length > 100 -> "Name must be 100 characters or fewer."
            else -> null
        }
    }

    fun validateEmail(raw: String): String? {
        val trimmed = raw.trim()
        return when {
            trimmed.isEmpty() -> "Email address is required."
            trimmed.length > 254 -> "Email address must be 254 characters or fewer."
            !EMAIL_REGEX.matches(trimmed) -> "Enter a valid email address."
            else -> null
        }
    }

    fun validatePassword(raw: String, isRegistration: Boolean = false): String? {
        val minLen = if (isRegistration) 8 else 6
        return when {
            raw.isEmpty() -> "Password is required."
            raw.length < minLen -> "Password must be at least $minLen characters."
            raw.length > 128 -> "Password must be 128 characters or fewer."
            else -> null
        }
    }

    fun validateIndianMobile(raw: String, required: Boolean = false): String? {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) {
            return if (required) "Indian mobile number is required." else null
        }
        val compact = trimmed.replace(Regex("[\\s-]"), "")
        return if (!INDIAN_MOBILE_CLEANED_REGEX.matches(compact)) {
            "Enter a valid 10-digit Indian mobile number starting with 6-9 (optional +91)."
        } else {
            null
        }
    }

    fun validatePinCode(raw: String?, required: Boolean = false): String? {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.isEmpty()) {
            return if (required) "6-digit Indian PIN code is required." else null
        }
        return if (!PIN_CODE_REGEX.matches(trimmed)) {
            "Enter a valid 6-digit Indian PIN code (cannot start with 0)."
        } else {
            null
        }
    }

    fun validateReportId(raw: String): String? {
        val trimmed = raw.trim()
        return if (!REPORT_ID_REGEX.matches(trimmed)) {
            "Invalid report reference ID format."
        } else {
            null
        }
    }

    fun validateReportTitle(raw: String): String? {
        val trimmed = raw.trim()
        return when {
            trimmed.length < 5 -> "Headline must be at least 5 characters."
            trimmed.length > 160 -> "Headline must be 160 characters or fewer."
            else -> null
        }
    }

    fun validateReportDescription(raw: String): String? {
        val trimmed = raw.trim()
        return when {
            trimmed.length < 12 -> "Description must be at least 12 characters."
            trimmed.length > 3000 -> "Description must be 3000 characters or fewer."
            else -> null
        }
    }

    fun validateLocationName(raw: String): String? {
        val trimmed = raw.trim()
        return when {
            trimmed.length < 2 -> "Spot / street name must be at least 2 characters."
            trimmed.length > 160 -> "Location name must be 160 characters or fewer."
            else -> null
        }
    }

    fun validateCoordinates(
        latitude: Double?,
        longitude: Double?,
        accuracyMeters: Double? = null
    ): String? {
        if (latitude == null || longitude == null || !latitude.isFinite() || !longitude.isFinite()) {
            return "Valid numeric latitude and longitude are required."
        }
        if (latitude < -90.0 || latitude > 90.0) {
            return "Latitude must be between -90 and 90."
        }
        if (longitude < -180.0 || longitude > 180.0) {
            return "Longitude must be between -180 and 180."
        }
        if (abs(latitude) < 0.0001 && abs(longitude) < 0.0001) {
            return "Coordinates (0, 0) are invalid; select a real municipal location."
        }
        if (accuracyMeters != null && (!accuracyMeters.isFinite() || accuracyMeters < 0.0 || accuracyMeters > 50_000.0)) {
            return "GPS accuracy must be between 0 and 50,000 meters."
        }
        return null
    }

    fun isSuspiciousDefaultPin(
        latitude: Double,
        longitude: Double,
        source: LocationSource,
        accuracyMeters: Double?
    ): Boolean {
        return source == LocationSource.GPS &&
            accuracyMeters == null &&
            abs(latitude - 28.6142) < 0.0002 &&
            abs(longitude - 77.2091) < 0.0002
    }

    fun validateOptionalText(raw: String?, label: String, maxLen: Int): String? {
        val trimmed = raw?.trim().orEmpty()
        return if (trimmed.length > maxLen) "$label must be $maxLen characters or fewer." else null
    }

    fun validateReportInput(
        title: String,
        description: String,
        locationName: String,
        latitude: Double?,
        longitude: Double?,
        pinCode: String?,
        accuracyMeters: Double? = null,
        address: String? = null,
        landmark: String? = null,
        imagesCount: Int = 0
    ): Map<String, String> {
        val errors = linkedMapOf<String, String>()
        validateReportTitle(title)?.let { errors["title"] = it }
        validateReportDescription(description)?.let { errors["description"] = it }
        validateLocationName(locationName)?.let { errors["locationName"] = it }
        validateCoordinates(latitude, longitude, accuracyMeters)?.let { errors["coordinates"] = it }
        validatePinCode(pinCode, required = false)?.let { errors["pinCode"] = it }
        validateOptionalText(address, "Address", 240)?.let { errors["address"] = it }
        validateOptionalText(landmark, "Landmark", 160)?.let { errors["landmark"] = it }
        if (imagesCount > 4) {
            errors["images"] = "You can attach up to 4 photographic files."
        }
        return errors
    }

    fun isReportEditable(status: ReportStatus): Boolean =
        status !in setOf(ReportStatus.ASSIGNED, ReportStatus.RESOLVED, ReportStatus.CLOSED)

    fun validateReportEditInput(
        report: Report,
        title: String,
        description: String,
        locationName: String,
        latitude: Double?,
        longitude: Double?,
        pinCode: String?,
        accuracyMeters: Double? = null
    ): Map<String, String> {
        val errors = linkedMapOf<String, String>()
        if (!isReportEditable(report.status)) {
            errors["status"] = "Reports in '${report.status.key}' status can no longer be edited."
            return errors
        }
        errors.putAll(
            validateReportInput(
                title = title,
                description = description,
                locationName = locationName,
                latitude = latitude,
                longitude = longitude,
                pinCode = pinCode,
                accuracyMeters = accuracyMeters
            )
        )
        return errors
    }

    fun allowedNextIncidentStatuses(current: IncidentStatus): List<IncidentStatus> {
        val next = VALID_INCIDENT_TRANSITIONS[current].orEmpty()
        return IncidentStatus.entries.filter { it == current || it in next }
    }

    fun validateIncidentTransition(from: IncidentStatus, to: IncidentStatus): String? {
        if (from == to) return null
        val allowed = VALID_INCIDENT_TRANSITIONS[from].orEmpty()
        return if (to !in allowed) {
            "Invalid status transition from '${from.key}' to '${to.key}'."
        } else {
            null
        }
    }

    fun validateReviewNotes(raw: String): String? {
        val trimmed = raw.trim()
        return when {
            trimmed.length < 5 -> "Verification / dispatch notes must be at least 5 characters."
            trimmed.length > 1500 -> "Notes must be 1500 characters or fewer."
            else -> null
        }
    }

    fun validateInspectionInput(
        verifiedStatus: String,
        observations: String,
        recommendedAction: String
    ): Map<String, String> {
        val errors = linkedMapOf<String, String>()
        if (verifiedStatus !in ALLOWED_INSPECTION_STATUSES) {
            errors["verifiedStatus"] = "Invalid verification status selected."
        }
        val obs = observations.trim()
        if (obs.length < 8) {
            errors["observations"] = "Field observations must be at least 8 characters."
        } else if (obs.length > 1500) {
            errors["observations"] = "Field observations must be 1500 characters or fewer."
        }
        val act = recommendedAction.trim()
        if (act.length < 5) {
            errors["recommendedAction"] = "Recommended crew action must be at least 5 characters."
        } else if (act.length > 500) {
            errors["recommendedAction"] = "Recommended action must be 500 characters or fewer."
        }
        return errors
    }

    fun validateVerificationRemarks(raw: String): String? {
        val trimmed = raw.trim()
        return when {
            trimmed.length < 5 -> "Department verification remarks must be at least 5 characters."
            trimmed.length > 1000 -> "Remarks must be 1000 characters or fewer."
            else -> null
        }
    }

    fun validateAgentQuery(raw: String): String? {
        val trimmed = raw.trim()
        return when {
            trimmed.length < 2 -> "Question must be at least 2 characters."
            trimmed.length > 500 -> "Question must be 500 characters or fewer."
            PROMPT_INJECTION_PATTERNS.any { it.containsMatchIn(trimmed) } ->
                "Query rejected: prompt-override or unsafe markup instructions are not permitted."
            else -> null
        }
    }

    fun validateImageAttachment(
        mimeType: String?,
        sizeBytes: Long?,
        headerBytes: ByteArray? = null
    ): String? {
        val normalizedMime = mimeType?.trim()?.lowercase().orEmpty()
        if (normalizedMime !in ALLOWED_IMAGE_MIME_TYPES) {
            return "Unsupported file type. Only JPEG, PNG, and WEBP images are allowed."
        }
        if (sizeBytes == null || sizeBytes <= 0L) {
            return "Selected image file is empty or unreadable."
        }
        if (sizeBytes > MAX_UPLOAD_BYTES) {
            return "Image exceeds the 5 MB upload size limit."
        }
        if (headerBytes != null && !matchesImageMagicBytes(normalizedMime, headerBytes)) {
            return "File signature does not match a valid JPEG, PNG, or WEBP image."
        }
        return null
    }

    fun matchesImageMagicBytes(mimeType: String, bytes: ByteArray): Boolean {
        val normalized = mimeType.lowercase()
        return when {
            normalized == "image/jpeg" || normalized == "image/jpg" ->
                bytes.size >= 3 &&
                    bytes[0] == 0xFF.toByte() &&
                    bytes[1] == 0xD8.toByte() &&
                    bytes[2] == 0xFF.toByte()

            normalized == "image/png" ->
                bytes.size >= 8 &&
                    bytes[0] == 0x89.toByte() &&
                    bytes[1] == 0x50.toByte() &&
                    bytes[2] == 0x4E.toByte() &&
                    bytes[3] == 0x47.toByte() &&
                    bytes[4] == 0x0D.toByte() &&
                    bytes[5] == 0x0A.toByte() &&
                    bytes[6] == 0x1A.toByte() &&
                    bytes[7] == 0x0A.toByte()

            normalized == "image/webp" ->
                bytes.size >= 12 &&
                    bytes[0] == 'R'.code.toByte() &&
                    bytes[1] == 'I'.code.toByte() &&
                    bytes[2] == 'F'.code.toByte() &&
                    bytes[3] == 'F'.code.toByte() &&
                    bytes[8] == 'W'.code.toByte() &&
                    bytes[9] == 'E'.code.toByte() &&
                    bytes[10] == 'B'.code.toByte() &&
                    bytes[11] == 'P'.code.toByte()

            else -> false
        }
    }

    fun maskEmail(email: String): String {
        val parts = email.trim().split("@")
        if (parts.size != 2) return "***"
        val local = parts[0]
        val maskedLocal = if (local.length <= 2) "${local.firstOrNull() ?: '*'}*" else "${local.take(2)}***"
        return "$maskedLocal@${parts[1]}"
    }

    fun isValidCategory(category: ReportCategory): Boolean = category in ReportCategory.entries

    fun isValidUrgency(urgency: UrgencyLevel): Boolean = urgency in UrgencyLevel.entries
}
