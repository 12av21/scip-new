package com.example.data

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import com.example.model.AuditLog
import com.example.model.Incident
import com.example.model.IncidentPriority
import com.example.model.IncidentSeverity
import com.example.model.IncidentStatus
import com.example.model.InspectionChecklist
import com.example.model.InspectionRecord
import com.example.model.LocationSource
import com.example.model.Notification
import com.example.model.Report
import com.example.model.ReportCategory
import com.example.model.ReportStatus
import com.example.model.UrgencyLevel
import com.example.model.UserRole
import kotlinx.coroutines.flow.Flow
import kotlinx.serialization.json.Json

private val roomJson = Json { ignoreUnknownKeys = true; encodeDefaults = true }

@Entity(tableName = "reports")
data class ReportEntity(
    @PrimaryKey val id: String,
    val title: String,
    val description: String,
    val categoryName: String,
    val subcategory: String?,
    val locationName: String,
    val latitude: Double,
    val longitude: Double,
    val citizenId: String,
    val citizenName: String,
    val citizenEmail: String,
    val statusKey: String,
    val urgencyKey: String,
    val incidentId: String?,
    val imagesJson: String,
    val stateId: String?,
    val districtId: String?,
    val subDistrictId: String?,
    val blockId: String?,
    val localityId: String?,
    val pinCode: String?,
    val locationSourceKey: String,
    val locationAccuracyMeters: Double?,
    val address: String?,
    val landmark: String?,
    val createdAt: String,
    val updatedAt: String
)

@Entity(tableName = "incidents")
data class IncidentEntity(
    @PrimaryKey val id: String,
    val title: String,
    val categoryName: String,
    val description: String,
    val locationName: String,
    val latitude: Double,
    val longitude: Double,
    val radiusMeters: Int,
    val reportIdsJson: String,
    val severityKey: String,
    val priorityCode: String,
    val confidence: Double,
    val statusKey: String,
    val isAIGenerated: Boolean,
    val humanReviewed: Boolean,
    val reviewedBy: String?,
    val reviewedAt: String?,
    val reviewNotes: String?,
    val assignedDepartmentId: String?,
    val assignedDepartmentName: String?,
    val assignedOfficerId: String?,
    val assignedOfficerName: String?,
    val resolutionNotes: String?,
    val resolvedAt: String?,
    val evidenceJson: String,
    val stateId: String?,
    val districtId: String?,
    val createdAt: String,
    val updatedAt: String
)

@Entity(tableName = "inspections")
data class InspectionEntity(
    @PrimaryKey val id: String,
    val incidentId: String,
    val officerId: String,
    val officerName: String,
    val verifiedStatus: String,
    val observations: String,
    val checklistJson: String,
    val evidencePhotosJson: String,
    val recommendedAction: String,
    val inspectionDate: String,
    val createdAt: String,
    val departmentVerified: Boolean,
    val departmentRemarks: String?,
    val verifiedByOfficerId: String?,
    val verifiedByOfficerName: String?,
    val verifiedAt: String?
)

@Entity(tableName = "notifications")
data class NotificationEntity(
    @PrimaryKey val id: String,
    val userId: String,
    val eventType: String,
    val title: String,
    val message: String,
    val priority: String,
    val isRead: Boolean,
    val relatedEntityId: String?,
    val relatedEntityType: String?,
    val createdAt: String
)

@Entity(tableName = "audit_logs")
data class AuditLogEntity(
    @PrimaryKey val id: String,
    val action: String,
    val module: String,
    val recordId: String?,
    val userId: String,
    val userEmail: String,
    val userRoleKey: String,
    val details: String,
    val timestamp: String
)

fun ReportEntity.toDomain(): Report = Report(
    id = id,
    title = title,
    description = description,
    category = ReportCategory.fromDisplayName(categoryName),
    subcategory = subcategory,
    locationName = locationName,
    latitude = latitude,
    longitude = longitude,
    citizenId = citizenId,
    citizenName = citizenName,
    citizenEmail = citizenEmail,
    status = ReportStatus.fromKey(statusKey),
    urgency = UrgencyLevel.fromKey(urgencyKey),
    incidentId = incidentId,
    images = runCatching { roomJson.decodeFromString<List<String>>(imagesJson) }.getOrDefault(emptyList()),
    stateId = stateId,
    districtId = districtId,
    subDistrictId = subDistrictId,
    blockId = blockId,
    localityId = localityId,
    pinCode = pinCode,
    locationSource = LocationSource.fromKey(locationSourceKey),
    locationAccuracyMeters = locationAccuracyMeters,
    address = address,
    landmark = landmark,
    createdAt = createdAt,
    updatedAt = updatedAt
)

