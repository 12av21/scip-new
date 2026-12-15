package com.example.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.Psychology
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.focus.onFocusChanged
import com.example.R
import com.example.model.Report
import com.example.model.ReportCategory
import com.example.model.ScipStrings
import com.example.model.UrgencyLevel
import com.example.ui.ScipUiState
import com.example.ui.components.PriorityBadge
import com.example.ui.components.UrgencyBadge
import com.example.ui.theme.ScipColors
import com.example.validation.ScipValidators
import kotlin.math.hypot

@Composable
fun IntelligenceMapAndAgentScreen(
    uiState: ScipUiState,
    initialSubTab: Int,
    onConsumeInitialSubTab: () -> Unit,
    onOpenReport: (Report) -> Unit,
    onAskAgent: (String) -> Unit
) {
    var selectedTab by remember { mutableIntStateOf(0) }

    LaunchedEffect(initialSubTab) {
        if (initialSubTab in 0..1) {
            selectedTab = initialSubTab
            onConsumeInitialSubTab()
        }
    }

    Column(modifier = Modifier.fillMaxSize()) {
        PrimaryTabRow(selectedTabIndex = selectedTab) {
            Tab(
                selected = selectedTab == 0,
                onClick = { selectedTab = 0 },
                text = { Text("Geospatial Map") },
                modifier = Modifier.testTag("intel_tab_map")
            )
            Tab(
                selected = selectedTab == 1,
                onClick = { selectedTab = 1 },
                text = { Text("SCIP Decision Agent") },
                modifier = Modifier.testTag("intel_tab_agent")
            )
        }

        if (selectedTab == 0) {
            GeospatialMapTab(uiState, onOpenReport)
        } else {
            DecisionAgentTab(uiState, onAskAgent)
        }
    }
}

