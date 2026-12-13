package com.example.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CloudDone
import androidx.compose.material.icons.filled.CloudOff
import androidx.compose.material.icons.filled.Sync
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.example.BuildConfig
import com.example.R
import com.example.ui.SyncStatusState

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BackendSyncSheet(
    syncStatus: SyncStatusState,
    onConnectAndSync: (serverUrl: String, email: String, password: String) -> Unit,
    onSyncNow: () -> Unit,
    onDisconnect: () -> Unit,
    onDismiss: () -> Unit
) {
    var serverUrl by remember(syncStatus.serverUrl) { mutableStateOf(syncStatus.serverUrl) }
    var email by remember { mutableStateOf(syncStatus.authenticatedEmail.orEmpty()) }
    var password by remember { mutableStateOf("") }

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
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(
                        imageVector = if (syncStatus.isConnected) Icons.Default.CloudDone else Icons.Default.CloudOff,
                        contentDescription = null,
                        tint = if (syncStatus.isConnected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = stringResource(R.string.sync_sheet_title),
                        style = MaterialTheme.typography.titleLarge
                    )
                }
                TextButton(
                    onClick = onDismiss,
                    modifier = Modifier.testTag("sync_close_button")
                ) {
                    Text(stringResource(R.string.sync_action_close))
                }
            }

            Text(
                text = if (BuildConfig.DEBUG) {
                    stringResource(R.string.sync_security_hint_debug)
                } else {
                    stringResource(R.string.sync_security_hint_release)
                },
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )

            // Current Status Card
            Card(
                colors = CardDefaults.cardColors(
                    containerColor = if (syncStatus.isConnected) {
                        MaterialTheme.colorScheme.primaryContainer
                    } else {
                        MaterialTheme.colorScheme.surfaceVariant
                    }
                ),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(
                    modifier = Modifier.padding(12.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Text(
                        text = if (syncStatus.isConnected) {
                            "Connected as ${syncStatus.authenticatedEmail} (${syncStatus.authenticatedRole})"
                        } else {
                            "Offline / Local Room Mode"
                        },
                        style = MaterialTheme.typography.titleSmall
                    )
                    syncStatus.lastSyncedAt?.let {
                        Text(
                            text = "Last synced: $it",
                            style = MaterialTheme.typography.bodySmall
                        )
                    }
                    if (syncStatus.lastConflictCount > 0 || syncStatus.lastRejectedCount > 0) {
                        Text(
                            text = "Conflicts: ${syncStatus.lastConflictCount} • Rejected: ${syncStatus.lastRejectedCount}",
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.error
                        )
                    }
                    syncStatus.lastError?.let { err ->
                        Text(
                            text = err,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.error,
                            modifier = Modifier.testTag("sync_error_text")
                        )
                    }
                }
            }

            if (syncStatus.isConnected) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Button(
                        onClick = onSyncNow,
                        enabled = !syncStatus.isSyncing,
                        modifier = Modifier
                            .weight(1f)
                            .testTag("sync_now_button")
                    ) {
                        if (syncStatus.isSyncing) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(16.dp),
                                strokeWidth = 2.dp
                            )
                            Spacer(Modifier.width(8.dp))
                        } else {
                            Icon(Icons.Default.Sync, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(6.dp))
                        }
                        Text(stringResource(R.string.sync_action_now))
                    }
                    OutlinedButton(
                        onClick = onDisconnect,
                        enabled = !syncStatus.isSyncing,
                        modifier = Modifier
                            .weight(1f)
                            .testTag("sync_disconnect_button")
                    ) {
                        Text(stringResource(R.string.sync_action_disconnect))
                    }
                }
            } else {
                OutlinedTextField(
                    value = serverUrl,
                    onValueChange = { serverUrl = it },
                    label = { Text(stringResource(R.string.sync_label_server_url)) },
                    placeholder = { Text("https://staging.scip.example.gov") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("sync_server_url_input")
                )
                OutlinedTextField(
                    value = email,
                    onValueChange = { email = it },
                    label = { Text(stringResource(R.string.sync_label_email)) },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("sync_email_input")
                )
                OutlinedTextField(
                    value = password,
                    onValueChange = { password = it },
                    label = { Text(stringResource(R.string.sync_label_password)) },
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("sync_password_input")
                )
                Button(
                    onClick = {
                        onConnectAndSync(serverUrl.trim(), email.trim(), password)
                        password = ""
                    },
                    enabled = !syncStatus.isSyncing && serverUrl.isNotBlank() && email.isNotBlank() && password.isNotEmpty(),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("sync_connect_button")
                ) {
                    if (syncStatus.isSyncing) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(16.dp),
                            strokeWidth = 2.dp
                        )
                        Spacer(Modifier.width(8.dp))
                    }
                    Text(stringResource(R.string.sync_action_connect))
                }
            }

            Spacer(Modifier.height(16.dp))
        }
    }
}