fun Report.toEntity(): ReportEntity = ReportEntity(
    id = id,
    title = title,
    description = description,
    categoryName = category.displayName,
    subcategory = subcategory,
    locationName = locationName,
    latitude = latitude,
    longitude = longitude,
    citizenId = citizenId,
    citizenName = citizenName,
    citizenEmail = citizenEmail,
    statusKey = status.key,
    urgencyKey = urgency.key,
    incidentId = incidentId,
    imagesJson = roomJson.encodeToString(images),
    stateId = stateId,
    districtId = districtId,
    subDistrictId = subDistrictId,
    blockId = blockId,
    localityId = localityId,
    pinCode = pinCode,
    locationSourceKey = locationSource.key,
    locationAccuracyMeters = locationAccuracyMeters,
    address = address,
    landmark = landmark,
    createdAt = createdAt,
    updatedAt = updatedAt
)

fun IncidentEntity.toDomain(): Incident = Incident(
    id = id,
    title = title,
    category = ReportCategory.fromDisplayName(categoryName),
    description = description,
    locationName = locationName,
    latitude = latitude,
    longitude = longitude,
    radiusMeters = radiusMeters,
    reportIds = runCatching { roomJson.decodeFromString<List<String>>(reportIdsJson) }.getOrDefault(emptyList()),
    severity = IncidentSeverity.fromKey(severityKey),
    priority = IncidentPriority.fromCode(priorityCode),
    confidence = confidence,
    status = IncidentStatus.fromKey(statusKey),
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
    evidence = runCatching { roomJson.decodeFromString<List<String>>(evidenceJson) }.getOrDefault(emptyList()),
    stateId = stateId,
    districtId = districtId,
    createdAt = createdAt,
    updatedAt = updatedAt
)

fun Incident.toEntity(): IncidentEntity = IncidentEntity(
    id = id,
    title = title,
    categoryName = category.displayName,
    description = description,
    locationName = locationName,
    latitude = latitude,
    longitude = longitude,
    radiusMeters = radiusMeters,
    reportIdsJson = roomJson.encodeToString(reportIds),
    severityKey = severity.key,
    priorityCode = priority.code,
    confidence = confidence,
    statusKey = status.key,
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
    evidenceJson = roomJson.encodeToString(evidence),
    stateId = stateId,
    districtId = districtId,
    createdAt = createdAt,
    updatedAt = updatedAt
)

fun InspectionEntity.toDomain(): InspectionRecord = InspectionRecord(
    id = id,
    incidentId = incidentId,
    officerId = officerId,
    officerName = officerName,
    verifiedStatus = verifiedStatus,
    observations = observations,
    checklist = runCatching { roomJson.decodeFromString<InspectionChecklist>(checklistJson) }.getOrDefault(InspectionChecklist()),
    evidencePhotos = runCatching { roomJson.decodeFromString<List<String>>(evidencePhotosJson) }.getOrDefault(emptyList()),
    recommendedAction = recommendedAction,
    inspectionDate = inspectionDate,
    createdAt = createdAt,
    departmentVerified = departmentVerified,
    departmentRemarks = departmentRemarks,
    verifiedByOfficerId = verifiedByOfficerId,
    verifiedByOfficerName = verifiedByOfficerName,
    verifiedAt = verifiedAt
)

fun InspectionRecord.toEntity(): InspectionEntity = InspectionEntity(
    id = id,
    incidentId = incidentId,
    officerId = officerId,
    officerName = officerName,
    verifiedStatus = verifiedStatus,
    observations = observations,
    checklistJson = roomJson.encodeToString(checklist),
    evidencePhotosJson = roomJson.encodeToString(evidencePhotos),
    recommendedAction = recommendedAction,
    inspectionDate = inspectionDate,
    createdAt = createdAt,
    departmentVerified = departmentVerified,
    departmentRemarks = departmentRemarks,
    verifiedByOfficerId = verifiedByOfficerId,
    verifiedByOfficerName = verifiedByOfficerName,
    verifiedAt = verifiedAt
)

