package com.example.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AccountBalance
import androidx.compose.material.icons.filled.CloudDone
import androidx.compose.material.icons.filled.CloudOff
import androidx.compose.material.icons.filled.Contrast
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Policy
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.Translate
import androidx.compose.material.icons.filled.VerifiedUser
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.data.SeedData
import com.example.model.AppLanguage
import com.example.model.IncidentPriority
import com.example.model.ReportStatus
import com.example.model.ScipStrings
import com.example.model.UrgencyLevel
import com.example.model.User
import com.example.ui.ReportInspectionBundle
import com.example.ui.theme.ScipColors

@Composable
fun TricolorHairlineBar(modifier: Modifier = Modifier) {
    Row(modifier = modifier.fillMaxWidth().height(4.dp)) {
        Box(modifier = Modifier.weight(1f).height(4.dp).background(ScipColors.SaffronAccent))
        Box(modifier = Modifier.weight(1f).height(4.dp).background(Color.White))
        Box(modifier = Modifier.weight(1f).height(4.dp).background(ScipColors.CivicGreen))
    }
}

@Composable
fun ScipGovernmentHeader(
    language: AppLanguage,
    currentUser: User,
    unreadNotifications: Int,
    highContrast: Boolean,
    onToggleLanguage: () -> Unit,
    onToggleContrast: () -> Unit,
    onFontScaleChange: (Float) -> Unit,
    onSelectPersona: (User) -> Unit,
    onOpenNotifications: () -> Unit,
    isSyncConnected: Boolean = false,
    onOpenSync: () -> Unit = {}
) {
    var showPersonaSheet by remember { mutableStateOf(false) }

    Column(modifier = Modifier.fillMaxWidth()) {
        TricolorHairlineBar()

        // Accessibility & Language Utility Strip
        Surface(
            color = ScipColors.PrimaryNavyDark,
            contentColor = Color.White,
            modifier = Modifier.fillMaxWidth()
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    text = ScipStrings.t("util.helpline", language),
                    style = MaterialTheme.typography.labelSmall,
                    color = ScipColors.SaffronAccent
                )
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Surface(
                        color = Color.White.copy(alpha = 0.12f),
                        shape = RoundedCornerShape(6.dp),
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .clickable(onClick = onToggleLanguage)
                            .testTag("language_toggle_button")
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(Icons.Default.Translate, contentDescription = stringResource(R.string.cd_toggle_language), modifier = Modifier.size(14.dp))
                            Spacer(Modifier.width(4.dp))
                            Text(if (language == AppLanguage.EN) "हिन्दी" else "EN", style = MaterialTheme.typography.labelMedium)
                        }
                    }
                    IconButton(
                        onClick = { onFontScaleChange(-0.08f) },
                        modifier = Modifier.size(36.dp).testTag("font_decrease_button")
                    ) {
                        Text("A-", style = MaterialTheme.typography.labelMedium, color = Color.White)
                    }
                    IconButton(
                        onClick = { onFontScaleChange(0.08f) },
                        modifier = Modifier.size(36.dp).testTag("font_increase_button")
                    ) {
                        Text("A+", style = MaterialTheme.typography.labelMedium, color = Color.White)
                    }
                    IconButton(
                        onClick = onToggleContrast,
                        modifier = Modifier.size(36.dp).testTag("contrast_toggle_button")
                    ) {
                        Icon(
                            Icons.Default.Contrast,
                            contentDescription = stringResource(R.string.cd_toggle_contrast),
                            tint = if (highContrast) ScipColors.SaffronAccent else Color.White,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                }
            }
        }

        // Main Government Portal Branding Bar
        Surface(
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 1.dp,
            modifier = Modifier.fillMaxWidth()
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.weight(1f)
                ) {
                    Box(
                        modifier = Modifier
                            .size(40.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(ScipColors.PrimaryNavy),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Default.AccountBalance,
                            contentDescription = stringResource(R.string.cd_scip_emblem),
                            tint = Color.White,
                            modifier = Modifier.size(22.dp)
                        )
                    }
                    Spacer(Modifier.width(10.dp))
                    Column {
                        Text(
                            text = "SCIP • ${ScipStrings.t("header.gov_edition", language)}",
                            style = MaterialTheme.typography.titleMedium,
                            color = MaterialTheme.colorScheme.primary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = ScipStrings.t("util.platform_title", language),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }

                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(
                        onClick = onOpenSync,
                        modifier = Modifier.testTag("backend_sync_button")
                    ) {
                        Icon(
                            imageVector = if (isSyncConnected) Icons.Default.CloudDone else Icons.Default.CloudOff,
                            contentDescription = stringResource(R.string.cd_backend_sync),
                            tint = if (isSyncConnected) ScipColors.CivicGreen else MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    IconButton(
                        onClick = onOpenNotifications,
                        modifier = Modifier.testTag("notifications_bell_button")
                    ) {
                        BadgedBox(
                            badge = {
                                if (unreadNotifications > 0) {
                                    Badge { Text("$unreadNotifications") }
                                }
                            }
                        ) {
                            Icon(
                                Icons.Default.Notifications,
                                contentDescription = stringResource(R.string.cd_notifications)
                            )
                        }
                    }
                    Surface(
                        color = MaterialTheme.colorScheme.primaryContainer,
                        shape = RoundedCornerShape(20.dp),
                        modifier = Modifier
                            .minimumInteractiveComponentSize()
                            .clickable { showPersonaSheet = true }
                            .testTag("persona_switcher_button")
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                Icons.Default.Person,
                                contentDescription = stringResource(R.string.cd_switch_persona),
                                tint = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(Modifier.width(4.dp))
                            Text(
                                text = ScipStrings.roleLabel(currentUser.role, language),
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.primary,
                                maxLines = 1
                            )
                        }
                    }
                }
            }
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outline)
    }

    if (showPersonaSheet) {
        PersonaSwitcherSheet(
            currentUser = currentUser,
            language = language,
            onSelect = {
                onSelectPersona(it)
                showPersonaSheet = false
            },
            onDismiss = { showPersonaSheet = false }
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PersonaSwitcherSheet(
    currentUser: User,
    language: AppLanguage,
    onSelect: (User) -> Unit,
    onDismiss: () -> Unit
) {
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp, vertical = 8.dp)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text(
                text = "SCIP Role & Identity Selector",
                style = MaterialTheme.typography.titleLarge,
                color = MaterialTheme.colorScheme.primary
            )
            Text(
                text = "Switch between RBAC functional roles to inspect citizen, officer, department, analyst, authority, and admin workflows.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            Spacer(Modifier.height(4.dp))
            SeedData.USERS.forEach { user ->
                val selected = user.id == currentUser.id
                Card(
                    colors = CardDefaults.cardColors(
                        containerColor = if (selected) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surface
                    ),
                    border = androidx.compose.foundation.BorderStroke(
                        width = if (selected) 1.5.dp else 1.dp,
                        color = if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline
                    ),
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { onSelect(user) }
                        .testTag("persona_option_${user.role.key}")
                ) {
                    Row(
                        modifier = Modifier.padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(user.name, style = MaterialTheme.typography.titleSmall)
                            Text(
                                "${ScipStrings.roleLabel(user.role, language)} • ${user.email}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                            if (user.departmentName != null) {
                                Text(
                                    user.departmentName,
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.secondary
                                )
                            }
                        }
                        if (selected) {
                            Icon(
                                Icons.Default.VerifiedUser,
                                contentDescription = "Active persona",
                                tint = MaterialTheme.colorScheme.primary
                            )
                        }
                    }
                }
            }
            Spacer(Modifier.height(16.dp))
        }
    }
}

