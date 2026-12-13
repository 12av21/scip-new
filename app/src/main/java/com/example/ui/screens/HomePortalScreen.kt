package com.example.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.AddCircleOutline
import androidx.compose.material.icons.filled.Analytics
import androidx.compose.material.icons.filled.Assessment
import androidx.compose.material.icons.filled.CheckCircleOutline
import androidx.compose.material.icons.filled.Gavel
import androidx.compose.material.icons.filled.Hub
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.WarningAmber
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.model.IncidentPriority
import com.example.model.IncidentStatus
import com.example.model.Report
import com.example.model.ReportStatus
import com.example.model.ScipStrings
import com.example.ui.ScipUiState
import com.example.ui.components.ResponsibleAiCharterBanner
import com.example.ui.components.StatusPill
import com.example.ui.components.UrgencyBadge
import com.example.ui.theme.ScipColors

private data class ServiceShowcaseItem(
    val title: String,
    val subtitle: String,
    val drawableRes: Int,
    val targetAction: String
)

@Composable
fun HomePortalScreen(
    uiState: ScipUiState,
    onNavigateToSubmit: () -> Unit,
    onNavigateToTrack: (String) -> Unit,
    onNavigateToOperations: (Int) -> Unit,
    onNavigateToIntelligence: (Int) -> Unit,
    onOpenReport: (Report) -> Unit
) {
    var quickLookupId by remember { mutableStateOf("") }
    val lang = uiState.language

    val totalReports = uiState.reports.size
    val activeClusters = uiState.clusters.size
    val criticalIncidents = uiState.incidents.count {
        it.priority == IncidentPriority.P1_CRITICAL &&
            it.status != IncidentStatus.RESOLVED &&
            it.status != IncidentStatus.DISMISSED
    }
    val resolvedReports = uiState.reports.count {
        it.status == ReportStatus.RESOLVED || it.status == ReportStatus.CLOSED
    }

    val services = remember(lang) {
        listOf(
            ServiceShowcaseItem(
                title = if (lang.name == "HI") "शिकायत दर्ज करें" else "Submit Community Report",
                subtitle = "Text, photo evidence & live GPS pin",
                drawableRes = R.drawable.img_submit_report,
                targetAction = "submit"
            ),
            ServiceShowcaseItem(
                title = if (lang.name == "HI") "शिकायत ट्रैक करें" else "Track Grievance Status",
                subtitle = "Inspect 5-stage SLA & AI risk breakdown",
                drawableRes = R.drawable.img_track_report,
                targetAction = "track"
            ),
            ServiceShowcaseItem(
                title = if (lang.name == "HI") "सक्रिय घटनाएं व समीक्षा" else "Community Incidents",
                subtitle = "Human-in-the-loop DBSCAN cluster review",
                drawableRes = R.drawable.img_community_incidents,
                targetAction = "ops_incidents"
            ),
            ServiceShowcaseItem(
                title = if (lang.name == "HI") "विभागीय निर्देशिका" else "Municipal Departments",
                subtitle = "Field inspections, desk dispatch & directory",
                drawableRes = R.drawable.img_departments,
                targetAction = "ops_directory"
            ),
            ServiceShowcaseItem(
                title = if (lang.name == "HI") "भू-स्थानिक मानचित्र" else "Geospatial Intelligence",
                subtitle = "Spatial clusters & coordinate verification",
                drawableRes = R.drawable.img_geospatial_map,
                targetAction = "intel_map"
            ),
            ServiceShowcaseItem(
                title = if (lang.name == "HI") "ए.आई. निर्णय सहायक" else "Intelligence & Agent",
                subtitle = "Decision briefings & model scorecard",
                drawableRes = R.drawable.img_intelligence_trends,
                targetAction = "intel_agent"
            )
        )
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        // Hero Banner
        item {
            Card(
                shape = RoundedCornerShape(16.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Box(modifier = Modifier.fillMaxWidth().height(210.dp)) {
                    Image(
                        painter = painterResource(R.drawable.img_hero_banner_1796566242450),
                        contentDescription = stringResource(R.string.cd_hero_banner),
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize()
                    )
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(
                                Brush.verticalGradient(
                                    colors = listOf(
                                        ScipColors.PrimaryNavyDark.copy(alpha = 0.72f),
                                        ScipColors.PrimaryNavy.copy(alpha = 0.92f)
                                    )
                                )
                            )
                    )
                    Column(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(18.dp),
                        verticalArrangement = Arrangement.SpaceBetween
                    ) {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Surface(
                                color = ScipColors.SaffronAccent,
                                shape = RoundedCornerShape(6.dp)
                            ) {
                                Text(
                                    text = ScipStrings.t("header.tagline", lang),
                                    style = MaterialTheme.typography.labelSmall,
                                    color = ScipColors.PrimaryNavyDark,
                                    fontWeight = FontWeight.Bold,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                                )
                            }
                            Text(
                                text = ScipStrings.t("util.platform_title", lang),
                                style = MaterialTheme.typography.headlineSmall,
                                color = Color.White,
                                maxLines = 2
                            )
                            Text(
                                text = ScipStrings.t("util.portal_subtitle", lang),
                                style = MaterialTheme.typography.bodySmall,
                                color = Color.White.copy(alpha = 0.88f),
                                maxLines = 2
                            )
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Button(
                                onClick = onNavigateToSubmit,
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = ScipColors.SaffronAccent,
                                    contentColor = ScipColors.PrimaryNavyDark
                                ),
                                modifier = Modifier.testTag("hero_file_grievance_button")
                            ) {
                                Icon(Icons.Default.AddCircleOutline, contentDescription = null, modifier = Modifier.size(18.dp))
                                Spacer(Modifier.width(6.dp))
                                Text(ScipStrings.t("nav.file_grievance", lang), fontWeight = FontWeight.Bold)
                            }
                            OutlinedButton(
                                onClick = { onNavigateToTrack("") },
                                colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                                border = BorderStroke(1.dp, Color.White.copy(alpha = 0.6f)),
                                modifier = Modifier.testTag("hero_track_button")
                            ) {
                                Text(ScipStrings.t("action.track", lang))
                            }
                        }
                    }
                }
            }
        }

        // Responsible AI Banner
        item {
            ResponsibleAiCharterBanner(language = lang)
        }

        // Quick Reference ID Lookup
        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(
                    modifier = Modifier.padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Text(
                        text = if (lang.name == "HI") "त्वरित शिकायत खोजें (ID)" else "Quick Reference ID Lookup",
                        style = MaterialTheme.typography.titleSmall,
                        color = MaterialTheme.colorScheme.primary
                    )
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        OutlinedTextField(
                            value = quickLookupId,
                            onValueChange = { quickLookupId = it },
                            placeholder = { Text("e.g. REP-2026-001") },
                            singleLine = true,
                            leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                            modifier = Modifier.weight(1f).testTag("home_lookup_input")
                        )
                        Button(
                            onClick = { onNavigateToTrack(quickLookupId.trim()) },
                            modifier = Modifier.height(54.dp).testTag("home_lookup_button")
                        ) {
                            Text(if (lang.name == "HI") "खोजें" else "Lookup")
                        }
                    }
                }
            }
        }

        // Live KPI Strip
        item {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = if (lang.name == "HI") "लाइव नगर बुद्धिमत्ता संकेतक" else "Live Civic Intelligence Telemetry",
                    style = MaterialTheme.typography.titleMedium
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    KpiCard(
                        label = "Observations",
                        value = "$totalReports",
                        icon = Icons.Default.Assessment,
                        tint = MaterialTheme.colorScheme.primary,
                        modifier = Modifier.weight(1f)
                    )
                    KpiCard(
                        label = "Clusters",
                        value = "$activeClusters",
                        icon = Icons.Default.Hub,
                        tint = MaterialTheme.colorScheme.secondary,
                        modifier = Modifier.weight(1f)
                    )
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    KpiCard(
                        label = "P1 Critical",
                        value = "$criticalIncidents",
                        icon = Icons.Default.WarningAmber,
                        tint = ScipColors.CriticalCrimson,
                        modifier = Modifier.weight(1f)
                    )
                    KpiCard(
                        label = "Resolved",
                        value = "$resolvedReports",
                        icon = Icons.Default.CheckCircleOutline,
                        tint = ScipColors.CivicGreen,
                        modifier = Modifier.weight(1f)
                    )
                }
            }
        }

        // 6 Digital Services Grid
        item {
            Text(
                text = if (lang.name == "HI") "डिजिटल नागरिक सेवाएं" else "Digital Civic & Intelligence Services",
                style = MaterialTheme.typography.titleMedium
            )
        }

        items(services.chunked(2)) { pair ->
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                pair.forEach { service ->
                    Card(
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                        modifier = Modifier
                            .weight(1f)
                            .clickable {
                                when (service.targetAction) {
                                    "submit" -> onNavigateToSubmit()
                                    "track" -> onNavigateToTrack("")
                                    "ops_incidents" -> onNavigateToOperations(0)
                                    "ops_directory" -> onNavigateToOperations(3)
                                    "intel_map" -> onNavigateToIntelligence(0)
                                    "intel_agent" -> onNavigateToIntelligence(1)
                                }
                            }
                            .testTag("service_card_${service.targetAction}")
                    ) {
                        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Image(
                                painter = painterResource(service.drawableRes),
                                contentDescription = stringResource(R.string.cd_service_card),
                                contentScale = ContentScale.Crop,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(78.dp)
                                    .clip(RoundedCornerShape(8.dp))
                            )
                            Text(
                                text = service.title,
                                style = MaterialTheme.typography.titleSmall,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                text = service.subtitle,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }
            }
        }

        // Latest Community Activity
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = if (lang.name == "HI") "नवीनतम सामुदायिक रिपोर्ट" else "Latest Community Observations",
                    style = MaterialTheme.typography.titleMedium
                )
                OutlinedButton(onClick = { onNavigateToTrack("") }) {
                    Text("View All")
                    Spacer(Modifier.width(4.dp))
                    Icon(Icons.AutoMirrored.Filled.ArrowForward, contentDescription = null, modifier = Modifier.size(16.dp))
                }
            }
        }

        items(uiState.reports.take(4), key = { it.id }) { report ->
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable { onOpenReport(report) }
                    .testTag("home_report_card_${report.id}")
            ) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(report.id, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.secondary)
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            UrgencyBadge(report.urgency)
                            StatusPill(
                                label = ScipStrings.statusLabel(report.status, lang),
                                isResolved = report.status == ReportStatus.RESOLVED || report.status == ReportStatus.CLOSED
                            )
                        }
                    }
                    Text(report.title, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Default.LocationOn, contentDescription = null, modifier = Modifier.size(14.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                        Spacer(Modifier.width(4.dp))
                        Text(
                            "${report.locationName} • ${ScipStrings.categoryLabel(report.category, lang)}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
            }
        }

        // Citizen Charter & SLA Matrix
        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Default.Gavel, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                        Spacer(Modifier.width(8.dp))
                        Text("Citizen Charter & Municipal SLA Commitments", style = MaterialTheme.typography.titleSmall)
                    }
                    Text("• P1 Critical Safety Hazards (Live Wires, Arterial Flooding): 24h Emergency SLA", style = MaterialTheme.typography.bodySmall)
                    Text("• Standard Civic & Sanitation Grievances: 72h Resolution SLA", style = MaterialTheme.typography.bodySmall)
                    Text("• Human Oversight: All AI cluster proposals require authorized officer verification before dispatch.", style = MaterialTheme.typography.bodySmall)
                }
            }
        }
    }
}

@Composable
private fun KpiCard(
    label: String,
    value: String,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    tint: Color,
    modifier: Modifier = Modifier
) {
    Card(
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
        modifier = modifier
    ) {
        Row(
            modifier = Modifier.padding(12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Surface(
                color = tint.copy(alpha = 0.12f),
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier.size(38.dp)
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(20.dp))
                }
            }
            Column {
                Text(value, style = MaterialTheme.typography.titleLarge, color = tint)
                Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}
