package com.lumina.stream.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Bookmark
import androidx.compose.material.icons.rounded.BookmarkBorder
import androidx.compose.material.icons.rounded.DarkMode
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.LightMode
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Shuffle
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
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
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.lumina.stream.R
import com.lumina.stream.data.CatalogShow
import com.lumina.stream.data.MediaItem
import com.lumina.stream.data.RecommendedItem
import com.lumina.stream.data.WatchHistoryEntry
import com.lumina.stream.ui.components.CreativeIconBadge
import com.lumina.stream.ui.components.GradientActionButton
import com.lumina.stream.ui.components.GradientCategoryPill
import com.lumina.stream.ui.components.HotstarPosterCard
import com.lumina.stream.ui.theme.LuminaGradients
import kotlin.random.Random

@Composable
fun HomeTab(
    shows: List<CatalogShow>,
    recommendations: List<RecommendedItem>,
    likedSlugs: Set<String>,
    savedSlugs: Set<String>,
    history: Map<String, WatchHistoryEntry>,
    shuffleSeed: Long,
    isBusy: Boolean,
    isDarkTheme: Boolean,
    onReshuffle: () -> Unit,
    onToggleTheme: () -> Unit,
    onRefreshCatalog: () -> Unit,
    onPlayShow: (CatalogShow) -> Unit,
    onToggleLike: (MediaItem) -> Unit,
    onToggleSave: (MediaItem) -> Unit
) {
    var selectedCategory by remember { mutableStateOf("All") }

    val shuffledShows = remember(shows, shuffleSeed) {
        shows.shuffled(Random(shuffleSeed))
    }

    val categories = remember(shows) {
        listOf("All") + shows.map { it.category }.distinct()
    }

    val filteredShows = remember(shuffledShows, selectedCategory) {
        if (selectedCategory == "All") shuffledShows
        else shuffledShows.filter { it.category == selectedCategory }
    }

    val heroShow = shuffledShows.firstOrNull()

    val continueShows = remember(shows, history) {
        val seenShowIds = mutableSetOf<String>()
        history.values
            .filter { it.positionMs > 2000L }
            .sortedByDescending { it.lastWatchedAt }
            .mapNotNull { h ->
                shows.find { show -> show.episodes.any { it.slug == h.slug } }?.takeIf {
                    seenShowIds.add(it.id)
                }
            }
    }

    val accents = listOf(
        LuminaGradients.Prism,
        LuminaGradients.Ocean,
        LuminaGradients.Sunset,
        LuminaGradients.VioletGlow,
        LuminaGradients.Emerald
    )

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .statusBarsPadding()
    ) {
        // Clean Brand Header with Visual Action Orbs (Shuffle, Sync, Day/Night)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Image(
                    painter = painterResource(id = R.drawable.lumina_logo),
                    contentDescription = "LUMINA Logo",
                    contentScale = ContentScale.Crop,
                    modifier = Modifier
                        .size(38.dp)
                        .clip(RoundedCornerShape(12.dp))
                )
                Spacer(modifier = Modifier.width(10.dp))
                Text(
                    text = "LUMINA",
                    style = MaterialTheme.typography.titleLarge
                )
            }

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                CreativeIconBadge(
                    icon = Icons.Rounded.Shuffle,
                    brush = LuminaGradients.Sunset,
                    contentDescription = "Shuffle",
                    onClick = onReshuffle
                )
                CreativeIconBadge(
                    icon = Icons.Rounded.Sync,
                    brush = LuminaGradients.Ocean,
                    contentDescription = "Sync",
                    onClick = onRefreshCatalog
                )
                CreativeIconBadge(
                    icon = if (isDarkTheme) Icons.Rounded.LightMode else Icons.Rounded.DarkMode,
                    brush = if (isDarkTheme) LuminaGradients.Emerald else LuminaGradients.VioletGlow,
                    contentDescription = "Theme",
                    onClick = onToggleTheme
                )
            }
        }

        if (isBusy) {
            LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
        }

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(bottom = 104.dp)
        ) {
            // JioHotstar-style Full Visual Hero Poster (NO text clutter!)
            heroShow?.let { hero ->
                val heroPrimary = hero.primaryItem
                val heroLiked = hero.episodes.any { likedSlugs.contains(it.slug) }
                val heroSaved = hero.episodes.any { savedSlugs.contains(it.slug) }

                item {
                    Spacer(modifier = Modifier.height(4.dp))
                    Card(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp)
                            .clip(RoundedCornerShape(26.dp))
                            .clickable { onPlayShow(hero) },
                        border = BorderStroke(1.5.dp, LuminaGradients.Prism),
                        elevation = CardDefaults.cardElevation(defaultElevation = 8.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .aspectRatio(0.86f)
                        ) {
                            AsyncImage(
                                model = hero.posterUrl,
                                contentDescription = hero.title,
                                contentScale = ContentScale.Crop,
                                modifier = Modifier.fillMaxSize()
                            )
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .height(130.dp)
                                    .align(Alignment.BottomCenter)
                                    .background(
                                        Brush.verticalGradient(
                                            colors = listOf(Color.Transparent, Color(0xEC060914))
                                        )
                                    )
                            )

                            // Minimal visual pill (Seasons / Quality)
                            Box(
                                modifier = Modifier
                                    .align(Alignment.TopStart)
                                    .padding(14.dp)
                                    .clip(RoundedCornerShape(999.dp))
                                    .background(LuminaGradients.Sunset)
                                    .padding(horizontal = 12.dp, vertical = 5.dp)
                            ) {
                                Text(
                                    text = if (hero.isSeries) {
                                        "${hero.seasons.size} Seasons • ${hero.episodes.size} Ep"
                                    } else {
                                        hero.quality
                                    },
                                    color = Color.White,
                                    style = MaterialTheme.typography.labelSmall
                                )
                            }

                            // Big Universal Play + Like + Save actions at bottom
                            Row(
                                modifier = Modifier
                                    .align(Alignment.BottomCenter)
                                    .fillMaxWidth()
                                    .padding(16.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(10.dp)
                            ) {
                                GradientActionButton(
                                    text = "Watch",
                                    icon = Icons.Rounded.PlayArrow,
                                    brush = LuminaGradients.Prism,
                                    modifier = Modifier.weight(1f),
                                    onClick = { onPlayShow(hero) }
                                )
                                Box(
                                    modifier = Modifier
                                        .size(46.dp)
                                        .clip(CircleShape)
                                        .background(Color(0x55FFFFFF)),
                                    contentAlignment = Alignment.Center
                                ) {
                                    IconButton(onClick = { onToggleLike(heroPrimary) }) {
                                        Icon(
                                            imageVector = if (heroLiked) Icons.Rounded.Favorite else Icons.Rounded.FavoriteBorder,
                                            contentDescription = "Like",
                                            tint = if (heroLiked) Color(0xFFFF4D79) else Color.White
                                        )
                                    }
                                }
                                Box(
                                    modifier = Modifier
                                        .size(46.dp)
                                        .clip(CircleShape)
                                        .background(Color(0x55FFFFFF)),
                                    contentAlignment = Alignment.Center
                                ) {
                                    IconButton(onClick = { onToggleSave(heroPrimary) }) {
                                        Icon(
                                            imageVector = if (heroSaved) Icons.Rounded.Bookmark else Icons.Rounded.BookmarkBorder,
                                            contentDescription = "Save",
                                            tint = if (heroSaved) Color(0xFF60A5FA) else Color.White
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // Picked For You (Pure Visual Posters Rail — No Cluttered Titles Below)
            if (recommendations.isNotEmpty()) {
                item {
                    Spacer(modifier = Modifier.height(20.dp))
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Box(
                            modifier = Modifier
                                .size(26.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(LuminaGradients.VioletGlow),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.AutoAwesome,
                                contentDescription = null,
                                tint = Color.White,
                                modifier = Modifier.size(15.dp)
                            )
                        }
                        Spacer(modifier = Modifier.width(8.dp))
                        Text(
                            text = "For You",
                            style = MaterialTheme.typography.titleMedium
                        )
                    }
                    Spacer(modifier = Modifier.height(10.dp))
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = 16.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        itemsIndexed(recommendations, key = { _, r -> "rec_${r.show.id}" }) { idx, rec ->
                            HotstarPosterCard(
                                show = rec.show,
                                isLiked = rec.show.episodes.any { likedSlugs.contains(it.slug) },
                                isSaved = rec.show.episodes.any { savedSlugs.contains(it.slug) },
                                badgeText = rec.reason,
                                accentBrush = accents[idx % accents.size],
                                modifier = Modifier.width(156.dp),
                                onPlay = { onPlayShow(rec.show) },
                                onToggleLike = { onToggleLike(rec.show.primaryItem) },
                                onToggleSave = { onToggleSave(rec.show.primaryItem) }
                            )
                        }
                    }
                }
            }

            // Continue Watching Poster Strip
            if (continueShows.isNotEmpty()) {
                item {
                    Spacer(modifier = Modifier.height(20.dp))
                    Text(
                        text = "Continue",
                        style = MaterialTheme.typography.titleMedium,
                        modifier = Modifier.padding(horizontal = 16.dp)
                    )
                    Spacer(modifier = Modifier.height(10.dp))
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = 16.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        items(continueShows, key = { "cont_${it.id}" }) { show ->
                            HotstarPosterCard(
                                show = show,
                                isLiked = show.episodes.any { likedSlugs.contains(it.slug) },
                                isSaved = show.episodes.any { savedSlugs.contains(it.slug) },
                                badgeText = "▶ Resume",
                                progressFraction = 0.45f,
                                accentBrush = LuminaGradients.Sunset,
                                modifier = Modifier.width(150.dp),
                                onPlay = { onPlayShow(show) },
                                onToggleLike = { onToggleLike(show.primaryItem) },
                                onToggleSave = { onToggleSave(show.primaryItem) }
                            )
                        }
                    }
                }
            }

            // Category Filter Pills
            item {
                Spacer(modifier = Modifier.height(20.dp))
                LazyRow(
                    contentPadding = PaddingValues(horizontal = 16.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    items(categories) { cat ->
                        GradientCategoryPill(
                            label = cat,
                            selected = selectedCategory == cat,
                            onClick = { selectedCategory = cat }
                        )
                    }
                }
                Spacer(modifier = Modifier.height(12.dp))
            }

            // 2-Column JioHotstar Pure Poster Grid (Shuffled, Zero Text Clutter!)
            val rows = filteredShows.chunked(2)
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
                            accentBrush = accents[(rowIdx * 2 + colIdx) % accents.size],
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
