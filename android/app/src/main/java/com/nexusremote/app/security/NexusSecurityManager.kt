package com.nexusremote.app.security

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import com.google.zxing.BarcodeFormat
import com.google.zxing.qrcode.QRCodeWriter
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.UUID
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

class NexusSecurityManager(context: Context) {

    private val masterKey = MasterKey.Builder(context)
        .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
        .build()

    private val prefs = EncryptedSharedPreferences.create(
        context,
        "nexus_secure_prefs",
        masterKey,
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
    )

    private val random = SecureRandom()

    fun getOrCreateDeviceId(): String {
        val existing = prefs.getString("device_id", null)
        if (!existing.isNullOrBlank()) return existing
        val created = "nx-${UUID.randomUUID().toString().take(8)}"
        prefs.edit().putString("device_id", created).apply()
        return created
    }

    fun generateOneTimePairingCode(): String {
        val digits = 100000 + random.nextInt(900000)
        return "NX-$digits"
    }

    fun isPasswordEnabled(): Boolean {
        return !prefs.getString("password_hash", null).isNullOrBlank()
    }

    fun setOptionalPassword(rawPassword: String?) {
        if (rawPassword.isNullOrBlank()) {
            prefs.edit().remove("password_hash").apply()
            return
        }
        val hash = hashPasswordPbkdf2(rawPassword)
        prefs.edit().putString("password_hash", hash).apply()
    }

    fun verifyLocalPassword(candidate: String): Boolean {
        val stored = prefs.getString("password_hash", null) ?: return false
        val parts = stored.split("$")
        if (parts.size != 4 || parts[0] != "pbkdf2") return false
        val iterations = parts[1].toIntOrNull() ?: return false
        val salt = hexToBytes(parts[2])
        val expected = hexToBytes(parts[3])
        val spec = PBEKeySpec(candidate.toCharArray(), salt, iterations, expected.size * 8)
        val factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
        val derived = factory.generateSecret(spec).encoded
        return MessageDigest.isEqual(expected, derived)
    }

    private fun hashPasswordPbkdf2(password: String): String {
        val salt = ByteArray(16).also { random.nextBytes(it) }
        val iterations = 120_000
        val spec = PBEKeySpec(password.toCharArray(), salt, iterations, 256)
        val factory = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
        val hash = factory.generateSecret(spec).encoded
        return "pbkdf2$$iterations$${bytesToHex(salt)}$${bytesToHex(hash)}"
    }

    fun buildQrPayloadJson(
        deviceId: String,
        localIp: String,
        port: Int,
        pairingCode: String,
        relayUrl: String?
    ): String {
        val safeRelay = relayUrl?.trim().orEmpty()
        return buildString {
            append("{")
            append("\"v\":1,")
            append("\"deviceId\":\"").append(deviceId).append("\",")
            append("\"host\":\"").append(localIp).append("\",")
            append("\"port\":").append(port).append(",")
            if (safeRelay.isNotEmpty()) {
                append("\"relayUrl\":\"").append(safeRelay).append("\",")
            }
            append("\"pairingCode\":\"").append(pairingCode).append("\",")
            append("\"passwordRequired\":").append(isPasswordEnabled())
            append("}")
        }
    }

    fun generateQrBitmap(content: String, sizePx: Int = 512): Bitmap {
        val matrix = QRCodeWriter().encode(content, BarcodeFormat.QR_CODE, sizePx, sizePx)
        val bitmap = Bitmap.createBitmap(sizePx, sizePx, Bitmap.Config.RGB_565)
        for (x in 0 until sizePx) {
            for (y in 0 until sizePx) {
                bitmap.setPixel(x, y, if (matrix[x, y]) Color.BLACK else Color.WHITE)
            }
        }
        return bitmap
    }

    private fun bytesToHex(bytes: ByteArray): String =
        bytes.joinToString("") { "%02x".format(it) }

    private fun hexToBytes(hex: String): ByteArray {
        val out = ByteArray(hex.length / 2)
        for (i in out.indices) {
            out[i] = hex.substring(i * 2, i * 2 + 2).toInt(16).toByte()
        }
        return out
    }
}
