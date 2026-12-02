package com.nexusremote.app.server

import android.content.Context
import android.net.wifi.WifiManager
import android.os.Build
import com.google.gson.Gson
import com.google.gson.JsonObject
import com.nexusremote.app.accessibility.NexusAccessibilityService
import com.nexusremote.app.security.NexusSecurityManager
import io.ktor.server.application.call
import io.ktor.server.application.install
import io.ktor.server.cio.CIO
import io.ktor.server.engine.ApplicationEngine
import io.ktor.server.engine.embeddedServer
import io.ktor.server.response.respondText
import io.ktor.server.routing.get
import io.ktor.server.routing.routing
import io.ktor.server.websocket.WebSockets
import io.ktor.server.websocket.webSocket
import io.ktor.websocket.Frame
import io.ktor.websocket.WebSocketSession
import io.ktor.websocket.close
import io.ktor.websocket.readText
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.net.Inet4Address
import java.net.NetworkInterface
import java.util.concurrent.ConcurrentHashMap

data class PendingSessionRequest(
    val sessionId: String,
    val controllerLabel: String,
    val connectionMode: String,
    val requestedAt: Long
)

interface NexusServerEvents {
    fun onLog(message: String)
    fun onApprovalRequested(request: PendingSessionRequest)
    fun onScreenShareRequested(sessionId: String)
    fun onScreenShareStopRequested()
    fun onRemoteAnswer(sdpType: String, sdp: String)
    fun onRemoteIceCandidate(sdpMid: String, sdpMLineIndex: Int, candidate: String)
    fun onActiveSessionCountChanged(count: Int)
}

/**
 * Embedded Ktor CIO HTTP + WebSocket Local Server plus optional authenticated
 * outbound WebSocket relay client for internet-reachable control sessions.
 */
