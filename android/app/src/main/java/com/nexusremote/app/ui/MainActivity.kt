package com.nexusremote.app.ui

import android.Manifest
import android.app.Activity
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.nexusremote.app.accessibility.NexusAccessibilityService
import com.nexusremote.app.service.NexusForegroundService
import com.nexusremote.app.service.NexusServiceUiState

class MainActivity : ComponentActivity() {

    private var boundService by mutableStateOf<NexusForegroundService?>(null)

    private val connection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, service: IBinder?) {
            val binder = service as? NexusForegroundService.LocalBinder
            boundService = binder?.getService()
        }

        override fun onServiceDisconnected(name: ComponentName?) {
            boundService = null
        }
    }

    private val mediaProjectionLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK && result.data != null) {
            boundService?.startScreenSharing(result.data!!)
        }
    }

    private val locationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        boundService?.setLocationSharing(granted)
    }

    private val notificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { _ -> }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }

        val intent = Intent(this, NexusForegroundService::class.java)
        bindService(intent, connection, Context.BIND_AUTO_CREATE)

        setContent {
            MaterialTheme(
                colorScheme = darkColorScheme(
                    primary = Color(0xFF6366F1),
                    secondary = Color(0xFF3B82F6),
                    background = Color(0xFF090D16),
                    surface = Color(0xFF0F172A)
                )
            ) {
                val service = boundService
                val uiState by (service?.uiState ?: remember {
                    kotlinx.coroutines.flow.MutableStateFlow(NexusServiceUiState())
                }).collectAsState()

                NexusAndroidScreen(
                    uiState = uiState,
                    qrBitmap = remember(uiState.serverRunning, uiState.pairingCode) {
                        if (uiState.serverRunning) service?.generateQrBitmap() else null
                    },
                    onStartServer = { port, relay ->
                        val svcIntent = Intent(this, NexusForegroundService::class.java)
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                            startForegroundService(svcIntent)
                        } else {
                            startService(svcIntent)
                        }
                        service?.startServer(port, relay)
                    },
                    onStopServer = { service?.stopServer() },
                    onEmergencyStop = { service?.emergencyStop() },
                    onApproveSession = { approve -> service?.respondToPendingApproval(approve) },
                    onSetPassword = { pw -> service?.setOptionalPassword(pw) },
                    onStartScreenShare = {
                        val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
                        mediaProjectionLauncher.launch(mpm.createScreenCaptureIntent())
                    },
                    onStopScreenShare = { service?.stopScreenSharing() },
                    onOpenAccessibilitySettings = {
                        startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
                    },
                    onToggleLocation = { enable ->
                        if (enable) {
                            locationPermissionLauncher.launch(Manifest.permission.ACCESS_FINE_LOCATION)
                        } else {
                            service?.setLocationSharing(false)
                        }
                    }
                )
            }
        }
    }

    override fun onDestroy() {
        unbindService(connection)
        super.onDestroy()
    }
}

