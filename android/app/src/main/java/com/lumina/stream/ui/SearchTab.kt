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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Clear
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.lumina.stream.data.CatalogShow
import com.lumina.stream.data.MediaItem
import com.lumina.stream.ui.components.GradientCategoryPill
import com.lumina.stream.ui.components.HotstarPosterCard
import com.lumina.stream.ui.theme.LuminaGradients

@Composable
fun SearchTab(
    shows: List<CatalogShow>,
    allItems: List<MediaItem>,
    likedSlugs: Set<String>,
    savedSlugs: Set<String>,
    onSearchSignal: (String) -> Unit,
    onPlayShow: (CatalogShow) -> Unit,
    onToggleLike: (MediaItem) -> Unit,
    onToggleSave: (MediaItem) -> Unit
) {
    var query by remember { mutableStateOf("") }
    var activeCategory by remember { mutableStateOf<String?>(null) }

    val categories = remember(shows) {
        shows.map { it.category }.distinct()
    }

    val tagBrushes = listOf(
        LuminaGradients.Prism,
        LuminaGradients.Ocean,
        LuminaGradients.Sunset,
        LuminaGradients.Emerald
    )

    LaunchedEffect(query) {
        if (query.trim().length >= 2) {
            onSearchSignal(query)
        }
    }

    val results = remember(shows, query, activeCategory) {
        val q = query.trim().lowercase()
        shows.filter { show ->
            val catOk = activeCategory == null || show.category == activeCategory
            val qOk = q.isEmpty() ||
                show.title.lowercase().contains(q) ||
                show.category.lowercase().contains(q) ||
                show.episodes.any { ep ->
                    ep.tags.any { it.lowercase().contains(q) } || ep.subtitle.lowercase().contains(q)
                }
            catOk && qOk
        }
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
                            .background(LuminaGradients.Ocean),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            Icons.Rounded.Search,
                            contentDescription = null,
                            tint = Color.White,
                            modifier = Modifier.size(19.dp)
                        )
                    }
                    Spacer(modifier = Modifier.width(10.dp))
                    Text(
                        text = "Discover",
                        style = MaterialTheme.typography.titleLarge
                    )
                }

                Spacer(modifier = Modifier.height(10.dp))

                OutlinedTextField(
                    value = query,
                    onValueChange = { query = it },
                    placeholder = { Text("Type or tap a poster below...") },
                    leadingIcon = {
                        Icon(
                            Icons.Rounded.Search,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.primary
                        )
                    },
                    trailingIcon = {
                        if (query.isNotEmpty()) {
                            IconButton(onClick = { query = "" }) {
                                Icon(Icons.Rounded.Clear, contentDescription = "Clear")
                            }
                        }
                    },
                    singleLine = true,
                    shape = RoundedCornerShape(28.dp),
                    modifier = Modifier.fillMaxWidth()
                )
            }
        }

        LazyRow(
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            itemsIndexed(categories) { idx, cat ->
                GradientCategoryPill(
                    label = cat,
                    selected = activeCategory == cat,
                    brush = tagBrushes[idx % tagBrushes.size],
                    onClick = {
                        activeCategory = if (activeCategory == cat) null else cat
                        if (activeCategory != null) onSearchSignal(cat)
                    }
                )
            }
        }

        // Visual 2-column poster grid even before typing (great for non-readers!)
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(bottom = 104.dp)
        ) {
            val rows = results.chunked(2)
            itemsIndexed(rows) { rowIdx, pair ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 6.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    pair.forEachIndexed { colIdx, show ->
                        HotstarPosterCard(
                            show = show,
                            isLiked = show.episodes.any { likedSlugs.contains(it.slug) },
                            isSaved = show.episodes.any { savedSlugs.contains(it.slug) },
                            accentBrush = tagBrushes[(rowIdx * 2 + colIdx) % tagBrushes.size],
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

            if (results.isEmpty() && allItems.isNotEmpty()) {
                item {
                    Spacer(modifier = Modifier.height(40.dp))
                    Text(
                        text = "No match — clear search to see all posters",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(horizontal = 24.dp)
                    )
                }
            }
        }
    }
}
