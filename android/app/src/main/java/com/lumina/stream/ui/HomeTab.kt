package com.lumina.stream.ui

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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.DarkMode
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.LightMode
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.outlined.BookmarkBorder
import androidx.compose.material.icons.outlined.FavoriteBorder
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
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
import com.lumina.stream.ui.components.MediaListCard
import com.lumina.stream.ui.components.RecommendationRailCard

@OptIn(ExperimentalMaterial3Api::class)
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

    Column(modifier = Modifier.fillMaxSize()) {
        TopAppBar(
            title = {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Image(
                        painter = painterResource(id = R.drawable.lumina_logo),
                        contentDescription = "LUMINA Logo",
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .size(34.dp)
                            .clip(RoundedCornerShape(9.dp))
                    )
                    Spacer(modifier = Modifier.width(10.dp))
                    Text(
                        text = "LUMINA",
                        fontWeight = FontWeight.ExtraBold,
                        style = MaterialTheme.typography.titleLarge
                    )
                }
            },
            actions = {
                IconButton(onClick = onRefreshCatalog) {
                    Icon(Icons.Default.Refresh, contentDescription = "Sync Live Catalog")
                }
                IconButton(onClick = onToggleTheme) {
                    Icon(
                        imageVector = if (isDarkTheme) Icons.Default.LightMode else Icons.Default.DarkMode,
                        contentDescription = "Toggle Theme"
                    )
                }
            }
        )

        if (isBusy) {
            LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
        }

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(bottom = 20.dp)
        ) {
            liveUpdateBanner?.let { msg ->
                item {
                    Surface(
                        color = MaterialTheme.colorScheme.surfaceVariant,
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 6.dp)
                    ) {
                        Text(
                            text = msg,
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier.padding(10.dp)
                        )
                    }
                }
            }

            heroItem?.let { hero ->
                val heroLiked = likedSlugs.contains(hero.slug)
                val heroSaved = savedSlugs.contains(hero.slug)
                val heroReason = recommendations.firstOrNull { it.item.slug == hero.slug }?.reason

                item {
                    Spacer(modifier = Modifier.height(6.dp))
                    Card(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp)
                            .clip(RoundedCornerShape(20.dp))
                            .clickable { onPlayItem(hero) },
                        elevation = CardDefaults.cardElevation(defaultElevation = 4.dp)
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .aspectRatio(16f / 10f)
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
                                            colors = listOf(Color.Transparent, Color(0xDD080B16))
                                        )
                                    )
                            )
                            Column(
                                modifier = Modifier
                                    .align(Alignment.BottomStart)
                                    .padding(16.dp)
                            ) {
                                Surface(
                                    color = MaterialTheme.colorScheme.primary,
                                    shape = RoundedCornerShape(6.dp)
                                ) {
                                    Text(
                                        text = heroReason ?: "${hero.badge} • ${hero.quality}",
                                        color = Color.White,
                                        style = MaterialTheme.typography.labelSmall,
                                        fontWeight = FontWeight.Bold,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                                    )
                                }
                                Spacer(modifier = Modifier.height(6.dp))
                                Text(
                                    text = hero.title,
                                    color = Color.White,
                                    style = MaterialTheme.typography.headlineSmall,
                                    fontWeight = FontWeight.ExtraBold
                                )
                                Text(
                                    text = hero.subtitle,
                                    color = Color(0xFFD6E2FF),
                                    style = MaterialTheme.typography.bodySmall,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                Spacer(modifier = Modifier.height(10.dp))
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    Button(onClick = { onPlayItem(hero) }) {
                                        Icon(Icons.Default.PlayArrow, contentDescription = null)
                                        Spacer(modifier = Modifier.width(4.dp))
                                        Text("Watch Now")
                                    }
                                    Surface(
                                        color = Color(0x66FFFFFF),
                                        shape = RoundedCornerShape(12.dp)
                                    ) {
                                        IconButton(onClick = { onToggleLike(hero) }) {
                                            Icon(
                                                imageVector = if (heroLiked) Icons.Filled.Favorite else Icons.Outlined.FavoriteBorder,
                                                contentDescription = "Like",
                                                tint = if (heroLiked) Color(0xFFFF6B6B) else Color.White
                                            )
                                        }
                                    }
                                    Surface(
                                        color = Color(0x66FFFFFF),
                                        shape = RoundedCornerShape(12.dp)
                                    ) {
                                        IconButton(onClick = { onToggleSave(hero) }) {
                                            Icon(
                                                imageVector = if (heroSaved) Icons.Filled.Bookmark else Icons.Outlined.BookmarkBorder,
                                                contentDescription = "Save",
                                                tint = if (heroSaved) Color(0xFF93C5FD) else Color.White
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // Personalized Suggestions Row (Learned from activity)
            if (recommendations.isNotEmpty()) {
                item {
                    Spacer(modifier = Modifier.height(18.dp))
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            imageVector = Icons.Default.AutoAwesome,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.secondary,
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(
                            text = "Picked For You",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold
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

            // Continue Watching Row
            if (continueItems.isNotEmpty()) {
                item {
                    Spacer(modifier = Modifier.height(18.dp))
                    Text(
                        text = "Continue Watching",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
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
                        onPlay = { onPlayItem(item) },
                        onToggleLike = { onToggleLike(item) },
                        onToggleSave = { onToggleSave(item) }
                    )
                }
            }

            // Category Filter & Full Catalog
            item {
                Spacer(modifier = Modifier.height(18.dp))
                Text(
                    text = "Browse Catalog",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.padding(horizontal = 16.dp)
                )
                Spacer(modifier = Modifier.height(8.dp))
                LazyRow(
                    contentPadding = PaddingValues(horizontal = 16.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    items(categories) { cat ->
                        FilterChip(
                            selected = selectedCategory == cat,
                            onClick = { selectedCategory = cat },
                            label = { Text(cat) }
                        )
                    }
                }
                Spacer(modifier = Modifier.height(6.dp))
            }

            items(filtered, key = { "cat_${it.slug}" }) { item ->
                MediaListCard(
                    item = item,
                    isLiked = likedSlugs.contains(item.slug),
                    isSaved = savedSlugs.contains(item.slug),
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
