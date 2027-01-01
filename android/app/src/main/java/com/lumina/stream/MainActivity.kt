package com.lumina.stream

import android.Manifest
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Bookmark
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Tune
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import com.lumina.stream.data.CatalogDatabase
import com.lumina.stream.data.CatalogShow
import com.lumina.stream.data.DownloadStatus
import com.lumina.stream.data.MediaItem
import com.lumina.stream.data.SiteConfig
import com.lumina.stream.data.SourceInfo
import com.lumina.stream.data.WorkerHealth
import com.lumina.stream.data.buildSmartUpNext
import com.lumina.stream.data.findAdjacentEpisode
import com.lumina.stream.data.groupItemsIntoShows
import com.lumina.stream.ui.HomeScreen
import com.lumina.stream.ui.LibraryScreen
import com.lumina.stream.ui.LocalIsTv
import com.lumina.stream.ui.SettingsScreen
import com.lumina.stream.ui.WatchScreen
import com.lumina.stream.ui.isTelevisionDevice
import com.lumina.stream.ui.theme.LuminaColors
import com.lumina.stream.ui.theme.LuminaTheme
import com.lumina.stream.ui.theme.OutfitFamily
import com.lumina.stream.ui.tvFocusRing
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val isTv = isTelevisionDevice(this)
        if (isTv) {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        }
        enableEdgeToEdge()
        setContent {
            LuminaTheme {
                CompositionLocalProvider(LocalIsTv provides isTv) {
                    LuminaRootApp()
                }
            }
        }
    }
}

private enum class AppTab(val label: String, val icon: ImageVector) {
    HOME("Home", Icons.Rounded.Home),
    WATCH("Watch", Icons.Rounded.PlayArrow),
    LIBRARY("Library", Icons.Rounded.Bookmark),
    SETTINGS("Settings", Icons.Rounded.Tune)
}

