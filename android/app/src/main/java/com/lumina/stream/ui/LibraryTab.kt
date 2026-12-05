package com.lumina.stream.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.History
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.lumina.stream.data.MediaItem
import com.lumina.stream.data.WatchHistoryEntry
import com.lumina.stream.ui.components.MediaListCard

@OptIn(ExperimentalMaterial3Api::class)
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

    Column(modifier = Modifier.fillMaxSize()) {
        TopAppBar(
            title = {
                Text(
                    text = "Library",
                    fontWeight = FontWeight.ExtraBold
                )
            }
        )

        PrimaryTabRow(selectedTabIndex = selectedTab) {
            Tab(
                selected = selectedTab == 0,
                onClick = { selectedTab = 0 },
                text = { Text("Liked (${likedItems.size})") },
                icon = { Icon(Icons.Default.Favorite, contentDescription = null, modifier = Modifier.size(18.dp)) }
            )
            Tab(
                selected = selectedTab == 1,
                onClick = { selectedTab = 1 },
                text = { Text("Saved (${savedItems.size})") },
                icon = { Icon(Icons.Default.Bookmark, contentDescription = null, modifier = Modifier.size(18.dp)) }
            )
            Tab(
                selected = selectedTab == 2,
                onClick = { selectedTab = 2 },
                text = { Text("History (${historyItems.size})") },
                icon = { Icon(Icons.Default.History, contentDescription = null, modifier = Modifier.size(18.dp)) }
            )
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
                    0 -> "Tap the heart icon on any title you enjoy — we'll learn your taste and suggest more."
                    1 -> "Bookmark movies or music videos to save them here for quick watching later."
                    else -> "Titles you watch will appear here so you can resume anytime."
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
                contentPadding = PaddingValues(vertical = 10.dp)
            ) {
                items(shown, key = { "lib_${selectedTab}_${it.slug}" }) { item ->
                    val pos = history[item.slug]?.positionMs ?: 0L
                    val resumeLbl = if (selectedTab == 2 && pos > 2000L) "Resume" else null
                    MediaListCard(
                        item = item,
                        isLiked = likedSlugs.contains(item.slug),
                        isSaved = savedSlugs.contains(item.slug),
                        resumeLabel = resumeLbl,
                        onPlay = { onPlayItem(item) },
                        onToggleLike = { onToggleLike(item) },
                        onToggleSave = { onToggleSave(item) }
                    )
                }
                item { Spacer(modifier = Modifier.height(16.dp)) }
            }
        }
    }
}
