package com.nexusremote.app.service

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.LocationManager
import android.os.BatteryManager
import android.os.Binder
import android.os.Build
import android.os.IBinder
import android.util.DisplayMetrics
import android.view.WindowManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.google.gson.JsonObject
import com.nexusremote.app.accessibility.NexusAccessibilityService
import com.nexusremote.app.security.NexusSecurityManager
import com.nexusremote.app.server.NexusLocalServer
import com.nexusremote.app.server.NexusServerEvents
import com.nexusremote.app.server.PendingSessionRequest
import com.nexusremote.app.ui.MainActivity
import com.nexusremote.app.webrtc.NexusScreenStreamer
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

data class NexusServiceUiState(
    val serverRunning: Boolean = false,
    val localIp: String = "0.0.0.0",
    val port: Int = 8443,
    val pairingCode: String = "",
    val relayUrl: String = "",
    val passwordEnabled: Boolean = false,
    val screenSharingActive: Boolean = false,
    val locationSharingEnabled: Boolean = false,
    val activeSessionCount: Int = 0,
    val pendingRequest: PendingSessionRequest? = null,
    val activityLog: List<String> = emptyList()
)

class NexusForegroundService : Service(), NexusServerEvents {

    companion object {
        const val CHANNEL_ID = "nexus_remote_service_channel"
        const val NOTIFICATION_ID = 4201
        const val ACTION_EMERGENCY_STOP = "com.nexusremote.app.ACTION_EMERGENCY_STOP"
    }

    inner class LocalBinder : Binder() {
        fun getService(): NexusForegroundService = this@NexusForegroundService
    }

    private val binder = LocalBinder()
    private lateinit var security: NexusSecurityManager
    private lateinit var localServer: NexusLocalServer
    private var screenStreamer: NexusScreenStreamer? = null
    private var telemetryJob: Job? = null
    private var startedAtMs: Long = 0L
    private var currentScreenSessionId: String = ""

