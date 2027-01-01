package com.lumina.stream.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.material.icons.rounded.Bookmark
import androidx.compose.material.icons.rounded.BookmarkBorder
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.CloudDone
import androidx.compose.material.icons.rounded.CloudOff
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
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
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.lumina.stream.R
import com.lumina.stream.data.CatalogShow
import com.lumina.stream.data.MediaItem
import com.lumina.stream.data.NetworkStatus
import com.lumina.stream.data.SiteConfig
import com.lumina.stream.data.WatchProgressEntry
import com.lumina.stream.data.formatClock
import com.lumina.stream.ui.theme.LuminaColors
import com.lumina.stream.ui.theme.OutfitFamily

@Composable
fun HomeScreen(
    shows: List<CatalogShow>,
    categories: List<String>,
    selectedCategory: String,
    heroShow: CatalogShow?,
    siteConfig: SiteConfig,
    watchlistIds: Set<String>,
    progressMap: Map<String, WatchProgressEntry>,
    offlineCompletedSlugs: Set<String>,
    networkStatus: NetworkStatus,
    isSyncing: Boolean,
    onCategoryChange: (String) -> Unit,
    onPlayItem: (MediaItem, Long) -> Unit,
    onPlayShow: (CatalogShow) -> Unit,
    onToggleBookmark: (CatalogShow) -> Unit,
    onRemoveContinue: (String) -> Unit,
    onSyncNow: () -> Unit,
    modifier: Modifier = Modifier
) {
    val isTv = LocalIsTv.current
    var searchOpen by remember { mutableStateOf(false) }
    var searchQuery by remember { mutableStateOf("") }

    val filteredShows = remember(shows, selectedCategory, searchQuery) {
        val q = searchQuery.trim().lowercase()
        shows.filter { s ->
            val catOk = selectedCategory == "All" || s.category.equals(selectedCategory, ignoreCase = true)
            val qOk = q.isBlank() ||
                s.title.lowercase().contains(q) ||
                s.subtitle.lowercase().contains(q) ||
                s.category.lowercase().contains(q) ||
                s.primaryItem.tags.any { it.lowercase().contains(q) }
            catOk && qOk
        }
    }

    val continueItems = remember(shows, progressMap, siteConfig.resumePlaybackEnabled) {
        if (!siteConfig.resumePlaybackEnabled) return@remember emptyList()
        buildList {
            for (s in shows) {
                for (ep in s.episodes) {
                    val p = progressMap[ep.slug]
                    if (p != null && p.isResumable) {
                        add(Triple(s, ep, p))
                    }
                }
            }
        }.sortedByDescending { it.third.updatedAt }.take(12)
    }

    val showShelves = selectedCategory == "All" && searchQuery.isBlank()
    val gridCols = if (isTv) 4 else 2
    val hPad = if (isTv) 36.dp else 14.dp
    val gridRows = remember(filteredShows, gridCols) { filteredShows.chunked(gridCols) }

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(LuminaColors.BgPage)
    ) {
        // Sleek Sticky Top Bar
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(LuminaColors.BgGlass)
                .padding(horizontal = hPad, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Image(
                painter = painterResource(R.drawable.lumina_logo),
                contentDescription = "LUMINA",
                contentScale = ContentScale.Crop,
                modifier = Modifier
                    .size(32.dp)
                    .clip(RoundedCornerShape(9.dp))
            )
            Spacer(Modifier.width(10.dp))
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = siteConfig.brandName,
                    fontFamily = OutfitFamily,
                    fontWeight = FontWeight.ExtraBold,
                    fontSize = 18.sp,
                    color = LuminaColors.Ink
                )
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    Icon(
                        imageVector = if (networkStatus.isOnline) Icons.Rounded.CloudDone else Icons.Rounded.CloudOff,
                        contentDescription = null,
                        tint = if (networkStatus.isOnline) LuminaColors.Emerald else LuminaColors.RubyLight,
                        modifier = Modifier.size(11.dp)
                    )
                    Text(
                        text = if (networkStatus.isOnline) {
                            if (networkStatus.isWifi) "Online • Wi-Fi" else "Online • Mobile"
                        } else {
                            "Offline Mode"
                        },
                        fontSize = 10.sp,
                        color = LuminaColors.InkMuted
                    )
                }
            }
            IconButton(
                onClick = { searchOpen = !searchOpen },
                modifier = Modifier
                    .tvFocusRing(CircleShape, borderWidth = 2.dp)
                    .size(38.dp)
                    .clip(CircleShape)
                    .background(LuminaColors.BgSurface)
            ) {
                Icon(
                    imageVector = if (searchOpen) Icons.Rounded.Close else Icons.Rounded.Search,
                    contentDescription = "Search",
                    tint = LuminaColors.Ink,
                    modifier = Modifier.size(19.dp)
                )
            }
            Spacer(Modifier.width(6.dp))
            IconButton(
                onClick = onSyncNow,
                enabled = !isSyncing,
                modifier = Modifier
                    .tvFocusRing(CircleShape, borderWidth = 2.dp)
                    .size(38.dp)
                    .clip(CircleShape)
                    .background(LuminaColors.BgSurface)
            ) {
                Icon(
                    imageVector = Icons.Rounded.Refresh,
                    contentDescription = "Sync",
                    tint = if (isSyncing) LuminaColors.RubyLight else LuminaColors.Ink,
                    modifier = Modifier.size(19.dp)
                )
            }
        }

        if (searchOpen) {
            OutlinedTextField(
                value = searchQuery,
                onValueChange = { searchQuery = it },
                placeholder = { Text(siteConfig.searchPlaceholder, color = LuminaColors.InkMuted, fontSize = 13.sp) },
                singleLine = true,
                trailingIcon = {
                    if (searchQuery.isNotBlank()) {
                        IconButton(onClick = { searchQuery = "" }) {
                            Icon(Icons.Rounded.Close, contentDescription = "Clear", tint = LuminaColors.InkMuted)
                        }
                    }
                },
                colors = OutlinedTextFieldDefaults.colors(
                    focusedContainerColor = LuminaColors.BgSurface,
                    unfocusedContainerColor = LuminaColors.BgSurface,
                    focusedBorderColor = LuminaColors.Ruby,
                    unfocusedBorderColor = LuminaColors.Border,
                    focusedTextColor = LuminaColors.Ink,
                    unfocusedTextColor = LuminaColors.Ink
                ),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = hPad, vertical = 6.dp)
            )
        }

        // Ultra-smooth single LazyColumn (zero nested vertical scroll!)
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(top = 8.dp, bottom = if (isTv) 40.dp else 104.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp)
        ) {
            // Announcement Banner
            if (siteConfig.announcementEnabled && siteConfig.announcementText.isNotBlank()) {
                item(key = "announcement", contentType = "banner") {
                    Text(
                        text = siteConfig.announcementText,
                        color = LuminaColors.Ink,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = hPad)
                            .clip(RoundedCornerShape(12.dp))
                            .background(LuminaColors.Ruby.copy(alpha = 0.16f))
                            .border(1.dp, LuminaColors.Ruby.copy(alpha = 0.4f), RoundedCornerShape(12.dp))
                            .padding(horizontal = 12.dp, vertical = 9.dp)
                    )
                }
            }

            // Hero Card
            if (showShelves && heroShow != null) {
                item(key = "hero_${heroShow.id}", contentType = "hero") {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = hPad)
                            .height(if (isTv) 290.dp else 340.dp)
                            .clip(RoundedCornerShape(22.dp))
                            .border(1.dp, LuminaColors.Border, RoundedCornerShape(22.dp))
                            .then(if (isTv) Modifier else Modifier.clickable { onPlayShow(heroShow) })
                    ) {
                        AsyncImage(
                            model = if (isTv) {
                                heroShow.banner.ifBlank { heroShow.poster }
                            } else {
                                heroShow.poster.ifBlank { heroShow.banner }
                            },
                            contentDescription = heroShow.title,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize()
                        )
                        Box(
                            modifier = Modifier
                                .fillMaxSize()
                                .background(
                                    Brush.verticalGradient(
                                        listOf(
                                            Color.Transparent,
                                            Color(0x660A0A0D),
                                            Color(0xF50A0A0D)
                                        )
                                    )
                                )
                        )
                        Column(
                            modifier = Modifier
                                .align(if (isTv) Alignment.BottomStart else Alignment.BottomCenter)
                                .fillMaxWidth()
                                .padding(if (isTv) 26.dp else 18.dp),
                            horizontalAlignment = if (isTv) Alignment.Start else Alignment.CenterHorizontally
                        ) {
                            Text(
                                text = heroShow.primaryItem.heroBadge.ifBlank { "FEATURED" }.uppercase(),
                                color = Color.White,
                                fontSize = 10.sp,
                                fontWeight = FontWeight.ExtraBold,
                                modifier = Modifier
                                    .clip(RoundedCornerShape(50))
                                    .background(LuminaColors.Ruby)
                                    .padding(horizontal = 10.dp, vertical = 4.dp)
                            )
                            Spacer(Modifier.height(7.dp))
                            Text(
                                text = heroShow.title,
                                fontFamily = OutfitFamily,
                                fontWeight = FontWeight.ExtraBold,
                                fontSize = if (isTv) 30.sp else 24.sp,
                                color = Color.White,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                text = listOfNotNull(
                                    heroShow.category,
                                    heroShow.primaryItem.year.ifBlank { null },
                                    heroShow.quality.ifBlank { null }
                                ).joinToString(" • "),
                                color = Color.White.copy(alpha = 0.78f),
                                fontSize = if (isTv) 13.sp else 12.sp
                            )
                            Spacer(Modifier.height(12.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                                Button(
                                    onClick = { onPlayShow(heroShow) },
                                    colors = ButtonDefaults.buttonColors(
                                        containerColor = LuminaColors.CtaBg,
                                        contentColor = LuminaColors.CtaInk
                                    ),
                                    shape = RoundedCornerShape(50),
                                    contentPadding = PaddingValues(horizontal = 24.dp, vertical = 10.dp),
                                    modifier = Modifier.tvFocusRing(RoundedCornerShape(50), borderWidth = 2.5.dp, scaleOnFocus = 1.05f)
                                ) {
                                    Icon(Icons.Rounded.PlayArrow, contentDescription = null, modifier = Modifier.size(18.dp))
                                    Spacer(Modifier.width(4.dp))
                                    Text(if (heroShow.isSeries) "Watch Series" else "Play Now", fontWeight = FontWeight.Bold)
                                }
                                val isSaved = watchlistIds.contains(heroShow.id)
                                IconButton(
                                    onClick = { onToggleBookmark(heroShow) },
                                    modifier = Modifier
                                        .tvFocusRing(CircleShape, borderWidth = 2.5.dp)
                                        .size(44.dp)
                                        .clip(CircleShape)
                                        .background(Color.White.copy(alpha = 0.16f))
                                ) {
                                    Icon(
                                        imageVector = if (isSaved) Icons.Rounded.Bookmark else Icons.Rounded.BookmarkBorder,
                                        contentDescription = "Save",
                                        tint = if (isSaved) LuminaColors.Emerald else Color.White
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // Category Pills Rail
            item(key = "categories", contentType = "pills") {
                LazyRow(
                    contentPadding = PaddingValues(horizontal = hPad),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    items(categories, key = { it }) { cat ->
                        val active = selectedCategory.equals(cat, ignoreCase = true)
                        Surface(
                            onClick = { onCategoryChange(cat) },
                            shape = RoundedCornerShape(50),
                            color = if (active) LuminaColors.Ruby else LuminaColors.BgSurface,
                            border = if (active) null else androidx.compose.foundation.BorderStroke(1.dp, LuminaColors.Border),
                            modifier = Modifier.tvFocusRing(RoundedCornerShape(50), borderWidth = 2.dp)
                        ) {
                            Text(
                                text = cat,
                                color = if (active) Color.White else LuminaColors.InkSoft,
                                fontSize = if (isTv) 13.sp else 12.sp,
                                fontWeight = FontWeight.Bold,
                                modifier = Modifier.padding(horizontal = 15.dp, vertical = 8.dp)
                            )
                        }
                    }
                }
            }

            // Continue Watching Rail
            if (continueItems.isNotEmpty() && searchQuery.isBlank()) {
                item(key = "cw_head", contentType = "head") {
                    SectionHeader("Continue Watching", "${continueItems.size}", hPad)
                }
                item(key = "cw_rail", contentType = "rail") {
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = hPad),
                        horizontalArrangement = Arrangement.spacedBy(if (isTv) 16.dp else 12.dp)
                    ) {
                        items(continueItems, key = { it.second.slug }) { (show, ep, entry) ->
                            Column(
                                modifier = Modifier
                                    .width(if (isTv) 250.dp else 210.dp)
                                    .tvFocusRing(RoundedCornerShape(14.dp), borderWidth = 2.5.dp, scaleOnFocus = if (isTv) 1.04f else 1f)
                                    .clip(RoundedCornerShape(14.dp))
                                    .clickable { onPlayItem(ep, entry.currentTimeMs) }
                            ) {
                                Box(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .aspectRatio(16f / 9f)
                                        .clip(RoundedCornerShape(14.dp))
                                        .background(LuminaColors.BgSurface)
                                        .border(1.dp, LuminaColors.Border, RoundedCornerShape(14.dp))
                                ) {
                                    AsyncImage(
                                        model = ep.displayBanner,
                                        contentDescription = ep.title,
                                        contentScale = ContentScale.Crop,
                                        modifier = Modifier.fillMaxSize()
                                    )
                                    if (!isTv) {
                                        IconButton(
                                            onClick = { onRemoveContinue(ep.slug) },
                                            modifier = Modifier
                                                .align(Alignment.TopEnd)
                                                .padding(4.dp)
                                                .size(24.dp)
                                                .clip(CircleShape)
                                                .background(Color.Black.copy(alpha = 0.72f))
                                        ) {
                                            Icon(Icons.Rounded.Close, contentDescription = "Remove", tint = Color.White, modifier = Modifier.size(13.dp))
                                        }
                                    }
                                    LinearProgressIndicator(
                                        progress = { entry.percent },
                                        color = LuminaColors.Ruby,
                                        trackColor = Color.White.copy(alpha = 0.28f),
                                        modifier = Modifier
                                            .align(Alignment.BottomCenter)
                                            .fillMaxWidth()
                                            .height(3.dp)
                                    )
                                }
                                Spacer(Modifier.height(5.dp))
                                Text(
                                    text = if (show.isSeries) ep.title else show.title,
                                    color = LuminaColors.Ink,
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.Bold,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.padding(horizontal = 4.dp)
                                )
                                Text(
                                    text = "${formatClock((entry.durationMs - entry.currentTimeMs).coerceAtLeast(0L))} left",
                                    color = LuminaColors.InkMuted,
                                    fontSize = 11.sp,
                                    modifier = Modifier.padding(start = 4.dp, end = 4.dp, bottom = 4.dp)
                                )
                            }
                        }
                    }
                }
            }

            // Explore Header
            item(key = "explore_head", contentType = "head") {
                SectionHeader(
                    title = if (selectedCategory == "All") siteConfig.exploreHeading else selectedCategory,
                    badge = "${filteredShows.size}",
                    hPad = hPad
                )
            }

            // Smooth adaptive poster rows (2 cols on mobile, 4 cols on Android TV)
            items(gridRows, key = { row -> row.joinToString("_") { it.id } }, contentType = { "grid_row" }) { row ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = hPad),
                    horizontalArrangement = Arrangement.spacedBy(if (isTv) 18.dp else 12.dp)
                ) {
                    row.forEach { show ->
                        PosterGridCard(
                            show = show,
                            isOfflineReady = show.episodes.any { offlineCompletedSlugs.contains(it.slug) },
                            isSaved = watchlistIds.contains(show.id),
                            progress = progressMap[show.primaryItem.slug],
                            onPlay = { onPlayShow(show) },
                            onToggleSave = { onToggleBookmark(show) },
                            isTv = isTv,
                            modifier = Modifier.weight(1f)
                        )
                    }
                    repeat((gridCols - row.size).coerceAtLeast(0)) {
                        Spacer(Modifier.weight(1f))
                    }
                }
            }

            if (filteredShows.isEmpty()) {
                item(key = "empty") {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(32.dp),
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        Text("No titles found", color = LuminaColors.Ink, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                        Spacer(Modifier.height(4.dp))
                        Text("Try clearing search or switching categories.", color = LuminaColors.InkMuted, fontSize = 12.sp)
                    }
                }
            }
        }
    }
}

