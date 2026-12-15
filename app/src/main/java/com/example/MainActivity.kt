package com.example

import android.app.Activity
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AddCircleOutline
import androidx.compose.material.icons.filled.AdminPanelSettings
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Hub
import androidx.compose.material.icons.filled.TrackChanges
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.windowsizeclass.ExperimentalMaterial3WindowSizeClassApi
import androidx.compose.material3.windowsizeclass.WindowWidthSizeClass
import androidx.compose.material3.windowsizeclass.calculateWindowSizeClass
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.example.model.ScipStrings
import com.example.model.UserRole
import com.example.ui.ScipViewModel
import com.example.ui.components.BackendSyncSheet
import com.example.ui.components.ReportDetailBottomSheet
import com.example.ui.components.ScipGovernmentHeader
import com.example.ui.screens.HomePortalScreen
import com.example.ui.screens.IntelligenceMapAndAgentScreen
import com.example.ui.screens.OperationsHubScreen
import com.example.ui.screens.SubmitReportScreen
import com.example.ui.screens.TrackAndReportsScreen
import com.example.ui.theme.ScipTheme
import kotlinx.serialization.Serializable

@Serializable object HomeRoute
@Serializable object SubmitRoute
@Serializable object TrackRoute
@Serializable object OperationsRoute
@Serializable object IntelligenceRoute

private data class NavDestinationItem(
    val route: Any,
    val labelKey: String,
    val icon: ImageVector,
    val testTag: String
)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            ScipRootApp()
        }
    }
}

