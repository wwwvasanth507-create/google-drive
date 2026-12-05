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
    onReshuffle: () -> Unit,
    onPlaySong: (CatalogShow) -> Unit,
    onPlayQueue: (queueTitle: String, queueItems: List<MediaItem>) -> Unit
) {
    var selectedMood by remember { mutableStateOf("All") }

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

    val filteredSongs = remember(personalizedSongs, selectedMood, likedSlugs) {
        when (selectedMood) {
            "All" -> personalizedSongs
            "Liked" -> personalizedSongs.filter { s -> s.episodes.any { likedSlugs.contains(it.slug) } }
            else -> personalizedSongs.filter { s ->
                s.primaryItem.tags.any { it.equals(selectedMood, ignoreCase = true) } ||
                    s.title.contains(selectedMood, ignoreCase = true)
            }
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
        // Fresh Aurora Header Banner
        item {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 14.dp, vertical = 10.dp)
                    .clip(RoundedCornerShape(24.dp))
                    .background(LuminaGradients.Prism)
                    .padding(16.dp)
            ) {
                Column {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Box(
                                modifier = Modifier
                                    .size(40.dp)
                                    .clip(RoundedCornerShape(13.dp))
                                    .background(Color(0x33FFFFFF)),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(
                                    Icons.Rounded.GraphicEq,
                                    contentDescription = null,
                                    tint = Color.White,
                                    modifier = Modifier.size(23.dp)
                                )
                            }
                            Spacer(modifier = Modifier.width(12.dp))
                            Column {
                                Text(
                                    text = "LUMINA Music",
                                    color = Color.White,
                                    style = MaterialTheme.typography.titleLarge,
                                    fontWeight = FontWeight.ExtraBold
                                )
                                Text(
                                    text = "${personalizedSongs.size} Tracks • Auto Adaptive HD",
                                    color = Color(0xFFE0E7FF),
                                    style = MaterialTheme.typography.labelSmall
                                )
                            }
                        }

                        Box(
                            modifier = Modifier
                                .size(40.dp)
                                .clip(CircleShape)
                                .background(Color(0x33FFFFFF))
                                .clickable { onReshuffle() },
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                Icons.Rounded.Shuffle,
                                contentDescription = "Reshuffle Mix",
                                tint = Color.White,
                                modifier = Modifier.size(20.dp)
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
                            brush = LuminaGradients.Ocean,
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
        if (spotlightSongs.isNotEmpty()) {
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
                            shape = RoundedCornerShape(18.dp),
                            border = BorderStroke(1.4.dp, accent),
                            elevation = CardDefaults.cardElevation(defaultElevation = 5.dp),
                            modifier = Modifier
                                .width(248.dp)
                                .aspectRatio(16f / 9f)
                                .clip(RoundedCornerShape(18.dp))
                                .clickable { onPlaySong(songShow) }
                        ) {
                            Box(modifier = Modifier.fillMaxSize()) {
                                AsyncImage(
                                    model = songShow.posterUrl,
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
                    text = if (selectedMood == "All") "Up Next Tracks" else "$selectedMood Tracks",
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

                Card(
                    shape = RoundedCornerShape(18.dp),
                    colors = CardDefaults.cardColors(
                        containerColor = MaterialTheme.colorScheme.surface
                    ),
                    border = if (isActive) {
                        BorderStroke(1.8.dp, LuminaGradients.Prism)
                    } else {
                        BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
                    },
                    elevation = CardDefaults.cardElevation(defaultElevation = if (isActive) 6.dp else 2.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 14.dp, vertical = 5.dp)
                        .clip(RoundedCornerShape(18.dp))
                        .clickable { onPlaySong(songShow) }
                ) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(98.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        // Subtle glowing accent ribbon on left edge
                        Box(
                            modifier = Modifier
                                .width(5.dp)
                                .fillMaxHeight()
                                .background(accent)
                        )

                        Spacer(modifier = Modifier.width(8.dp))

                        // Pure YouTube 16:9 Rectangular Thumbnail with Floating Play Orb
                        Box(
                            modifier = Modifier
                                .width(146.dp)
                                .aspectRatio(16f / 9f)
                                .clip(RoundedCornerShape(12.dp))
                                .background(Color.Black)
                        ) {
                            AsyncImage(
                                model = songShow.posterUrl,
                                contentDescription = songShow.title,
                                contentScale = ContentScale.Crop,
                                modifier = Modifier.fillMaxSize()
                            )
                            Box(
                                modifier = Modifier
                                    .align(Alignment.BottomEnd)
                                    .padding(5.dp)
                                    .size(26.dp)
                                    .clip(CircleShape)
                                    .background(accent),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(
                                    imageVector = if (isActive) Icons.Rounded.GraphicEq else Icons.Rounded.PlayArrow,
                                    contentDescription = "Play",
                                    tint = Color.White,
                                    modifier = Modifier.size(16.dp)
                                )
                            }
                        }

                        Spacer(modifier = Modifier.width(12.dp))

                        // Only Track / Video Name cleanly displayed beside the 16:9 thumbnail
                        Text(
                            text = songShow.title,
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.Bold,
                            color = if (isActive) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
                            maxLines = 3,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier
                                .weight(1f)
                                .padding(end = 12.dp)
                        )
                    }
                }
            }
        }
    }
}