@Composable
fun ResponsibleAiCharterBanner(language: AppLanguage, modifier: Modifier = Modifier) {
    Surface(
        color = MaterialTheme.colorScheme.primaryContainer,
        shape = RoundedCornerShape(10.dp),
        modifier = modifier
            .fillMaxWidth()
            .border(1.dp, MaterialTheme.colorScheme.outline, RoundedCornerShape(10.dp))
    ) {
        Row(
            modifier = Modifier.padding(12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Icon(
                Icons.Default.Shield,
                contentDescription = stringResource(R.string.cd_responsible_ai),
                tint = MaterialTheme.colorScheme.primary,
                modifier = Modifier.size(20.dp)
            )
            Spacer(Modifier.width(10.dp))
            Text(
                text = ScipStrings.t("charter.banner", language),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onPrimaryContainer
            )
        }
    }
}

@Composable
fun UrgencyBadge(urgency: UrgencyLevel) {
    val (bg, fg, label) = when (urgency) {
        UrgencyLevel.CRITICAL -> Triple(ScipColors.CriticalTint, ScipColors.CriticalCrimson, "CRITICAL")
        UrgencyLevel.HIGH -> Triple(ScipColors.SaffronTint, ScipColors.WarningAmber, "HIGH")
        UrgencyLevel.MEDIUM -> Triple(ScipColors.LightBlueTint, ScipColors.SecondaryBlue, "MEDIUM")
        UrgencyLevel.LOW -> Triple(ScipColors.CivicGreenTint, ScipColors.CivicGreen, "LOW")
    }
    Surface(color = bg, shape = RoundedCornerShape(6.dp)) {
        Text(
            text = label,
            color = fg,
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
        )
    }
}

@Composable
fun PriorityBadge(priority: IncidentPriority) {
    val (bg, fg) = when (priority) {
        IncidentPriority.P1_CRITICAL -> ScipColors.CriticalTint to ScipColors.CriticalCrimson
        IncidentPriority.P2_HIGH -> ScipColors.SaffronTint to ScipColors.WarningAmber
        IncidentPriority.P3_MEDIUM -> ScipColors.LightBlueTint to ScipColors.SecondaryBlue
        IncidentPriority.P4_LOW -> ScipColors.CivicGreenTint to ScipColors.CivicGreen
    }
    Surface(color = bg, shape = RoundedCornerShape(6.dp)) {
        Text(
            text = priority.code,
            color = fg,
            style = MaterialTheme.typography.labelSmall,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
        )
    }
}

@Composable
fun StatusPill(label: String, isResolved: Boolean = false) {
    val bg = if (isResolved) ScipColors.CivicGreenTint else MaterialTheme.colorScheme.surfaceVariant
    val fg = if (isResolved) ScipColors.CivicGreen else MaterialTheme.colorScheme.onSurfaceVariant
    Surface(color = bg, shape = RoundedCornerShape(20.dp)) {
        Text(
            text = label,
            color = fg,
            style = MaterialTheme.typography.labelMedium,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp)
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun ReportDetailBottomSheet(
    bundle: ReportInspectionBundle,
    language: AppLanguage,
    canWithdraw: Boolean,
    onWithdraw: (String) -> Unit,
    onDismiss: () -> Unit
) {
    val report = bundle.report
    val analysis = bundle.analysis
    val risk = bundle.riskScore
    val civic = bundle.civicIntelligence

    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp, vertical = 8.dp)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(report.id, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.secondary)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    UrgencyBadge(report.urgency)
                    StatusPill(
                        label = ScipStrings.statusLabel(report.status, language),
                        isResolved = report.status == ReportStatus.RESOLVED || report.status == ReportStatus.CLOSED
                    )
                }
            }

            Text(report.title, style = MaterialTheme.typography.titleLarge)
            Text(report.description, style = MaterialTheme.typography.bodyMedium)

            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.LocationOn, contentDescription = null, modifier = Modifier.size(16.dp), tint = MaterialTheme.colorScheme.secondary)
                Spacer(Modifier.width(4.dp))
                Text(
                    "${report.locationName} (${String.format("%.4f", report.latitude)}, ${String.format("%.4f", report.longitude)}) • Source: ${report.locationSource.key}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }

            // Lifecycle Progress Bar
            val stages = listOf(
                ReportStatus.SUBMITTED,
                ReportStatus.ANALYZED,
                ReportStatus.LINKED,
                ReportStatus.ASSIGNED,
                ReportStatus.RESOLVED
            )
            val currentIdx = when (report.status) {
                ReportStatus.SUBMITTED, ReportStatus.PROCESSING -> 0
                ReportStatus.ANALYZED -> 1
                ReportStatus.LINKED, ReportStatus.UNDER_REVIEW -> 2
                ReportStatus.ASSIGNED -> 3
                ReportStatus.RESOLVED, ReportStatus.CLOSED -> 4
            }
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("Grievance Lifecycle Progress", style = MaterialTheme.typography.titleSmall)
                LinearProgressIndicator(
                    progress = { (currentIdx + 1) / 5f },
                    modifier = Modifier.fillMaxWidth().height(8.dp).clip(RoundedCornerShape(4.dp))
                )
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    stages.forEachIndexed { idx, st ->
                        Text(
                            text = ScipStrings.statusLabel(st, language),
                            style = MaterialTheme.typography.labelSmall,
                            color = if (idx <= currentIdx) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }

            HorizontalDivider()

            // AI Interpretation & Risk Score
            Text("SCIP AI Interpretation (${analysis.modelUsed})", style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.primary)
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("Predicted: ${analysis.categoryPredicted.displayName}", style = MaterialTheme.typography.labelLarge)
                        Text("${(analysis.categoryConfidence * 100).toInt()}% conf", style = MaterialTheme.typography.labelLarge)
                    }
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("Composite Risk Score: ${risk.score}/100", style = MaterialTheme.typography.labelLarge)
                        PriorityBadge(risk.priority)
                    }
                    Text(risk.explanation, style = MaterialTheme.typography.bodySmall)
                    if (analysis.uncertaintyNotes != null) {
                        Text("Note: ${analysis.uncertaintyNotes}", style = MaterialTheme.typography.bodySmall, color = ScipColors.WarningAmber)
                    }
                }
            }

            // 5 Risk Factors Breakdown
            Text("Explainable Risk Factors", style = MaterialTheme.typography.titleSmall)
            risk.factors.forEach { factor ->
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("${factor.factor} (${(factor.weight * 100).toInt()}%)", style = MaterialTheme.typography.labelMedium)
                        Text("${factor.score}/100", style = MaterialTheme.typography.labelSmall)
                    }
                    LinearProgressIndicator(
                        progress = { factor.score / 100f },
                        modifier = Modifier.fillMaxWidth().height(5.dp).clip(RoundedCornerShape(3.dp))
                    )
                    Text(factor.description, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }

            // Entities & Keywords
            if (analysis.entities.infrastructure.isNotEmpty() || analysis.entities.hazards.isNotEmpty()) {
                Text("Extracted Entities", style = MaterialTheme.typography.titleSmall)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    analysis.entities.infrastructure.forEach {
                        AssistChip(onClick = {}, label = { Text("Infra: $it", style = MaterialTheme.typography.labelSmall) })
                    }
                    analysis.entities.hazards.forEach {
                        AssistChip(onClick = {}, label = { Text("Hazard: $it", style = MaterialTheme.typography.labelSmall) })
                    }
                }
            }

            // Similar Reports
            if (analysis.topSimilarReports.isNotEmpty()) {
                Text("Similar & Duplicate Scan (${(analysis.duplicateProbability * 100).toInt()}% dup prob)", style = MaterialTheme.typography.titleSmall)
                analysis.topSimilarReports.take(3).forEach { sim ->
                    Surface(
                        color = MaterialTheme.colorScheme.surfaceVariant,
                        shape = RoundedCornerShape(8.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(modifier = Modifier.padding(10.dp)) {
                            Text("${sim.reportId}: ${sim.reportTitle}", style = MaterialTheme.typography.labelLarge)
                            Text(
                                "Sim ${(sim.similarityScore * 100).toInt()}% • ${sim.distanceMeters}m apart • ${sim.timeDeltaHours}h delta" +
                                    if (sim.isPotentialDuplicate) " • POTENTIAL DUPLICATE" else "",
                                style = MaterialTheme.typography.bodySmall,
                                color = if (sim.isPotentialDuplicate) ScipColors.CriticalCrimson else MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                }
            }

            // India Civic Intelligence
            HorizontalDivider()
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.Policy, contentDescription = null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text("India Civic Intelligence & Escalation", style = MaterialTheme.typography.titleSmall)
            }
            Text(
                "ULB Type: ${civic.ulbType.displayName} • Recommended Authority: ${civic.recommendedAuthority}",
                style = MaterialTheme.typography.bodySmall
            )
            civic.applicableSchemes.take(2).forEach { scheme ->
                Text("• ${scheme.code} — ${scheme.name} (${scheme.ministry})", style = MaterialTheme.typography.bodySmall)
            }
            Text(
                "Escalation Path: ${civic.escalationPath.joinToString(" -> ") { "${it.contactRole} (${it.typicalResponseTimeHours}h)" }}",
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.secondary
            )

            if (canWithdraw && report.status != ReportStatus.RESOLVED && report.status != ReportStatus.CLOSED) {
                OutlinedButton(
                    onClick = { onWithdraw(report.id) },
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = ScipColors.CriticalCrimson),
                    modifier = Modifier.fillMaxWidth().testTag("withdraw_report_button")
                ) {
                    Icon(Icons.Default.DeleteOutline, contentDescription = null, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Withdraw Grievance")
                }
            }

            Button(
                onClick = onDismiss,
                modifier = Modifier.fillMaxWidth().testTag("close_report_detail_button")
            ) {
                Text("Close")
            }
            Spacer(Modifier.height(16.dp))
        }
    }
}