class NexusLocalServer(
    private val context: Context,
    private val security: NexusSecurityManager,
    private val events: NexusServerEvents
) {
    private val gson = Gson()
    private val okHttp = OkHttpClient()
    private var engine: ApplicationEngine? = null
    private var relaySocket: WebSocket? = null

    private val localControllers = ConcurrentHashMap<String, WebSocketSession>()
    private val activeRelaySessions = ConcurrentHashMap.newKeySet<String>()
    private var currentPairingCode: String = security.generateOneTimePairingCode()
    private var serverPort: Int = 8443

    fun getPairingCode(): String = currentPairingCode
    fun getPort(): Int = serverPort

    fun getLocalIpAddress(): String {
        val interfaces = NetworkInterface.getNetworkInterfaces()
        while (interfaces.hasMoreElements()) {
            val nif = interfaces.nextElement()
            if (!nif.isUp || nif.isLoopback) continue
            val addrs = nif.inetAddresses
            while (addrs.hasMoreElements()) {
                val addr = addrs.nextElement()
                if (addr is Inet4Address && !addr.isLoopbackAddress) {
                    return addr.hostAddress ?: "127.0.0.1"
                }
            }
        }
        val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        @Suppress("DEPRECATION")
        val ipInt = wifi?.connectionInfo?.ipAddress ?: 0
        if (ipInt != 0) {
            return "%d.%d.%d.%d".format(
                ipInt and 0xff,
                ipInt shr 8 and 0xff,
                ipInt shr 16 and 0xff,
                ipInt shr 24 and 0xff
            )
        }
        return "127.0.0.1"
    }

    fun startLocalServer(port: Int = 8443, relayUrl: String? = null) {
        stopAll()
        serverPort = port
        currentPairingCode = security.generateOneTimePairingCode()

        engine = embeddedServer(CIO, port = port, host = "0.0.0.0") {
            install(WebSockets)
            routing {
                get("/health") {
                    call.respondText(
                        "{\"status\":\"ok\",\"app\":\"NEXUS REMOTE\",\"port\":$port}",
                        io.ktor.http.ContentType.Application.Json
                    )
                }

                webSocket("/ws/signaling") {
                    var sessionId: String? = null
                    var approved = false
                    try {
                        for (frame in incoming) {
                            if (frame !is Frame.Text) continue
                            val msg = gson.fromJson(frame.readText(), JsonObject::class.java)
                            val type = msg.get("type")?.asString.orEmpty()

                            if (type == "controller:pair") {
                                val code = msg.get("pairingCode")?.asString?.trim().orEmpty()
                                val password = msg.get("password")?.asString.orEmpty()
                                val label = msg.get("controllerLabel")?.asString ?: "LAN Controller"

                                if (code != currentPairingCode) {
                                    send(Frame.Text("{\"type\":\"error\",\"message\":\"Invalid pairing code\"}"))
                                    close()
                                    break
                                }
                                if (security.isPasswordEnabled() && !security.verifyLocalPassword(password)) {
                                    send(Frame.Text("{\"type\":\"error\",\"message\":\"Invalid password\"}"))
                                    close()
                                    break
                                }

                                val sid = "lan_${System.currentTimeMillis()}"
                                sessionId = sid
                                localControllers[sid] = this
                                approved = security.isPasswordEnabled()

                                if (approved) {
                                    send(Frame.Text("{\"type\":\"session:state\",\"sessionId\":\"$sid\",\"status\":\"active\"}"))
                                    events.onLog("Approved LAN controller: $label")
                                    events.onActiveSessionCountChanged(localControllers.size + activeRelaySessions.size)
                                } else {
                                    send(Frame.Text("{\"type\":\"session:state\",\"sessionId\":\"$sid\",\"status\":\"pending_approval\"}"))
                                    events.onApprovalRequested(PendingSessionRequest(sid, label, "lan", System.currentTimeMillis()))
                                }
                            } else if (approved && sessionId != null) {
                                handleAuthorizedControlMessage(type, msg, sessionId!!)
                            }
                        }
                    } finally {
                        sessionId?.let { localControllers.remove(it) }
                        events.onActiveSessionCountChanged(localControllers.size + activeRelaySessions.size)
                    }
                }
            }
        }.start(wait = false)

        events.onLog("Local server started at ${getLocalIpAddress()}:$serverPort")

        if (!relayUrl.isNullOrBlank()) {
            connectToRelay(relayUrl.trim())
        }
    }

    private fun connectToRelay(relayUrl: String) {
        val request = Request.Builder().url(relayUrl).build()
        relaySocket = okHttp.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                val payload = JsonObject().apply {
                    addProperty("type", "device:register")
                    addProperty("deviceId", security.getOrCreateDeviceId())
                    addProperty("name", Build.MODEL)
                    addProperty("model", "${Build.MANUFACTURER} ${Build.MODEL}")
                    addProperty("androidVersion", Build.VERSION.RELEASE)
                    addProperty("localIp", getLocalIpAddress())
                    addProperty("localPort", serverPort)
                    addProperty("pairingCode", currentPairingCode)
                    addProperty("passwordRequired", security.isPasswordEnabled())
                    add("permissions", JsonObject().apply {
                        addProperty("mediaProjection", false)
                        addProperty("accessibility", NexusAccessibilityService.isServiceEnabled.get())
                        addProperty("location", false)
                    })
                }
                webSocket.send(gson.toJson(payload))
                events.onLog("Connected to authenticated relay: $relayUrl")
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                val msg = gson.fromJson(text, JsonObject::class.java)
                val type = msg.get("type")?.asString.orEmpty()
                val sid = msg.get("sessionId")?.asString.orEmpty()

                when (type) {
                    "session:approval_required" -> {
                        val label = msg.get("controllerLabel")?.asString ?: "Web Controller"
                        val mode = msg.get("connectionMode")?.asString ?: "relay"
                        events.onApprovalRequested(PendingSessionRequest(sid, label, mode, System.currentTimeMillis()))
                    }
                    "session:state" -> {
                        val st = msg.get("status")?.asString.orEmpty()
                        if (st == "active") activeRelaySessions.add(sid) else activeRelaySessions.remove(sid)
                        events.onActiveSessionCountChanged(localControllers.size + activeRelaySessions.size)
                    }
                    else -> handleAuthorizedControlMessage(type, msg, sid)
                }
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                events.onLog("Relay connection error: ${t.message}")
            }
        })
    }

    private fun handleAuthorizedControlMessage(type: String, msg: JsonObject, sessionId: String) {
        when (type) {
            "screen:request_start" -> events.onScreenShareRequested(sessionId)
            "screen:request_stop" -> events.onScreenShareStopRequested()
            "webrtc:answer" -> {
                val sdpObj = msg.getAsJsonObject("sdp")
                val sdpType = sdpObj?.get("type")?.asString ?: return
                val sdpDesc = sdpObj.get("sdp")?.asString ?: return
                events.onRemoteAnswer(sdpType, sdpDesc)
            }
            "webrtc:ice-candidate" -> {
                val candObj = msg.getAsJsonObject("candidate") ?: return
                val mid = candObj.get("sdpMid")?.asString ?: ""
                val idx = candObj.get("sdpMLineIndex")?.asInt ?: 0
                val cand = candObj.get("candidate")?.asString ?: return
                events.onRemoteIceCandidate(mid, idx, cand)
            }
            "control:action" -> {
                val accessibility = NexusAccessibilityService.instance ?: return
                val action = msg.getAsJsonObject("action") ?: return
                when (action.get("kind")?.asString) {
                    "tap" -> accessibility.performTap(
                        action.get("xNorm")?.asFloat ?: 0.5f,
                        action.get("yNorm")?.asFloat ?: 0.5f
                    )
                    "swipe" -> accessibility.performSwipe(
                        action.get("startXNorm")?.asFloat ?: 0.5f,
                        action.get("startYNorm")?.asFloat ?: 0.5f,
                        action.get("endXNorm")?.asFloat ?: 0.5f,
                        action.get("endYNorm")?.asFloat ?: 0.5f,
                        action.get("durationMs")?.asLong ?: 240L
                    )
                    "scroll" -> accessibility.performScroll(
                        action.get("xNorm")?.asFloat ?: 0.5f,
                        action.get("yNorm")?.asFloat ?: 0.5f,
                        action.get("deltaY")?.asInt ?: 100
                    )
                    "text" -> accessibility.inputTextIntoFocusedField(action.get("text")?.asString.orEmpty())
                    "nav_home" -> accessibility.navigateHome()
                    "nav_back" -> accessibility.navigateBack()
                    "nav_recents" -> accessibility.navigateRecents()
                }
            }
        }
    }

    fun approvePendingSession(sessionId: String, approve: Boolean) {
        val msg = JsonObject().apply {
            addProperty("type", if (approve) "session:approve" else "session:reject")
            addProperty("sessionId", sessionId)
        }
        relaySocket?.send(gson.toJson(msg))

        localControllers[sessionId]?.let { session ->
            CoroutineScope(Dispatchers.IO).launch {
                val status = if (approve) "active" else "revoked"
                session.send(Frame.Text("{\"type\":\"session:state\",\"sessionId\":\"$sessionId\",\"status\":\"$status\"}"))
                if (!approve) {
                    session.close()
                    localControllers.remove(sessionId)
                }
            }
        }
        events.onLog(if (approve) "Approved session $sessionId" else "Rejected session $sessionId")
    }

    fun sendSignalingJson(payload: JsonObject) {
        val serialized = gson.toJson(payload)
        relaySocket?.send(serialized)
        CoroutineScope(Dispatchers.IO).launch {
            localControllers.values.forEach { ws ->
                runCatching { ws.send(Frame.Text(serialized)) }
            }
        }
    }

    fun emergencyStopAll() {
        relaySocket?.send("{\"type\":\"session:emergency_stop\"}")
        CoroutineScope(Dispatchers.IO).launch {
            localControllers.values.forEach { ws ->
                runCatching { ws.close() }
            }
            localControllers.clear()
        }
        activeRelaySessions.clear()
        events.onActiveSessionCountChanged(0)
        events.onLog("Emergency stop executed: all sessions terminated")
    }

    fun stopAll() {
        emergencyStopAll()
        relaySocket?.close(1000, "Local server stopped")
        relaySocket = null
        engine?.stop(300, 800)
        engine = null
    }
}