    private val _uiState = MutableStateFlow(NexusServiceUiState())
    val uiState: StateFlow<NexusServiceUiState> = _uiState

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        security = NexusSecurityManager(this)
        localServer = NexusLocalServer(this, security, this)
        _uiState.value = _uiState.value.copy(
            passwordEnabled = security.isPasswordEnabled(),
            localIp = localServer.getLocalIpAddress()
        )
    }

    override fun onBind(intent: Intent?): IBinder = binder

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_EMERGENCY_STOP) {
            emergencyStop()
            return START_NOT_STICKY
        }
        return START_STICKY
    }

    fun startServer(port: Int, relayUrl: String?) {
        startedAtMs = System.currentTimeMillis()
        val notification = buildNotification("NEXUS REMOTE Local Server active on port $port")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        localServer.startLocalServer(port, relayUrl)
        _uiState.value = _uiState.value.copy(
            serverRunning = true,
            localIp = localServer.getLocalIpAddress(),
            port = localServer.getPort(),
            pairingCode = localServer.getPairingCode(),
            relayUrl = relayUrl.orEmpty(),
            passwordEnabled = security.isPasswordEnabled()
        )

        telemetryJob?.cancel()
        telemetryJob = CoroutineScope(Dispatchers.IO).launch {
            while (isActive) {
                publishTelemetry()
                delay(5000)
            }
        }
    }

    fun stopServer() {
        telemetryJob?.cancel()
        stopScreenSharing()
        localServer.stopAll()
        _uiState.value = _uiState.value.copy(
            serverRunning = false,
            screenSharingActive = false,
            activeSessionCount = 0,
            pendingRequest = null
        )
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    fun emergencyStop() {
        onLog("EMERGENCY STOP triggered by device owner")
        stopScreenSharing()
        localServer.emergencyStopAll()
        _uiState.value = _uiState.value.copy(
            locationSharingEnabled = false,
            screenSharingActive = false,
            pendingRequest = null,
            activeSessionCount = 0
        )
        updateNotification("NEXUS REMOTE: All remote sessions terminated")
    }

    fun setOptionalPassword(password: String?) {
        security.setOptionalPassword(password)
        _uiState.value = _uiState.value.copy(passwordEnabled = security.isPasswordEnabled())
        onLog(if (password.isNullOrBlank()) "Session password removed (approval required)" else "Session password updated")
    }

    fun setLocationSharing(enabled: Boolean) {
        val hasPerm = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        val finalState = enabled && hasPerm
        _uiState.value = _uiState.value.copy(locationSharingEnabled = finalState)
        publishLocation(finalState)
        onLog(if (finalState) "Location sharing enabled by device owner" else "Location sharing disabled")
    }

    fun startScreenSharing(mediaProjectionData: Intent) {
        val metrics = DisplayMetrics()
        val wm = getSystemService(WINDOW_SERVICE) as WindowManager
        @Suppress("DEPRECATION")
        wm.defaultDisplay.getRealMetrics(metrics)

        screenStreamer?.release()
        screenStreamer = NexusScreenStreamer(
            context = applicationContext,
            onOfferCreated = { sdp ->
                val msg = JsonObject().apply {
                    addProperty("type", "webrtc:offer")
                    addProperty("sessionId", currentScreenSessionId)
                    add("sdp", JsonObject().apply {
                        addProperty("type", sdp.type.canonicalForm())
                        addProperty("sdp", sdp.description)
                    })
                }
                localServer.sendSignalingJson(msg)
                localServer.sendSignalingJson(JsonObject().apply {
                    addProperty("type", "device:screen-state")
                    addProperty("screenState", "sharing")
                })
            },
            onIceCandidateGenerated = { cand ->
                val msg = JsonObject().apply {
                    addProperty("type", "webrtc:ice-candidate")
                    addProperty("sessionId", currentScreenSessionId)
                    add("candidate", JsonObject().apply {
                        addProperty("sdpMid", cand.sdpMid)
                        addProperty("sdpMLineIndex", cand.sdpMLineIndex)
                        addProperty("candidate", cand.sdp)
                    })
                }
                localServer.sendSignalingJson(msg)
            },
            onProjectionStopped = {
                _uiState.value = _uiState.value.copy(screenSharingActive = false)
                localServer.sendSignalingJson(JsonObject().apply {
                    addProperty("type", "device:screen-state")
                    addProperty("screenState", "stopped")
                })
            }
        )

        val captureW = (metrics.widthPixels / 2).coerceAtLeast(540)
        val captureH = (metrics.heightPixels / 2).coerceAtLeast(960)
        screenStreamer?.startScreenShare(mediaProjectionData, captureW, captureH, 30)
        _uiState.value = _uiState.value.copy(screenSharingActive = true)
        updateNotification("NEXUS REMOTE: Screen sharing active")
        onLog("MediaProjection screen sharing started")
    }

    fun stopScreenSharing() {
        screenStreamer?.release()
        screenStreamer = null
        _uiState.value = _uiState.value.copy(screenSharingActive = false)
        localServer.sendSignalingJson(JsonObject().apply {
            addProperty("type", "device:screen-state")
            addProperty("screenState", "stopped")
        })
        if (_uiState.value.serverRunning) {
            updateNotification("NEXUS REMOTE Local Server active on port ${_uiState.value.port}")
        }
    }

    fun respondToPendingApproval(approve: Boolean) {
        val pending = _uiState.value.pendingRequest ?: return
        localServer.approvePendingSession(pending.sessionId, approve)
        _uiState.value = _uiState.value.copy(pendingRequest = null)
    }

    fun getQrPayload(): String = security.buildQrPayloadJson(
        deviceId = security.getOrCreateDeviceId(),
        localIp = localServer.getLocalIpAddress(),
        port = localServer.getPort(),
        pairingCode = localServer.getPairingCode(),
        relayUrl = _uiState.value.relayUrl.ifBlank { null }
    )

    fun generateQrBitmap() = security.generateQrBitmap(getQrPayload())

    private fun publishTelemetry() {
        if (!_uiState.value.serverRunning) return
        val bm = getSystemService(BATTERY_SERVICE) as BatteryManager
        val batteryPct = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
        val isCharging = bm.isCharging

        val metrics = DisplayMetrics()
        val wm = getSystemService(WINDOW_SERVICE) as WindowManager
        @Suppress("DEPRECATION")
        wm.defaultDisplay.getRealMetrics(metrics)

        val uptimeSec = ((System.currentTimeMillis() - startedAtMs) / 1000L).coerceAtLeast(0L)

        val payload = JsonObject().apply {
            addProperty("type", "device:telemetry")
            add("telemetry", JsonObject().apply {
                addProperty("batteryLevel", batteryPct)
                addProperty("isCharging", isCharging)
                addProperty("screenWidth", metrics.widthPixels)
                addProperty("screenHeight", metrics.heightPixels)
                addProperty("networkType", "Wi-Fi / Active")
                addProperty("uptimeSeconds", uptimeSec)
            })
            add("permissions", JsonObject().apply {
                addProperty("mediaProjection", _uiState.value.screenSharingActive)
                addProperty("accessibility", NexusAccessibilityService.isServiceEnabled.get())
                addProperty(
                    "location",
                    ContextCompat.checkSelfPermission(
                        this@NexusForegroundService,
                        Manifest.permission.ACCESS_FINE_LOCATION
                    ) == PackageManager.PERMISSION_GRANTED
                )
            })
        }
        localServer.sendSignalingJson(payload)
    }

    private fun publishLocation(enabled: Boolean) {
        val payload = JsonObject().apply {
            addProperty("type", "device:location")
            addProperty("locationSharingEnabled", enabled)
        }
        if (enabled && ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.ACCESS_FINE_LOCATION
            ) == PackageManager.PERMISSION_GRANTED
        ) {
            val lm = getSystemService(LOCATION_SERVICE) as LocationManager
            val loc = lm.getLastKnownLocation(LocationManager.GPS_PROVIDER)
                ?: lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER)
            if (loc != null) {
                payload.addProperty("latitude", loc.latitude)
                payload.addProperty("longitude", loc.longitude)
                payload.addProperty("accuracyMeters", loc.accuracy)
                payload.addProperty("provider", loc.provider)
            }
        }
        localServer.sendSignalingJson(payload)
    }

    override fun onLog(message: String) {
        val existing = _uiState.value.activityLog
        _uiState.value = _uiState.value.copy(activityLog = (listOf(message) + existing).take(40))
    }

    override fun onApprovalRequested(request: PendingSessionRequest) {
        _uiState.value = _uiState.value.copy(pendingRequest = request)
        updateNotification("Remote access approval requested by ${request.controllerLabel}")
    }

    override fun onScreenShareRequested(sessionId: String) {
        currentScreenSessionId = sessionId
        localServer.sendSignalingJson(JsonObject().apply {
            addProperty("type", "device:screen-state")
            addProperty("screenState", "requesting_consent")
        })
        onLog("Screen share requested by controller; tap Start Screen Share to grant MediaProjection consent")
    }

    override fun onScreenShareStopRequested() {
        stopScreenSharing()
    }

    override fun onRemoteAnswer(sdpType: String, sdp: String) {
        screenStreamer?.applyRemoteAnswer(sdpType, sdp)
    }

    override fun onRemoteIceCandidate(sdpMid: String, sdpMLineIndex: Int, candidate: String) {
        screenStreamer?.addRemoteIceCandidate(sdpMid, sdpMLineIndex, candidate)
    }

    override fun onActiveSessionCountChanged(count: Int) {
        _uiState.value = _uiState.value.copy(activeSessionCount = count)
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "NEXUS REMOTE Session Status",
                NotificationManager.IMPORTANCE_LOW
            )
            val nm = getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(text: String): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE
        )
        val stopIntent = PendingIntent.getService(
            this,
            1,
            Intent(this, NexusForegroundService::class.java).setAction(ACTION_EMERGENCY_STOP),
            PendingIntent.FLAG_IMMUTABLE
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("NEXUS REMOTE")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
            .setOngoing(true)
            .setContentIntent(openIntent)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Emergency Stop", stopIntent)
            .build()
    }

    private fun updateNotification(text: String) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIFICATION_ID, buildNotification(text))
    }

    override fun onDestroy() {
        telemetryJob?.cancel()
        screenStreamer?.release()
        localServer.stopAll()
        super.onDestroy()
    }
}
