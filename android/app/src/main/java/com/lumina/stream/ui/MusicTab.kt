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
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.material.icons.rounded.Shuffle
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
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
import com.lumina.stream.ui.components.CreativeIconBadge
import com.lumina.stream.ui.components.GradientActionButton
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
    onReshuffle: () -> Unit,
    onPlaySong: (CatalogShow) -> Unit,
    onPlayQueue: (queueTitle: String, queueItems: List<MediaItem>) -> Unit
) {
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

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .statusBarsPadding()
    ) {
        Surface(color = MaterialTheme.colorScheme.surface, shadowElevation = 2.dp) {
            Column(modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            modifier = Modifier
                                .size(34.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .background(LuminaGradients.Sunset),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                Icons.Rounded.MusicNote,
                                contentDescription = null,
                                tint = Color.White,
                                modifier = Modifier.size(19.dp)
                            )
                        }
                        Spacer(modifier = Modifier.width(10.dp))
                        Text(
                            text = "Music",
                            style = MaterialTheme.typography.titleLarge,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                    }

                    CreativeIconBadge(
                        icon = Icons.Rounded.Shuffle,
                        brush = LuminaGradients.Prism,
                        contentDescription = "Shuffle Music",
                        onClick = onReshuffle
                    )
                }

                if (likedSongs.isNotEmpty()) {
                    Spacer(modifier = Modifier.height(10.dp))
                    GradientActionButton(
                        text = "Play Liked Songs (${likedSongs.size})",
                        icon = Icons.Rounded.Favorite,
                        brush = LuminaGradients.Sunset,
                        modifier = Modifier.fillMaxWidth(),
                        onClick = { onPlayQueue("Liked Songs", likedSongs) }
                    )
                }
            }
        }

        if (personalizedSongs.isEmpty()) {
            Box(
                modifier = Modifier.fillMaxSize(),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = "No music tracks available yet",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        } else {
            // Pure YouTube-aspect 16:9 rectangular thumbnail + Song Name ONLY
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = 12.dp, bottom = 104.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                items(personalizedSongs, key = { "music_${it.id}" }) { songShow ->
                    Card(
                        shape = RoundedCornerShape(14.dp),
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                        elevation = CardDefaults.cardElevation(defaultElevation = 2.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(14.dp))
                            .clickable { onPlaySong(songShow) }
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(8.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            AsyncImage(
                                model = songShow.posterUrl,
                                contentDescription = songShow.title,
                                contentScale = ContentScale.Crop,
                                modifier = Modifier
                                    .width(156.dp)
                                    .aspectRatio(16f / 9f)
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(Color.Black)
                            )
                            Spacer(modifier = Modifier.width(12.dp))
                            Text(
                                text = songShow.title,
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.Bold,
                                color = MaterialTheme.colorScheme.onSurface,
                                maxLines = 3,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f)
                            )
                        }
                    }
                }
            }
        }
    }
}
