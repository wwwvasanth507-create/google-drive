package com.lumina.stream.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Bookmarks
import androidx.compose.material.icons.rounded.CloudSync
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.Dns
import androidx.compose.material.icons.rounded.Edit
import androidx.compose.material.icons.rounded.MusicNote
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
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
import androidx.compose.ui.unit.dp
import com.lumina.stream.R
import com.lumina.stream.data.CatalogDatabase
import com.lumina.stream.data.CatalogShow
import com.lumina.stream.data.MediaItem
import com.lumina.stream.data.RecommendationEngine
import com.lumina.stream.data.WatchHistoryEntry
import com.lumina.stream.server.LuminaLocalServer
import com.lumina.stream.ui.components.GradientActionButton
import com.lumina.stream.ui.components.GradientCategoryPill
import com.lumina.stream.ui.components.HotstarPosterCard
import com.lumina.stream.ui.components.SectionSearchBar
import com.lumina.stream.ui.components.ServerStatusPill
import com.lumina.stream.ui.theme.LuminaGradients

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ProfileTab(
    profileName: String,
    catalog: CatalogDatabase,
    shows: List<CatalogShow>,
    allItems: List<MediaItem>,
    likedSlugs: Set<String>,
    savedSlugs: Set<String>,
    lastSyncedLabel: String,
    autoSyncEnabled: Boolean,
    isDarkTheme: Boolean,
    likedCount: Int,
    savedCount: Int,
    history: Map<String, WatchHistoryEntry>,
    categoryWeights: Map<String, Double>,
    tagWeights: Map<String, Double>,
    onPlayShow: (CatalogShow) -> Unit,
    onPlayQueue: (queueTitle: String, queueItems: List<MediaItem>) -> Unit,
    onToggleLike: (MediaItem) -> Unit,
    onToggleSave: (MediaItem) -> Unit,
    onUpdateProfileName: (String) -> Unit,
    onToggleAutoSync: (Boolean) -> Unit,
    onToggleTheme: (Boolean) -> Unit,
    onSyncNow: () -> Unit,
    cacheSizeLabel: String = "",
    onClearCache: () -> Unit = {},
    onOpenServerConsole: () -> Unit = {},
    onToggleLanServer: (Boolean) -> Unit = {},
    onResetLearning: () -> Unit
) {
    var showEditName by remember { mutableStateOf(false) }
    var libraryTab by remember { mutableIntStateOf(0) }
    var librarySearch by remember { mutableStateOf("") }

    val likedShows = remember(shows, likedSlugs) {
        shows.filter { show -> show.episodes.any { likedSlugs.contains(it.slug) } }
    }
    val savedShows = remember(shows, savedSlugs) {
        shows.filter { show -> show.episodes.any { savedSlugs.contains(it.slug) } }
    }
    val likedItems = remember(allItems, likedSlugs) {
        allItems.filter { likedSlugs.contains(it.slug) }
    }
    val likedSongs = remember(likedItems) {
        likedItems.filter { RecommendationEngine.isSongItem(it) }
    }
    val savedItems = remember(allItems, savedSlugs) {
        allItems.filter { savedSlugs.contains(it.slug) }
    }
    val savedSongs = remember(savedItems) {
        savedItems.filter { RecommendationEngine.isSongItem(it) }
    }
    val historyShows = remember(shows, history) {
        val seen = mutableSetOf<String>()
        history.values
            .sortedByDescending { it.lastWatchedAt }
            .mapNotNull { h ->
                shows.find { s -> s.episodes.any { it.slug == h.slug } }?.takeIf { seen.add(it.id) }
            }
    }
    val shownLibrary = remember(likedShows, savedShows, historyShows, libraryTab, librarySearch) {
        val base = when (libraryTab) {
            0 -> likedShows
            1 -> savedShows
            else -> historyShows
        }
        val q = librarySearch.trim().lowercase()
        if (q.isEmpty()) base
        else base.filter { s ->
            s.title.lowercase().contains(q) ||
                s.category.lowercase().contains(q) ||
                s.episodes.any { it.title.lowercase().contains(q) }
        }
    }

    val topInterests = remember(categoryWeights, tagWeights) {
        (categoryWeights.entries.map { it.key to it.value } +
            tagWeights.entries.map { it.key to it.value })
            .sortedByDescending { it.second }
            .map { it.first }
            .distinct()
            .take(6)
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .statusBarsPadding(),
        contentPadding = PaddingValues(start = 16.dp, top = 16.dp, end = 16.dp, bottom = 104.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        // Built-In Media Server Hub Card
        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                elevation = CardDefaults.cardElevation(defaultElevation = 3.dp)
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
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
                                    .background(LuminaGradients.Ocean),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(
                                    Icons.Rounded.Dns,
                                    contentDescription = null,
                                    tint = Color.White,
                                    modifier = Modifier.size(18.dp)
                                )
                            }
                            Spacer(modifier = Modifier.width(10.dp))
                            Column {
                                Text(
                                    text = "Built-In Media Server",
                                    style = MaterialTheme.typography.titleMedium,
                                    fontWeight = FontWeight.ExtraBold
                                )
                                Text(
                                    text = LuminaLocalServer.lanUrl ?: LuminaLocalServer.localUrl,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.primary
                                )
                            }
                        }
                        ServerStatusPill(onClick = onOpenServerConsole)
                    }
                    Spacer(modifier = Modifier.height(12.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "LAN Wi-Fi Server Mode",
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.Bold
                            )
                            Text(
                                text = "${LuminaLocalServer.totalRequests} requests • ${LuminaLocalServer.formatBytesPublic(LuminaLocalServer.bytesServed)} served",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        Switch(
                            checked = LuminaLocalServer.lanEnabled,
                            onCheckedChange = onToggleLanServer
                        )
                    }
                    Spacer(modifier = Modifier.height(10.dp))
                    GradientActionButton(
                        text = "Open Server Console & Logs",
                        icon = Icons.Rounded.Dns,
                        brush = LuminaGradients.Ocean,
                        modifier = Modifier.fillMaxWidth(),
                        onClick = onOpenServerConsole
                    )
                }
            }
        }

        // My Library at the TOP of Profile (Liked, Saved, History + Song Queues)
        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                elevation = CardDefaults.cardElevation(defaultElevation = 3.dp)
            ) {
                Column(modifier = Modifier.padding(vertical = 14.dp)) {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Box(
                            modifier = Modifier
                                .size(32.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .background(LuminaGradients.Sunset),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                Icons.Rounded.Bookmarks,
                                contentDescription = null,
                                tint = Color.White,
                                modifier = Modifier.size(18.dp)
                            )
                        }
                        Spacer(modifier = Modifier.width(10.dp))
                        Text(
                            text = "My Library",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.ExtraBold,
                            color = MaterialTheme.colorScheme.onSurface
                        )
                    }

                    Spacer(modifier = Modifier.height(10.dp))

                    SectionSearchBar(
                        query = librarySearch,
                        onQueryChange = { librarySearch = it },
                        placeholder = "Search your Library...",
                        accentBrush = LuminaGradients.VioletGlow,
                        modifier = Modifier.padding(horizontal = 16.dp)
                    )

                    Spacer(modifier = Modifier.height(10.dp))

                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        GradientCategoryPill(
                            label = "❤️ ${likedShows.size}",
                            selected = libraryTab == 0,
                            brush = LuminaGradients.Sunset,
                            onClick = { libraryTab = 0 }
                        )
                        GradientCategoryPill(
                            label = "🔖 ${savedShows.size}",
                            selected = libraryTab == 1,
                            brush = LuminaGradients.Ocean,
                            onClick = { libraryTab = 1 }
                        )
                        GradientCategoryPill(
                            label = "🕒 ${historyShows.size}",
                            selected = libraryTab == 2,
                            brush = LuminaGradients.VioletGlow,
                            onClick = { libraryTab = 2 }
                        )
                    }

                    if (libraryTab == 0 && (likedSongs.isNotEmpty() || likedItems.isNotEmpty())) {
                        Spacer(modifier = Modifier.height(10.dp))
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 16.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            if (likedSongs.isNotEmpty()) {
                                GradientActionButton(
                                    text = "Liked Songs (${likedSongs.size})",
                                    icon = Icons.Rounded.MusicNote,
                                    brush = LuminaGradients.Sunset,
                                    modifier = Modifier.weight(1f),
                                    onClick = { onPlayQueue("Liked Songs", likedSongs) }
                                )
                            }
                            if (likedItems.isNotEmpty() && likedItems.size != likedSongs.size) {
                                GradientActionButton(
                                    text = "Play All (${likedItems.size})",
                                    icon = Icons.Rounded.PlayArrow,
                                    brush = LuminaGradients.Prism,
                                    modifier = Modifier.weight(1f),
                                    onClick = { onPlayQueue("Liked Library", likedItems) }
                                )
                            }
                        }
                    } else if (libraryTab == 1 && (savedSongs.isNotEmpty() || savedItems.isNotEmpty())) {
                        Spacer(modifier = Modifier.height(10.dp))
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 16.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            if (savedSongs.isNotEmpty()) {
                                GradientActionButton(
                                    text = "Saved Songs (${savedSongs.size})",
                                    icon = Icons.Rounded.MusicNote,
                                    brush = LuminaGradients.Ocean,
                                    modifier = Modifier.weight(1f),
                                    onClick = { onPlayQueue("Saved Songs", savedSongs) }
                                )
                            }
                            if (savedItems.isNotEmpty() && savedItems.size != savedSongs.size) {
                                GradientActionButton(
                                    text = "Play All (${savedItems.size})",
                                    icon = Icons.Rounded.PlayArrow,
                                    brush = LuminaGradients.Prism,
                                    modifier = Modifier.weight(1f),
                                    onClick = { onPlayQueue("Saved Library", savedItems) }
                                )
                            }
                        }
                    }

                    Spacer(modifier = Modifier.height(12.dp))

                    if (shownLibrary.isEmpty()) {
                        val emptyText = when (libraryTab) {
                            0 -> "Tap ❤️ on any video or song to add here"
                            1 -> "Tap 🔖 on any video or song to save here"
                            else -> "Tap ▶ on any poster to build history"
                        }
                        Text(
                            text = emptyText,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp)
                        )
                    } else {
                        LazyRow(
                            contentPadding = PaddingValues(horizontal = 16.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            itemsIndexed(shownLibrary, key = { _, s -> "lib_${libraryTab}_${s.id}" }) { _, show ->
                                HotstarPosterCard(
                                    show = show,
                                    isLiked = show.episodes.any { likedSlugs.contains(it.slug) },
                                    isSaved = show.episodes.any { savedSlugs.contains(it.slug) },
                                    accentBrush = when (libraryTab) {
                                        0 -> LuminaGradients.Sunset
                                        1 -> LuminaGradients.Ocean
                                        else -> LuminaGradients.VioletGlow
                                    },
                                    modifier = Modifier.width(136.dp),
                                    onPlay = { onPlayShow(show) },
                                    onToggleLike = { onToggleLike(show.primaryItem) },
                                    onToggleSave = { onToggleSave(show.primaryItem) }
                                )
                            }
                        }
                    }
                }
            }
        }
        // Architectural Member Header Card
        item {
            Card(
                shape = RoundedCornerShape(22.dp),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                elevation = CardDefaults.cardElevation(defaultElevation = 2.dp)
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(18.dp)
                ) {
                    Column {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Image(
                                painter = painterResource(id = R.drawable.lumina_logo),
                                contentDescription = "LUMINA Profile",
                                contentScale = ContentScale.Crop,
                                modifier = Modifier
                                    .size(58.dp)
                                    .clip(RoundedCornerShape(16.dp))
                            )
                            Spacer(modifier = Modifier.width(14.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = profileName,
                                    color = MaterialTheme.colorScheme.onSurface,
                                    style = MaterialTheme.typography.titleLarge,
                                    fontWeight = FontWeight.Bold
                                )
                                Text(
                                    text = "LUMINA Atelier Member",
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    style = MaterialTheme.typography.bodySmall
                                )
                            }
                            IconButton(onClick = { showEditName = true }) {
                                Icon(
                                    Icons.Rounded.Edit,
                                    contentDescription = "Edit Name",
                                    tint = MaterialTheme.colorScheme.primary
                                )
                            }
                        }

                        Spacer(modifier = Modifier.height(16.dp))

                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            ColorfulStatTile("Watched", history.size.toString(), LuminaGradients.Ocean, Modifier.weight(1f))
                            ColorfulStatTile("Liked", likedCount.toString(), LuminaGradients.Sunset, Modifier.weight(1f))
                            ColorfulStatTile("Saved", savedCount.toString(), LuminaGradients.Emerald, Modifier.weight(1f))
                        }
                    }
                }
            }
        }

        // Learned Taste Profile
        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                elevation = CardDefaults.cardElevation(defaultElevation = 2.dp)
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            modifier = Modifier
                                .size(30.dp)
                                .clip(RoundedCornerShape(9.dp))
                                .background(LuminaGradients.VioletGlow),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                Icons.Rounded.AutoAwesome,
                                contentDescription = null,
                                tint = Color.White,
                                modifier = Modifier.size(17.dp)
                            )
                        }
                        Spacer(modifier = Modifier.width(10.dp))
                        Text(
                            text = "Learned Taste DNA",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold
                        )
                    }
                    Spacer(modifier = Modifier.height(10.dp))
                    if (topInterests.isEmpty()) {
                        Text(
                            text = "Watch, search, like, or save titles — LUMINA learns your taste locally and curates personalized suggestions on Home.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    } else {
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            topInterests.forEachIndexed { idx, interest ->
                                val tintBrush = when (idx % 3) {
                                    0 -> LuminaGradients.Prism
                                    1 -> LuminaGradients.Ocean
                                    else -> LuminaGradients.Sunset
                                }
                                Box(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(999.dp))
                                        .background(tintBrush)
                                        .padding(horizontal = 12.dp, vertical = 6.dp)
                                ) {
                                    Text(
                                        text = interest,
                                        color = Color.White,
                                        style = MaterialTheme.typography.labelMedium,
                                        fontWeight = FontWeight.Bold
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }

        // Live Repo Sync Card
        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                elevation = CardDefaults.cardElevation(defaultElevation = 2.dp)
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            modifier = Modifier
                                .size(30.dp)
                                .clip(RoundedCornerShape(9.dp))
                                .background(LuminaGradients.Emerald),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                Icons.Rounded.CloudSync,
                                contentDescription = null,
                                tint = Color.White,
                                modifier = Modifier.size(17.dp)
                            )
                        }
                        Spacer(modifier = Modifier.width(10.dp))
                        Text(
                            text = "Live Repo JSON Sync",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold
                        )
                    }
                    Spacer(modifier = Modifier.height(8.dp))
                    Text(
                        text = "Catalog v${catalog.version} • ${catalog.items.size} titles • Last synced: $lastSyncedLabel",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                    Spacer(modifier = Modifier.height(10.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Auto-sync live updates",
                                style = MaterialTheme.typography.bodyMedium,
                                fontWeight = FontWeight.SemiBold
                            )
                            Text(
                                text = "Refreshes automatically every 45s",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        Switch(checked = autoSyncEnabled, onCheckedChange = onToggleAutoSync)
                    }
                    Spacer(modifier = Modifier.height(12.dp))
                    GradientActionButton(
                        text = "Sync Catalog Now",
                        icon = Icons.Rounded.CloudSync,
                        brush = LuminaGradients.Ocean,
                        modifier = Modifier.fillMaxWidth(),
                        onClick = onSyncNow
                    )
                }
            }
        }

        // Theme & Reset Card
        item {
            Card(
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                elevation = CardDefaults.cardElevation(defaultElevation = 2.dp)
            ) {
                Column(modifier = Modifier.padding(16.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column {
                            Text(
                                text = "Dark Mode",
                                style = MaterialTheme.typography.bodyLarge,
                                fontWeight = FontWeight.SemiBold
                            )
                            Text(
                                text = "Google White Light or Aurora Dark",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        Switch(checked = isDarkTheme, onCheckedChange = onToggleTheme)
                    }

                    Spacer(modifier = Modifier.height(12.dp))

                    OutlinedButton(
                        onClick = onClearCache,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Icon(Icons.Rounded.DeleteOutline, contentDescription = null)
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(
                            if (cacheSizeLabel.isNotBlank()) "Clear Media & Player Cache ($cacheSizeLabel)"
                            else "Clear Media & Player Cache"
                        )
                    }

                    Spacer(modifier = Modifier.height(8.dp))

                    OutlinedButton(
                        onClick = onResetLearning,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Icon(Icons.Rounded.DeleteOutline, contentDescription = null)
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("Reset History & Learned Suggestions")
                    }
                }
            }
        }
    }

    if (showEditName) {
        var draft by remember(profileName) { mutableStateOf(profileName) }
        AlertDialog(
            onDismissRequest = { showEditName = false },
            title = { Text("Edit Profile Name") },
            text = {
                OutlinedTextField(
                    value = draft,
                    onValueChange = { draft = it },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
            },
            confirmButton = {
                Button(onClick = {
                    onUpdateProfileName(draft)
                    showEditName = false
                }) {
                    Text("Save")
                }
            },
            dismissButton = {
                TextButton(onClick = { showEditName = false }) {
                    Text("Cancel")
                }
            }
        )
    }
}

@Composable
private fun ColorfulStatTile(
    label: String,
    value: String,
    brush: Brush,
    modifier: Modifier = Modifier
) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(14.dp))
            .background(Color(0x33FFFFFF))
            .padding(vertical = 10.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Box(
            modifier = Modifier
                .clip(RoundedCornerShape(999.dp))
                .background(brush)
                .padding(horizontal = 10.dp, vertical = 2.dp)
        ) {
            Text(
                text = value,
                color = Color.White,
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.ExtraBold
            )
        }
        Spacer(modifier = Modifier.height(4.dp))
        Text(
            text = label,
            color = Color.White,
            style = MaterialTheme.typography.labelSmall
        )
    }
}
