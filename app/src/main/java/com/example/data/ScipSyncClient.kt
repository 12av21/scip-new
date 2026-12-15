package com.example.data

import com.example.BuildConfig
import com.example.model.Incident
import com.example.model.IncidentPriority
import com.example.model.IncidentSeverity
import com.example.model.IncidentStatus
import com.example.model.LocationSource
import com.example.model.Notification
import com.example.model.Report
import com.example.model.ReportCategory
import com.example.model.ReportStatus
import com.example.model.UrgencyLevel
import com.example.validation.ScipValidators
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.UUID

class SyncApiException(
    val statusCode: Int,
    override val message: String
) : Exception(message)

@Serializable
data class SyncSchemaVersionResponse(
    val contractVersion: String,
    val roomSchemaVersion: Int,
    val serverSchemaVersion: Int = 1,
    val entities: List<String> = emptyList(),
    val conflictPolicy: String = "server-authoritative-updatedAt",
    val capabilities: List<String> = emptyList(),
    val syncMode: String = ""
)

@Serializable
data class SyncAuthUserDto(
    val id: String,
    val name: String,
    val email: String,
    val role: String,
    val departmentId: String? = null,
    val departmentName: String? = null,
    val phone: String? = null,
    val status: String = "active",
    val preferredLanguage: String = "EN",
    val emailVerified: Boolean = false,
    val phoneVerified: Boolean = false
)

@Serializable
data class SyncAuthResponse(
    val token: String,
    val user: SyncAuthUserDto
)

@Serializable
data class SyncUploadResponse(
    val files: List<String> = emptyList()
)

@Serializable
data class SyncReportPushItem(
    val id: String,
    val title: String,
    val description: String,
    val category: String,
    val locationName: String,
    val latitude: Double,
    val longitude: Double,
    val urgency: String,
    val pinCode: String? = null,
    val images: List<String>? = null,
    val locationSource: String = "gps",
    val locationAccuracyMeters: Double? = null,
    val createdAt: String? = null,
    val clientUpdatedAt: String? = null
)

@Serializable
data class SyncPushRequest(
    val deviceId: String,
    val idempotencyKey: String,
    val reports: List<SyncReportPushItem> = emptyList(),
    val withdrawnIds: List<String> = emptyList()
)

@Serializable
data class SyncConflictDto(
    val id: String,
    val reason: String,
    val serverUpdatedAt: String,
    val clientUpdatedAt: String,
    val serverStatus: String
)

@Serializable
data class SyncRejectedDto(
    val id: String,
    val reason: String
)

@Serializable
data class SyncPushResponse(
    val contractVersion: String,
    val syncedAt: String,
    val acceptedIds: List<String> = emptyList(),
    val withdrawnAcceptedIds: List<String> = emptyList(),
    val conflicts: List<SyncConflictDto> = emptyList(),
    val rejected: List<SyncRejectedDto> = emptyList(),
    val replayed: Boolean = false
)

@Serializable
data class SyncReportDto(
    val id: String,
    val title: String,
    val description: String,
    val category: String,
    val subcategory: String? = null,
    val locationName: String,
    val latitude: Double,
    val longitude: Double,
    val citizenId: String,
    val citizenName: String,
    val citizenEmail: String,
    val status: String,
    val urgency: String,
    val incidentId: String? = null,
    val images: List<String> = emptyList(),
    val stateId: String? = null,
    val districtId: String? = null,
    val subDistrictId: String? = null,
    val blockId: String? = null,
    val localityId: String? = null,
    val pinCode: String? = null,
    val locationSource: String = "preset",
    val locationAccuracyMeters: Double? = null,
    val address: String? = null,
    val landmark: String? = null,
    val createdAt: String,
    val updatedAt: String
)