@OptIn(ExperimentalMaterial3WindowSizeClassApi::class, ExperimentalMaterial3Api::class)
@Composable
fun ScipRootApp(viewModel: ScipViewModel = viewModel()) {
    val uiState by viewModel.uiState.collectAsStateWithLifecycle()
    val navController = rememberNavController()
    val snackbarHostState = remember { SnackbarHostState() }
    val activity = LocalContext.current as? Activity
    val windowSizeClass = activity?.let { calculateWindowSizeClass(it) }
    val useNavigationRail = windowSizeClass != null && windowSizeClass.widthSizeClass != WindowWidthSizeClass.Compact

    var showNotificationsSheet by remember { mutableStateOf(false) }
    var showSyncSheet by remember { mutableStateOf(false) }
    var trackInitialQuery by remember { mutableStateOf("") }
    var operationsInitialTab by remember { mutableIntStateOf(-1) }
    var intelligenceInitialTab by remember { mutableIntStateOf(-1) }

    LaunchedEffect(uiState.bannerMessage) {
        val msg = uiState.bannerMessage
        if (msg != null) {
            snackbarHostState.showSnackbar(msg)
            viewModel.clearBanner()
        }
    }

    val navItems = remember {
        listOf(
            NavDestinationItem(HomeRoute, "nav.home", Icons.Default.Home, "nav_home"),
            NavDestinationItem(SubmitRoute, "nav.file_grievance", Icons.Default.AddCircleOutline, "nav_submit"),
            NavDestinationItem(TrackRoute, "nav.track_grievance", Icons.Default.TrackChanges, "nav_track"),
            NavDestinationItem(OperationsRoute, "nav.operations", Icons.Default.AdminPanelSettings, "nav_operations"),
            NavDestinationItem(IntelligenceRoute, "nav.intelligence", Icons.Default.Hub, "nav_intelligence")
        )
    }

    val navBackStackEntry by navController.currentBackStackEntryAsState()
    val currentDestination = navBackStackEntry?.destination

    fun navigateSingleTop(route: Any) {
        navController.navigate(route) {
            popUpTo(navController.graph.findStartDestination().id) {
                saveState = true
            }
            launchSingleTop = true
            restoreState = true
        }
    }

    val unreadCount = uiState.notifications.count { !it.read }

    ScipTheme(highContrast = uiState.highContrast, fontScale = uiState.fontScale) {
        Scaffold(
            contentWindowInsets = WindowInsets.safeDrawing,
            snackbarHost = { SnackbarHost(snackbarHostState) },
            topBar = {
                ScipGovernmentHeader(
                    language = uiState.language,
                    currentUser = uiState.currentUser,
                    unreadNotifications = unreadCount,
                    highContrast = uiState.highContrast,
                    onToggleLanguage = viewModel::toggleLanguage,
                    onToggleContrast = viewModel::toggleHighContrast,
                    onFontScaleChange = viewModel::adjustFontScale,
                    onSelectPersona = viewModel::switchPersona,
                    onOpenNotifications = { showNotificationsSheet = true },
                    isSyncConnected = uiState.syncStatus.isConnected,
                    onOpenSync = { showSyncSheet = true }
                )
            },
            bottomBar = {
                if (!useNavigationRail) {
                    NavigationBar {
                        navItems.forEach { item ->
                            val selected = currentDestination?.hasRoute(item.route::class) == true
                            NavigationBarItem(
                                selected = selected,
                                onClick = { navigateSingleTop(item.route) },
                                icon = { Icon(item.icon, contentDescription = null) },
                                label = { Text(ScipStrings.t(item.labelKey, uiState.language), maxLines = 1) },
                                modifier = Modifier.testTag(item.testTag)
                            )
                        }
                    }
                }
            }
        ) { innerPadding ->
            Row(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)
            ) {
                if (useNavigationRail) {
                    NavigationRail(modifier = Modifier.fillMaxHeight()) {
                        navItems.forEach { item ->
                            val selected = currentDestination?.hasRoute(item.route::class) == true
                            NavigationRailItem(
                                selected = selected,
                                onClick = { navigateSingleTop(item.route) },
                                icon = { Icon(item.icon, contentDescription = null) },
                                label = { Text(ScipStrings.t(item.labelKey, uiState.language), maxLines = 1) },
                                modifier = Modifier.testTag(item.testTag)
                            )
                        }
                    }
                }

                Box(modifier = Modifier.weight(1f).fillMaxHeight()) {
                    NavHost(
                        navController = navController,
                        startDestination = HomeRoute
                    ) {
                        composable<HomeRoute> {
                            HomePortalScreen(
                                uiState = uiState,
                                onNavigateToSubmit = { navigateSingleTop(SubmitRoute) },
                                onNavigateToTrack = { query ->
                                    trackInitialQuery = query
                                    navigateSingleTop(TrackRoute)
                                },
                                onNavigateToOperations = { subTab ->
                                    operationsInitialTab = subTab
                                    navigateSingleTop(OperationsRoute)
                                },
                                onNavigateToIntelligence = { subTab ->
                                    intelligenceInitialTab = subTab
                                    navigateSingleTop(IntelligenceRoute)
                                },
                                onOpenReport = viewModel::openReportDetail
                            )
                        }

                        composable<SubmitRoute> {
                            SubmitReportScreen(
                                uiState = uiState,
                                onPreviewAi = viewModel::previewLiveAi,
                                onSubmitReport = viewModel::submitReport,
                                onOpenReport = viewModel::openReportDetail,
                                onClearLastSubmitted = viewModel::clearLastSubmitted
                            )
                        }

                        composable<TrackRoute> {
                            TrackAndReportsScreen(
                                uiState = uiState,
                                initialSearchQuery = trackInitialQuery,
                                onConsumeInitialQuery = { trackInitialQuery = "" },
                                onOpenReport = viewModel::openReportDetail
                            )
                        }

                        composable<OperationsRoute> {
                            OperationsHubScreen(
                                uiState = uiState,
                                initialSubTab = operationsInitialTab,
                                onConsumeInitialSubTab = { operationsInitialTab = -1 },
                                onReviewIncident = viewModel::reviewIncident,
                                onSubmitInspection = viewModel::submitFieldInspection,
                                onVerifyInspection = viewModel::verifyInspection,
                                onBuildCsv = viewModel::buildCsvExport
                            )
                        }

                        composable<IntelligenceRoute> {
                            IntelligenceMapAndAgentScreen(
                                uiState = uiState,
                                initialSubTab = intelligenceInitialTab,
                                onConsumeInitialSubTab = { intelligenceInitialTab = -1 },
                                onOpenReport = viewModel::openReportDetail,
                                onAskAgent = viewModel::askAgent
                            )
                        }
                    }
                }
            }
        }

        // Global Report Detail Sheet
        uiState.selectedReportBundle?.let { bundle ->
            val canWithdraw = bundle.report.citizenId == uiState.currentUser.id ||
                uiState.currentUser.role == UserRole.ADMIN
            ReportDetailBottomSheet(
                bundle = bundle,
                language = uiState.language,
                canWithdraw = canWithdraw,
                canEdit = canWithdraw,
                isSubmitting = uiState.isSubmitting,
                onEdit = viewModel::editReport,
                onWithdraw = viewModel::withdrawReport,
                onDismiss = viewModel::closeReportDetail
            )
        }

        // Notifications Inbox Modal Bottom Sheet
        if (showNotificationsSheet) {
            ModalBottomSheet(onDismissRequest = { showNotificationsSheet = false }) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 20.dp, vertical = 8.dp)
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text("Notifications ($unreadCount unread)", style = MaterialTheme.typography.titleLarge)
                        if (unreadCount > 0) {
                            TextButton(onClick = viewModel::markAllNotificationsRead) {
                                Text("Mark All Read")
                            }
                        }
                    }
                    uiState.notifications.forEach { n ->
                        Card(
                            colors = CardDefaults.cardColors(
                                containerColor = if (n.read) MaterialTheme.colorScheme.surface else MaterialTheme.colorScheme.primaryContainer
                            ),
                            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { viewModel.markNotificationRead(n.id) }
                        ) {
                            Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    Text(n.title, style = MaterialTheme.typography.titleSmall)
                                    Text(n.priority.uppercase(), style = MaterialTheme.typography.labelSmall)
                                }
                                Text(n.message, style = MaterialTheme.typography.bodySmall)
                                Text(n.createdAt, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                        }
                    }
                    OutlinedButton(
                        onClick = { showNotificationsSheet = false },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("Close")
                    }
                    Spacer(Modifier.height(16.dp))
                }
            }
        }

        // Backend Synchronization Modal Bottom Sheet
        if (showSyncSheet) {
            BackendSyncSheet(
                syncStatus = uiState.syncStatus,
                onConnectAndSync = viewModel::connectAndSync,
                onSyncNow = viewModel::syncNow,
                onDisconnect = viewModel::disconnectSync,
                onDismiss = { showSyncSheet = false }
            )
        }
    }
}
