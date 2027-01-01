package com.lumina.stream.ui

import android.app.UiModeManager
import android.content.Context
import android.content.pm.PackageManager
import android.content.res.Configuration
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.border
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.lumina.stream.ui.theme.LuminaColors

val LocalIsTv = compositionLocalOf { false }

fun isTelevisionDevice(context: Context): Boolean {
    val uiMode = context.getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager
    if (uiMode?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION) return true
    val pm = context.packageManager
    if (pm.hasSystemFeature(PackageManager.FEATURE_LEANBACK)) return true
    if (pm.hasSystemFeature("amazon.hardware.fire_tv")) return true
    return false
}

/**
 * Place BEFORE clickable/focusable modifiers so Compose observes focus on the
 * downstream focus target and draws a crisp D-pad highlight border (+ optional zoom).
 */
fun Modifier.tvFocusRing(
    shape: Shape = RoundedCornerShape(14.dp),
    borderWidth: Dp = 2.5.dp,
    focusedColor: Color = Color.White,
    accentColor: Color = LuminaColors.RubyLight,
    scaleOnFocus: Float = 1.0f
): Modifier = composed {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(
        targetValue = if (focused) scaleOnFocus else 1f,
        label = "tv_focus_scale"
    )
    this
        .graphicsLayer {
            scaleX = scale
            scaleY = scale
        }
        .onFocusChanged { focused = it.isFocused || it.hasFocus }
        .then(
            if (focused) {
                Modifier
                    .border(borderWidth, focusedColor, shape)
                    .border(borderWidth + 1.5.dp, accentColor.copy(alpha = 0.55f), shape)
            } else {
                Modifier
            }
        )
}
