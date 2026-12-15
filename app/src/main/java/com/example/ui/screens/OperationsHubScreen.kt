package com.example.ui.screens

import android.content.Intent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Apartment
import androidx.compose.material.icons.filled.AssignmentTurnedIn
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.VerifiedUser
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.PrimaryScrollableTabRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.layout.heightIn
import androidx.compose.ui.focus.onFocusChanged
import com.example.R
import com.example.data.SeedData
import com.example.model.Incident
import com.example.model.IncidentStatus
import com.example.model.InspectionChecklist
import com.example.model.InspectionRecord
import com.example.model.ReportCategory
import com.example.model.ScipStrings
import com.example.model.UserRole
import com.example.ui.ScipUiState
import com.example.ui.components.PriorityBadge
import com.example.ui.components.StatusPill
import com.example.ui.theme.ScipColors
import com.example.validation.ScipValidators

@Composable
fun OperationsHubScreen(
    uiState: ScipUiState,
    initialSubTab: Int,
    onConsumeInitialSubTab: () -> Unit,
    onReviewIncident: (Incident, IncidentStatus, String, String?, String?) -> Unit,
    onSubmitInspection: (String, String, String, String, InspectionChecklist) -> Unit,
    onVerifyInspection: (InspectionRecord, String) -> Unit,
    onBuildCsv: () -> String
) {
    val lang = uiState.language
    var selectedTab by remember { mutableIntStateOf(0) }
    var incidentToReview by remember { mutableStateOf<Incident?>(null) }

    LaunchedEffect(initialSubTab) {
        if (initialSubTab in 0..3) {
            selectedTab = initialSubTab
            onConsumeInitialSubTab()
        }
    }

    val role = uiState.currentUser.role
    val canReviewIncident = role in listOf(UserRole.AUTHORITY, UserRole.ADMIN, UserRole.OFFICER)
    val canSubmitInspection = role in listOf(UserRole.OFFICER, UserRole.ADMIN)
    val canVerifyDept = role in listOf(UserRole.DEPT_OFFICER, UserRole.ADMIN)

    Column(modifier = Modifier.fillMaxSize()) {
        // Role access context strip
        Surface(color = MaterialTheme.colorScheme.primaryContainer, modifier = Modifier.fillMaxWidth()) {
            Text(
                text = "Active Role: ${ScipStrings.roleLabel(role, lang)} (${uiState.currentUser.name}) • " +
                    if (canReviewIncident || canSubmitInspection || canVerifyDept) "Authorized Operational Controls Enabled"
                    else "Read-Only Citizen Transparency Mode (Switch persona in top bar for review/dispatch)",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onPrimaryContainer,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp)
            )
        }

        PrimaryScrollableTabRow(selectedTabIndex = selectedTab, edgePadding = 12.dp) {
            Tab(selected = selectedTab == 0, onClick = { selectedTab = 0 }, text = { Text("Incidents (${uiState.incidents.size})") }, modifier = Modifier.testTag("ops_tab_incidents"))
            Tab(selected = selectedTab == 1, onClick = { selectedTab = 1 }, text = { Text("Field & Desk") }, modifier = Modifier.testTag("ops_tab_field"))
            Tab(selected = selectedTab == 2, onClick = { selectedTab = 2 }, text = { Text("Analytics & Model") }, modifier = Modifier.testTag("ops_tab_analytics"))
            Tab(selected = selectedTab == 3, onClick = { selectedTab = 3 }, text = { Text("Depts & Audit") }, modifier = Modifier.testTag("ops_tab_directory"))
        }

        when (selectedTab) {
            0 -> IncidentsQueueTab(uiState, canReviewIncident, onRequestReview = { incidentToReview = it })
            1 -> FieldAndDeskTab(uiState, canSubmitInspection, canVerifyDept, onSubmitInspection, onVerifyInspection)
            2 -> AnalyticsAndModelTab(uiState, onBuildCsv)
            3 -> DirectoryAndAuditTab(uiState)
        }
    }

    incidentToReview?.let { inc ->
        IncidentReviewDialog(
            incident = inc,
            onDismiss = { incidentToReview = null },
            onConfirm = { newStatus, notes, deptId, officerId ->
                onReviewIncident(inc, newStatus, notes, deptId, officerId)
                incidentToReview = null
            }
        )
    }
}