@Composable
private fun LuminaRootApp() {
    val context = LocalContext.current
    val isTv = LocalIsTv.current
    val app = LuminaApp.instance
    val scope = rememberCoroutineScope()
    val snackbarHostState = remember { SnackbarHostState() }

    val prefs = app.prefs
    val network = app.network
    val repo = app.catalogRepo
    val vault = app.vault

    val networkStatus by network.status.collectAsState()
    val watchlistIds by prefs.watchlist.collectAsState()
    val progressMap by prefs.progress.collectAsState()
    val history by prefs.history.collectAsState()
    val networkSettings by prefs.networkSettings.collectAsState()
    val downloads by vault.items.collectAsState()
    val vaultMsg by vault.lastMessage.collectAsState()
    val quotaAlert by vault.quotaAlert.collectAsState()
    val lastBackupAt by prefs.lastBackupTime.collectAsState()

    var catalogDb by remember { mutableStateOf<CatalogDatabase?>(null) }
    var shows by remember { mutableStateOf<List<CatalogShow>>(emptyList()) }
    var selectedCategory by remember { mutableStateOf("All") }
    var currentTab by remember { mutableStateOf(AppTab.HOME) }
    var activeItem by remember { mutableStateOf<MediaItem?>(null) }
    var startPosMs by remember { mutableLongStateOf(0L) }
    var isFullscreen by remember { mutableStateOf(false) }
    var isSyncing by remember { mutableStateOf(false) }
    var workerHealth by remember { mutableStateOf<WorkerHealth?>(null) }
    var isCheckingHealth by remember { mutableStateOf(false) }
    var sourceInfo by remember { mutableStateOf<SourceInfo?>(null) }
    var backupTick by remember { mutableIntStateOf(0) }

    val notifLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { }

    val exportLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.CreateDocument("application/json")
    ) { uri ->
        if (uri != null) {
            scope.launch(Dispatchers.IO) {
                val payload = prefs.buildBackupJson(
                    downloads.filter { it.status == DownloadStatus.COMPLETED }.map { it.slug }
                )
                val ok = runCatching {
                    context.contentResolver.openOutputStream(uri)?.use { it.write(payload.toByteArray()) }
                    true
                }.getOrDefault(false)
                withContext(Dispatchers.Main) {
                    snackbarHostState.showSnackbar(if (ok) "Backup exported successfully" else "Export failed")
                }
            }
        }
    }

    val importLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri != null) {
            scope.launch(Dispatchers.IO) {
                val raw = runCatching {
                    context.contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() }
                }.getOrNull()
                val res = if (!raw.isNullOrBlank()) prefs.restoreFromBackupJson(raw) else Result.failure(IllegalArgumentException("Empty file"))
                withContext(Dispatchers.Main) {
                    snackbarHostState.showSnackbar(
                        res.fold(
                            onSuccess = { "Restored $it items from backup" },
                            onFailure = { "Restore failed: ${it.message}" }
                        )
                    )
                }
            }
        }
    }

    fun applyDb(db: CatalogDatabase) {
        catalogDb = db
        val grouped = groupItemsIntoShows(db.items)
        shows = grouped
        if (activeItem == null && db.items.isNotEmpty()) {
            activeItem = db.items.first()
        }
    }

    fun syncCatalog(fresh: Boolean) {
        if (isSyncing) return
        scope.launch {
            isSyncing = true
            val res = repo.syncLive(fresh)
            res.onSuccess { db ->
                applyDb(db)
                backupTick += 1
                prefs.saveInternalAutoBackup(
                    downloads.filter { it.status == DownloadStatus.COMPLETED }.map { it.slug }
                )
                if (fresh) snackbarHostState.showSnackbar("Catalog synced (${db.items.size} titles)")
            }.onFailure {
                if (fresh) snackbarHostState.showSnackbar("Offline — using cached backup")
            }
            isSyncing = false
        }
    }

    fun checkHealth() {
        scope.launch {
            isCheckingHealth = true
            workerHealth = network.checkHealth()
            isCheckingHealth = false
        }
    }

    // Load cached/bundled catalog immediately, then sync live from Cloudflare Worker
    LaunchedEffect(Unit) {
        val cached = repo.loadCachedOrBundled()
        applyDb(cached)
        syncCatalog(fresh = false)
        checkHealth()
        if (!isTv && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                runCatching { notifLauncher.launch(Manifest.permission.POST_NOTIFICATIONS) }
            }
        }
    }

    // Resolve downloadable source kind (R2 / Drive vs YouTube) for active video
    LaunchedEffect(activeItem?.slug, catalogDb?.streamBaseUrl) {
        val curr = activeItem ?: return@LaunchedEffect
        sourceInfo = null
        val info = network.fetchSourceInfo(curr.slug, catalogDb?.streamBaseUrl.orEmpty())
        sourceInfo = info
    }

    // Live-sync Studio Site Settings (resume toggle, banners, maintenance mode, quota, etc.)
    LaunchedEffect(catalogDb?.siteConfig?.liveSyncSeconds) {
        val configured = catalogDb?.siteConfig?.liveSyncSeconds ?: 60
        if (configured <= 0) return@LaunchedEffect
        val intervalMs = configured.coerceAtLeast(15).toLong() * 1000L
        while (true) {
            kotlinx.coroutines.delay(intervalMs)
            val res = repo.syncLive(fresh = false)
            res.onSuccess { db ->
                applyDb(db)
            }
        }
    }

    // Surface vault feedback via snackbar
    LaunchedEffect(vaultMsg) {
        val msg = vaultMsg
        if (!msg.isNullOrBlank()) {
            snackbarHostState.showSnackbar(msg)
            vault.clearMessage()
        }
    }

    // System back button returns to Home before exiting
    BackHandler(enabled = !isFullscreen && currentTab != AppTab.HOME) {
        currentTab = AppTab.HOME
    }

    val siteConfig = catalogDb?.siteConfig ?: SiteConfig()
    val allItems = catalogDb?.items ?: emptyList()
    val categories = remember(shows) {
        listOf("All") + shows.map { it.category }.filter { it.isNotBlank() }.distinct()
    }
    val heroShow = remember(shows, catalogDb?.heroSlugs) {
        val slugs = catalogDb?.heroSlugs.orEmpty()
        shows.firstOrNull { s -> s.episodes.any { slugs.contains(it.slug) } }
            ?: shows.firstOrNull { it.primaryItem.featured }
            ?: shows.firstOrNull()
    }
    val offlineCompletedSlugs = remember(downloads) {
        downloads.filter { it.status == DownloadStatus.COMPLETED }.map { it.slug }.toSet()
    }
    val watchlistShows = remember(shows, watchlistIds) {
        shows.filter { watchlistIds.contains(it.id) }
    }

    val resumeEnabled = siteConfig.resumePlaybackEnabled

    fun playItem(item: MediaItem, startAtMs: Long = 0L) {
        activeItem = item
        startPosMs = if (resumeEnabled) startAtMs else 0L
        prefs.addHistory(item)
        if (isTv) isFullscreen = true
        currentTab = AppTab.WATCH
    }

    fun playShow(show: CatalogShow) {
        val latestEp = show.episodes
            .sortedByDescending { progressMap[it.slug]?.updatedAt ?: 0L }
            .firstOrNull() ?: show.primaryItem
        val prog = progressMap[latestEp.slug]
        val start = if (resumeEnabled && prog?.isResumable == true) prog.currentTimeMs else 0L
        playItem(latestEp, start)
    }

    BackHandler(enabled = isTv && currentTab != AppTab.HOME && !isFullscreen) {
        currentTab = AppTab.HOME
    }

    if (siteConfig.maintenanceMode) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(LuminaColors.BgPage)
                .padding(28.dp),
            contentAlignment = Alignment.Center
        ) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Text(siteConfig.brandName, fontFamily = OutfitFamily, fontWeight = FontWeight.ExtraBold, fontSize = 26.sp, color = LuminaColors.Ink)
                Spacer(Modifier.height(8.dp))
                Text(siteConfig.maintenanceMessage, color = LuminaColors.InkMuted, fontSize = 14.sp)
            }
        }
        return
    }

    Scaffold(
        containerColor = LuminaColors.BgPage,
        snackbarHost = {
            SnackbarHost(
                hostState = snackbarHostState,
                modifier = if (isFullscreen || isTv) Modifier.padding(bottom = 16.dp) else Modifier.padding(bottom = 66.dp)
            )
        }
    ) { _ ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .then(if (isFullscreen || isTv) Modifier else Modifier.statusBarsPadding())
        ) {
            if (isTv && !isFullscreen) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Color(0xF5111116))
                        .border(1.dp, LuminaColors.Border, RoundedCornerShape(0.dp))
                        .padding(horizontal = 36.dp, vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Image(
                        painter = painterResource(R.drawable.lumina_logo),
                        contentDescription = "LUMINA",
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .size(30.dp)
                            .clip(RoundedCornerShape(8.dp))
                    )
                    Text(
                        text = siteConfig.brandName,
                        fontFamily = OutfitFamily,
                        fontWeight = FontWeight.ExtraBold,
                        fontSize = 18.sp,
                        color = LuminaColors.Ink
                    )
                    Spacer(Modifier.width(18.dp))
                    AppTab.entries.forEach { tab ->
                        val active = currentTab == tab
                        Row(
                            modifier = Modifier
                                .tvFocusRing(RoundedCornerShape(50), borderWidth = 2.dp, scaleOnFocus = 1.04f)
                                .clip(RoundedCornerShape(50))
                                .background(if (active) LuminaColors.Ruby else LuminaColors.BgSurface)
                                .clickable {
                                    currentTab = tab
                                    if (tab == AppTab.WATCH && activeItem != null) {
                                        isFullscreen = true
                                    }
                                }
                                .padding(horizontal = 16.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Icon(
                                imageVector = tab.icon,
                                contentDescription = tab.label,
                                tint = if (active) Color.White else LuminaColors.InkSoft,
                                modifier = Modifier.size(16.dp)
                            )
                            Text(
                                text = tab.label,
                                color = if (active) Color.White else LuminaColors.InkSoft,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1
                            )
                        }
                    }
                    Spacer(Modifier.weight(1f))
                    Text(
                        text = "TV MODE",
                        color = LuminaColors.RubySoft,
                        fontSize = 10.sp,
                        fontWeight = FontWeight.ExtraBold,
                        modifier = Modifier
                            .clip(RoundedCornerShape(6.dp))
                            .background(LuminaColors.Ruby.copy(alpha = 0.16f))
                            .border(1.dp, LuminaColors.Ruby.copy(alpha = 0.4f), RoundedCornerShape(6.dp))
                            .padding(horizontal = 8.dp, vertical = 4.dp)
                    )
                }
            }
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
            ) {
            when (currentTab) {
                AppTab.HOME -> HomeScreen(
                    shows = shows,
                    categories = categories,
                    selectedCategory = selectedCategory,
                    heroShow = heroShow,
                    siteConfig = siteConfig,
                    watchlistIds = watchlistIds,
                    progressMap = progressMap,
                    offlineCompletedSlugs = offlineCompletedSlugs,
                    networkStatus = networkStatus,
                    isSyncing = isSyncing,
                    onCategoryChange = { selectedCategory = it },
                    onPlayItem = { it, pos -> playItem(it, pos) },
                    onPlayShow = { playShow(it) },
                    onToggleBookmark = { s ->
                        val added = prefs.toggleWatchlist(s.id)
                        scope.launch {
                            snackbarHostState.showSnackbar(
                                if (added) "Saved \"${s.title}\"" else "Removed \"${s.title}\""
                            )
                        }
                    },
                    onRemoveContinue = { prefs.removeProgress(it) },
                    onSyncNow = { syncCatalog(fresh = true) }
                )

                AppTab.WATCH -> {
                    val curr = activeItem ?: allItems.firstOrNull()
                    if (curr != null) {
                        val currShow = shows.firstOrNull { s -> s.episodes.any { it.slug == curr.slug } }
                        val recommended = remember(curr.slug, shows, history, watchlistIds) {
                            buildSmartUpNext(
                                shows = shows,
                                current = curr,
                                currentShowId = currShow?.id,
                                history = history,
                                watchlistIds = watchlistIds,
                                limit = 12
                            )
                        }
                        val nextEp = findAdjacentEpisode(allItems, curr, 1)
                        val nextAutoPlay = nextEp ?: recommended.firstOrNull()?.primaryItem
                        val offlineFile = vault.getCompletedMediaFile(curr.slug)
                        val dlEntry = downloads.firstOrNull { it.slug == curr.slug }
                        val streamUrl = network.buildStreamUrl(curr.slug, curr.directUrl, catalogDb?.streamBaseUrl.orEmpty(), curr.streamType)
                        WatchScreen(
                            item = curr,
                            show = currShow,
                            streamUrl = streamUrl,
                            offlineFile = offlineFile,
                            downloadEntry = dlEntry,
                            sourceInfo = sourceInfo,
                            recommended = recommended,
                            progressEntry = progressMap[curr.slug],
                            startPositionMs = startPosMs,
                            isSaved = currShow != null && watchlistIds.contains(currShow.id),
                            isFullscreen = isFullscreen,
                            networkSettings = networkSettings,
                            network = network,
                            prevEpisode = findAdjacentEpisode(allItems, curr, -1),
                            nextEpisode = nextEp,
                            nextAutoPlayItem = nextAutoPlay,
                            resumePlaybackEnabled = resumeEnabled,
                            onFullscreenChange = { isFullscreen = it },
                            onBack = { currentTab = AppTab.HOME },
                            onPlayItem = { next, pos -> playItem(next, pos) },
                            onToggleSave = { currShow?.let { prefs.toggleWatchlist(it.id) } },
                            onDownload = {
                                val info = sourceInfo
                                val kind = info?.sourceKind?.lowercase().orEmpty()
                                val isHls = curr.streamType.equals("hls", ignoreCase = true) ||
                                    streamUrl.contains("/api/hls/", ignoreCase = true) ||
                                    streamUrl.endsWith(".m3u8", ignoreCase = true) ||
                                    curr.directUrl.contains(".m3u8", ignoreCase = true)
                                if (!isHls && info?.downloadable == true && kind in setOf("r2", "drive")) {
                                    vault.startOrResume(curr, kind, catalogDb?.streamBaseUrl.orEmpty())
                                }
                            },
                            onPauseDownload = { vault.pauseDownload(curr.slug, "Paused") },
                            onResumeDownload = { vault.resumeBySlug(curr.slug, catalogDb?.streamBaseUrl.orEmpty()) },
                            onOpenDownloads = { currentTab = AppTab.LIBRARY },
                            onProgress = { slug, posMs, durMs ->
                                if (resumeEnabled) prefs.saveProgress(slug, posMs, durMs)
                            }
                        )
                    } else {
                        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            Text("Select a video from Home", color = LuminaColors.InkMuted)
                        }
                    }
                }

                AppTab.LIBRARY -> LibraryScreen(
                    downloads = downloads,
                    usedBytes = vault.totalUsedBytes(),
                    freeBytes = vault.freeDeviceBytes(),
                    watchlistShows = watchlistShows,
                    history = history,
                    progressMap = progressMap,
                    onPlayOffline = { slug ->
                        val match = allItems.firstOrNull { it.slug == slug }
                        if (match != null) {
                            playItem(match, progressMap[slug]?.currentTimeMs ?: 0L)
                        } else {
                            downloads.firstOrNull { it.slug == slug }?.let { dl ->
                                playItem(
                                    MediaItem(
                                        slug = dl.slug,
                                        title = dl.title,
                                        subtitle = dl.subtitle,
                                        description = "",
                                        category = dl.category,
                                        badge = "OFFLINE",
                                        year = "",
                                        durationLabel = dl.durationLabel,
                                        quality = dl.quality,
                                        sizeLabel = "",
                                        poster = dl.posterUrl
                                    ),
                                    progressMap[slug]?.currentTimeMs ?: 0L
                                )
                            }
                        }
                    },
                    onPauseDownload = { vault.pauseDownload(it, "Paused") },
                    onResumeDownload = { vault.resumeBySlug(it, catalogDb?.streamBaseUrl.orEmpty()) },
                    onDeleteDownload = { vault.deleteDownload(it) },
                    onPauseAll = { vault.pauseAll() },
                    onClearIncomplete = { vault.clearIncomplete() },
                    onPlayShow = { playShow(it) },
                    onToggleBookmark = { prefs.toggleWatchlist(it.id) },
                    onPlayHistory = { slug ->
                        allItems.firstOrNull { it.slug == slug }?.let {
                            playItem(it, progressMap[slug]?.currentTimeMs ?: 0L)
                        }
                    },
                    onClearHistory = { prefs.clearHistory() }
                )

                AppTab.SETTINGS -> {
                    // Use backupTick to keep backup card values fresh
                    val backupBytes = remember(backupTick) { repo.backupSizeBytes() }
                    val backupAt = remember(backupTick) { repo.backupUpdatedAt() }
                    SettingsScreen(
                        workerHealth = workerHealth,
                        isCheckingHealth = isCheckingHealth,
                        networkSettings = networkSettings,
                        catalogBackupBytes = backupBytes,
                        catalogBackupAt = backupAt,
                        lastStateBackupAt = lastBackupAt,
                        hasAutoBackup = prefs.hasInternalAutoBackup(),
                        onCheckHealth = { checkHealth() },
                        onSyncCatalog = { syncCatalog(fresh = true) },
                        onUpdateNetwork = { prefs.updateNetworkSettings(it) },
                        onExportBackup = { exportLauncher.launch("lumina-backup.json") },
                        onImportBackup = { importLauncher.launch(arrayOf("application/json", "*/*")) },
                        onRestoreAutoBackup = {
                            val res = prefs.restoreFromInternalAutoBackup()
                            scope.launch {
                                snackbarHostState.showSnackbar(
                                    res.fold(
                                        onSuccess = { "Restored $it items from auto-backup" },
                                        onFailure = { it.message ?: "No backup available" }
                                    )
                                )
                            }
                        }
                    )
                }
            }

            // Slim, compact centered Floating Obsidian Pill Bottom Dock (Mobile only — TV uses top nav bar)
            if (!isTv && !isFullscreen) {
                Row(
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .navigationBarsPadding()
                        .padding(bottom = 2.dp, start = 28.dp, end = 28.dp)
                        .widthIn(max = 288.dp)
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(20.dp))
                        .background(Color(0xF5111116))
                        .border(1.dp, LuminaColors.BorderStrong, RoundedCornerShape(20.dp))
                        .padding(horizontal = 4.dp, vertical = 3.dp),
                    horizontalArrangement = Arrangement.spacedBy(2.dp)
                ) {
                    AppTab.entries.forEach { tab ->
                        val active = currentTab == tab
                        Column(
                            modifier = Modifier
                                .weight(1f)
                                .clip(RoundedCornerShape(15.dp))
                                .background(if (active) LuminaColors.Ruby else Color.Transparent)
                                .clickable { currentTab = tab }
                                .padding(vertical = 5.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(1.dp)
                        ) {
                            Icon(
                                imageVector = tab.icon,
                                contentDescription = tab.label,
                                tint = if (active) Color.White else LuminaColors.InkMuted,
                                modifier = Modifier.size(17.dp)
                            )
                            Text(
                                text = tab.label,
                                color = if (active) Color.White else LuminaColors.InkMuted,
                                fontSize = 9.sp,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1
                            )
                        }
                    }
                }
            }
            }
        }
    }

    // Monthly Quota Dialog for Downloads
    quotaAlert?.let { q ->
        AlertDialog(
            onDismissRequest = { vault.clearQuotaAlert() },
            containerColor = LuminaColors.BgSurface,
            title = { Text("Monthly Limit Reached", color = LuminaColors.Ink, fontWeight = FontWeight.Bold) },
            text = {
                Text(
                    "${q.message.ifBlank { "Sorry, monthly request limit completed." }}\n\nTry after: ${q.resetAt}\nUsed: ${q.used} / ${q.limit}",
                    color = LuminaColors.InkSoft,
                    fontSize = 13.sp
                )
            },
            confirmButton = {
                TextButton(onClick = { vault.clearQuotaAlert() }) {
                    Text("OK", color = LuminaColors.RubyLight, fontWeight = FontWeight.Bold)
                }
            }
        )
    }
}