@Composable
fun NexusAndroidScreen(
    uiState: NexusServiceUiState,
    qrBitmap: android.graphics.Bitmap?,
    onStartServer: (Int, String?) -> Unit,
    onStopServer: () -> Unit,
    onEmergencyStop: () -> Unit,
    onApproveSession: (Boolean) -> Unit,
    onSetPassword: (String?) -> Unit,
    onStartScreenShare: () -> Unit,
    onStopScreenShare: () -> Unit,
    onOpenAccessibilitySettings: () -> Unit,
    onToggleLocation: (Boolean) -> Unit
) {
    var portText by remember { mutableStateOf("8443") }
    var relayUrlText by remember { mutableStateOf("") }
    var passwordText by remember { mutableStateOf("") }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        Text("NEXUS REMOTE", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        Text(
            "Local Server, MediaProjection WebRTC & Permission-Based Control",
            style = MaterialTheme.typography.bodySmall,
            color = Color(0xFF94A3B8)
        )

        // Emergency Stop Banner
        Button(
            onClick = onEmergencyStop,
            colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFDC2626)),
            modifier = Modifier.fillMaxWidth()
        ) {
            Text("EMERGENCY STOP — DISCONNECT ALL SESSIONS")
        }

        // Pending Approval Prompt
        uiState.pendingRequest?.let { req ->
            Card(modifier = Modifier.fillMaxWidth()) {
                Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Remote Access Request", fontWeight = FontWeight.Bold)
                    Text("${req.controllerLabel} wants to connect via ${req.connectionMode.uppercase()}")
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Button(onClick = { onApproveSession(true) }) { Text("Approve") }
                        OutlinedButton(onClick = { onApproveSession(false) }) { Text("Deny") }
                    }
                }
            }
        }

        // Local Server Control Card
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Local Server", fontWeight = FontWeight.SemiBold)
                Text(
                    "Address: ${uiState.localIp}:${uiState.port}",
                    fontFamily = FontFamily.Monospace
                )
                if (uiState.serverRunning) {
                    Text(
                        "Pairing Code: ${uiState.pairingCode}",
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.Bold,
                        color = Color(0xFF818CF8)
                    )
                    Text("Active Sessions: ${uiState.activeSessionCount}")
                }

                OutlinedTextField(
                    value = portText,
                    onValueChange = { portText = it },
                    label = { Text("Server Port") },
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = relayUrlText,
                    onValueChange = { relayUrlText = it },
                    label = { Text("Optional Relay WebSocket URL (wss://.../ws/signaling)") },
                    modifier = Modifier.fillMaxWidth()
                )

                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Button(
                        onClick = { onStartServer(portText.toIntOrNull() ?: 8443, relayUrlText.ifBlank { null }) },
                        enabled = !uiState.serverRunning
                    ) { Text("Start Local Server") }
                    OutlinedButton(
                        onClick = onStopServer,
                        enabled = uiState.serverRunning
                    ) { Text("Stop Server") }
                }

                if (qrBitmap != null) {
                    Spacer(modifier = Modifier.height(4.dp))
                    Image(
                        bitmap = qrBitmap.asImageBitmap(),
                        contentDescription = "Pairing QR Code",
                        modifier = Modifier
                            .size(180.dp)
                            .align(Alignment.CenterHorizontally)
                    )
                }
            }
        }

        // Optional Password Protection
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    if (uiState.passwordEnabled) "Password Protection: Enabled (PBKDF2)" else "Password Protection: Optional (Approval Required)",
                    fontWeight = FontWeight.SemiBold
                )
                OutlinedTextField(
                    value = passwordText,
                    onValueChange = { passwordText = it },
                    label = { Text("Set or Change Password") },
                    visualTransformation = PasswordVisualTransformation(),
                    modifier = Modifier.fillMaxWidth()
                )
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Button(onClick = {
                        onSetPassword(passwordText.ifBlank { null })
                        passwordText = ""
                    }) { Text("Save Password") }
                    OutlinedButton(onClick = { onSetPassword(null) }) { Text("Clear Password") }
                }
            }
        }

        // Permissions & Screen Share
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Permissions & Screen Sharing", fontWeight = FontWeight.SemiBold)
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Button(
                        onClick = onStartScreenShare,
                        enabled = uiState.serverRunning && !uiState.screenSharingActive
                    ) { Text("Start Screen Share") }
                    OutlinedButton(
                        onClick = onStopScreenShare,
                        enabled = uiState.screenSharingActive
                    ) { Text("Stop Sharing") }
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        if (NexusAccessibilityService.isServiceEnabled.get())
                            "Accessibility Control: Enabled"
                        else
                            "Accessibility Control: Disabled"
                    )
                    OutlinedButton(onClick = onOpenAccessibilitySettings) {
                        Text("Settings")
                    }
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text("Share Device Location")
                    Switch(
                        checked = uiState.locationSharingEnabled,
                        onCheckedChange = onToggleLocation
                    )
                }
            }
        }

        // Activity Log
        Card(modifier = Modifier.fillMaxWidth()) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("Connection Activity Log", fontWeight = FontWeight.SemiBold)
                if (uiState.activityLog.isEmpty()) {
                    Text("No events recorded yet.", color = Color(0xFF94A3B8))
                } else {
                    uiState.activityLog.take(10).forEach { entry ->
                        Text(entry, style = MaterialTheme.typography.bodySmall, fontFamily = FontFamily.Monospace)
                    }
                }
            }
        }
    }
}