@Serializable
data class SyncIncidentDto(
    val id: String,
    val title: String,
    val category: String,
    val description: String,
    val locationName: String,
    val latitude: Double,
    val longitude: Double,
    val radiusMeters: Int = 150,
    val reportIds: List<String> = emptyList(),
    val severity: String = "medium",
    val priority: String = "P3_MEDIUM",
    val confidence: Double = 0.75,
    val status: String = "potential",
    val isAIGenerated: Boolean = true,
    val humanReviewed: Boolean = false,
    val reviewedBy: String? = null,
    val reviewedAt: String? = null,
    val reviewNotes: String? = null,
    val assignedDepartmentId: String? = null,
    val assignedDepartmentName: String? = null,
    val assignedOfficerId: String? = null,
    val assignedOfficerName: String? = null,
    val resolutionNotes: String? = null,
    val resolvedAt: String? = null,
    val evidence: List<String> = emptyList(),
    val stateId: String? = null,
    val districtId: String? = null,
    val createdAt: String,
    val updatedAt: String
)

@Serializable
data class SyncNotificationDto(
    val id: String,
    val userId: String,
    val eventType: String,
    val title: String,
    val message: String,
    val priority: String = "medium",
    val read: Boolean = false,
    val relatedEntityId: String? = null,
    val relatedEntityType: String? = null,
    val createdAt: String
)

@Serializable
data class SyncPullResponse(
    val contractVersion: String,
    val pulledAt: String,
    val nextCursor: String? = null,
    val reports: List<SyncReportDto> = emptyList(),
    val incidents: List<SyncIncidentDto> = emptyList(),
    val notifications: List<SyncNotificationDto> = emptyList(),
    val deletedReportIds: List<String> = emptyList()
)

@Serializable
private data class SyncLoginRequest(val email: String, val password: String)

@Serializable
private data class SyncRegisterRequest(val name: String, val email: String, val password: String)

@Serializable
private data class SyncReportEditRequest(
    val title: String,
    val description: String,
    val category: String,
    val urgency: String,
    val locationName: String,
    val latitude: Double,
    val longitude: Double,
    val pinCode: String? = null,
    val locationSource: String? = null,
    val locationAccuracyMeters: Double? = null
)

@Serializable
private data class SyncErrorBody(val error: String? = null)

/**
 * Native HTTP client implementing the SCIP Android <-> Web Sync v1 contract (`/api/v1/sync/`).
 *
 * Security notes:
 * - Holds no hardcoded credentials or API keys.
 * - Requires HTTPS for all remote hosts; permits cleartext HTTP only for loopback/emulator hosts
 *   (`10.0.2.2`, `127.0.0.1`, `localhost`).
 * - Bearer tokens are kept strictly in memory by the caller and invalidated on HTTP 401.
 * - Uses idempotency keys on `pushSync` so retries after transient failures never create duplicates.
 */
