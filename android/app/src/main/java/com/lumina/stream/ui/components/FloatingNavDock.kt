package com.lumina.stream.ui.components

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandHorizontally
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkHorizontally
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.lumina.stream.ui.theme.LuminaGradients

private data class DockTabSpec(
    val index: Int,
    val label: String,
    val brush: Brush
)

private val DOCK_TABS = listOf(
    DockTabSpec(0, "Home", LuminaGradients.Prism),
    DockTabSpec(1, "Search", LuminaGradients.Ocean),
    DockTabSpec(2, "Library", LuminaGradients.Sunset),
    DockTabSpec(3, "Profile", LuminaGradients.VioletGlow)
)

@Composable
fun FloatingNavDock(
    selectedTab: Int,
    onSelectTab: (Int) -> Unit,
    modifier: Modifier = Modifier
) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .navigationBarsPadding()
            .padding(horizontal = 18.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center
    ) {
        Surface(
            shape = RoundedCornerShape(28.dp),
            color = MaterialTheme.colorScheme.surface.copy(alpha = 0.96f),
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
            shadowElevation = 12.dp,
            modifier = Modifier
                .fillMaxWidth()
                .height(54.dp)
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceEvenly
            ) {
                DOCK_TABS.forEach { tab ->
                    val isSelected = selectedTab == tab.index
                    val interaction = remember { MutableInteractionSource() }

                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(22.dp))
                            .then(
                                if (isSelected) {
                                    Modifier.background(tab.brush)
                                } else {
                                    Modifier
                                }
                            )
                            .clickable(
                                interactionSource = interaction,
                                indication = null
                            ) { onSelectTab(tab.index) }
                            .padding(
                                horizontal = if (isSelected) 14.dp else 12.dp,
                                vertical = 8.dp
                            ),
                        contentAlignment = Alignment.Center
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            CreativeDockIcon(
                                tabIndex = tab.index,
                                selected = isSelected,
                                inactiveColor = MaterialTheme.colorScheme.onSurfaceVariant
                            )

                            AnimatedVisibility(
                                visible = isSelected,
                                enter = fadeIn() + expandHorizontally(),
                                exit = fadeOut() + shrinkHorizontally()
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Spacer(modifier = Modifier.width(6.dp))
                                    Text(
                                        text = tab.label,
                                        color = Color.White,
                                        style = MaterialTheme.typography.labelMedium,
                                        fontWeight = FontWeight.Bold
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

/**
 * Custom geometric icons drawn cleanly in Canvas so the dock feels bespoke & compact (18dp).
 */
@Composable
private fun CreativeDockIcon(
    tabIndex: Int,
    selected: Boolean,
    inactiveColor: Color
) {
    val strokeColor = if (selected) Color.White else inactiveColor
    Canvas(modifier = Modifier.size(19.dp)) {
        val w = size.width
        val h = size.height
        val stroke = Stroke(width = 1.9.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round)

        when (tabIndex) {
            // Home: Sleek rounded house + inner play triangle
            0 -> {
                val house = Path().apply {
                    moveTo(w * 0.14f, h * 0.45f)
                    lineTo(w * 0.50f, h * 0.14f)
                    lineTo(w * 0.86f, h * 0.45f)
                    lineTo(w * 0.86f, h * 0.86f)
                    lineTo(w * 0.14f, h * 0.86f)
                    close()
                }
                drawPath(house, color = strokeColor, style = stroke)
                val playTri = Path().apply {
                    moveTo(w * 0.43f, h * 0.48f)
                    lineTo(w * 0.65f, h * 0.61f)
                    lineTo(w * 0.43f, h * 0.74f)
                    close()
                }
                drawPath(playTri, color = strokeColor)
            }
            // Search: Lens + sparkle dot
            1 -> {
                drawCircle(
                    color = strokeColor,
                    radius = w * 0.30f,
                    center = Offset(w * 0.44f, h * 0.44f),
                    style = stroke
                )
                drawLine(
                    color = strokeColor,
                    start = Offset(w * 0.66f, h * 0.66f),
                    end = Offset(w * 0.86f, h * 0.86f),
                    strokeWidth = 2.1.dp.toPx(),
                    cap = StrokeCap.Round
                )
                drawCircle(
                    color = strokeColor,
                    radius = 1.6.dp.toPx(),
                    center = Offset(w * 0.44f, h * 0.44f)
                )
            }
            // Library: Layered stacked vault cards + bookmark notch
            2 -> {
                drawRoundRect(
                    color = strokeColor,
                    topLeft = Offset(w * 0.24f, h * 0.14f),
                    size = Size(w * 0.60f, h * 0.60f),
                    cornerRadius = CornerRadius(3.dp.toPx(), 3.dp.toPx()),
                    style = stroke
                )
                val backLayer = Path().apply {
                    moveTo(w * 0.14f, h * 0.34f)
                    lineTo(w * 0.14f, h * 0.86f)
                    lineTo(w * 0.68f, h * 0.86f)
                }
                drawPath(backLayer, color = strokeColor, style = stroke)
                drawLine(
                    color = strokeColor,
                    start = Offset(w * 0.40f, h * 0.38f),
                    end = Offset(w * 0.68f, h * 0.38f),
                    strokeWidth = 1.7.dp.toPx(),
                    cap = StrokeCap.Round
                )
                drawLine(
                    color = strokeColor,
                    start = Offset(w * 0.40f, h * 0.54f),
                    end = Offset(w * 0.60f, h * 0.54f),
                    strokeWidth = 1.7.dp.toPx(),
                    cap = StrokeCap.Round
                )
            }
            // Profile: Minimalist halo + head + shoulders arc
            else -> {
                drawCircle(
                    color = strokeColor,
                    radius = w * 0.19f,
                    center = Offset(w * 0.50f, h * 0.33f),
                    style = stroke
                )
                val shoulders = Path().apply {
                    moveTo(w * 0.18f, h * 0.84f)
                    quadraticTo(w * 0.50f, h * 0.56f, w * 0.82f, h * 0.84f)
                }
                drawPath(shoulders, color = strokeColor, style = stroke)
            }
        }
    }
}