@Composable
private fun SectionHeader(title: String, badge: String, hPad: androidx.compose.ui.unit.Dp = 14.dp) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = hPad),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            text = title,
            fontFamily = OutfitFamily,
            fontWeight = FontWeight.ExtraBold,
            fontSize = 18.sp,
            color = LuminaColors.Ink
        )
        Text(
            text = badge,
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
            color = LuminaColors.InkMuted
        )
    }
}

@Composable
fun PosterGridCard(
    show: CatalogShow,
    isOfflineReady: Boolean,
    isSaved: Boolean,
    progress: WatchProgressEntry?,
    onPlay: () -> Unit,
    onToggleSave: () -> Unit,
    modifier: Modifier = Modifier,
    isTv: Boolean = false
) {
    Column(
        modifier = modifier
            .tvFocusRing(RoundedCornerShape(16.dp), borderWidth = 2.5.dp, scaleOnFocus = if (isTv) 1.04f else 1f)
            .clip(RoundedCornerShape(16.dp))
            .clickable(onClick = onPlay)
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(2f / 3f)
                .clip(RoundedCornerShape(16.dp))
                .background(LuminaColors.BgSurface)
                .border(1.dp, LuminaColors.Border, RoundedCornerShape(16.dp))
        ) {
            AsyncImage(
                model = show.poster,
                contentDescription = show.title,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize()
            )
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(64.dp)
                    .align(Alignment.BottomCenter)
                    .background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xCC0A0A0D))))
            )
            if (isOfflineReady) {
                Text(
                    text = "OFFLINE",
                    color = Color(0xFF022C22),
                    fontSize = 9.sp,
                    fontWeight = FontWeight.ExtraBold,
                    modifier = Modifier
                        .align(Alignment.TopStart)
                        .padding(8.dp)
                        .clip(RoundedCornerShape(5.dp))
                        .background(LuminaColors.Emerald)
                        .padding(horizontal = 6.dp, vertical = 2.dp)
                )
            } else if (show.quality.isNotBlank()) {
                Text(
                    text = show.quality.split(" ").first(),
                    color = Color.White,
                    fontSize = 9.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier
                        .align(Alignment.TopStart)
                        .padding(8.dp)
                        .clip(RoundedCornerShape(5.dp))
                        .background(Color.Black.copy(alpha = 0.7f))
                        .padding(horizontal = 6.dp, vertical = 2.dp)
                )
            }
            if (!isTv) {
                IconButton(
                    onClick = onToggleSave,
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(6.dp)
                        .size(28.dp)
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.68f))
                ) {
                    Icon(
                        imageVector = if (isSaved) Icons.Rounded.Bookmark else Icons.Rounded.BookmarkBorder,
                        contentDescription = "Save",
                        tint = if (isSaved) LuminaColors.Emerald else Color.White,
                        modifier = Modifier.size(15.dp)
                    )
                }
            }
            if (progress != null && progress.percent > 0.02f) {
                LinearProgressIndicator(
                    progress = { progress.percent },
                    color = LuminaColors.Ruby,
                    trackColor = Color.White.copy(alpha = 0.24f),
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .height(3.dp)
                )
            }
        }
        Spacer(Modifier.height(6.dp))
        Text(
            text = show.title,
            color = LuminaColors.Ink,
            fontSize = if (isTv) 14.sp else 13.sp,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(horizontal = if (isTv) 4.dp else 0.dp)
        )
        Text(
            text = if (show.isSeries) show.subtitle else listOfNotNull(show.category, show.primaryItem.year.ifBlank { null }).joinToString(" • "),
            color = LuminaColors.InkMuted,
            fontSize = 11.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(horizontal = if (isTv) 4.dp else 0.dp, vertical = if (isTv) 2.dp else 0.dp)
        )
    }
}
