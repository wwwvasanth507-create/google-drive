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
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Bookmarks
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.material.icons.rounded.PlayArrow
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
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.lumina.stream.data.CatalogShow
import com.lumina.stream.data.MediaItem
import com.lumina.stream.data.RecommendationEngine
import com.lumina.stream.data.WatchHistoryEntry
import com.lumina.stream.ui.components.GradientActionButton
import com.lumina.stream.ui.components.GradientCategoryPill
import com.lumina.stream.ui.components.HotstarPosterCard
import com.lumina.stream.ui.theme.LuminaGradients

@Composable
fun LibraryTab(
    shows: List<CatalogShow>,
    allItems: List<MediaItem>,
    likedSlugs: Set<String>,
    savedSlugs: Set<String>,
    history: Map<String, WatchHistoryEntry>,
    onPlayShow: (CatalogShow) -> Unit,
    onPlayQueue: (queueTitle: String, queueItems: List<MediaItem>) -> Unit,
    onToggleLike: (MediaItem) -> Unit,
    onToggleSave: (MediaItem) -> Unit
) {
    var selectedTab by remember { mutableIntStateOf(0) }

    val likedShows = remember(shows, likedSlugs) {
        shows.filter { show -> show.episodes.any { likedSlugs.contains(it.slug) } }
    }
    val savedShows = remember(shows, savedSlugs) {
        shows.filter { show -> show.episodes.any { savedSlugs.contains(it.slug) } }
    }
    val likedItems = remember(allItems, likedSlugs) {
        allItems.filter { likedSlugs.contains(it.slug) }
    }
    val likedSongs = remember(likedItems) {
        likedItems.filter { RecommendationEngine.isSongItem(it) }
    }
    val savedItems = remember(allItems, savedSlugs) {
        allItems.filter { savedSlugs.contains(it.slug) }
    }
    val savedSongs = remember(savedItems) {
        savedItems.filter { RecommendationEngine.isSongItem(it) }
    }
    val historyShows = remember(shows, history) {
        val seen = mutableSetOf<String>()
        history.values
            .sortedByDescending { it.lastWatchedAt }
            .mapNotNull { h ->
                shows.find { s -> s.episodes.any { it.slug == h.slug } }?.takeIf { seen.add(it.id) }
            }
    }

    val shown = when (selectedTab) {
        0 -> likedShows
        1 -> savedShows
        else -> historyShows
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
                        text = "Library",
                        style = MaterialTheme.typography.titleLarge,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                }

                Spacer(modifier = Modifier.height(12.dp))

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    GradientCategoryPill(
                        label = "❤️ ${likedShows.size}",
                        selected = selectedTab == 0,
                        brush = LuminaGradients.Sunset,
                        onClick = { selectedTab = 0 }
                    )
                    GradientCategoryPill(
                        label = "🔖 ${savedShows.size}",
                        selected = selectedTab == 1,
                        brush = LuminaGradients.Ocean,
                        onClick = { selectedTab = 1 }
                    )
                    GradientCategoryPill(
                        label = "🕒 ${historyShows.size}",
                        selected = selectedTab == 2,
                        brush = LuminaGradients.VioletGlow,
                        onClick = { selectedTab = 2 }
                    )
                }

                // Dedicated Liked Songs & Saved Songs Continuous Play Launchers
                if (selectedTab == 0 && (likedSongs.isNotEmpty() || likedItems.isNotEmpty())) {
                    Spacer(modifier = Modifier.height(12.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        if (likedSongs.isNotEmpty()) {
                            GradientActionButton(
                                text = "Liked Songs (${likedSongs.size})",
                                icon = Icons.Rounded.MusicNote,
                                brush = LuminaGradients.Sunset,
                                modifier = Modifier.weight(1f),
                                onClick = { onPlayQueue("Liked Songs", likedSongs) }
                            )
                        }
                        if (likedItems.isNotEmpty() && likedItems.size != likedSongs.size) {
                            GradientActionButton(
                                text = "Play All (${likedItems.size})",
                                icon = Icons.Rounded.PlayArrow,
                                brush = LuminaGradients.Prism,
                                modifier = Modifier.weight(1f),
                                onClick = { onPlayQueue("Liked Library", likedItems) }
                            )
                        }
                    }
                } else if (selectedTab == 1 && (savedSongs.isNotEmpty() || savedItems.isNotEmpty())) {
                    Spacer(modifier = Modifier.height(12.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        if (savedSongs.isNotEmpty()) {
                            GradientActionButton(
                                text = "Saved Songs (${savedSongs.size})",
                                icon = Icons.Rounded.MusicNote,
                                brush = LuminaGradients.Ocean,
                                modifier = Modifier.weight(1f),
                                onClick = { onPlayQueue("Saved Songs", savedSongs) }
                            )
                        }
                        if (savedItems.isNotEmpty() && savedItems.size != savedSongs.size) {
                            GradientActionButton(
                                text = "Play All (${savedItems.size})",
                                icon = Icons.Rounded.PlayArrow,
                                brush = LuminaGradients.Prism,
                                modifier = Modifier.weight(1f),
                                onClick = { onPlayQueue("Saved Library", savedItems) }
                            )
                        }
                    }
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
                    0 -> "Tap ❤️ on any poster to add here"
                    1 -> "Tap 🔖 on any poster to save here"
                    else -> "Tap ▶ on any poster to watch"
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
                val rows = shown.chunked(2)
                itemsIndexed(rows) { _, pair ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 6.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        pair.forEach { show ->
                            HotstarPosterCard(
                                show = show,
                                isLiked = show.episodes.any { likedSlugs.contains(it.slug) },
                                isSaved = show.episodes.any { savedSlugs.contains(it.slug) },
                                accentBrush = when (selectedTab) {
                                    0 -> LuminaGradients.Sunset
                                    1 -> LuminaGradients.Ocean
                                    else -> LuminaGradients.VioletGlow
                                },
                                modifier = Modifier.weight(1f),
                                onPlay = { onPlayShow(show) },
                                onToggleLike = { onToggleLike(show.primaryItem) },
                                onToggleSave = { onToggleSave(show.primaryItem) }
                            )
                        }
                        if (pair.size == 1) {
                            Spacer(modifier = Modifier.weight(1f))
                        }
                    }
                }
            }
        }
    }
}
