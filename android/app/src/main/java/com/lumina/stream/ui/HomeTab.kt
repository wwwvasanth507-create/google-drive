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
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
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
import androidx.compose.runtime.LaunchedEffect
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
import com.lumina.stream.data.CatalogShow
import com.lumina.stream.data.MediaItem
import com.lumina.stream.data.RecommendationEngine
import com.lumina.stream.data.RecommendedItem
import com.lumina.stream.data.WatchHistoryEntry
import com.lumina.stream.ui.components.CreativeIconBadge
import com.lumina.stream.ui.components.GradientActionButton
import com.lumina.stream.ui.components.GradientCategoryPill
import com.lumina.stream.ui.components.HotstarPosterCard
import com.lumina.stream.ui.components.SectionSearchBar
import com.lumina.stream.ui.components.ServerStatusPill
import com.lumina.stream.ui.theme.LuminaGradients
import kotlinx.coroutines.delay

@Composable
fun HomeTab(
    shows: List<CatalogShow>,
    heroTitle: String = "This Week Special",
    heroSlugs: List<String> = emptyList(),
    recommendations: List<RecommendedItem>,
    likedSlugs: Set<String>,
    savedSlugs: Set<String>,
    history: Map<String, WatchHistoryEntry>,
    isBusy: Boolean,
    isDarkTheme: Boolean,
    onOpenServerConsole: () -> Unit = {},
    onOpenYouTubeTab: () -> Unit = {},
    onSearchSignal: (String) -> Unit = {},
    onReshuffle: () -> Unit,
    onToggleTheme: () -> Unit,
    onRefreshCatalog: () -> Unit,
    onPlayShow: (CatalogShow) -> Unit,
    onToggleLike: (MediaItem) -> Unit,
    onToggleSave: (MediaItem) -> Unit
) {
    var selectedCategory by remember { mutableStateOf("All") }
    var searchQuery by remember { mutableStateOf("") }

    // Exclude Music & Kids from main Home feed (each has its own dedicated tab & search)
    val homeVideoShows = remember(shows) {
        shows.filterNot {
            RecommendationEngine.isSongItem(it.primaryItem) ||
                RecommendationEngine.isKidsItem(it.primaryItem)
        }
    }

    val homeRecommendations = remember(recommendations) {
        recommendations.filterNot {
            RecommendationEngine.isSongItem(it.show.primaryItem) ||
                RecommendationEngine.isKidsItem(it.show.primaryItem)
        }
    }

    // Per-user personalized ordering on Home (never identical raw JSON order across users)
    val personalizedHomeShows = remember(homeVideoShows, homeRecommendations) {
        if (homeRecommendations.isNotEmpty()) {
            homeRecommendations.map { it.show }
        } else {
            homeVideoShows
        }
    }

    val categories = remember(homeVideoShows) {
        listOf("All") + homeVideoShows.map { it.category }.distinct()
    }

    val filteredShows = remember(personalizedHomeShows, selectedCategory, searchQuery) {
        val q = searchQuery.trim().lowercase()
        personalizedHomeShows.filter { show ->
            val catOk = selectedCategory == "All" || show.category == selectedCategory
            val qOk = q.isEmpty() ||
                show.title.lowercase().contains(q) ||
                show.category.lowercase().contains(q) ||
                show.episodes.any { ep ->
                    ep.tags.any { it.lowercase().contains(q) } ||
                        ep.title.lowercase().contains(q)
                }
            catOk && qOk
        }
    }

    // Match heroSlugs across ALL shows (including Music / Kids / Movies / Anime configured in catalog.json)
    val heroList = remember(shows, homeVideoShows, heroSlugs) {
        if (heroSlugs.isNotEmpty()) {
            val matched = mutableListOf<CatalogShow>()
            heroSlugs.forEach { target ->
                val cleanTarget = target.trim()
                val found = shows.find { show ->
                    show.id.equals(cleanTarget, ignoreCase = true) ||
                        show.episodes.any { it.slug.equals(cleanTarget, ignoreCase = true) }
                }
                if (found != null && matched.none { it.id == found.id }) {
                    matched.add(found)
                }
            }
            if (matched.isNotEmpty()) matched else homeVideoShows.take(3)
        } else {
            val featured = homeVideoShows.filter { it.primaryItem.featured }
            if (featured.isNotEmpty()) featured else homeVideoShows.take(3)
        }
    }
    val heroPagerState = rememberPagerState(pageCount = { heroList.size.coerceAtLeast(1) })

    LaunchedEffect(heroList.size) {
        if (heroList.isNotEmpty() && heroPagerState.currentPage >= heroList.size) {
            heroPagerState.scrollToPage(0)
        }
    }

    LaunchedEffect(heroPagerState.currentPage, heroPagerState.isScrollInProgress, heroList.size) {
        if (heroList.size > 1 && !heroPagerState.isScrollInProgress) {
            delay(4500L)
            val nextPage = (heroPagerState.currentPage + 1) % heroList.size
            heroPagerState.animateScrollToPage(nextPage)
        }
    }

    val continueShows = remember(homeVideoShows, history) {
        val seenShowIds = mutableSetOf<String>()
        history.values
            .filter { it.watchCount > 0 || it.positionMs > 0L }
            .sortedByDescending { it.lastWatchedAt }
            .mapNotNull { h ->
                homeVideoShows.find { show -> show.episodes.any { it.slug == h.slug } }?.takeIf {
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
                    style = MaterialTheme.typography.titleLarge,
                    color = MaterialTheme.colorScheme.onBackground
                )
                Spacer(modifier = Modifier.width(6.dp))
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .background(LuminaGradients.Prism)
                        .padding(horizontal = 6.dp, vertical = 2.dp)
                ) {
                    Text(
                        text = "PRO",
                        color = Color.White,
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.ExtraBold
                    )
                }
            }

            Row(
                horizontalArrangement = Arrangement.spacedBy(7.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                ServerStatusPill(onClick = onOpenServerConsole)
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
            // Dedicated Home Search Bar
            item {
                SectionSearchBar(
                    query = searchQuery,
                    onQueryChange = { next ->
                        searchQuery = next
                        if (next.trim().length >= 2) onSearchSignal(next)
                    },
                    placeholder = "Search movies, anime & comedy...",
                    accentBrush = LuminaGradients.Prism,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp)
                )
            }

            // Built-in In-App YouTube Banner Shortcut
            if (searchQuery.isBlank()) {
                item {
                    Card(
                        shape = RoundedCornerShape(16.dp),
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                        border = BorderStroke(1.dp, Color(0xFFFF2D55).copy(alpha = 0.35f)),
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 4.dp)
                            .clip(RoundedCornerShape(16.dp))
                            .clickable { onOpenYouTubeTab() }
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 14.dp, vertical = 11.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier.weight(1f)
                            ) {
                                Box(
                                    modifier = Modifier
                                        .size(34.dp)
                                        .clip(RoundedCornerShape(10.dp))
                                        .background(LuminaGradients.YouTubeCrimson),
                                    contentAlignment = Alignment.Center
                                ) {
                                    Icon(
                                        imageVector = Icons.Rounded.PlayArrow,
                                        contentDescription = null,
                                        tint = Color.White,
                                        modifier = Modifier.size(20.dp)
                                    )
                                }
                                Spacer(modifier = Modifier.width(10.dp))
                                Column {
                                    Text(
                                        text = "In-App YouTube Studio",
                                        style = MaterialTheme.typography.titleSmall,
                                        fontWeight = FontWeight.ExtraBold,
                                        color = MaterialTheme.colorScheme.onSurface
                                    )
                                    Text(
                                        text = "Search & watch any YouTube video inside LUMINA Player",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                            }
                            Text(
                                text = "OPEN",
                                color = Color(0xFFFF375F),
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.ExtraBold
                            )
                        }
                    }
                }
            }

            // Custom Live-Configurable Top Hero Carousel (e.g. "Today" / "This Week Special")
            if (heroList.isNotEmpty() && searchQuery.isBlank()) {
                item {
                    Spacer(modifier = Modifier.height(6.dp))
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(999.dp))
                                .background(LuminaGradients.Sunset)
                                .padding(horizontal = 12.dp, vertical = 5.dp)
                        ) {
                            Text(
                                text = "★ $heroTitle",
                                color = Color.White,
                                style = MaterialTheme.typography.labelLarge,
                                fontWeight = FontWeight.ExtraBold
                            )
                        }
                        if (heroList.size > 1) {
                            Text(
                                text = "${heroPagerState.currentPage + 1} / ${heroList.size}",
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                style = MaterialTheme.typography.labelMedium
                            )
                        }
                    }
                    HorizontalPager(
                        state = heroPagerState,
                        contentPadding = PaddingValues(horizontal = 16.dp),
                        pageSpacing = 12.dp
                    ) { page ->
                        val hero = heroList[page]
                        val heroPrimary = hero.primaryItem
                        val heroLiked = hero.episodes.any { likedSlugs.contains(it.slug) }
                        val heroSaved = hero.episodes.any { savedSlugs.contains(it.slug) }

                        Card(
                            modifier = Modifier
                                .fillMaxWidth()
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
                                    model = hero.bannerUrl.ifBlank { hero.posterUrl },
                                    contentDescription = hero.title,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier.fillMaxSize()
                                )
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .height(175.dp)
                                        .align(Alignment.BottomCenter)
                                        .background(
                                            Brush.verticalGradient(
                                                colors = listOf(Color.Transparent, Color(0xF2060914))
                                            )
                                        )
                                )

                                Column(
                                    modifier = Modifier
                                        .align(Alignment.BottomCenter)
                                        .fillMaxWidth()
                                        .padding(16.dp)
                                ) {
                                    Text(
                                        text = hero.title,
                                        color = Color.White,
                                        style = MaterialTheme.typography.headlineSmall,
                                        fontWeight = FontWeight.ExtraBold,
                                        maxLines = 2,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    Spacer(modifier = Modifier.height(10.dp))
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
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

                    if (heroList.size > 1) {
                        Spacer(modifier = Modifier.height(10.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.Center,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            repeat(heroList.size) { idx ->
                                val active = heroPagerState.currentPage == idx
                                Box(
                                    modifier = Modifier
                                        .padding(horizontal = 3.dp)
                                        .height(6.dp)
                                        .width(if (active) 20.dp else 6.dp)
                                        .clip(CircleShape)
                                        .background(
                                            if (active) MaterialTheme.colorScheme.primary
                                            else MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.35f)
                                        )
                                )
                            }
                        }
                    }
                }
            }

            // Picked For You (Pure Visual Posters Rail — No Cluttered Titles Below)
            if (homeRecommendations.isNotEmpty() && searchQuery.isBlank()) {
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
                            style = MaterialTheme.typography.titleMedium,
                            color = MaterialTheme.colorScheme.onBackground
                        )
                    }
                    Spacer(modifier = Modifier.height(10.dp))
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = 16.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        itemsIndexed(homeRecommendations, key = { _, r -> "rec_${r.show.id}" }) { idx, rec ->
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
            if (continueShows.isNotEmpty() && searchQuery.isBlank()) {
                item {
                    Spacer(modifier = Modifier.height(20.dp))
                    Text(
                        text = "Continue",
                        style = MaterialTheme.typography.titleMedium,
                        color = MaterialTheme.colorScheme.onBackground,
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
                                badgeText = "▶ Watched",
                                progressFraction = 0f,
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
            if (filteredShows.isEmpty()) {
                item {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(32.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = if (searchQuery.isNotBlank()) "No matching videos found in Home" else "No videos available yet",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
            }
        }
    }
}
