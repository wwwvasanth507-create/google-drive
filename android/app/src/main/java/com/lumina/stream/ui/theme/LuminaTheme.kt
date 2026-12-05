package com.lumina.stream.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color

object LuminaGradients {
    val Prism = Brush.linearGradient(
        colors = listOf(Color(0xFF2563EB), Color(0xFF7C3AED), Color(0xFFF43F5E))
    )
    val Sunset = Brush.linearGradient(
        colors = listOf(Color(0xFFF43F5E), Color(0xFFF97316), Color(0xFFF59E0B))
    )
    val Ocean = Brush.linearGradient(
        colors = listOf(Color(0xFF06B6D4), Color(0xFF2563EB), Color(0xFF6366F1))
    )
    val Emerald = Brush.linearGradient(
        colors = listOf(Color(0xFF10B981), Color(0xFF06B6D4))
    )
    val VioletGlow = Brush.linearGradient(
        colors = listOf(Color(0xFF8B5CF6), Color(0xFFEC4899))
    )
}

private val LightColors = lightColorScheme(
    primary = Color(0xFF2563EB),
    onPrimary = Color.White,
    secondary = Color(0xFF7C3AED),
    onSecondary = Color.White,
    tertiary = Color(0xFFF43F5E),
    onTertiary = Color.White,
    background = Color(0xFFF9FAFF),
    onBackground = Color(0xFF111827),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF111827),
    surfaceVariant = Color(0xFFEEF2FF),
    onSurfaceVariant = Color(0xFF4B5563),
    outline = Color(0xFFE0E7FF)
)

private val DarkColors = darkColorScheme(
    primary = Color(0xFF60A5FA),
    onPrimary = Color(0xFF061224),
    secondary = Color(0xFFA78BFA),
    onSecondary = Color(0xFF160B33),
    tertiary = Color(0xFFFB7185),
    onTertiary = Color(0xFF2B0712),
    background = Color(0xFF080B16),
    onBackground = Color(0xFFF8FAFC),
    surface = Color(0xFF11172A),
    onSurface = Color(0xFFF8FAFC),
    surfaceVariant = Color(0xFF1B2440),
    onSurfaceVariant = Color(0xFFBAC4DF),
    outline = Color(0xFF27345A)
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
