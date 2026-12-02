package com.nexusremote.app.accessibility

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.os.Bundle
import android.util.DisplayMetrics
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Permission-based remote support AccessibilityService.
 * Only operates after the device owner manually enables it in Android Settings
 * and while an authorized, non-revoked remote session is active.
 */
class NexusAccessibilityService : AccessibilityService() {

    companion object {
        @Volatile
        var instance: NexusAccessibilityService? = null
            private set

        val isServiceEnabled = AtomicBoolean(false)
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
        isServiceEnabled.set(true)
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // No passive UI scraping or background logging
    }

    override fun onInterrupt() {
        // Required override
    }

    override fun onDestroy() {
        super.onDestroy()
        isServiceEnabled.set(false)
        if (instance === this) {
            instance = null
        }
    }

    private fun getScreenDimensions(): Pair<Int, Int> {
        val wm = getSystemService(WINDOW_SERVICE) as WindowManager
        val metrics = DisplayMetrics()
        @Suppress("DEPRECATION")
        wm.defaultDisplay.getRealMetrics(metrics)
        return metrics.widthPixels to metrics.heightPixels
    }

    fun performTap(xNorm: Float, yNorm: Float) {
        val (width, height) = getScreenDimensions()
        val x = (xNorm.coerceIn(0f, 1f) * width).coerceIn(1f, (width - 1).toFloat())
        val y = (yNorm.coerceIn(0f, 1f) * height).coerceIn(1f, (height - 1).toFloat())

        val path = Path().apply { moveTo(x, y) }
        val stroke = GestureDescription.StrokeDescription(path, 0L, 45L)
        dispatchGesture(GestureDescription.Builder().addStroke(stroke).build(), null, null)
    }

    fun performSwipe(
        startXNorm: Float,
        startYNorm: Float,
        endXNorm: Float,
        endYNorm: Float,
        durationMs: Long
    ) {
        val (width, height) = getScreenDimensions()
        val sx = (startXNorm.coerceIn(0f, 1f) * width).coerceIn(1f, (width - 1).toFloat())
        val sy = (startYNorm.coerceIn(0f, 1f) * height).coerceIn(1f, (height - 1).toFloat())
        val ex = (endXNorm.coerceIn(0f, 1f) * width).coerceIn(1f, (width - 1).toFloat())
        val ey = (endYNorm.coerceIn(0f, 1f) * height).coerceIn(1f, (height - 1).toFloat())

        val safeDuration = durationMs.coerceIn(60L, 1200L)
        val path = Path().apply {
            moveTo(sx, sy)
            lineTo(ex, ey)
        }
        val stroke = GestureDescription.StrokeDescription(path, 0L, safeDuration)
        dispatchGesture(GestureDescription.Builder().addStroke(stroke).build(), null, null)
    }

    fun performScroll(xNorm: Float, yNorm: Float, deltaY: Int) {
        val dyNorm = if (deltaY > 0) -0.20f else 0.20f
        val endY = (yNorm + dyNorm).coerceIn(0.05f, 0.95f)
        performSwipe(xNorm, yNorm, xNorm, endY, 220L)
    }

    fun inputTextIntoFocusedField(text: String) {
        val root = rootInActiveWindow ?: return
        val focused = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return
        if (focused.isEditable) {
            val existing = focused.text?.toString().orEmpty()
            val args = Bundle().apply {
                putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, existing + text)
            }
            focused.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
        }
    }

    fun navigateHome() {
        performGlobalAction(GLOBAL_ACTION_HOME)
    }

    fun navigateBack() {
        performGlobalAction(GLOBAL_ACTION_BACK)
    }

    fun navigateRecents() {
        performGlobalAction(GLOBAL_ACTION_RECENTS)
    }
}
