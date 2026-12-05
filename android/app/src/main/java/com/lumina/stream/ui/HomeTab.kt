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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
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
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.lumina.stream.R
import com.lumina.stream.data.CatalogDatabase
import com.lumina.stream.data.MediaItem
import com.lumina.stream.data.RecommendedItem
import com.lumina.stream.data.WatchHistoryEntry
import com.lumina.stream.ui.components.CreativeIconBadge
import com.lumina.stream.ui.components.GradientActionButton
import com.lumina.stream.ui.components.GradientCategoryPill
import com.lumina.stream.ui.components.MediaListCard
import com.lumina.stream.ui.components.RecommendationRailCard
import com.lumina.stream.ui.theme.LuminaGradients

@Composable
fun HomeTab(
    catalog: CatalogDatabase,
    recommendations: List<RecommendedItem>,
    likedSlugs: Set<String>,
    savedSlugs: Set<String>,
    history: Map<String, WatchHistoryEntry>,
    isBusy: Boolean,
    isDarkTheme: Boolean,
    liveUpdateBanner: String?,
    onToggleTheme: () -> Unit,
    onRefreshCatalog: () -> Unit,
    onPlayItem: (MediaItem) -> Unit,
    onToggleLike: (MediaItem) -> Unit,
    onToggleSave: (MediaItem) -> Unit
) {
    var selectedCategory by remember { mutableStateOf("All") }

    val categories = remember(catalog.items) {
        listOf("All") + catalog.items.map { it.category }.distinct()
    }

    val filtered = remember(catalog.items, selectedCategory) {
        if (selectedCategory == "All") catalog.items
        else catalog.items.filter { it.category == selectedCategory }
    }

    val continueItems = remember(catalog.items, history) {
        history.values
            .filter { it.positionMs > 2000L }
            .sortedByDescending { it.lastWatchedAt }
            .mapNotNull { h -> catalog.items.find { it.slug == h.slug }?.let { it to h } }
    }

    val heroItem = recommendations.firstOrNull()?.item ?: catalog.items.firstOrNull()

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
    ) {
        // Creative Colorful Top App Header
        Surface(
            color = MaterialTheme.colorScheme.surface,
            shadowElevation = 2.dp
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Image(
                        painter = painterResource(id = R.drawable.lumina_logo),
                        contentDescription = "LUMINA Logo",
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .size(40.dp)
                            .clip(RoundedCornerShape(12.dp))
                    )
                    Spacer(modifier = Modifier.width(10.dp))
                    Column {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                text = "LUMINA",
                                fontWeight = FontWeight.ExtraBold,
                                style = MaterialTheme.typography.titleLarge
                            )
                            Spacer(modifier = Modifier.width(8.dp))
                            Box(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(999.dp))
                                    .background(LuminaGradients.Emerald)
                                    .padding(horizontal = 8.dp, vertical = 2.dp)
                            ) {
                                Text(
                                    text = "LIVE",
                                    color = Color.White,
                                    style = MaterialTheme.typography.labelSmall,
                                    fontWeight = FontWeight.ExtraBold
                                )
                            }
                        }
                        Text(
                            text = "Curated Cinema • ${catalog.items.size} Titles",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    CreativeIconBadge(
                        icon = Icons.Rounded.Sync,
                        brush = LuminaGradients.Ocean,
                        contentDescription = "Sync Live Catalog",
                        onClick = onRefreshCatalog
                    )
                    CreativeIconBadge(
                        icon = if (isDarkTheme) Icons.Rounded.LightMode else Icons.Rounded.DarkMode,
                        brush = if (isDarkTheme) LuminaGradients.Sunset else LuminaGradients.VioletGlow,
                        contentDescription = "Toggle Theme",
                        onClick = onToggleTheme
                    )
                }
            }
        }

        if (isBusy) {
            LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
        }

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(bottom = 24.dp)
        ) {
            liveUpdateBanner?.let { msg ->
                item {
                    Surface(
                        color = MaterialTheme.colorScheme.surfaceVariant,
                        shape = RoundedCornerShape(12.dp),
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 8.dp)
                    ) {
                        Text(
                            text = msg,
                            style = MaterialTheme.typography.bodySmall,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier.padding(11.dp)
                        )
                    }
                }
            }

            // Colorful Hero Spotlight Card
            heroItem?.let { hero ->
                val heroLiked = likedSlugs.contains(hero.slug)
                val heroSaved = savedSlugs.contains(hero.slug)
                val heroReason = recommendations.firstOrNull { it.item.slug == hero.slug }?.reason

                item {
                    Spacer(modifier = Modifier.height(10.dp))
                    Card(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp)
                            .clip(RoundedCornerShape(24.dp))
                            .clickable { onPlayItem(hero) },
                        border = BorderStroke(1.5.dp, LuminaGradients.Prism),
                        elevation = CardDefaults.cardElevation(defaultElevation = 8.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .aspectRatio(16f / 11f)
                        ) {
                            AsyncImage(
                                model = hero.posterUrl,
                                contentDescription = hero.title,
                                contentScale = ContentScale.Crop,
                                modifier = Modifier.fillMaxSize()
                            )
                            Box(
                                modifier = Modifier
                                    .fillMaxSize()
                                    .background(
                                        Brush.verticalGradient(
                                            colors = listOf(
                                                Color(0x22000000),
                                                Color(0x660B1020),
                                                Color(0xEE080B16)
                                            )
                                        )
                                    )
                            )
                            Column(
                                modifier = Modifier
                                    .align(Alignment.BottomStart)
                                    .padding(16.dp)
                            ) {
                                Box(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(999.dp))
                                        .background(LuminaGradients.Sunset)
                                        .padding(horizontal = 10.dp, vertical = 4.dp)
                                ) {
                                    Text(
                                        text = heroReason ?: "${hero.badge} • ${hero.quality}",
                                        color = Color.White,
                                        style = MaterialTheme.typography.labelSmall,
                                        fontWeight = FontWeight.ExtraBold
                                    )
                                }
                                Spacer(modifier = Modifier.height(8.dp))
                                Text(
                                    text = hero.title,
                                    color = Color.White,
                                    style = MaterialTheme.typography.headlineSmall,
                                    fontWeight = FontWeight.ExtraBold
                                )
                                Text(
                                    text = hero.subtitle,
                                    color = Color(0xFFE0E7FF),
                                    style = MaterialTheme.typography.bodySmall,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                Spacer(modifier = Modifier.height(12.dp))
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                                ) {
                                    GradientActionButton(
                                        text = "Watch Now",
                                        icon = Icons.Rounded.PlayArrow,
                                        brush = LuminaGradients.Prism,
                                        onClick = { onPlayItem(hero) }
                                    )
                                    Box(
                                        modifier = Modifier
                                            .size(42.dp)
                                            .clip(CircleShape)
                                            .background(Color(0x44FFFFFF)),
                                        contentAlignment = Alignment.Center
                                    ) {
                                        IconButton(onClick = { onToggleLike(hero) }) {
                                            Icon(
                                                imageVector = if (heroLiked) Icons.Rounded.Favorite else Icons.Rounded.FavoriteBorder,
                                                contentDescription = "Like",
                                                tint = if (heroLiked) Color(0xFFFF4D79) else Color.White
                                            )
                                        }
                                    }
                                    Box(
                                        modifier = Modifier
                                            .size(42.dp)
                                            .clip(CircleShape)
                                            .background(Color(0x44FFFFFF)),
                                        contentAlignment = Alignment.Center
                                    ) {
                                        IconButton(onClick = { onToggleSave(hero) }) {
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
            }

            // Picked For You Row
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
                                .size(28.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(LuminaGradients.VioletGlow),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.AutoAwesome,
                                contentDescription = null,
                                tint = Color.White,
                                modifier = Modifier.size(16.dp)
                            )
                        }
                        Spacer(modifier = Modifier.width(8.dp))
                        Text(
                            text = "Picked For You",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.ExtraBold
                        )
                    }
                    Spacer(modifier = Modifier.height(10.dp))
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = 16.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        items(recommendations, key = { "rec_${it.item.slug}" }) { rec ->
                            RecommendationRailCard(
                                item = rec.item,
                                reason = rec.reason,
                                isLiked = likedSlugs.contains(rec.item.slug),
                                isSaved = savedSlugs.contains(rec.item.slug),
                                onPlay = { onPlayItem(rec.item) },
                                onToggleLike = { onToggleLike(rec.item) },
                                onToggleSave = { onToggleSave(rec.item) }
                            )
                        }
                    }
                }
            }

            // Continue Watching
            if (continueItems.isNotEmpty()) {
                item {
                    Spacer(modifier = Modifier.height(20.dp))
                    Text(
                        text = "Continue Watching",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.ExtraBold,
                        modifier = Modifier.padding(horizontal = 16.dp)
                    )
                    Spacer(modifier = Modifier.height(8.dp))
                }
                items(continueItems, key = { "cont_${it.first.slug}" }) { (item, hist) ->
                    MediaListCard(
                        item = item,
                        isLiked = likedSlugs.contains(item.slug),
                        isSaved = savedSlugs.contains(item.slug),
                        resumeLabel = "Resume ${formatMs(hist.positionMs)}",
                        accentBrush = LuminaGradients.Sunset,
                        onPlay = { onPlayItem(item) },
                        onToggleLike = { onToggleLike(item) },
                        onToggleSave = { onToggleSave(item) }
                    )
                }
            }

            // Colorful Category Filter & All Titles
            item {
                Spacer(modifier = Modifier.height(20.dp))
                Text(
                    text = "Explore Collection",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.ExtraBold,
                    modifier = Modifier.padding(horizontal = 16.dp)
                )
                Spacer(modifier = Modifier.height(10.dp))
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
                Spacer(modifier = Modifier.height(8.dp))
            }

            items(filtered, key = { "cat_${it.slug}" }) { item ->
                MediaListCard(
                    item = item,
                    isLiked = likedSlugs.contains(item.slug),
                    isSaved = savedSlugs.contains(item.slug),
                    accentBrush = if (item.category == "Music Cinema") {
                        LuminaGradients.VioletGlow
                    } else {
                        LuminaGradients.Ocean
                    },
                    onPlay = { onPlayItem(item) },
                    onToggleLike = { onToggleLike(item) },
                    onToggleSave = { onToggleSave(item) }
                )
            }
        }
    }
}

private fun formatMs(ms: Long): String {
    val totalSec = ms / 1000L
    val hrs = totalSec / 3600
    val mins = (totalSec % 3600) / 60
    val secs = totalSec % 60
    return if (hrs > 0) "%d:%02d:%02d".format(hrs, mins, secs) else "%d:%02d".format(mins, secs)
}