class ScipSyncClient(
    private val connectTimeoutMs: Int = 10_000,
    private val readTimeoutMs: Int = 15_000,
    private val maxRetries: Int = 2
) {
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    companion object {
        const val EMULATOR_DEFAULT_BASE_URL = "http://10.0.2.2:3001"
        private val LOCAL_CLEARTEXT_HOSTS = setOf("10.0.2.2", "127.0.0.1", "localhost")
        private val SAFE_UPLOAD_PATH = Regex(
            "^/uploads/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\\.(jpg|jpeg|png|webp)$"
        )

        fun validateBaseUrl(rawUrl: String): String {
            val trimmed = rawUrl.trim().trimEnd('/')
            val uri = runCatching { URI(trimmed) }.getOrNull()
                ?: throw IllegalArgumentException("Invalid backend URL.")
            val scheme = uri.scheme?.lowercase()
            val host = uri.host?.lowercase()
                ?: throw IllegalArgumentException("Backend URL must include a valid host.")
            if (scheme == "https") return trimmed
            if (BuildConfig.DEBUG && scheme == "http" && host in LOCAL_CLEARTEXT_HOSTS) return trimmed
            throw IllegalArgumentException(
                if (BuildConfig.DEBUG) {
                    "Cleartext HTTP is restricted to local emulator/loopback hosts. Use HTTPS for remote servers."
                } else {
                    "Release builds require HTTPS for all backend connections."
                }
            )
        }
    }

    suspend fun checkSchemaVersion(baseUrl: String): SyncSchemaVersionResponse {
        val cleanBase = validateBaseUrl(baseUrl)
        val raw = executeWithRetry("GET", "$cleanBase/api/v1/sync/schema-version", null, null)
        return json.decodeFromString(raw)
    }

    suspend fun login(baseUrl: String, email: String, password: String): SyncAuthResponse {
        val cleanBase = validateBaseUrl(baseUrl)
        ScipValidators.validateEmail(email)?.let { throw IllegalArgumentException(it) }
        ScipValidators.validatePassword(password, isRegistration = false)?.let { throw IllegalArgumentException(it) }
        val body = json.encodeToString(SyncLoginRequest(email.trim(), password))
        val raw = executeRequest("POST", "$cleanBase/api/v1/auth/login", null, body)
        return json.decodeFromString(raw)
    }

    suspend fun registerCitizen(
        baseUrl: String,
        name: String,
        email: String,
        password: String
    ): SyncAuthResponse {
        val cleanBase = validateBaseUrl(baseUrl)
        ScipValidators.validateName(name)?.let { throw IllegalArgumentException(it) }
        ScipValidators.validateEmail(email)?.let { throw IllegalArgumentException(it) }
        ScipValidators.validatePassword(password, isRegistration = true)?.let { throw IllegalArgumentException(it) }
        val body = json.encodeToString(SyncRegisterRequest(name.trim(), email.trim(), password))
        val raw = executeRequest("POST", "$cleanBase/api/v1/auth/register", null, body)
        return json.decodeFromString(raw)
    }

    suspend fun logout(baseUrl: String, bearerToken: String) {
        val cleanBase = validateBaseUrl(baseUrl)
        executeRequest("POST", "$cleanBase/api/v1/auth/logout", bearerToken, "{}")
    }

    suspend fun editReport(
        baseUrl: String,
        bearerToken: String,
        reportId: String,
        title: String,
        description: String,
        category: ReportCategory,
        urgency: UrgencyLevel,
        locationName: String,
        latitude: Double,
        longitude: Double,
        pinCode: String? = null,
        locationSource: LocationSource? = null,
        locationAccuracyMeters: Double? = null
    ): SyncReportDto {
        val cleanBase = validateBaseUrl(baseUrl)
        ScipValidators.validateReportId(reportId)?.let { throw IllegalArgumentException(it) }
        val fieldErrors = ScipValidators.validateReportInput(
            title = title,
            description = description,
            locationName = locationName,
            latitude = latitude,
            longitude = longitude,
            pinCode = pinCode,
            accuracyMeters = locationAccuracyMeters
        )
        if (fieldErrors.isNotEmpty()) {
            throw IllegalArgumentException(fieldErrors.values.first())
        }
        val body = json.encodeToString(
            SyncReportEditRequest(
                title = title.trim(),
                description = description.trim(),
                category = category.displayName,
                urgency = urgency.key,
                locationName = locationName.trim(),
                latitude = latitude,
                longitude = longitude,
                pinCode = pinCode?.trim()?.ifEmpty { null },
                locationSource = locationSource?.key,
                locationAccuracyMeters = locationAccuracyMeters
            )
        )
        val encodedId = URLEncoder.encode(reportId.trim(), StandardCharsets.UTF_8.name())
        val raw = executeRequest("PATCH", "$cleanBase/api/v1/reports/$encodedId", bearerToken, body)
        return json.decodeFromString(raw)
    }

    suspend fun uploadEvidence(
        baseUrl: String,
        bearerToken: String,
        filename: String,
        mimeType: String,
        bytes: ByteArray
    ): SyncUploadResponse = withContext(Dispatchers.IO) {
        val cleanBase = validateBaseUrl(baseUrl)
        ScipValidators.validateImageAttachment(mimeType, bytes.size.toLong(), bytes)?.let {
            throw IllegalArgumentException(it)
        }
        val boundary = "----SCIPBoundary${UUID.randomUUID().toString().replace("-", "")}"
        val safeName = filename.replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "evidence.jpg" }
        val payload = ByteArrayOutputStream().apply {
            write("--$boundary\r\n".toByteArray(StandardCharsets.UTF_8))
            write("Content-Disposition: form-data; name=\"files\"; filename=\"$safeName\"\r\n".toByteArray(StandardCharsets.UTF_8))
            write("Content-Type: $mimeType\r\n\r\n".toByteArray(StandardCharsets.UTF_8))
            write(bytes)
            write("\r\n--$boundary--\r\n".toByteArray(StandardCharsets.UTF_8))
        }.toByteArray()

        val conn = (URL("$cleanBase/api/v1/uploads").openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = connectTimeoutMs
            readTimeout = readTimeoutMs
            doOutput = true
            setRequestProperty("Authorization", "Bearer $bearerToken")
            setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
            setFixedLengthStreamingMode(payload.size)
        }
        try {
            conn.outputStream.use { it.write(payload) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader(StandardCharsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (code !in 200..299) {
                val msg = runCatching { json.decodeFromString<SyncErrorBody>(text).error }.getOrNull()
                throw SyncApiException(code, msg?.take(200) ?: "Evidence upload failed (HTTP $code)")
            }
            json.decodeFromString(text)
        } finally {
            conn.disconnect()
        }
    }

    suspend fun pushSync(
        baseUrl: String,
        bearerToken: String,
        deviceId: String,
        reports: List<Report>,
        withdrawnIds: List<String> = emptyList(),
        idempotencyKey: String = "sync-${UUID.randomUUID()}"
    ): SyncPushResponse {
        val cleanBase = validateBaseUrl(baseUrl)
        val items = reports.take(50).map { r ->
            val remoteImages = r.images.filter { SAFE_UPLOAD_PATH.matches(it) }
            SyncReportPushItem(
                id = r.id,
                title = r.title,
                description = r.description,
                category = r.category.displayName,
                locationName = r.locationName,
                latitude = r.latitude,
                longitude = r.longitude,
                urgency = r.urgency.key,
                pinCode = r.pinCode,
                images = if (remoteImages.isNotEmpty()) remoteImages else null,
                locationSource = r.locationSource.key,
                locationAccuracyMeters = r.locationAccuracyMeters,
                createdAt = r.createdAt,
                clientUpdatedAt = r.updatedAt
            )
        }
        val body = json.encodeToString(
            SyncPushRequest(
                deviceId = deviceId,
                idempotencyKey = idempotencyKey,
                reports = items,
                withdrawnIds = withdrawnIds.take(50)
            )
        )
        // Safe to retry because idempotencyKey guarantees no duplicates server-side
        val raw = executeWithRetry("POST", "$cleanBase/api/v1/sync/push", bearerToken, body)
        return json.decodeFromString(raw)
    }

    suspend fun pullSync(
        baseUrl: String,
        bearerToken: String,
        deviceId: String,
        sinceIso: String? = null
    ): SyncPullResponse {
        val cleanBase = validateBaseUrl(baseUrl)
        val params = buildList {
            if (deviceId.isNotBlank()) {
                add("deviceId=${URLEncoder.encode(deviceId, StandardCharsets.UTF_8.name())}")
            }
            if (!sinceIso.isNullOrBlank()) {
                add("since=${URLEncoder.encode(sinceIso, StandardCharsets.UTF_8.name())}")
            }
        }
        val query = if (params.isNotEmpty()) "?${params.joinToString("&")}" else ""
        val raw = executeWithRetry("GET", "$cleanBase/api/v1/sync/pull$query", bearerToken, null)
        return json.decodeFromString(raw)
    }

    private suspend fun executeWithRetry(
        method: String,
        url: String,
        bearerToken: String?,
        jsonBody: String?
    ): String {
        var lastError: Exception? = null
        for (attempt in 0..maxRetries) {
            try {
                return executeRequest(method, url, bearerToken, jsonBody)
            } catch (e: SyncApiException) {
                // Never retry client errors (400, 401, 403, 404, 409, 429)
                if (e.statusCode in 400..499) throw e
                lastError = e
            } catch (e: IOException) {
                lastError = e
            }
            if (attempt < maxRetries) {
                delay(400L * (1 shl attempt))
            }
        }
        throw lastError ?: IOException("Sync request failed after retries.")
    }

    private suspend fun executeRequest(
        method: String,
        url: String,
        bearerToken: String?,
        jsonBody: String?
    ): String = withContext(Dispatchers.IO) {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = connectTimeoutMs
            readTimeout = readTimeoutMs
            setRequestProperty("Accept", "application/json")
            if (!bearerToken.isNullOrBlank()) {
                setRequestProperty("Authorization", "Bearer $bearerToken")
            }
            if (jsonBody != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
            }
        }
        try {
            if (jsonBody != null) {
                val bytes = jsonBody.toByteArray(StandardCharsets.UTF_8)
                conn.outputStream.use { it.write(bytes) }
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader(StandardCharsets.UTF_8)?.use { it.readText() }.orEmpty()
            if (code !in 200..299) {
                val msg = runCatching { json.decodeFromString<SyncErrorBody>(text).error }.getOrNull()
                throw SyncApiException(code, msg ?: "HTTP $code from SCIP backend")
            }
            text
        } finally {
            conn.disconnect()
        }
    }
}

fun SyncReportDto.toDomain(): Report = Report(
    id = id,
    title = title,
    description = description,
    category = ReportCategory.fromDisplayName(category),
    subcategory = subcategory,
    locationName = locationName,
    latitude = latitude,
    longitude = longitude,
    citizenId = citizenId,
    citizenName = citizenName,
    citizenEmail = citizenEmail,
    status = ReportStatus.fromKey(status),
    urgency = UrgencyLevel.fromKey(urgency),
    incidentId = incidentId,
    images = images,
    stateId = stateId,
    districtId = districtId,
    subDistrictId = subDistrictId,
    blockId = blockId,
    localityId = localityId,
    pinCode = pinCode,
    locationSource = LocationSource.fromKey(locationSource),
    locationAccuracyMeters = locationAccuracyMeters,
    address = address,
    landmark = landmark,
    createdAt = createdAt,
    updatedAt = updatedAt
)

fun SyncIncidentDto.toDomain(): Incident = Incident(
    id = id,
    title = title,
    category = ReportCategory.fromDisplayName(category),
    description = description,
    locationName = locationName,
    latitude = latitude,
    longitude = longitude,
    radiusMeters = radiusMeters,
    reportIds = reportIds,
    severity = IncidentSeverity.fromKey(severity),
    priority = IncidentPriority.fromCode(priority),
    confidence = confidence,
    status = IncidentStatus.fromKey(status),
    isAIGenerated = isAIGenerated,
    humanReviewed = humanReviewed,
    reviewedBy = reviewedBy,
    reviewedAt = reviewedAt,
    reviewNotes = reviewNotes,
    assignedDepartmentId = assignedDepartmentId,
    assignedDepartmentName = assignedDepartmentName,
    assignedOfficerId = assignedOfficerId,
    assignedOfficerName = assignedOfficerName,
    resolutionNotes = resolutionNotes,
    resolvedAt = resolvedAt,
    evidence = evidence,
    stateId = stateId,
    districtId = districtId,
    createdAt = createdAt,
    updatedAt = updatedAt
)

fun SyncNotificationDto.toDomain(): Notification = Notification(
    id = id,
    userId = userId,
    eventType = eventType,
    title = title,
    message = message,
    priority = priority,
    read = read,
    relatedEntityId = relatedEntityId,
    relatedEntityType = relatedEntityType,
    createdAt = createdAt
)
