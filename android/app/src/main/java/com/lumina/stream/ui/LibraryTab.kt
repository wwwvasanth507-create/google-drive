package com.lumina.stream.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Bookmarks
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.lumina.stream.data.MediaItem
import com.lumina.stream.data.WatchHistoryEntry
import com.lumina.stream.ui.components.GradientCategoryPill
import com.lumina.stream.ui.components.MediaListCard
import com.lumina.stream.ui.theme.LuminaGradients

@Composable
fun LibraryTab(
    items: List<MediaItem>,
    likedSlugs: Set<String>,
    savedSlugs: Set<String>,
    history: Map<String, WatchHistoryEntry>,
    onPlayItem: (MediaItem) -> Unit,
    onToggleLike: (MediaItem) -> Unit,
    onToggleSave: (MediaItem) -> Unit
) {
    var selectedTab by remember { mutableIntStateOf(0) }

    val likedItems = remember(items, likedSlugs) {
        items.filter { likedSlugs.contains(it.slug) }
    }
    val savedItems = remember(items, savedSlugs) {
        items.filter { savedSlugs.contains(it.slug) }
    }
    val historyItems = remember(items, history) {
        history.values
            .sortedByDescending { it.lastWatchedAt }
            .mapNotNull { h -> items.find { it.slug == h.slug } }
    }

    val shown = when (selectedTab) {
        0 -> likedItems
        1 -> savedItems
        else -> historyItems
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .statusBarsPadding()
    ) {
        Surface(color = MaterialTheme.colorScheme.surface, shadowElevation = 2.dp) {
            Column(modifier = Modifier.padding(16.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        modifier = Modifier
                            .size(34.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(LuminaGradients.Sunset),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            Icons.Rounded.Bookmarks,
                            contentDescription = null,
                            tint = Color.White,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                    Spacer(modifier = Modifier.width(10.dp))
                    Text(
                        text = "Your Library",
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.ExtraBold
                    )
                }

                Spacer(modifier = Modifier.height(12.dp))

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    GradientCategoryPill(
                        label = "Liked (${likedItems.size})",
                        selected = selectedTab == 0,
                        brush = LuminaGradients.Sunset,
                        onClick = { selectedTab = 0 }
                    )
                    GradientCategoryPill(
                        label = "Saved (${savedItems.size})",
                        selected = selectedTab == 1,
                        brush = LuminaGradients.Ocean,
                        onClick = { selectedTab = 1 }
                    )
                    GradientCategoryPill(
                        label = "History (${historyItems.size})",
                        selected = selectedTab == 2,
                        brush = LuminaGradients.VioletGlow,
                        onClick = { selectedTab = 2 }
                    )
                }
            }
        }

        if (shown.isEmpty()) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(32.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center
            ) {
                val emptyText = when (selectedTab) {
                    0 -> "Tap the heart icon on any movie or music video — we'll learn your taste and suggest more."
                    1 -> "Bookmark titles to keep your personal watchlist ready here."
                    else -> "Videos you watch appear here with resume timestamps."
                }
                Text(
                    text = emptyText,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center
                )
            }
        } else {
            LazyColumn(
                modifier = Modifier.fillMaxWidth(),
                contentPadding = PaddingValues(top = 12.dp, bottom = 104.dp)
            ) {
                items(shown, key = { "lib_${selectedTab}_${it.slug}" }) { item ->
                    val pos = history[item.slug]?.positionMs ?: 0L
                    val resumeLbl = if (selectedTab == 2 && pos > 2000L) "Resume" else null
                    MediaListCard(
                        item = item,
                        isLiked = likedSlugs.contains(item.slug),
                        isSaved = savedSlugs.contains(item.slug),
                        resumeLabel = resumeLbl,
                        accentBrush = when (selectedTab) {
                            0 -> LuminaGradients.Sunset
                            1 -> LuminaGradients.Ocean
                            else -> LuminaGradients.VioletGlow
                        },
                        onPlay = { onPlayItem(item) },
                        onToggleLike = { onToggleLike(item) },
                        onToggleSave = { onToggleSave(item) }
                    )
                }
            }
        }
    }
}
