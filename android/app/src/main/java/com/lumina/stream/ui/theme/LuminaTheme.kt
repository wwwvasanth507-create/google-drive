package com.lumina.stream.ui.theme

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.lumina.stream.R

val OutfitFont = FontFamily(
    Font(R.font.outfit_semibold, FontWeight.SemiBold),
    Font(R.font.outfit_bold, FontWeight.Bold),
    Font(R.font.outfit_extrabold, FontWeight.ExtraBold)
)

val JakartaFont = FontFamily(
    Font(R.font.jakarta_regular, FontWeight.Normal),
    Font(R.font.jakarta_medium, FontWeight.Medium),
    Font(R.font.jakarta_semibold, FontWeight.SemiBold),
    Font(R.font.jakarta_bold, FontWeight.Bold)
)

val LuminaTypography = Typography(
    headlineSmall = TextStyle(
        fontFamily = OutfitFont,
        fontWeight = FontWeight.Bold,
        fontSize = 22.sp,
        lineHeight = 28.sp,
        letterSpacing = (-0.4).sp
    ),
    titleLarge = TextStyle(
        fontFamily = OutfitFont,
        fontWeight = FontWeight.Bold,
        fontSize = 19.sp,
        lineHeight = 24.sp,
        letterSpacing = (-0.3).sp
    ),
    titleMedium = TextStyle(
        fontFamily = OutfitFont,
        fontWeight = FontWeight.SemiBold,
        fontSize = 16.sp,
        lineHeight = 22.sp,
        letterSpacing = (-0.1).sp
    ),
    titleSmall = TextStyle(
        fontFamily = OutfitFont,
        fontWeight = FontWeight.SemiBold,
        fontSize = 14.sp,
        lineHeight = 19.sp
    ),
    bodyLarge = TextStyle(
        fontFamily = JakartaFont,
        fontWeight = FontWeight.Medium,
        fontSize = 15.sp,
        lineHeight = 22.sp
    ),
    bodyMedium = TextStyle(
        fontFamily = JakartaFont,
        fontWeight = FontWeight.Normal,
        fontSize = 14.sp,
        lineHeight = 20.sp
    ),
    bodySmall = TextStyle(
        fontFamily = JakartaFont,
        fontWeight = FontWeight.Normal,
        fontSize = 12.sp,
        lineHeight = 17.sp
    ),
    labelLarge = TextStyle(
        fontFamily = JakartaFont,
        fontWeight = FontWeight.SemiBold,
        fontSize = 13.sp,
        lineHeight = 18.sp
    ),
    labelMedium = TextStyle(
        fontFamily = JakartaFont,
        fontWeight = FontWeight.Medium,
        fontSize = 12.sp,
        lineHeight = 16.sp
    ),
    labelSmall = TextStyle(
        fontFamily = JakartaFont,
        fontWeight = FontWeight.SemiBold,
        fontSize = 11.sp,
        lineHeight = 14.sp
    )
)

/**
 * Signature Atelier Palette — understated metallic champagne gold, mineral teal,
 * smoked bronze, and velvet rose instead of loud multi-color rainbow gradients.
 */
object LuminaGradients {
    val Prism = Brush.linearGradient(
        colors = listOf(Color(0xFFC28E36), Color(0xFF96681B))
    )
    val Sunset = Brush.linearGradient(
        colors = listOf(Color(0xFFD97757), Color(0xFFB4533C))
    )
    val Ocean = Brush.linearGradient(
        colors = listOf(Color(0xFF2DD4BF), Color(0xFF0F766E))
    )
    val Emerald = Brush.linearGradient(
        colors = listOf(Color(0xFF34D399), Color(0xFF059669))
    )
    val VioletGlow = Brush.linearGradient(
        colors = listOf(Color(0xFF94A3B8), Color(0xFF475569))
    )
    val YouTubeCrimson = Brush.linearGradient(
        colors = listOf(Color(0xFFE11D48), Color(0xFF9F1239))
    )
}

private val LightColors = lightColorScheme(
    primary = Color(0xFF9A6B21),
    onPrimary = Color.White,
    secondary = Color(0xFF0F766E),
    onSecondary = Color.White,
    tertiary = Color(0xFFBE123C),
    onTertiary = Color.White,
    background = Color(0xFFF6F5F1),
    onBackground = Color(0xFF111318),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF111318),
    surfaceVariant = Color(0xFFECE9E1),
    onSurfaceVariant = Color(0xFF5C6270),
    outline = Color(0xFFDDD8CC)
)

private val DarkColors = darkColorScheme(
    primary = Color(0xFFE5B869),
    onPrimary = Color(0xFF161108),
    secondary = Color(0xFF5EEAD4),
    onSecondary = Color(0xFF06201D),
    tertiary = Color(0xFFF43F5E),
    onTertiary = Color.White,
    background = Color(0xFF08090C),
    onBackground = Color(0xFFF4F5F7),
    surface = Color(0xFF111318),
    onSurface = Color(0xFFF4F5F7),
    surfaceVariant = Color(0xFF181B22),
    onSurfaceVariant = Color(0xFF8E95A5),
    outline = Color(0xFF242934)
)

@Composable
fun LuminaTheme(
    darkTheme: Boolean,
    content: @Composable () -> Unit
) {
    val colors = if (darkTheme) DarkColors else LightColors
    MaterialTheme(
        colorScheme = colors,
        typography = LuminaTypography
    ) {
        Surface(
            modifier = Modifier.fillMaxSize(),
            color = colors.background,
            contentColor = colors.onBackground
        ) {
            CompositionLocalProvider(LocalContentColor provides colors.onBackground) {
                content()
            }
        }
    }
}
