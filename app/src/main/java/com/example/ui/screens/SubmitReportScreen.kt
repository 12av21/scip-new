package com.example.ui.screens

import android.Manifest
import android.annotation.SuppressLint
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AddPhotoAlternate
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.MyLocation
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExposedDropdownMenuBox
import androidx.compose.material3.ExposedDropdownMenuDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ExposedDropdownMenuAnchorType
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import coil.compose.AsyncImage
import androidx.compose.foundation.layout.heightIn
import androidx.compose.ui.focus.onFocusChanged
import com.example.R
import com.example.ai.IndiaCivicIntelligenceEngine
import com.example.data.SeedData
import com.example.model.LocationSource
import com.example.model.Report
import com.example.model.ReportCategory
import com.example.model.ScipStrings
import com.example.model.UrgencyLevel
import com.example.ui.LiveAiSuggestion
import com.example.ui.ScipUiState
import com.example.ui.components.UrgencyBadge
import com.example.ui.theme.ScipColors
import com.example.validation.ScipValidators
import com.google.android.gms.location.LocationServices

private const val MAP_MIN_LAT = 28.605
private const val MAP_MAX_LAT = 28.645
private const val MAP_MIN_LNG = 77.200
private const val MAP_MAX_LNG = 77.240

@OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)
@Composable
fun SubmitReportScreen(
    uiState: ScipUiState,
    onPreviewAi: (String, String) -> LiveAiSuggestion?,
    onSubmitReport: (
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
    ) -> Unit,
    onOpenReport: (Report) -> Unit,
    onClearLastSubmitted: () -> Unit
) {
    val context = LocalContext.current
    val lang = uiState.language

    var title by remember { mutableStateOf("") }
    var description by remember { mutableStateOf("") }
    var selectedCategory by remember { mutableStateOf(ReportCategory.WATER_DRAINAGE) }
    var selectedUrgency by remember { mutableStateOf(UrgencyLevel.MEDIUM) }
    var locationName by remember { mutableStateOf("") }
    var address by remember { mutableStateOf("") }
    var landmark by remember { mutableStateOf("") }
    var pinCode by remember { mutableStateOf("110001") }
    var latitude by remember { mutableDoubleStateOf(28.6142) }
    var longitude by remember { mutableDoubleStateOf(77.2091) }
    var latInput by remember { mutableStateOf("28.6142") }
    var lngInput by remember { mutableStateOf("77.2091") }
    var locationSource by remember { mutableStateOf(LocationSource.PRESET) }
    var locationAccuracyMeters by remember { mutableStateOf<Double?>(null) }
    var gpsStatusNote by remember { mutableStateOf<String?>(null) }
    var formError by remember { mutableStateOf<String?>(null) }
    var fieldErrors by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var titleFocusedOnce by remember { mutableStateOf(false) }
    var descFocusedOnce by remember { mutableStateOf(false) }
    var locFocusedOnce by remember { mutableStateOf(false) }
    var pinFocusedOnce by remember { mutableStateOf(false) }
    var coordFocusedOnce by remember { mutableStateOf(false) }

    // Cascading Administrative Geography
    var selectedStateId by remember { mutableStateOf<String?>("IN-UT-DL") }
    var selectedDistrictId by remember { mutableStateOf<String?>("IN-DIST-DL-01") }
    var selectedSubDistrictId by remember { mutableStateOf<String?>("IN-SD-DL-01") }
    var selectedBlockId by remember { mutableStateOf<String?>("IN-BLK-DL-01") }
    var selectedLocalityId by remember { mutableStateOf<String?>("IN-LOC-DL-01") }

    val selectedPhotoUris = remember { mutableStateListOf<String>() }

    @SuppressLint("MissingPermission")
    fun fetchFusedLocation() {
        val client = LocationServices.getFusedLocationProviderClient(context)
        client.lastLocation
            .addOnSuccessListener { loc ->
                if (loc != null) {
                    val acc = if (loc.hasAccuracy()) loc.accuracy.toDouble() else null
                    val coordErr = ScipValidators.validateCoordinates(loc.latitude, loc.longitude, acc)
                    if (coordErr != null) {
                        gpsStatusNote = coordErr
                    } else {
                        latitude = loc.latitude
                        longitude = loc.longitude
                        latInput = String.format("%.5f", loc.latitude)
                        lngInput = String.format("%.5f", loc.longitude)
                        locationAccuracyMeters = acc
                        locationSource = LocationSource.GPS
                        fieldErrors = fieldErrors - "coordinates"
                        gpsStatusNote = "GPS locked (${String.format("%.4f", loc.latitude)}, ${String.format("%.4f", loc.longitude)})" +
                            (acc?.let { " • ±${it.toInt()}m" } ?: "")
                    }
                } else {
                    gpsStatusNote = "Device has no cached GPS fix yet. Tap map canvas to pin manually."
                }
            }
            .addOnFailureListener {
                gpsStatusNote = "Unable to read GPS fix. Tap map canvas to set coordinates."
            }
    }

    val locationPermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            fetchFusedLocation()
        } else {
            gpsStatusNote = "Location permission denied. Coordinates remain editable via map pin."
        }
    }

    val photoPickerLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.PickMultipleVisualMedia(4)
    ) { uris ->
        var photoValidationMsg: String? = null
        uris.forEach { uri ->
            val s = uri.toString()
            if (s !in selectedPhotoUris && selectedPhotoUris.size < 4) {
                val cr = context.contentResolver
                val mime = cr.getType(uri)
                val sizeBytes = runCatching {
                    cr.openAssetFileDescriptor(uri, "r")?.use { it.length }
                }.getOrNull()
                val header = runCatching {
                    cr.openInputStream(uri)?.use { stream ->
                        val buf = ByteArray(12)
                        val read = stream.read(buf)
                        if (read > 0) buf.copyOf(read) else ByteArray(0)
                    }
                }.getOrNull()
                val err = ScipValidators.validateImageAttachment(mime, sizeBytes, header)
                if (err != null) {
                    photoValidationMsg = err
                } else {
                    selectedPhotoUris.add(s)
                }
            }
        }
        if (photoValidationMsg != null) {
            fieldErrors = fieldErrors + ("images" to photoValidationMsg!!)
        } else {
            fieldErrors = fieldErrors - "images"
        }
    }

    val aiSuggestion = remember(title, description) { onPreviewAi(title, description) }
    val submittedReport = uiState.lastSubmittedReportId?.let { id ->
        uiState.reports.firstOrNull { it.id == id }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        if (submittedReport != null) {
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = ScipColors.CivicGreenTint),
                    border = BorderStroke(1.dp, ScipColors.CivicGreen),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Default.CheckCircle, contentDescription = null, tint = ScipColors.CivicGreen)
                            Spacer(Modifier.width(8.dp))
                            Text(
                                "Grievance Filed: ${submittedReport.id}",
                                style = MaterialTheme.typography.titleMedium,
                                color = ScipColors.CivicGreen
                            )
                        }
                        Text(
                            "Your observation has been logged, classified by SCIP AI, and scanned for spatio-temporal clustering.",
                            style = MaterialTheme.typography.bodySmall
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(
                                onClick = { onOpenReport(submittedReport) },
                                modifier = Modifier.testTag("inspect_submitted_report_button")
                            ) {
                                Text("Inspect AI Analysis")
                            }
                            OutlinedButton(onClick = onClearLastSubmitted) {
                                Text("Dismiss")
                            }
                        }
                    }
                }
            }
        }

        item {
            Text(
                text = if (lang.name == "HI") "नई सामुदायिक शिकायत दर्ज करें" else "File New Community Observation",
                style = MaterialTheme.typography.titleLarge,
                color = MaterialTheme.colorScheme.primary
            )
            Text(
                text = "Provide factual observations. Missing coordinates never downgrade emergency triage priority.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }

        // Core Title & Description
        item {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                OutlinedTextField(
                    value = title,
                    onValueChange = {
                        title = it
                        formError = null
                        if (fieldErrors.containsKey("title")) {
                            val err = ScipValidators.validateReportTitle(it)
                            fieldErrors = if (err != null) fieldErrors + ("title" to err) else fieldErrors - "title"
                        }
                    },
                    label = { Text("Grievance Headline *") },
                    placeholder = { Text("e.g., Overflowing storm drain outside Sector 4 school") },
                    isError = fieldErrors.containsKey("title"),
                    supportingText = fieldErrors["title"]?.let { msg -> { Text(msg) } },
                    singleLine = true,
                    modifier = Modifier
                        .fillMaxWidth()
                        .onFocusChanged { fs ->
                            if (fs.isFocused) titleFocusedOnce = true
                            else if (titleFocusedOnce) {
                                val err = ScipValidators.validateReportTitle(title)
                                fieldErrors = if (err != null) fieldErrors + ("title" to err) else fieldErrors - "title"
                            }
                        }
                        .testTag("report_title_input")
                )
                OutlinedTextField(
                    value = description,
                    onValueChange = {
                        description = it
                        formError = null
                        if (fieldErrors.containsKey("description")) {
                            val err = ScipValidators.validateReportDescription(it)
                            fieldErrors = if (err != null) fieldErrors + ("description" to err) else fieldErrors - "description"
                        }
                    },
                    label = { Text("Detailed Observation *") },
                    placeholder = { Text("Describe hazard severity, duration, affected infrastructure, and citizen impact...") },
                    isError = fieldErrors.containsKey("description"),
                    supportingText = fieldErrors["description"]?.let { msg -> { Text(msg) } },
                    minLines = 3,
                    maxLines = 6,
                    modifier = Modifier
                        .fillMaxWidth()
                        .onFocusChanged { fs ->
                            if (fs.isFocused) descFocusedOnce = true
                            else if (descFocusedOnce) {
                                val err = ScipValidators.validateReportDescription(description)
                                fieldErrors = if (err != null) fieldErrors + ("description" to err) else fieldErrors - "description"
                            }
                        }
                        .testTag("report_description_input")
                )
            }
        }

        // Live AI Triage Suggestion Card
        if (aiSuggestion != null) {
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.primary.copy(alpha = 0.4f)),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.Default.AutoAwesome, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(18.dp))
                                Spacer(Modifier.width(6.dp))
                                Text("Live AI Triage Suggestion", style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary)
                            }
                            UrgencyBadge(aiSuggestion.suggestedSeverity)
                        }
                        Text(
                            "Predicted Category: ${aiSuggestion.classification.predictedCategory.displayName} (${(aiSuggestion.classification.confidence * 100).toInt()}% confidence)",
                            style = MaterialTheme.typography.bodySmall
                        )
                        if (aiSuggestion.entities.infrastructure.isNotEmpty() || aiSuggestion.entities.hazards.isNotEmpty()) {
                            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                aiSuggestion.entities.infrastructure.forEach {
                                    AssistChip(onClick = {}, label = { Text(it, style = MaterialTheme.typography.labelSmall) })
                                }
                                aiSuggestion.entities.hazards.forEach {
                                    AssistChip(onClick = {}, label = { Text("Hazard: $it", style = MaterialTheme.typography.labelSmall) })
                                }
                            }
                        }
                        OutlinedButton(
                            onClick = {
                                selectedCategory = aiSuggestion.classification.predictedCategory
                                selectedUrgency = aiSuggestion.suggestedSeverity
                            },
                            modifier = Modifier.testTag("apply_ai_suggestion_button")
                        ) {
                            Text("Apply Suggested Category & Urgency")
                        }
                    }
                }
            }
        }

        // Category Selection
        item {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("Municipal Category", style = MaterialTheme.typography.titleSmall)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    ReportCategory.entries.forEach { cat ->
                        FilterChip(
                            selected = selectedCategory == cat,
                            onClick = { selectedCategory = cat },
                            label = { Text(ScipStrings.categoryLabel(cat, lang), style = MaterialTheme.typography.labelMedium) },
                            modifier = Modifier.testTag("cat_chip_${cat.code}")
                        )
                    }
                }
            }
        }

        // Urgency Selection
        item {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("Declared Citizen Urgency", style = MaterialTheme.typography.titleSmall)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    UrgencyLevel.entries.forEach { lvl ->
                        FilterChip(
                            selected = selectedUrgency == lvl,
                            onClick = { selectedUrgency = lvl },
                            label = { Text(lvl.name, style = MaterialTheme.typography.labelMedium) },
                            modifier = Modifier.testTag("urgency_chip_${lvl.key}")
                        )
                    }
                }
            }
        }

        // Administrative Location & PIN Code
        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Indian Administrative Location & GPS Pin", style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary)

                    AdminDropdown(
                        label = "State / Union Territory",
                        options = SeedData.ADMIN_STATES.map { it.id to it.name },
                        selectedId = selectedStateId,
                        onSelected = { id ->
                            selectedStateId = id
                            val firstDist = SeedData.ADMIN_DISTRICTS.firstOrNull { it.stateId == id }
                            selectedDistrictId = firstDist?.id
                            selectedSubDistrictId = SeedData.ADMIN_SUB_DISTRICTS.firstOrNull { it.districtId == firstDist?.id }?.id
                            selectedBlockId = SeedData.ADMIN_BLOCKS.firstOrNull { it.subDistrictId == selectedSubDistrictId }?.id
                            selectedLocalityId = SeedData.ADMIN_LOCALITIES.firstOrNull { it.blockId == selectedBlockId }?.id
                        }
                    )

                    val filteredDistricts = SeedData.ADMIN_DISTRICTS.filter { it.stateId == selectedStateId }
                    if (filteredDistricts.isNotEmpty()) {
                        AdminDropdown(
                            label = "District",
                            options = filteredDistricts.map { it.id to it.name },
                            selectedId = selectedDistrictId,
                            onSelected = { id ->
                                selectedDistrictId = id
                                selectedSubDistrictId = SeedData.ADMIN_SUB_DISTRICTS.firstOrNull { it.districtId == id }?.id
                                selectedBlockId = SeedData.ADMIN_BLOCKS.firstOrNull { it.subDistrictId == selectedSubDistrictId }?.id
                                val loc = SeedData.ADMIN_LOCALITIES.firstOrNull { it.districtId == id }
                                selectedLocalityId = loc?.id
                                if (loc?.pinCode != null) pinCode = loc.pinCode
                            }
                        )
                    }

                    val filteredLocalities = SeedData.ADMIN_LOCALITIES.filter {
                        selectedDistrictId == null || it.districtId == selectedDistrictId
                    }
                    if (filteredLocalities.isNotEmpty()) {
                        AdminDropdown(
                            label = "Ward / Locality",
                            options = filteredLocalities.map { it.id to "${it.name} (${it.pinCode ?: "N/A"})" },
                            selectedId = selectedLocalityId,
                            onSelected = { id ->
                                selectedLocalityId = id
                                val loc = SeedData.ADMIN_LOCALITIES.firstOrNull { it.id == id }
                                if (loc?.pinCode != null) pinCode = loc.pinCode
                            }
                        )
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(
                            value = locationName,
                            onValueChange = {
                                locationName = it
                                if (fieldErrors.containsKey("locationName")) {
                                    val err = ScipValidators.validateLocationName(it)
                                    fieldErrors = if (err != null) fieldErrors + ("locationName" to err) else fieldErrors - "locationName"
                                }
                            },
                            label = { Text("Spot / Street Name *") },
                            placeholder = { Text("e.g., Sector 4 Gate 2") },
                            isError = fieldErrors.containsKey("locationName"),
                            supportingText = fieldErrors["locationName"]?.let { msg -> { Text(msg) } },
                            singleLine = true,
                            modifier = Modifier
                                .weight(1.4f)
                                .onFocusChanged { fs ->
                                    if (fs.isFocused) locFocusedOnce = true
                                    else if (locFocusedOnce && locationName.isNotBlank()) {
                                        val err = ScipValidators.validateLocationName(locationName)
                                        fieldErrors = if (err != null) fieldErrors + ("locationName" to err) else fieldErrors - "locationName"
                                    }
                                }
                                .testTag("location_name_input")
                        )
                        OutlinedTextField(
                            value = pinCode,
                            onValueChange = {
                                if (it.length <= 6) pinCode = it.filter(Char::isDigit)
                                if (fieldErrors.containsKey("pinCode")) {
                                    val err = ScipValidators.validatePinCode(pinCode)
                                    fieldErrors = if (err != null) fieldErrors + ("pinCode" to err) else fieldErrors - "pinCode"
                                }
                            },
                            label = { Text("PIN Code") },
                            isError = fieldErrors.containsKey("pinCode") || (pinCode.isNotEmpty() && !IndiaCivicIntelligenceEngine.isValidPinCode(pinCode)),
                            supportingText = fieldErrors["pinCode"]?.let { msg -> { Text(msg) } },
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                            singleLine = true,
                            modifier = Modifier
                                .weight(1f)
                                .onFocusChanged { fs ->
                                    if (fs.isFocused) pinFocusedOnce = true
                                    else if (pinFocusedOnce) {
                                        val err = ScipValidators.validatePinCode(pinCode)
                                        fieldErrors = if (err != null) fieldErrors + ("pinCode" to err) else fieldErrors - "pinCode"
                                    }
                                }
                                .testTag("pincode_input")
                        )
                    }

                    OutlinedTextField(
                        value = landmark,
                        onValueChange = { landmark = it.take(160) },
                        label = { Text("Nearby Landmark (Optional)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )

                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(
                            value = latInput,
                            onValueChange = {
                                latInput = it
                                it.toDoubleOrNull()?.let { v ->
                                    latitude = v
                                    locationSource = LocationSource.MANUAL_MAP
                                    locationAccuracyMeters = null
                                }
                            },
                            label = { Text("Latitude") },
                            isError = fieldErrors.containsKey("coordinates"),
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                            singleLine = true,
                            modifier = Modifier
                                .weight(1f)
                                .onFocusChanged { fs ->
                                    if (fs.isFocused) coordFocusedOnce = true
                                    else if (coordFocusedOnce) {
                                        val err = ScipValidators.validateCoordinates(latInput.toDoubleOrNull(), lngInput.toDoubleOrNull())
                                        fieldErrors = if (err != null) fieldErrors + ("coordinates" to err) else fieldErrors - "coordinates"
                                    }
                                }
                                .testTag("submit_lat_input")
                        )
                        OutlinedTextField(
                            value = lngInput,
                            onValueChange = {
                                lngInput = it
                                it.toDoubleOrNull()?.let { v ->
                                    longitude = v
                                    locationSource = LocationSource.MANUAL_MAP
                                    locationAccuracyMeters = null
                                }
                            },
                            label = { Text("Longitude") },
                            isError = fieldErrors.containsKey("coordinates"),
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                            singleLine = true,
                            modifier = Modifier
                                .weight(1f)
                                .onFocusChanged { fs ->
                                    if (fs.isFocused) coordFocusedOnce = true
                                    else if (coordFocusedOnce) {
                                        val err = ScipValidators.validateCoordinates(latInput.toDoubleOrNull(), lngInput.toDoubleOrNull())
                                        fieldErrors = if (err != null) fieldErrors + ("coordinates" to err) else fieldErrors - "coordinates"
                                    }
                                }
                                .testTag("submit_lng_input")
                        )
                    }
                    fieldErrors["coordinates"]?.let { msg ->
                        Text(msg, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                "Coordinates: ${String.format("%.4f", latitude)}, ${String.format("%.4f", longitude)}",
                                style = MaterialTheme.typography.labelLarge
                            )
                            Text(
                                gpsStatusNote ?: "Source: ${locationSource.key.uppercase()} • Tap grid to adjust pin",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        OutlinedButton(
                            onClick = {
                                val hasPerm = ContextCompat.checkSelfPermission(
                                    context,
                                    Manifest.permission.ACCESS_FINE_LOCATION
                                ) == PackageManager.PERMISSION_GRANTED
                                if (hasPerm) {
                                    fetchFusedLocation()
                                } else {
                                    locationPermissionLauncher.launch(Manifest.permission.ACCESS_FINE_LOCATION)
                                }
                            },
                            modifier = Modifier.heightIn(min = 48.dp).testTag("capture_gps_button")
                        ) {
                            Icon(Icons.Default.MyLocation, contentDescription = stringResource(R.string.cd_gps_location), modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("GPS Fix")
                        }
                    }

                    // Interactive Compose Canvas Coordinate Picker
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(140.dp)
                            .clip(RoundedCornerShape(10.dp))
                    ) {
                        val gridColor = MaterialTheme.colorScheme.outline
                        val pinColor = ScipColors.CriticalCrimson
                        val bgMap = MaterialTheme.colorScheme.surfaceVariant
                        Canvas(
                            modifier = Modifier
                                .fillMaxSize()
                                .pointerInput(Unit) {
                                    detectTapGestures { offset ->
                                        val normX = (offset.x / size.width).coerceIn(0f, 1f)
                                        val normY = (offset.y / size.height).coerceIn(0f, 1f)
                                        longitude = MAP_MIN_LNG + normX * (MAP_MAX_LNG - MAP_MIN_LNG)
                                        latitude = MAP_MAX_LAT - normY * (MAP_MAX_LAT - MAP_MIN_LAT)
                                        latInput = String.format("%.5f", latitude)
                                        lngInput = String.format("%.5f", longitude)
                                        locationSource = LocationSource.MANUAL_MAP
                                        locationAccuracyMeters = null
                                        fieldErrors = fieldErrors - "coordinates"
                                        gpsStatusNote = "Manual map pin updated."
                                    }
                                }
                                .testTag("submit_coordinate_canvas")
                        ) {
                            drawRect(color = bgMap)
                            for (i in 1..5) {
                                val x = size.width * i / 6f
                                val y = size.height * i / 6f
                                drawLine(gridColor, Offset(x, 0f), Offset(x, size.height), strokeWidth = 1f)
                                drawLine(gridColor, Offset(0f, y), Offset(size.width, y), strokeWidth = 1f)
                            }
                            val px = (((longitude - MAP_MIN_LNG) / (MAP_MAX_LNG - MAP_MIN_LNG)).coerceIn(0.05, 0.95) * size.width).toFloat()
                            val py = (((MAP_MAX_LAT - latitude) / (MAP_MAX_LAT - MAP_MIN_LAT)).coerceIn(0.05, 0.95) * size.height).toFloat()
                            drawCircle(pinColor.copy(alpha = 0.25f), radius = 28f, center = Offset(px, py))
                            drawCircle(pinColor, radius = 11f, center = Offset(px, py))
                        }
                    }
                }
            }
        }

        // Photo Picker Evidence Attachment
        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("Photographic Evidence (${selectedPhotoUris.size}/4)", style = MaterialTheme.typography.titleSmall)
                        OutlinedButton(
                            onClick = {
                                photoPickerLauncher.launch(
                                    PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                                )
                            },
                            modifier = Modifier.heightIn(min = 48.dp).testTag("attach_photos_button")
                        ) {
                            Icon(Icons.Default.AddPhotoAlternate, contentDescription = stringResource(R.string.cd_attach_photo), modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Add Photos")
                        }
                    }
                    fieldErrors["images"]?.let { msg ->
                        Text(msg, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                    }
                    if (selectedPhotoUris.isNotEmpty()) {
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            items(selectedPhotoUris) { uriString ->
                                Box(modifier = Modifier.size(84.dp)) {
                                    AsyncImage(
                                        model = uriString,
                                        contentDescription = stringResource(R.string.cd_inspection_photo),
                                        contentScale = ContentScale.Crop,
                                        modifier = Modifier.fillMaxSize().clip(RoundedCornerShape(8.dp))
                                    )
                                    IconButton(
                                        onClick = { selectedPhotoUris.remove(uriString) },
                                        modifier = Modifier.align(Alignment.TopEnd).size(28.dp)
                                    ) {
                                        Surface(color = Color.Black.copy(alpha = 0.65f), shape = RoundedCornerShape(14.dp)) {
                                            Icon(Icons.Default.Close, contentDescription = "Remove photo", tint = Color.White, modifier = Modifier.padding(3.dp).size(14.dp))
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        if (formError != null) {
            item {
                Text(
                    text = formError!!,
                    color = MaterialTheme.colorScheme.error,
                    style = MaterialTheme.typography.bodySmall
                )
            }
        }

        // Submit Button
        item {
            Button(
                enabled = !uiState.isSubmitting,
                onClick = {
                    val resolvedLocName = locationName.trim().ifEmpty {
                        SeedData.ADMIN_LOCALITIES.firstOrNull { it.id == selectedLocalityId }?.name ?: "Municipal Sector"
                    }
                    val parsedLat = latInput.trim().toDoubleOrNull()
                    val parsedLng = lngInput.trim().toDoubleOrNull()
                    val errors = ScipValidators.validateReportInput(
                        title = title,
                        description = description,
                        locationName = resolvedLocName,
                        latitude = parsedLat,
                        longitude = parsedLng,
                        pinCode = pinCode,
                        accuracyMeters = locationAccuracyMeters,
                        address = address,
                        landmark = landmark,
                        imagesCount = selectedPhotoUris.size
                    )
                    fieldErrors = errors
                    if (errors.isNotEmpty()) {
                        formError = errors.values.first()
                    } else {
                        formError = null
                        onSubmitReport(
                            title.trim(),
                            description.trim(),
                            selectedCategory,
                            selectedUrgency,
                            resolvedLocName,
                            parsedLat!!,
                            parsedLng!!,
                            selectedStateId,
                            selectedDistrictId,
                            selectedSubDistrictId,
                            selectedBlockId,
                            selectedLocalityId,
                            pinCode.ifEmpty { null },
                            locationSource,
                            locationAccuracyMeters,
                            address.ifEmpty { null },
                            landmark.ifEmpty { null },
                            selectedPhotoUris.toList()
                        )
                        title = ""
                        description = ""
                        locationName = ""
                        landmark = ""
                        selectedPhotoUris.clear()
                    }
                },
                modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("submit_report_button")
            ) {
                if (uiState.isSubmitting) {
                    CircularProgressIndicator(modifier = Modifier.size(20.dp), color = MaterialTheme.colorScheme.onPrimary, strokeWidth = 2.dp)
                } else {
                    Text(ScipStrings.t("action.submit", lang))
                }
            }
            Spacer(Modifier.height(16.dp))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AdminDropdown(
    label: String,
    options: List<Pair<String, String>>,
    selectedId: String?,
    onSelected: (String) -> Unit
) {
    var expanded by remember { mutableStateOf(false) }
    val selectedName = options.firstOrNull { it.first == selectedId }?.second ?: ""

    ExposedDropdownMenuBox(
        expanded = expanded,
        onExpandedChange = { expanded = !expanded }
    ) {
        OutlinedTextField(
            value = selectedName,
            onValueChange = {},
            readOnly = true,
            label = { Text(label) },
            trailingIcon = { ExposedDropdownMenuDefaults.TrailingIcon(expanded = expanded) },
            modifier = Modifier
                .fillMaxWidth()
                .menuAnchor(ExposedDropdownMenuAnchorType.PrimaryNotEditable)
        )
        ExposedDropdownMenu(
            expanded = expanded,
            onDismissRequest = { expanded = false }
        ) {
            options.forEach { (id, name) ->
                DropdownMenuItem(
                    text = { Text(name) },
                    onClick = {
                        onSelected(id)
                        expanded = false
                    }
                )
            }
        }
    }
}