fun NotificationEntity.toDomain(): Notification = Notification(
    id = id,
    userId = userId,
    eventType = eventType,
    title = title,
    message = message,
    priority = priority,
    read = isRead,
    relatedEntityId = relatedEntityId,
    relatedEntityType = relatedEntityType,
    createdAt = createdAt
)

fun Notification.toEntity(): NotificationEntity = NotificationEntity(
    id = id,
    userId = userId,
    eventType = eventType,
    title = title,
    message = message,
    priority = priority,
    isRead = read,
    relatedEntityId = relatedEntityId,
    relatedEntityType = relatedEntityType,
    createdAt = createdAt
)

fun AuditLogEntity.toDomain(): AuditLog = AuditLog(
    id = id,
    action = action,
    module = module,
    recordId = recordId,
    userId = userId,
    userEmail = userEmail,
    userRole = UserRole.entries.firstOrNull { it.key == userRoleKey } ?: UserRole.CITIZEN,
    details = details,
    timestamp = timestamp
)

fun AuditLog.toEntity(): AuditLogEntity = AuditLogEntity(
    id = id,
    action = action,
    module = module,
    recordId = recordId,
    userId = userId,
    userEmail = userEmail,
    userRoleKey = userRole.key,
    details = details,
    timestamp = timestamp
)

@Dao
interface ReportDao {
    @Query("SELECT * FROM reports ORDER BY createdAt DESC")
    fun observeAll(): Flow<List<ReportEntity>>

    @Query("SELECT COUNT(*) FROM reports")
    suspend fun count(): Int

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(item: ReportEntity)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(items: List<ReportEntity>)

    @Query("DELETE FROM reports WHERE id = :reportId")
    suspend fun deleteById(reportId: String)
}

@Dao
interface IncidentDao {
    @Query("SELECT * FROM incidents ORDER BY createdAt DESC")
    fun observeAll(): Flow<List<IncidentEntity>>

    @Query("SELECT COUNT(*) FROM incidents")
    suspend fun count(): Int

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(item: IncidentEntity)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(items: List<IncidentEntity>)
}

@Dao
interface InspectionDao {
    @Query("SELECT * FROM inspections ORDER BY createdAt DESC")
    fun observeAll(): Flow<List<InspectionEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(item: InspectionEntity)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(items: List<InspectionEntity>)
}

@Dao
interface NotificationDao {
    @Query("SELECT * FROM notifications ORDER BY createdAt DESC")
    fun observeAll(): Flow<List<NotificationEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(item: NotificationEntity)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsertAll(items: List<NotificationEntity>)

    @Query("UPDATE notifications SET isRead = 1 WHERE id = :id")
    suspend fun markRead(id: String)

    @Query("UPDATE notifications SET isRead = 1")
    suspend fun markAllRead()
}

@Dao
interface AuditLogDao {
    @Query("SELECT * FROM audit_logs ORDER BY timestamp DESC")
    fun observeAll(): Flow<List<AuditLogEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insert(item: AuditLogEntity)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertAll(items: List<AuditLogEntity>)
}

@Database(
    entities = [
        ReportEntity::class,
        IncidentEntity::class,
        InspectionEntity::class,
        NotificationEntity::class,
        AuditLogEntity::class
    ],
    version = 1,
    exportSchema = false
)
abstract class ScipRoomDatabase : RoomDatabase() {
    abstract fun reportDao(): ReportDao
    abstract fun incidentDao(): IncidentDao
    abstract fun inspectionDao(): InspectionDao
    abstract fun notificationDao(): NotificationDao
    abstract fun auditLogDao(): AuditLogDao

    companion object {
        @Volatile
        private var INSTANCE: ScipRoomDatabase? = null

        fun getInstance(context: Context): ScipRoomDatabase =
            INSTANCE ?: synchronized(this) {
                INSTANCE ?: Room.databaseBuilder(
                    context.applicationContext,
                    ScipRoomDatabase::class.java,
                    "scip_local_db"
                ).fallbackToDestructiveMigration(dropAllTables = true).build().also { INSTANCE = it }
            }
    }
}
