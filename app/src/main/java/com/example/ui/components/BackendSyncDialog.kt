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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.example.BuildConfig
import com.example.R
import com.example.data.ScipSyncClient
import com.example.ui.SyncStatusState
import com.example.validation.ScipValidators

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
    var urlError by remember { mutableStateOf<String?>(null) }
    var emailError by remember { mutableStateOf<String?>(null) }
    var passwordError by remember { mutableStateOf<String?>(null) }
    var urlFocusedOnce by remember { mutableStateOf(false) }
    var emailFocusedOnce by remember { mutableStateOf(false) }
    var passFocusedOnce by remember { mutableStateOf(false) }

    fun validateUrlField(v: String): String? =
        runCatching { ScipSyncClient.validateBaseUrl(v) }.exceptionOrNull()?.message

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
                    modifier = Modifier.heightIn(min = 48.dp).testTag("sync_close_button")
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
                            .heightIn(min = 48.dp)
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
                            .heightIn(min = 48.dp)
                            .testTag("sync_disconnect_button")
                    ) {
                        Text(stringResource(R.string.sync_action_disconnect))
                    }
                }
            } else {
                OutlinedTextField(
                    value = serverUrl,
                    onValueChange = {
                        serverUrl = it
                        if (urlError != null) urlError = validateUrlField(it)
                    },
                    label = { Text(stringResource(R.string.sync_label_server_url)) },
                    placeholder = { Text("https://staging.scip.example.gov") },
                    isError = urlError != null,
                    supportingText = urlError?.let { msg -> { Text(msg) } },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                    modifier = Modifier
                        .fillMaxWidth()
                        .onFocusChanged { fs ->
                            if (fs.isFocused) {
                                urlFocusedOnce = true
                            } else if (urlFocusedOnce) {
                                urlError = validateUrlField(serverUrl)
                            }
                        }
                        .testTag("sync_server_url_input")
                )
                OutlinedTextField(
                    value = email,
                    onValueChange = {
                        email = it
                        if (emailError != null) emailError = ScipValidators.validateEmail(it)
                    },
                    label = { Text(stringResource(R.string.sync_label_email)) },
                    isError = emailError != null,
                    supportingText = emailError?.let { msg -> { Text(msg) } },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                    modifier = Modifier
                        .fillMaxWidth()
                        .onFocusChanged { fs ->
                            if (fs.isFocused) {
                                emailFocusedOnce = true
                            } else if (emailFocusedOnce) {
                                emailError = ScipValidators.validateEmail(email)
                            }
                        }
                        .testTag("sync_email_input")
                )
                OutlinedTextField(
                    value = password,
                    onValueChange = {
                        password = it
                        if (passwordError != null) passwordError = ScipValidators.validatePassword(it)
                    },
                    label = { Text(stringResource(R.string.sync_label_password)) },
                    isError = passwordError != null,
                    supportingText = passwordError?.let { msg -> { Text(msg) } },
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                    modifier = Modifier
                        .fillMaxWidth()
                        .onFocusChanged { fs ->
                            if (fs.isFocused) {
                                passFocusedOnce = true
                            } else if (passFocusedOnce) {
                                passwordError = ScipValidators.validatePassword(password)
                            }
                        }
                        .testTag("sync_password_input")
                )
                Button(
                    onClick = {
                        val uErr = validateUrlField(serverUrl)
                        val eErr = ScipValidators.validateEmail(email)
                        val pErr = ScipValidators.validatePassword(password)
                        urlError = uErr
                        emailError = eErr
                        passwordError = pErr
                        if (uErr == null && eErr == null && pErr == null) {
                            onConnectAndSync(serverUrl.trim(), email.trim(), password)
                            password = ""
                        }
                    },
                    enabled = !syncStatus.isSyncing,
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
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
