package com.lumina.stream.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.lumina.stream.R

object LuminaColors {
    val BgPage = Color(0xFF0A0A0D)
    val BgElevated = Color(0xFF121216)
    val BgSurface = Color(0xFF18181F)
    val BgSurfaceHover = Color(0xFF22222C)
    val BgGlass = Color(0xE00C0C10)
    val Border = Color(0x1AFFFFFF)
    val BorderStrong = Color(0x33FFFFFF)

    val Ink = Color(0xFFFAFAFA)
    val InkSoft = Color(0xFFD4D4D8)
    val InkMuted = Color(0xFF8E8E99)

    val Ruby = Color(0xFFE50914)
    val RubyLight = Color(0xFFF43F5E)
    val RubySoft = Color(0xFFFDA4AF)
    val Emerald = Color(0xFF10B981)
    val AmberWarn = Color(0xFFFB7185)

    val CtaBg = Color(0xFFFFFFFF)
    val CtaInk = Color(0xFF0A0A0D)
}

val OutfitFamily = FontFamily(
    Font(R.font.outfit_semibold, FontWeight.SemiBold),
    Font(R.font.outfit_bold, FontWeight.Bold),
    Font(R.font.outfit_extrabold, FontWeight.ExtraBold)
)

val JakartaFamily = FontFamily(
    Font(R.font.jakarta_regular, FontWeight.Normal),
    Font(R.font.jakarta_medium, FontWeight.Medium),
    Font(R.font.jakarta_semibold, FontWeight.SemiBold),
    Font(R.font.jakarta_bold, FontWeight.Bold)
)

private val LuminaDarkColorScheme = darkColorScheme(
    primary = LuminaColors.Ruby,
    onPrimary = Color.White,
    secondary = LuminaColors.RubyLight,
    onSecondary = Color.White,
    tertiary = LuminaColors.Emerald,
    background = LuminaColors.BgPage,
    onBackground = LuminaColors.Ink,
    surface = LuminaColors.BgSurface,
    onSurface = LuminaColors.Ink,
    surfaceVariant = LuminaColors.BgElevated,
    onSurfaceVariant = LuminaColors.InkSoft,
    outline = LuminaColors.BorderStrong,
    outlineVariant = LuminaColors.Border
)

private val LuminaTypography = Typography(
    displaySmall = TextStyle(
        fontFamily = OutfitFamily,
        fontWeight = FontWeight.ExtraBold,
        fontSize = 28.sp,
        lineHeight = 32.sp,
        letterSpacing = (-0.5).sp,
        color = LuminaColors.Ink
    ),
    headlineSmall = TextStyle(
        fontFamily = OutfitFamily,
        fontWeight = FontWeight.ExtraBold,
        fontSize = 22.sp,
        lineHeight = 26.sp,
        letterSpacing = (-0.3).sp,
        color = LuminaColors.Ink
    ),
    titleLarge = TextStyle(
        fontFamily = OutfitFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 18.sp,
        lineHeight = 22.sp,
        color = LuminaColors.Ink
    ),
    titleMedium = TextStyle(
        fontFamily = JakartaFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 15.sp,
        lineHeight = 20.sp,
        color = LuminaColors.Ink
    ),
    bodyMedium = TextStyle(
        fontFamily = JakartaFamily,
        fontWeight = FontWeight.Normal,
        fontSize = 14.sp,
        lineHeight = 20.sp,
        color = LuminaColors.InkSoft
    ),
    bodySmall = TextStyle(
        fontFamily = JakartaFamily,
        fontWeight = FontWeight.Medium,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        color = LuminaColors.InkMuted
    ),
    labelMedium = TextStyle(
        fontFamily = JakartaFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 12.sp,
        lineHeight = 14.sp,
        color = LuminaColors.Ink
    ),
    labelSmall = TextStyle(
        fontFamily = JakartaFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 10.sp,
        lineHeight = 12.sp,
        letterSpacing = 0.4.sp,
        color = LuminaColors.InkSoft
    )
)

@Composable
fun LuminaTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = LuminaDarkColorScheme,
        typography = LuminaTypography,
        content = content
    )
}
