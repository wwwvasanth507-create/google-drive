package com.lumina.stream.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val LightColors = lightColorScheme(
    primary = Color(0xFF1A73E8),
    onPrimary = Color.White,
    secondary = Color(0xFF7C3AED),
    onSecondary = Color.White,
    tertiary = Color(0xFFEA4335),
    background = Color(0xFFFFFFFF),
    onBackground = Color(0xFF1F2328),
    surface = Color(0xFFF8F9FB),
    onSurface = Color(0xFF1F2328),
    surfaceVariant = Color(0xFFF1F3F6),
    onSurfaceVariant = Color(0xFF5F6368),
    outline = Color(0xFFE4E7EC)
)

private val DarkColors = darkColorScheme(
    primary = Color(0xFF60A5FA),
    onPrimary = Color(0xFF071326),
    secondary = Color(0xFFA78BFA),
    onSecondary = Color(0xFF140D2E),
    tertiary = Color(0xFFFB7185),
    background = Color(0xFF0B0F19),
    onBackground = Color(0xFFF3F6FF),
    surface = Color(0xFF131A2B),
    onSurface = Color(0xFFF3F6FF),
    surfaceVariant = Color(0xFF1E2740),
    onSurfaceVariant = Color(0xFFB2BDD9),
    outline = Color(0xFF283452)
)

@Composable
fun LuminaTheme(
    darkTheme: Boolean,
    content: @Composable () -> Unit
) {
    MaterialTheme(
        colorScheme = if (darkTheme) DarkColors else LightColors,
        content = content
    )
}