@Composable
private fun IncidentsQueueTab(
    uiState: ScipUiState,
    canReviewIncident: Boolean,
    onRequestReview: (Incident) -> Unit
) {
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        items(uiState.incidents, key = { it.id }) { incident ->
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                modifier = Modifier.fillMaxWidth().testTag("incident_card_${incident.id}")
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(incident.id, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.secondary)
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            PriorityBadge(incident.priority)
                            StatusPill(
                                label = ScipStrings.incidentStatusLabel(incident.status, uiState.language),
                                isResolved = incident.status == IncidentStatus.RESOLVED || incident.status == IncidentStatus.CLOSED
                            )
                        }
                    }

                    if (incident.isAIGenerated && !incident.humanReviewed) {
                        Surface(color = ScipColors.WarningTint, shape = RoundedCornerShape(6.dp)) {
                            Row(modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.Default.Warning, contentDescription = null, tint = ScipColors.WarningAmber, modifier = Modifier.size(14.dp))
                                Spacer(Modifier.width(6.dp))
                                Text(
                                    "AI-Proposed Cluster • Pending Human Verification",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = ScipColors.WarningAmber
                                )
                            }
                        }
                    }

                    Text(incident.title, style = MaterialTheme.typography.titleMedium)
                    Text(incident.description, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text(
                        "Linked Reports: ${incident.reportIds.size} (${incident.reportIds.joinToString(", ")}) • Confidence: ${(incident.confidence * 100).toInt()}%",
                        style = MaterialTheme.typography.labelMedium,
                        color = MaterialTheme.colorScheme.primary
                    )

                    if (incident.assignedDepartmentName != null) {
                        Text(
                            "Assigned: ${incident.assignedDepartmentName}" + (incident.assignedOfficerName?.let { " • $it" } ?: ""),
                            style = MaterialTheme.typography.labelSmall,
                            color = ScipColors.CivicGreen
                        )
                    }

                    incident.evidence.take(2).forEach { ev ->
                        Text("• $ev", style = MaterialTheme.typography.bodySmall)
                    }

                    if (canReviewIncident) {
                        Button(
                            onClick = { onRequestReview(incident) },
                            modifier = Modifier.fillMaxWidth().testTag("review_incident_${incident.id}")
                        ) {
                            Icon(Icons.Default.AssignmentTurnedIn, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Review, Dispatch or Resolve")
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun IncidentReviewDialog(
    incident: Incident,
    onDismiss: () -> Unit,
    onConfirm: (IncidentStatus, String, String?, String?) -> Unit
) {
    val allowedStatuses = remember(incident.status) {
        ScipValidators.allowedNextIncidentStatuses(incident.status)
    }
    var status by remember(incident.id) {
        mutableStateOf(
            allowedStatuses.firstOrNull { it != incident.status } ?: incident.status
        )
    }
    var deptId by remember(incident.id) { mutableStateOf(incident.assignedDepartmentId ?: incident.category.deptId) }
    var officerId by remember(incident.id) { mutableStateOf(incident.assignedOfficerId ?: "USR-OFF-01") }
    var notes by remember(incident.id) { mutableStateOf(incident.reviewNotes ?: "") }
    var notesError by remember { mutableStateOf<String?>(null) }
    var notesFocused by remember { mutableStateOf(false) }

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Human Review: ${incident.id}") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Decision Status (Current: ${incident.status.key})", style = MaterialTheme.typography.labelLarge)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    allowedStatuses.forEach { st ->
                        FilterChip(
                            selected = status == st,
                            onClick = { status = st },
                            label = { Text(st.name) }
                        )
                    }
                }
                Text("Assign Department", style = MaterialTheme.typography.labelLarge)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    SeedData.DEPARTMENTS.forEach { dept ->
                        FilterChip(
                            selected = deptId == dept.id,
                            onClick = { deptId = dept.id },
                            label = { Text(dept.code) }
                        )
                    }
                }
                OutlinedTextField(
                    value = notes,
                    onValueChange = {
                        notes = it
                        if (notesError != null) notesError = ScipValidators.validateReviewNotes(it)
                    },
                    label = { Text("Verification / Dispatch Notes *") },
                    isError = notesError != null,
                    supportingText = notesError?.let { msg -> { Text(msg) } },
                    minLines = 2,
                    modifier = Modifier
                        .fillMaxWidth()
                        .onFocusChanged { fs ->
                            if (fs.isFocused) notesFocused = true
                            else if (notesFocused) notesError = ScipValidators.validateReviewNotes(notes)
                        }
                        .testTag("incident_review_notes_input")
                )
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    val err = ScipValidators.validateReviewNotes(notes)
                    notesError = err
                    if (err == null) {
                        onConfirm(status, notes.trim(), deptId, officerId)
                    }
                },
                modifier = Modifier.heightIn(min = 48.dp).testTag("confirm_incident_review_button")
            ) {
                Text("Apply Decision")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, modifier = Modifier.heightIn(min = 48.dp)) { Text("Cancel") }
        }
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun FieldAndDeskTab(
    uiState: ScipUiState,
    canSubmitInspection: Boolean,
    canVerifyDept: Boolean,
    onSubmitInspection: (String, String, String, String, InspectionChecklist) -> Unit,
    onVerifyInspection: (InspectionRecord, String) -> Unit
) {
    var selectedIncidentId by remember { mutableStateOf(uiState.incidents.firstOrNull()?.id ?: "INC-2026-001") }
    var verifiedStatus by remember { mutableStateOf("verified_match") }
    var observations by remember { mutableStateOf("") }
    var recommendedAction by remember { mutableStateOf("") }
    var checkPhysical by remember { mutableStateOf(true) }
    var checkHazard by remember { mutableStateOf(true) }
    var checkStructural by remember { mutableStateOf(false) }
    var checkUtility by remember { mutableStateOf(false) }
    var inspectionErrors by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var obsFocused by remember { mutableStateOf(false) }
    var actFocused by remember { mutableStateOf(false) }
    var inspectionToVerify by remember { mutableStateOf<InspectionRecord?>(null) }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        if (canSubmitInspection) {
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Log Field Officer Ground Inspection", style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.primary)
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            uiState.incidents.forEach { inc ->
                                FilterChip(
                                    selected = selectedIncidentId == inc.id,
                                    onClick = { selectedIncidentId = inc.id },
                                    label = { Text(inc.id) }
                                )
                            }
                        }
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            listOf("verified_match", "partial", "disputed").forEach { st ->
                                FilterChip(
                                    selected = verifiedStatus == st,
                                    onClick = { verifiedStatus = st },
                                    label = { Text(st) }
                                )
                            }
                        }
                        ChecklistRow("Physical site verified", checkPhysical) { checkPhysical = it }
                        ChecklistRow("Safety hazard perimeter assessed", checkHazard) { checkHazard = it }
                        ChecklistRow("Structural damage inspected", checkStructural) { checkStructural = it }
                        ChecklistRow("Utility / grid impact checked", checkUtility) { checkUtility = it }
                        OutlinedTextField(
                            value = observations,
                            onValueChange = {
                                observations = it
                                if (inspectionErrors.containsKey("observations")) {
                                    val errs = ScipValidators.validateInspectionInput(verifiedStatus, it, recommendedAction)
                                    inspectionErrors = if (errs.containsKey("observations")) {
                                        inspectionErrors + ("observations" to errs["observations"]!!)
                                    } else inspectionErrors - "observations"
                                }
                            },
                            label = { Text("Field Observations *") },
                            isError = inspectionErrors.containsKey("observations"),
                            supportingText = inspectionErrors["observations"]?.let { msg -> { Text(msg) } },
                            minLines = 2,
                            modifier = Modifier
                                .fillMaxWidth()
                                .onFocusChanged { fs ->
                                    if (fs.isFocused) obsFocused = true
                                    else if (obsFocused) {
                                        val errs = ScipValidators.validateInspectionInput(verifiedStatus, observations, recommendedAction)
                                        inspectionErrors = if (errs.containsKey("observations")) {
                                            inspectionErrors + ("observations" to errs["observations"]!!)
                                        } else inspectionErrors - "observations"
                                    }
                                }
                                .testTag("inspection_observations_input")
                        )
                        OutlinedTextField(
                            value = recommendedAction,
                            onValueChange = {
                                recommendedAction = it
                                if (inspectionErrors.containsKey("recommendedAction")) {
                                    val errs = ScipValidators.validateInspectionInput(verifiedStatus, observations, it)
                                    inspectionErrors = if (errs.containsKey("recommendedAction")) {
                                        inspectionErrors + ("recommendedAction" to errs["recommendedAction"]!!)
                                    } else inspectionErrors - "recommendedAction"
                                }
                            },
                            label = { Text("Recommended Crew Action *") },
                            isError = inspectionErrors.containsKey("recommendedAction"),
                            supportingText = inspectionErrors["recommendedAction"]?.let { msg -> { Text(msg) } },
                            singleLine = true,
                            modifier = Modifier
                                .fillMaxWidth()
                                .onFocusChanged { fs ->
                                    if (fs.isFocused) actFocused = true
                                    else if (actFocused) {
                                        val errs = ScipValidators.validateInspectionInput(verifiedStatus, observations, recommendedAction)
                                        inspectionErrors = if (errs.containsKey("recommendedAction")) {
                                            inspectionErrors + ("recommendedAction" to errs["recommendedAction"]!!)
                                        } else inspectionErrors - "recommendedAction"
                                    }
                                }
                                .testTag("inspection_action_input")
                        )
                        Button(
                            onClick = {
                                val errs = ScipValidators.validateInspectionInput(verifiedStatus, observations, recommendedAction)
                                inspectionErrors = errs
                                if (errs.isEmpty()) {
                                    onSubmitInspection(
                                        selectedIncidentId,
                                        verifiedStatus,
                                        observations.trim(),
                                        recommendedAction.trim(),
                                        InspectionChecklist(checkPhysical, checkHazard, checkStructural, checkUtility)
                                    )
                                    observations = ""
                                    recommendedAction = ""
                                }
                            },
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("submit_inspection_button")
                        ) {
                            Text("Submit Field Inspection")
                        }
                    }
                }
            }
        }

        item {
            Text("Field Inspection Dockets (${uiState.inspections.size})", style = MaterialTheme.typography.titleMedium)
        }

        items(uiState.inspections, key = { it.id }) { insp ->
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("${insp.id} -> ${insp.incidentId}", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.secondary)
                        StatusPill(
                            label = if (insp.departmentVerified) "Dept Verified" else insp.verifiedStatus,
                            isResolved = insp.departmentVerified
                        )
                    }
                    Text("Officer: ${insp.officerName}", style = MaterialTheme.typography.labelMedium)
                    Text(insp.observations, style = MaterialTheme.typography.bodySmall)
                    Text("Action: ${insp.recommendedAction}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
                    if (insp.departmentRemarks != null) {
                        Text("Desk Remarks: ${insp.departmentRemarks}", style = MaterialTheme.typography.labelSmall, color = ScipColors.CivicGreen)
                    }
                    if (canVerifyDept && !insp.departmentVerified) {
                        OutlinedButton(
                            onClick = { inspectionToVerify = insp },
                            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("verify_inspection_${insp.id}")
                        ) {
                            Icon(Icons.Default.VerifiedUser, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(6.dp))
                            Text("Verify & Dispatch Work Order")
                        }
                    }
                }
            }
        }
    }

    inspectionToVerify?.let { insp ->
        var remarks by remember(insp.id) { mutableStateOf("Verified & work order queued by Department Desk.") }
        var remarksError by remember { mutableStateOf<String?>(null) }
        AlertDialog(
            onDismissRequest = { inspectionToVerify = null },
            title = { Text("Verify Inspection ${insp.id}") },
            text = {
                OutlinedTextField(
                    value = remarks,
                    onValueChange = {
                        remarks = it
                        if (remarksError != null) remarksError = ScipValidators.validateVerificationRemarks(it)
                    },
                    label = { Text("Department Remarks *") },
                    isError = remarksError != null,
                    supportingText = remarksError?.let { msg -> { Text(msg) } },
                    minLines = 2,
                    modifier = Modifier.fillMaxWidth().testTag("verify_inspection_remarks_input")
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        val err = ScipValidators.validateVerificationRemarks(remarks)
                        remarksError = err
                        if (err == null) {
                            onVerifyInspection(insp, remarks.trim())
                            inspectionToVerify = null
                        }
                    },
                    modifier = Modifier.heightIn(min = 48.dp).testTag("confirm_verify_inspection_button")
                ) {
                    Text("Confirm Verification")
                }
            },
            dismissButton = {
                TextButton(onClick = { inspectionToVerify = null }, modifier = Modifier.heightIn(min = 48.dp)) {
                    Text("Cancel")
                }
            }
        )
    }
}

