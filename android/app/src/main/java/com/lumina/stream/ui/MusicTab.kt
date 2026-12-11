package com.lumina.stream.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.GraphicEq
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Shuffle
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.lumina.stream.data.CatalogShow
import com.lumina.stream.data.MediaItem
import com.lumina.stream.data.RecommendationEngine
import com.lumina.stream.data.WatchHistoryEntry
import com.lumina.stream.ui.components.GradientActionButton
import com.lumina.stream.ui.components.GradientCategoryPill
import com.lumina.stream.ui.components.SectionSearchBar
import com.lumina.stream.ui.components.YouTubeNextRowCard
import com.lumina.stream.ui.theme.LuminaGradients

@Composable
fun MusicTab(
    shows: List<CatalogShow>,
    allItems: List<MediaItem>,
    likedSlugs: Set<String>,
    savedSlugs: Set<String>,
    history: Map<String, WatchHistoryEntry>,
    categoryWeights: Map<String, Double>,
    tagWeights: Map<String, Double>,
    personalSeed: Long,
    activePlayingSlug: String? = null,
    onSearchSignal: (String) -> Unit = {},
    onReshuffle: () -> Unit,
    onPlaySong: (CatalogShow) -> Unit,
    onPlayQueue: (queueTitle: String, queueItems: List<MediaItem>) -> Unit
) {
    var selectedMood by remember { mutableStateOf("All") }
    var searchQuery by remember { mutableStateOf("") }

    val personalizedSongs = remember(
        shows,
        likedSlugs,
        savedSlugs,
        history,
        categoryWeights,
        tagWeights,
        personalSeed
    ) {
        val songShows = shows.filter { RecommendationEngine.isSongItem(it.primaryItem) }
        RecommendationEngine.recommendShows(
            shows = songShows,
            likedSlugs = likedSlugs,
            savedSlugs = savedSlugs,
            history = history,
            categoryWeights = categoryWeights,
            tagWeights = tagWeights,
            shuffleSeed = personalSeed
        ).map { it.show }
    }

    val likedSongs = remember(allItems, likedSlugs) {
        allItems.filter { likedSlugs.contains(it.slug) && RecommendationEngine.isSongItem(it) }
    }

    val moodTags = remember(personalizedSongs, likedSongs.size) {
        val tagCounts = linkedMapOf<String, Int>()
        personalizedSongs.forEach { show ->
            show.primaryItem.tags.forEach { t ->
                val clean = t.trim()
                if (clean.length in 3..22 &&
                    !clean.equals("music", ignoreCase = true) &&
                    !clean.equals("music video", ignoreCase = true)
                ) {
                    tagCounts[clean] = (tagCounts[clean] ?: 0) + 1
                }
            }
        }
        buildList {
            add("All")
            if (likedSongs.isNotEmpty()) add("Liked")
            tagCounts.entries
                .sortedByDescending { it.value }
                .take(5)
                .forEach { add(it.key) }
        }
    }

    val filteredSongs = remember(personalizedSongs, selectedMood, searchQuery, likedSlugs) {
        val q = searchQuery.trim().lowercase()
        personalizedSongs.filter { s ->
            val moodOk = when (selectedMood) {
                "All" -> true
                "Liked" -> s.episodes.any { likedSlugs.contains(it.slug) }
                else -> s.primaryItem.tags.any { it.equals(selectedMood, ignoreCase = true) } ||
                    s.title.contains(selectedMood, ignoreCase = true)
            }
            val qOk = q.isEmpty() ||
                s.title.lowercase().contains(q) ||
                s.episodes.any { ep ->
                    ep.tags.any { it.lowercase().contains(q) } ||
                        ep.title.lowercase().contains(q)
                }
            moodOk && qOk
        }
    }

    val spotlightSongs = remember(filteredSongs) {
        filteredSongs.take(4)
    }

    val accents = listOf(
        LuminaGradients.Prism,
        LuminaGradients.Sunset,
        LuminaGradients.Ocean,
        LuminaGradients.VioletGlow,
        LuminaGradients.Emerald
    )

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .statusBarsPadding(),
        contentPadding = PaddingValues(bottom = 108.dp)
    ) {
        // Refined Atelier Music Header
        item {
            Card(
                shape = RoundedCornerShape(22.dp),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                elevation = CardDefaults.cardElevation(defaultElevation = 2.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 14.dp, vertical = 10.dp)
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Box(
                                modifier = Modifier
                                    .size(40.dp)
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(MaterialTheme.colorScheme.surfaceVariant),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(
                                    Icons.Rounded.GraphicEq,
                                    contentDescription = null,
                                    tint = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.size(22.dp)
                                )
                            }
                            Spacer(modifier = Modifier.width(12.dp))
                            Column {
                                Text(
                                    text = "Music",
                                    color = MaterialTheme.colorScheme.onSurface,
                                    style = MaterialTheme.typography.titleLarge,
                                    fontWeight = FontWeight.Bold
                                )
                                Text(
                                    text = "${personalizedSongs.size} Tracks",
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    style = MaterialTheme.typography.labelSmall
                                )
                            }
                        }

                        Box(
                            modifier = Modifier
                                .size(38.dp)
                                .clip(CircleShape)
                                .background(MaterialTheme.colorScheme.surfaceVariant)
                                .clickable { onReshuffle() },
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                Icons.Rounded.Shuffle,
                                contentDescription = "Reshuffle Mix",
                                tint = MaterialTheme.colorScheme.onSurface,
                                modifier = Modifier.size(18.dp)
                            )
                        }
                    }

                    Spacer(modifier = Modifier.height(14.dp))

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        GradientActionButton(
                            text = "Shuffle Mix",
                            icon = Icons.Rounded.PlayArrow,
                            brush = LuminaGradients.Prism,
                            modifier = Modifier.weight(1f),
                            onClick = {
                                val queue = filteredSongs.map { it.primaryItem }.shuffled()
                                onPlayQueue("Music Mix", queue)
                            }
                        )
                        if (likedSongs.isNotEmpty()) {
                            GradientActionButton(
                                text = "Liked (${likedSongs.size})",
                                icon = Icons.Rounded.Favorite,
                                brush = LuminaGradients.Sunset,
                                modifier = Modifier.weight(1f),
                                onClick = { onPlayQueue("Liked Songs", likedSongs) }
                            )
                        }
                    }
                }
            }
        }

        // Dedicated Music Search Bar
        item {
            SectionSearchBar(
                query = searchQuery,
                onQueryChange = { next ->
                    searchQuery = next
                    if (next.trim().length >= 2) onSearchSignal(next)
                },
                placeholder = "Search songs, singers & vibes...",
                accentBrush = LuminaGradients.Sunset,
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 4.dp)
            )
        }

        // Dynamic Vibe / Mood Filter Pills
        if (moodTags.size > 1) {
            item {
                LazyRow(
                    contentPadding = PaddingValues(horizontal = 14.dp, vertical = 4.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    itemsIndexed(moodTags) { idx, mood ->
                        GradientCategoryPill(
                            label = if (mood == "Liked") "❤️ Liked" else mood,
                            selected = selectedMood == mood,
                            brush = accents[idx % accents.size],
                            onClick = { selectedMood = mood }
                        )
                    }
                }
            }
        }

        // 16:9 Widescreen Spotlight Carousel (Thumbnail + Song Name Only)
        if (spotlightSongs.isNotEmpty() && searchQuery.isBlank()) {
            item {
                Spacer(modifier = Modifier.height(12.dp))
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Box(
                        modifier = Modifier
                            .size(24.dp)
                            .clip(RoundedCornerShape(7.dp))
                            .background(LuminaGradients.Sunset),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            Icons.Rounded.AutoAwesome,
                            contentDescription = null,
                            tint = Color.White,
                            modifier = Modifier.size(14.dp)
                        )
                    }
                    Spacer(modifier = Modifier.width(8.dp))
                    Text(
                        text = "Spotlight",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.ExtraBold,
                        color = MaterialTheme.colorScheme.onBackground
                    )
                }
                Spacer(modifier = Modifier.height(10.dp))
                LazyRow(
                    contentPadding = PaddingValues(horizontal = 14.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    itemsIndexed(spotlightSongs, key = { _, s -> "spot_${s.id}" }) { idx, songShow ->
                        val accent = accents[idx % accents.size]
                        Card(
                            shape = RoundedCornerShape(16.dp),
                            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                            elevation = CardDefaults.cardElevation(defaultElevation = 3.dp),
                            modifier = Modifier
                                .width(248.dp)
                                .aspectRatio(16f / 9f)
                                .clip(RoundedCornerShape(18.dp))
                                .clickable { onPlaySong(songShow) }
                        ) {
                            Box(modifier = Modifier.fillMaxSize()) {
                                AsyncImage(
                                    model = songShow.bannerUrl.ifBlank { songShow.posterUrl },
                                    contentDescription = songShow.title,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier.fillMaxSize()
                                )
                                Box(
                                    modifier = Modifier
                                        .fillMaxSize()
                                        .background(
                                            Brush.verticalGradient(
                                                colors = listOf(Color.Transparent, Color(0xEA050814))
                                            )
                                        )
                                )
                                Row(
                                    modifier = Modifier
                                        .align(Alignment.BottomCenter)
                                        .fillMaxWidth()
                                        .padding(10.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text(
                                        text = songShow.title,
                                        color = Color.White,
                                        style = MaterialTheme.typography.labelLarge,
                                        fontWeight = FontWeight.ExtraBold,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f)
                                    )
                                    Spacer(modifier = Modifier.width(8.dp))
                                    Box(
                                        modifier = Modifier
                                            .size(34.dp)
                                            .clip(CircleShape)
                                            .background(accent),
                                        contentAlignment = Alignment.Center
                                    ) {
                                        Icon(
                                            Icons.Rounded.PlayArrow,
                                            contentDescription = "Play",
                                            tint = Color.White,
                                            modifier = Modifier.size(20.dp)
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        // Fresh 16:9 Side-Thumbnail + Track Name Section (Clean & Vibrant, Zero Clutter)
        item {
            Spacer(modifier = Modifier.height(18.dp))
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Box(
                    modifier = Modifier
                        .size(24.dp)
                        .clip(RoundedCornerShape(7.dp))
                        .background(LuminaGradients.Ocean),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        Icons.Rounded.MusicNote,
                        contentDescription = null,
                        tint = Color.White,
                        modifier = Modifier.size(14.dp)
                    )
                }
                Spacer(modifier = Modifier.width(8.dp))
                Text(
                    text = if (searchQuery.isNotBlank()) "Music Search Results"
                    else if (selectedMood == "All") "Up Next Tracks" else "$selectedMood Tracks",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.ExtraBold,
                    color = MaterialTheme.colorScheme.onBackground
                )
            }
            Spacer(modifier = Modifier.height(10.dp))
        }

        if (filteredSongs.isEmpty()) {
            item {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(32.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = "No matching tracks right now",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        } else {
            itemsIndexed(filteredSongs, key = { _, s -> "track_${selectedMood}_${s.id}" }) { idx, songShow ->
                val accent = accents[idx % accents.size]
                val isActive = activePlayingSlug != null &&
                    songShow.episodes.any { it.slug == activePlayingSlug }

                YouTubeNextRowCard(
                    title = songShow.title,
                    thumbnailUrl = songShow.bannerUrl.ifBlank { songShow.posterUrl },
                    isActive = isActive,
                    accentBrush = accent,
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 5.dp),
                    onClick = { onPlaySong(songShow) }
                )
            }
        }
    }
}