@Composable
private fun GeospatialMapTab(
    uiState: ScipUiState,
    onOpenReport: (Report) -> Unit
) {
    var categoryFilter by remember { mutableStateOf<ReportCategory?>(null) }
    val visibleReports = remember(uiState.reports, categoryFilter) {
        uiState.reports.filter { categoryFilter == null || it.category == categoryFilter }
    }
    var selectedReportId by remember { mutableStateOf(visibleReports.firstOrNull()?.id) }
    val selectedReport = visibleReports.firstOrNull { it.id == selectedReportId } ?: visibleReports.firstOrNull()

    val minLat = 28.605
    val maxLat = 28.645
    val minLng = 77.200
    val maxLng = 77.240

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                FilterChip(selected = categoryFilter == null, onClick = { categoryFilter = null }, label = { Text("All (${uiState.reports.size})") })
                ReportCategory.entries.forEach { cat ->
                    FilterChip(
                        selected = categoryFilter == cat,
                        onClick = { categoryFilter = if (categoryFilter == cat) null else cat },
                        label = { Text(cat.code) }
                    )
                }
            }
        }

        item {
            val gridColor = MaterialTheme.colorScheme.outline
            val bgColor = MaterialTheme.colorScheme.surfaceVariant
            val clusterColor = MaterialTheme.colorScheme.secondary
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(270.dp)
                    .clip(RoundedCornerShape(14.dp))
            ) {
                Canvas(
                    modifier = Modifier
                        .fillMaxSize()
                        .pointerInput(visibleReports) {
                            detectTapGestures { tap ->
                                val nearest = visibleReports.minByOrNull { r ->
                                    val px = (((r.longitude - minLng) / (maxLng - minLng)).coerceIn(0.04, 0.96) * size.width).toFloat()
                                    val py = (((maxLat - r.latitude) / (maxLat - minLat)).coerceIn(0.04, 0.96) * size.height).toFloat()
                                    hypot(px - tap.x, py - tap.y)
                                }
                                if (nearest != null) {
                                    selectedReportId = nearest.id
                                }
                            }
                        }
                        .testTag("geospatial_intelligence_canvas")
                ) {
                    drawRect(color = bgColor)
                    for (i in 1..7) {
                        val x = size.width * i / 8f
                        val y = size.height * i / 8f
                        drawLine(gridColor, Offset(x, 0f), Offset(x, size.height), strokeWidth = 1f)
                        drawLine(gridColor, Offset(0f, y), Offset(size.width, y), strokeWidth = 1f)
                    }

                    // Plot DBSCAN clusters
                    uiState.clusters.forEach { cl ->
                        val cx = (((cl.longitude - minLng) / (maxLng - minLng)).coerceIn(0.05, 0.95) * size.width).toFloat()
                        val cy = (((maxLat - cl.latitude) / (maxLat - minLat)).coerceIn(0.05, 0.95) * size.height).toFloat()
                        val radiusPx = (cl.radiusMeters / 8f).coerceIn(28f, 80f)
                        drawCircle(clusterColor.copy(alpha = 0.16f), radius = radiusPx, center = Offset(cx, cy))
                        drawCircle(clusterColor, radius = radiusPx, center = Offset(cx, cy), style = Stroke(width = 3f))
                    }

                    // Plot individual report markers
                    visibleReports.forEach { r ->
                        val px = (((r.longitude - minLng) / (maxLng - minLng)).coerceIn(0.04, 0.96) * size.width).toFloat()
                        val py = (((maxLat - r.latitude) / (maxLat - minLat)).coerceIn(0.04, 0.96) * size.height).toFloat()
                        val markerColor = when (r.urgency) {
                            UrgencyLevel.CRITICAL -> ScipColors.CriticalCrimson
                            UrgencyLevel.HIGH -> ScipColors.WarningAmber
                            UrgencyLevel.MEDIUM -> ScipColors.SecondaryBlue
                            UrgencyLevel.LOW -> ScipColors.CivicGreen
                        }
                        val isSelected = r.id == selectedReport?.id
                        if (isSelected) {
                            drawCircle(Color.White, radius = 17f, center = Offset(px, py))
                            drawCircle(markerColor, radius = 15f, center = Offset(px, py), style = Stroke(width = 3f))
                        }
                        drawCircle(markerColor, radius = 10f, center = Offset(px, py))
                    }
                }
            }
            Text(
                "Tap any marker on the Delhi NCR civic spatial grid to inspect coordinates, location provenance, and linked cluster.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(top = 6.dp)
            )
        }

        if (selectedReport != null) {
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    border = BorderStroke(1.5.dp, MaterialTheme.colorScheme.primary),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("Selected Marker: ${selectedReport.id}", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
                            UrgencyBadge(selectedReport.urgency)
                        }
                        Text(selectedReport.title, style = MaterialTheme.typography.titleSmall)
                        Text(
                            "${selectedReport.locationName} (${String.format("%.4f", selectedReport.latitude)}, ${String.format("%.4f", selectedReport.longitude)}) • Source: ${selectedReport.locationSource.key.uppercase()}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                        Button(
                            onClick = { onOpenReport(selectedReport) },
                            modifier = Modifier.fillMaxWidth().testTag("map_inspect_report_button")
                        ) {
                            Text("Open Full AI & Risk Dossier")
                        }
                    }
                }
            }
        }

        item {
            Text("Detected Spatio-Temporal Clusters (${uiState.clusters.size})", style = MaterialTheme.typography.titleSmall)
        }
        items(uiState.clusters, key = { it.clusterId }) { cl ->
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(cl.clusterId, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.secondary)
                        PriorityBadge(cl.priority)
                    }
                    Text(cl.suggestedTitle, style = MaterialTheme.typography.titleSmall)
                    Text("${cl.reportCount} reports within ${cl.radiusMeters}m • Confidence ${(cl.confidence * 100).toInt()}%", style = MaterialTheme.typography.bodySmall)
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DecisionAgentTab(
    uiState: ScipUiState,
    onAskAgent: (String) -> Unit
) {
    var query by remember { mutableStateOf("") }
    var queryError by remember { mutableStateOf<String?>(null) }
    var queryFocused by remember { mutableStateOf(false) }
    val presets = listOf(
        "Cluster Summary",
        "Drainage & Flood Risks",
        "Active P1 Emergencies",
        "Resilience Recommendations"
    )

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        item {
            Surface(
                color = ScipColors.WarningTint,
                shape = RoundedCornerShape(10.dp),
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(modifier = Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.Info, contentDescription = null, tint = ScipColors.WarningAmber, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(8.dp))
                    Text(
                        "Local Deterministic SCIP Intelligence Mode: Briefings use on-device TF-IDF, DBSCAN clustering, Risk Scorer, and India Civic Scheme lookup with sample template synthesis (cloud Gemini synthesis requires Firebase AI Logic).",
                        style = MaterialTheme.typography.bodySmall,
                        color = ScipColors.WarningAmber
                    )
                }
            }
        }

        item {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedTextField(
                    value = query,
                    onValueChange = {
                        query = it
                        if (queryError != null) queryError = ScipValidators.validateAgentQuery(it)
                    },
                    placeholder = { Text("Ask about P1 emergencies, clusters, flood corridors...") },
                    isError = queryError != null,
                    supportingText = queryError?.let { msg -> { Text(msg) } },
                    singleLine = true,
                    modifier = Modifier
                        .weight(1f)
                        .onFocusChanged { fs ->
                            if (fs.isFocused) queryFocused = true
                            else if (queryFocused && query.isNotBlank()) {
                                queryError = ScipValidators.validateAgentQuery(query)
                            }
                        }
                        .testTag("agent_query_input")
                )
                IconButton(
                    enabled = !uiState.isAgentLoading,
                    onClick = {
                        val err = ScipValidators.validateAgentQuery(query)
                        queryError = err
                        if (err == null) {
                            onAskAgent(query.trim())
                        }
                    },
                    modifier = Modifier.size(48.dp).testTag("agent_send_button")
                ) {
                    if (uiState.isAgentLoading) {
                        CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                    } else {
                        Icon(Icons.AutoMirrored.Filled.Send, contentDescription = stringResource(R.string.cd_send_query), tint = MaterialTheme.colorScheme.primary)
                    }
                }
            }
        }

        item {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                presets.forEach { preset ->
                    AssistChip(
                        onClick = {
                            query = preset
                            queryError = null
                            onAskAgent(preset)
                        },
                        label = { Text(preset, style = MaterialTheme.typography.labelMedium) }
                    )
                }
            }
        }

        uiState.agentBriefing?.let { briefing ->
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.primary),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.Default.Psychology, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                                Spacer(Modifier.width(6.dp))
                                Text("Executive Briefing", style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.primary)
                            }
                            Text("${(briefing.confidence * 100).toInt()}% conf", style = MaterialTheme.typography.labelLarge)
                        }
                        Text(briefing.executiveSummary, style = MaterialTheme.typography.bodyMedium)
                        Text("Model: ${briefing.modelUsed}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }

            items(briefing.toolResults) { tool ->
                Card(
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Icon(Icons.Default.Build, contentDescription = null, modifier = Modifier.size(16.dp), tint = MaterialTheme.colorScheme.secondary)
                                Spacer(Modifier.width(6.dp))
                                Text(tool.toolName, style = MaterialTheme.typography.titleSmall)
                            }
                            Text("${tool.executionTimeMs}ms", style = MaterialTheme.typography.labelSmall)
                        }
                        Text(tool.summary, style = MaterialTheme.typography.bodySmall)
                        tool.highlights.forEach { hl ->
                            Text("• $hl", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
            }

            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Recommended Municipal Actions", style = MaterialTheme.typography.titleSmall)
                        briefing.recommendedActions.forEachIndexed { idx, act ->
                            Text("${idx + 1}. $act", style = MaterialTheme.typography.bodySmall)
                        }
                        Text(
                            briefing.uncertaintyDisclaimer,
                            style = MaterialTheme.typography.labelSmall,
                            color = ScipColors.WarningAmber
                        )
                    }
                }
            }
        }
    }
}