@Composable
private fun ChecklistRow(label: String, checked: Boolean, onCheckedChange: (Boolean) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Checkbox(checked = checked, onCheckedChange = onCheckedChange)
        Text(label, style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
private fun AnalyticsAndModelTab(
    uiState: ScipUiState,
    onBuildCsv: () -> String
) {
    val context = LocalContext.current
    val categoryCounts = remember(uiState.reports) {
        ReportCategory.entries.map { cat ->
            cat to uiState.reports.count { it.category == cat }
        }
    }
    val maxCount = (categoryCounts.maxOfOrNull { it.second } ?: 1).coerceAtLeast(1)

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        item {
            Button(
                onClick = {
                    val csv = onBuildCsv()
                    val shareIntent = Intent(Intent.ACTION_SEND).apply {
                        type = "text/csv"
                        putExtra(Intent.EXTRA_SUBJECT, "SCIP Grievance Intelligence Export")
                        putExtra(Intent.EXTRA_TEXT, csv)
                    }
                    context.startActivity(Intent.createChooser(shareIntent, "Export SCIP CSV"))
                },
                modifier = Modifier.fillMaxWidth().testTag("export_csv_button")
            ) {
                Icon(Icons.Default.Download, contentDescription = stringResource(R.string.cd_export_csv), modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(8.dp))
                Text(ScipStrings.t("action.export_csv", uiState.language))
            }
        }

        // Category Distribution Canvas Chart
        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("Grievance Category Distribution", style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.primary)
                    val barColor = MaterialTheme.colorScheme.secondary
                    val trackColor = MaterialTheme.colorScheme.surfaceVariant
                    Canvas(modifier = Modifier.fillMaxWidth().height(110.dp)) {
                        val barCount = categoryCounts.size
                        val slotW = size.width / barCount
                        val barW = slotW * 0.56f
                        categoryCounts.forEachIndexed { idx, (_, count) ->
                            val x = idx * slotW + (slotW - barW) / 2f
                            drawRect(color = trackColor, topLeft = Offset(x, 0f), size = Size(barW, size.height))
                            val h = (count.toFloat() / maxCount.toFloat()) * size.height
                            drawRect(color = barColor, topLeft = Offset(x, size.height - h), size = Size(barW, h))
                        }
                    }
                    categoryCounts.forEach { (cat, count) ->
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("${cat.code} • ${cat.displayName}", style = MaterialTheme.typography.bodySmall)
                            Text("$count", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }
        }

        // Classifier Evaluation Scorecard
        uiState.modelMetrics?.let { m ->
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("AI Classifier Scorecard (${m.modelVersion})", style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.primary)
                        Text(
                            "Accuracy ${(m.accuracy * 100).toInt()}% • Macro P ${(m.precision * 100).toInt()}% • R ${(m.recall * 100).toInt()}% • F1 ${(m.f1Score * 100).toInt()}% • ${m.inferenceLatencyMs}ms (${m.sampleCount} samples)",
                            style = MaterialTheme.typography.labelLarge
                        )
                        Surface(color = ScipColors.WarningTint, shape = RoundedCornerShape(8.dp)) {
                            Text(
                                m.limitationsWarning,
                                style = MaterialTheme.typography.bodySmall,
                                color = ScipColors.WarningAmber,
                                modifier = Modifier.padding(10.dp)
                            )
                        }
                        m.perCategoryMetrics.filter { it.sampleCount > 0 }.forEach { cm ->
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text("${cm.category.displayName} (n=${cm.sampleCount})", style = MaterialTheme.typography.bodySmall)
                                Text("F1 ${(cm.f1 * 100).toInt()}%", style = MaterialTheme.typography.labelMedium)
                            }
                            LinearProgressIndicator(
                                progress = { cm.f1.toFloat().coerceIn(0f, 1f) },
                                modifier = Modifier.fillMaxWidth().height(5.dp).clip(RoundedCornerShape(3.dp))
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DirectoryAndAuditTab(uiState: ScipUiState) {
    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.Apartment, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                Spacer(Modifier.width(8.dp))
                Text("Municipal Departments Directory", style = MaterialTheme.typography.titleMedium)
            }
        }
        items(SeedData.DEPARTMENTS, key = { it.id }) { dept ->
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("${dept.code} • ${dept.name}", style = MaterialTheme.typography.titleSmall)
                        Text("${dept.activeIncidentsCount} active", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.secondary)
                    }
                    Text(dept.description, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text("Head: ${dept.headName} • ${dept.phone}", style = MaterialTheme.typography.labelSmall)
                }
            }
        }

        item {
            HorizontalDivider()
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.History, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                Spacer(Modifier.width(8.dp))
                Text("Immutable Audit Trail (${uiState.auditLogs.size})", style = MaterialTheme.typography.titleMedium)
            }
        }
        items(uiState.auditLogs.take(25), key = { it.id }) { log ->
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("${log.action} [${log.module}]", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
                        Text(log.userRole.name, style = MaterialTheme.typography.labelSmall)
                    }
                    Text(log.details, style = MaterialTheme.typography.bodySmall)
                    Text("${log.userEmail} • ${log.timestamp}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }
}
