package com.lumina.stream

import android.app.PictureInPictureParams
import android.content.Intent
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.util.Rational
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntRect
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import coil.Coil
import com.lumina.stream.data.CatalogRepository
import com.lumina.stream.data.CatalogShow
import com.lumina.stream.data.GoogleDriveExtractor
import com.lumina.stream.data.LuminaCacheManager
import com.lumina.stream.data.LuminaNetwork
import com.lumina.stream.data.MediaItem
import com.lumina.stream.data.RecommendationEngine
import com.lumina.stream.data.RecommendedItem
import com.lumina.stream.data.UserPreferencesStore
import com.lumina.stream.data.YouTubeBrowseEngine
import com.lumina.stream.data.YouTubeExtractor
import com.lumina.stream.data.YouTubeVideoItem
import com.lumina.stream.data.YouTubeWatchDetails
import com.lumina.stream.data.findAdjacentEpisode
import com.lumina.stream.data.groupItemsIntoShows
import com.lumina.stream.player.LuminaPlayerController
import com.lumina.stream.server.LuminaLocalServer
import com.lumina.stream.server.LuminaServerService
import com.lumina.stream.ui.HomeTab
import com.lumina.stream.ui.KidsTab
import com.lumina.stream.ui.LuminaVideoSurface
import com.lumina.stream.ui.MiniPlayerBar
import com.lumina.stream.ui.MusicTab
import com.lumina.stream.ui.ProfileTab
import com.lumina.stream.ui.StreamPlayerVideoHud
import com.lumina.stream.ui.StreamPlayerWatchBody
import com.lumina.stream.ui.StreamSystemUiEffect
import com.lumina.stream.ui.YouTubeTab
import com.lumina.stream.ui.components.FloatingNavDock
import com.lumina.stream.ui.components.ServerConsoleSheet
import com.lumina.stream.ui.theme.LuminaTheme
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.random.Random

class MainActivity : ComponentActivity() {
    private var isInPipMode by mutableStateOf(false)
    private var activeController: LuminaPlayerController? = null
    private var incomingSharedUrl by mutableStateOf<String?>(null)

    private fun extractSharedMediaUrl(intent: Intent?) {
        if (intent?.action == Intent.ACTION_SEND && intent.type == "text/plain") {
            val shared = intent.getStringExtra(Intent.EXTRA_TEXT)?.trim()
            if (!shared.isNullOrBlank()) {
                incomingSharedUrl = shared
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        extractSharedMediaUrl(intent)
    }

    private fun buildPipParams(autoEnter: Boolean): PictureInPictureParams {
        val builder = PictureInPictureParams.Builder()
            .setAspectRatio(Rational(16, 9))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setAutoEnterEnabled(autoEnter)
        }
        return builder.build()
    }

    private fun enterSystemPipIfPlaying() {
        val ctrl = activeController ?: return
        if (ctrl.activeItem != null && ctrl.isPlaying && !isInPipMode) {
            runCatching { enterPictureInPictureMode(buildPipParams(autoEnter = true)) }
        }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            enterSystemPipIfPlaying()
        }
    }

    override fun onPictureInPictureModeChanged(
        isInPictureInPictureMode: Boolean,
        newConfig: Configuration
    ) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        isInPipMode = isInPictureInPictureMode
    }

    override fun onDestroy() {
        super.onDestroy()
        if (!isChangingConfigurations && !LuminaLocalServer.lanEnabled) {
            LuminaLocalServer.stop()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        extractSharedMediaUrl(intent)
        LuminaNetwork.initSeparatedHttpCache(applicationContext)
        LuminaCacheManager.trimOversizedTempFiles(applicationContext)
        Coil.setImageLoader(LuminaNetwork.getImageLoader(applicationContext))
        val repository = CatalogRepository(applicationContext)
        val userStore = UserPreferencesStore(applicationContext)
        LuminaLocalServer.start(applicationContext, enableLan = false)

        setContent {
            val scope = rememberCoroutineScope()
            val lifecycleOwner = LocalLifecycleOwner.current

            var isDarkTheme by remember { mutableStateOf(userStore.isDarkMode()) }
            var profileName by remember { mutableStateOf(userStore.getProfileName()) }
            var autoSyncEnabled by remember { mutableStateOf(userStore.isAutoSyncEnabled()) }
            var autoPlayNext by remember { mutableStateOf(userStore.isAutoPlayNextEnabled()) }
            val personaSeed = remember { userStore.getOrCreatePersonaSeed() }
            var shuffleSeed by remember { mutableLongStateOf(personaSeed + (System.currentTimeMillis() and 0xFFFFL)) }
            var roundSeed by remember { mutableLongStateOf(personaSeed xor 0x5A5A5AL) }

            var catalog by remember { mutableStateOf(repository.loadFallbackCatalog()) }
            var likedSlugs by remember { mutableStateOf(userStore.getLikedSlugs()) }
            var savedSlugs by remember { mutableStateOf(userStore.getSavedSlugs()) }
            var watchHistory by remember { mutableStateOf(userStore.getWatchHistory()) }
            var catWeights by remember { mutableStateOf(userStore.getCategoryWeights()) }
            var tagWeights by remember { mutableStateOf(userStore.getTagWeights()) }

            var selectedTab by remember { mutableIntStateOf(0) }
            var showServerConsole by remember { mutableStateOf(false) }
            var isBusy by remember { mutableStateOf(false) }
            var liveBanner by remember { mutableStateOf<String?>(null) }
            var failedStreamItem by remember { mutableStateOf<MediaItem?>(null) }
            var lastSyncedLabel by remember { mutableStateOf("On launch") }

            LaunchedEffect(liveBanner, failedStreamItem) {
                if (liveBanner != null && failedStreamItem == null) {
                    delay(4000L)
                    liveBanner = null
                }
            }

            LaunchedEffect(catalog) {
                LuminaLocalServer.updateCatalog(catalog)
            }

            val shows = remember(catalog.items) {
                groupItemsIntoShows(catalog.items)
            }

            val controllerHolder = remember { arrayOfNulls<LuminaPlayerController>(1) }
            val playerController = remember {
                LuminaPlayerController(
                    context = applicationContext,
                    onProgressPersist = { slug, posMs ->
                        watchHistory = userStore.updateWatchPosition(slug, posMs)
                    },
                    onRefreshStream = { item, resumeMs ->
                        scope.launch {
                            var refreshedResult: Result<com.lumina.stream.data.ResolvedStream>? = null
                            for (attempt in 0..2) {
                                val res = repository.resolveStandaloneStreamUrl(
                                    item = item,
                                    vault = catalog.vault,
                                    preferDataSaver = attempt > 0
                                )
                                refreshedResult = res
                                if (res.isSuccess) break
                                if (attempt < 2) delay(600L * (attempt + 1))
                            }
                            refreshedResult?.onSuccess { refreshed ->
                                failedStreamItem = null
                                liveBanner = null
                                controllerHolder[0]?.startStream(item, refreshed, resumeMs)
                            }?.onFailure {
                                failedStreamItem = item
                                liveBanner = "Slow network — tap Retry to reload stream"
                            }
                        }
                    }
                ).also { controllerHolder[0] = it }
            }
            activeController = playerController

            var activeQueueLabel by remember { mutableStateOf<String?>(null) }
            var activeQueueItems by remember { mutableStateOf<List<MediaItem>>(emptyList()) }
            var sessionPlayedSlugs by remember { mutableStateOf<Set<String>>(emptySet()) }
            var playbackStack by remember { mutableStateOf<List<MediaItem>>(emptyList()) }
            var liveHistoryStack by remember { mutableStateOf<List<MediaItem>>(emptyList()) }
            var stackIndex by remember { mutableIntStateOf(-1) }
            val playbackSeq = remember { longArrayOf(0L) }
            var autoAdvancedFromSlug by remember { mutableStateOf<String?>(null) }

            LaunchedEffect(
                playerController.activeItem,
                playerController.isPlaying,
                playerController.isBuffering,
                playerController.isExpanded,
                playerController.isEnded
            ) {
                val keepAwake = playerController.activeItem != null &&
                    !playerController.isEnded &&
                    (playerController.isPlaying || playerController.isBuffering || playerController.isExpanded)
                if (keepAwake) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                } else {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    val canAutoPip = playerController.activeItem != null && playerController.isPlaying
                    runCatching { setPictureInPictureParams(buildPipParams(canAutoPip)) }
                }
            }

            DisposableEffect(Unit) {
                onDispose {
                    activeController = null
                    playerController.release()
                }
            }

            val recommendations = remember(
                shows,
                likedSlugs,
                savedSlugs,
                watchHistory,
                catWeights,
                tagWeights,
                shuffleSeed
            ) {
                RecommendationEngine.recommendShows(
                    shows = shows,
                    likedSlugs = likedSlugs,
                    savedSlugs = savedSlugs,
                    history = watchHistory,
                    categoryWeights = catWeights,
                    tagWeights = tagWeights,
                    shuffleSeed = shuffleSeed
                )
            }

            fun syncLiveCatalog(silent: Boolean) {
                scope.launch {
                    if (!silent) isBusy = true
                    repository.fetchLiveCatalog()
                        .onSuccess { liveDb ->
                            val changed = liveDb != catalog
                            catalog = liveDb
                            lastSyncedLabel = SimpleDateFormat("hh:mm a", Locale.getDefault())
                                .format(Date())
                            if (changed || !silent) {
                                liveBanner = if (changed) {
                                    "Live updated (${liveDb.items.size} items)"
                                } else {
                                    "Catalog synced"
                                }
                            }
                        }
                        .onFailure {
                            if (!silent) {
                                liveBanner = "Offline — using cached catalog"
                            }
                        }
                    if (!silent) isBusy = false
                }
            }

            fun startPlaybackDirect(item: MediaItem, restartRoundIfNeeded: Boolean = false) {
                val reqId = ++playbackSeq[0]
                val previousPlaying = playerController.activeItem
                if (previousPlaying != null && previousPlaying.slug != item.slug) {
                    liveHistoryStack = (listOf(previousPlaying) + liveHistoryStack.filter { it.slug != previousPlaying.slug }).take(10)
                }
                // Clear isEnded synchronously before resolving next stream so auto-next can never double-fire or skip
                playerController.beginStreamTransition()
                autoAdvancedFromSlug = null

                scope.launch {
                    isBusy = true
                    failedStreamItem = null
                    liveBanner = null
                    watchHistory = userStore.recordWatchStart(item)
                    catWeights = userStore.getCategoryWeights()
                    tagWeights = userStore.getTagWeights()

                    var resolvedResult: Result<com.lumina.stream.data.ResolvedStream>? = null
                    for (attempt in 0..2) {
                        if (reqId != playbackSeq[0]) break
                        val res = repository.resolveStandaloneStreamUrl(
                            item = item,
                            vault = catalog.vault,
                            preferDataSaver = attempt > 0
                        )
                        resolvedResult = res
                        if (res.isSuccess) break
                        if (attempt < 2) delay(650L * (attempt + 1))
                    }

                    if (reqId == playbackSeq[0]) {
                        resolvedResult
                            ?.onSuccess { resolvedStream ->
                                if (restartRoundIfNeeded || (sessionPlayedSlugs.contains(item.slug) && item.slug != previousPlaying?.slug)) {
                                    roundSeed = System.currentTimeMillis()
                                    sessionPlayedSlugs = setOf(item.slug)
                                } else {
                                    sessionPlayedSlugs = sessionPlayedSlugs + item.slug
                                }
                                failedStreamItem = null
                                liveBanner = null
                                playerController.startStream(item, resolvedStream, 0L)
                            }
                            ?.onFailure {
                                failedStreamItem = item
                                liveBanner = "Network slow — couldn't load ${item.title}"
                            }
                        isBusy = false
                    }
                }
            }

            fun openAndPlayEpisode(item: MediaItem, clearQueue: Boolean = true) {
                if (clearQueue) {
                    activeQueueLabel = null
                    activeQueueItems = emptyList()
                }
                playbackStack = listOf(item)
                stackIndex = 0
                startPlaybackDirect(item, restartRoundIfNeeded = false)
            }

            fun stepForwardTo(nextItem: MediaItem, restartRound: Boolean = false) {
                val baseStack = if (stackIndex >= 0 && stackIndex < playbackStack.size) {
                    playbackStack.take(stackIndex + 1)
                } else {
                    playbackStack
                }
                playbackStack = baseStack + nextItem
                stackIndex = playbackStack.lastIndex
                startPlaybackDirect(nextItem, restartRoundIfNeeded = restartRound)
            }

            fun stepBackPrevious(playingItem: MediaItem) {
                val targetFromLive = liveHistoryStack.firstOrNull { it.slug != playingItem.slug }
                if (stackIndex > 0 && stackIndex - 1 < playbackStack.size) {
                    stackIndex -= 1
                    startPlaybackDirect(playbackStack[stackIndex], restartRoundIfNeeded = false)
                    return
                }
                if (targetFromLive != null) {
                    playbackStack = listOf(targetFromLive) + playbackStack
                    stackIndex = 0
                    startPlaybackDirect(targetFromLive, restartRoundIfNeeded = false)
                    return
                }
                val seriesPrev = findAdjacentEpisode(catalog.items, playingItem, -1)
                if (seriesPrev != null) {
                    playbackStack = listOf(seriesPrev) + playbackStack
                    stackIndex = 0
                    startPlaybackDirect(seriesPrev, restartRoundIfNeeded = false)
                }
            }

            fun openPlayQueue(label: String, queue: List<MediaItem>) {
                if (queue.isEmpty()) return
                activeQueueLabel = label
                activeQueueItems = queue
                openAndPlayEpisode(queue.first(), clearQueue = false)
            }

            fun openShow(show: CatalogShow) {
                if (!show.isSeries) {
                    openAndPlayEpisode(show.primaryItem, clearQueue = true)
                    return
                }
                // Resume most recently watched episode of this series, or start S1 Ep 1
                val epSlugs = show.episodes.map { it.slug }.toSet()
                val recentSlug = watchHistory.values
                    .filter { epSlugs.contains(it.slug) }
                    .maxByOrNull { it.lastWatchedAt }
                    ?.slug
                val targetEp = show.episodes.find { it.slug == recentSlug } ?: show.primaryItem
                openAndPlayEpisode(targetEp, clearQueue = true)
            }

            fun playYouTubeInApp(video: YouTubeVideoItem, feedContext: List<YouTubeVideoItem>) {
                val targetMedia = video.toMediaItem("YouTube")
                val queueMedia = feedContext
                    .map { it.toMediaItem("YouTube") }
                    .let { list ->
                        if (list.any { it.slug == targetMedia.slug }) list
                        else listOf(targetMedia) + list
                    }
                activeQueueLabel = "LUMINA YouTube"
                activeQueueItems = queueMedia
                playbackStack = listOf(targetMedia)
                stackIndex = 0
                startPlaybackDirect(targetMedia, restartRoundIfNeeded = false)
            }

            LaunchedEffect(incomingSharedUrl) {
                val shared = incomingSharedUrl ?: return@LaunchedEffect
                incomingSharedUrl = null
                val ytId = YouTubeExtractor.extractVideoId(shared)
                if (ytId != null) {
                    selectedTab = 1
                    playYouTubeInApp(
                        YouTubeVideoItem(
                            videoId = ytId,
                            title = "Shared YouTube Video",
                            channelName = "LUMINA In-App Player"
                        ),
                        emptyList()
                    )
                    return@LaunchedEffect
                }
                val driveId = GoogleDriveExtractor.extractDriveId(shared)
                if (driveId != null && (shared.contains("drive.google.com", true) || shared.contains("drive.usercontent.google.com", true))) {
                    val driveItem = MediaItem(
                        slug = "drv-$driveId",
                        title = "Shared Google Drive Video",
                        subtitle = "Direct Drive Stream",
                        description = "Streaming via LUMINA Built-In Server",
                        category = "Movies",
                        badge = "DRIVE HD",
                        year = "2026",
                        durationLabel = "HD",
                        quality = "HD",
                        sizeLabel = "Stream",
                        formatNote = null,
                        posterUrl = "",
                        bannerUrl = "",
                        directUrl = shared,
                        tags = listOf("Drive"),
                        chapters = emptyList()
                    )
                    openAndPlayEpisode(driveItem, clearQueue = true)
                }
            }

            fun handleToggleLike(item: MediaItem) {
                likedSlugs = userStore.toggleLike(item)
                catWeights = userStore.getCategoryWeights()
                tagWeights = userStore.getTagWeights()
            }

            fun handleToggleSave(item: MediaItem) {
                savedSlugs = userStore.toggleSave(item)
                catWeights = userStore.getCategoryWeights()
                tagWeights = userStore.getTagWeights()
            }

            DisposableEffect(lifecycleOwner) {
                val observer = LifecycleEventObserver { _, event ->
                    when (event) {
                        Lifecycle.Event.ON_STOP -> {
                            if (!isChangingConfigurations && !isInPipMode) {
                                playerController.pauseOnLeaveApp()
                            }
                        }
                        Lifecycle.Event.ON_RESUME -> {
                            playerController.refreshNetworkStatus()
                            syncLiveCatalog(silent = true)
                        }
                        else -> Unit
                    }
                }
                lifecycleOwner.lifecycle.addObserver(observer)
                onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
            }

            LaunchedEffect(playerController.activeItem) {
                while (playerController.activeItem != null) {
                    playerController.pollProgress()
                    delay(500L)
                }
            }

            LaunchedEffect(autoSyncEnabled) {
                syncLiveCatalog(silent = false)
                while (autoSyncEnabled) {
                    delay(20_000L)
                    syncLiveCatalog(silent = true)
                }
            }

            BackHandler(enabled = playerController.isExpanded || selectedTab != 0) {
                if (playerController.isExpanded && playerController.isFullscreen) {
                    playerController.setFullscreenMode(false)
                } else if (playerController.isExpanded) {
                    playerController.minimizeToMiniPlayer()
                } else {
                    selectedTab = 0
                }
            }

            LuminaTheme(darkTheme = isDarkTheme) {
                val playingItem = playerController.activeItem
                val activeShow = remember(shows, playingItem?.slug) {
                    playingItem?.let { p -> shows.find { s -> s.episodes.any { it.slug == p.slug } } }
                }
                val recentPrevious3 = remember(playingItem?.slug, liveHistoryStack) {
                    playingItem?.let { p ->
                        liveHistoryStack.filter { it.slug != p.slug }.take(3)
                    } ?: emptyList()
                }
                val prevEp = remember(playingItem?.slug, stackIndex, playbackStack, recentPrevious3, catalog.items) {
                    playingItem?.let { p ->
                        if (stackIndex > 0 && stackIndex - 1 < playbackStack.size) {
                            playbackStack[stackIndex - 1]
                        } else {
                            recentPrevious3.firstOrNull() ?: findAdjacentEpisode(catalog.items, p, -1)
                        }
                    }
                }
                val seriesNextEp = remember(playingItem?.slug, catalog.items, sessionPlayedSlugs) {
                    playingItem?.let { p ->
                        val seriesKey = p.seriesId ?: return@let null
                        val eps = catalog.items
                            .filter { it.seriesId == seriesKey }
                            .sortedWith(compareBy<MediaItem> { it.season ?: 0 }.thenBy { it.episode ?: 0 })
                        val idx = eps.indexOfFirst { it.slug == p.slug }
                        if (idx >= 0) {
                            eps.drop(idx + 1).firstOrNull { !sessionPlayedSlugs.contains(it.slug) }
                        } else {
                            null
                        }
                    }
                }
                val unplayedNextRecs = remember(
                    shows,
                    playingItem?.slug,
                    likedSlugs,
                    savedSlugs,
                    watchHistory,
                    catWeights,
                    tagWeights,
                    activeQueueItems,
                    sessionPlayedSlugs
                ) {
                    val p = playingItem ?: return@remember emptyList()
                    if (activeQueueItems.size > 1) {
                        val currIdx = activeQueueItems.indexOfFirst { it.slug == p.slug }
                        val ordered = if (currIdx >= 0) {
                            activeQueueItems.drop(currIdx + 1) + activeQueueItems.take(currIdx)
                        } else {
                            activeQueueItems
                        }
                        ordered
                            .filter { it.slug != p.slug && !sessionPlayedSlugs.contains(it.slug) }
                            .take(10)
                            .map { qItem ->
                                val qShow = shows.find { s -> s.episodes.any { it.slug == qItem.slug } }
                                    ?: CatalogShow(
                                        id = qItem.slug,
                                        title = qItem.title,
                                        subtitle = qItem.subtitle,
                                        category = qItem.category,
                                        posterUrl = qItem.posterUrl,
                                        bannerUrl = qItem.bannerUrl,
                                        quality = qItem.quality,
                                        episodes = listOf(qItem),
                                        seasons = mapOf(1 to listOf(qItem)),
                                        isSeries = false
                                    )
                                RecommendedItem(show = qShow, score = 100.0, reason = activeQueueLabel ?: "Queue")
                            }
                    } else {
                        RecommendationEngine.recommendNextInCategory(
                            shows = shows,
                            activeItem = p,
                            likedSlugs = likedSlugs,
                            savedSlugs = savedSlugs,
                            history = watchHistory,
                            categoryWeights = catWeights,
                            tagWeights = tagWeights,
                            excludedSlugs = sessionPlayedSlugs,
                            limit = 10
                        )
                    }
                }
                // Reshuffle automatically from the start if all videos in the category/queue were already played
                val nextRecs = remember(unplayedNextRecs, shows, playingItem?.slug, activeQueueItems, roundSeed) {
                    val p = playingItem ?: return@remember emptyList()
                    if (unplayedNextRecs.isNotEmpty()) {
                        unplayedNextRecs
                    } else if (activeQueueItems.size > 1) {
                        activeQueueItems
                            .filter { it.slug != p.slug }
                            .shuffled(Random(roundSeed))
                            .take(10)
                            .map { qItem ->
                                val qShow = shows.find { s -> s.episodes.any { it.slug == qItem.slug } }
                                    ?: CatalogShow(
                                        id = qItem.slug,
                                        title = qItem.title,
                                        subtitle = qItem.subtitle,
                                        category = qItem.category,
                                        posterUrl = qItem.posterUrl,
                                        bannerUrl = qItem.bannerUrl,
                                        quality = qItem.quality,
                                        episodes = listOf(qItem),
                                        seasons = mapOf(1 to listOf(qItem)),
                                        isSeries = false
                                    )
                                RecommendedItem(show = qShow, score = 90.0, reason = "Reshuffled")
                            }
                    } else {
                        val bucket = RecommendationEngine.categoryBucket(p.category)
                        shows
                            .filter {
                                RecommendationEngine.categoryBucket(it.category) == bucket &&
                                    it.episodes.any { ep -> ep.slug != p.slug }
                            }
                            .shuffled(Random(roundSeed))
                            .take(10)
                            .map { RecommendedItem(show = it, score = 50.0, reason = "Reshuffled") }
                    }
                }
                val isExhaustedRound = unplayedNextRecs.isEmpty() && seriesNextEp == null
                val autoNextItem = remember(
                    playingItem?.slug,
                    activeQueueItems,
                    seriesNextEp,
                    nextRecs,
                    sessionPlayedSlugs,
                    isExhaustedRound
                ) {
                    val p = playingItem ?: return@remember null
                    if (activeQueueItems.isNotEmpty()) {
                        val currIdx = activeQueueItems.indexOfFirst { it.slug == p.slug }
                        val candidates = if (currIdx >= 0) {
                            activeQueueItems.drop(currIdx + 1) + activeQueueItems.take(currIdx)
                        } else {
                            activeQueueItems
                        }
                        val unplayedQueue = candidates.firstOrNull {
                            it.slug != p.slug && !sessionPlayedSlugs.contains(it.slug)
                        }
                        unplayedQueue ?: nextRecs.firstOrNull()?.show?.episodes?.firstOrNull { it.slug != p.slug }
                    } else if (seriesNextEp != null) {
                        seriesNextEp
                    } else {
                        nextRecs.firstOrNull()?.show?.let { recShow ->
                            if (!isExhaustedRound) {
                                recShow.episodes.firstOrNull { !sessionPlayedSlugs.contains(it.slug) }
                                    ?: recShow.primaryItem
                            } else {
                                recShow.episodes.firstOrNull { it.slug != p.slug } ?: recShow.primaryItem
                            }
                        }
                    }
                }

                LaunchedEffect(
                    playerController.isEnded,
                    playingItem?.slug,
                    playerController.isExpanded,
                    isInPipMode,
                    autoPlayNext
                ) {
                    val finishedSlug = playingItem?.slug ?: return@LaunchedEffect
                    val isYtPlaying = finishedSlug.startsWith("yt-") ||
                        playingItem.let { YouTubeExtractor.isYouTubeUrl(it.directUrl) }
                    val nextCandidate = if (isYtPlaying) {
                        val vid = if (finishedSlug.startsWith("yt-") && finishedSlug.length >= 14) {
                            finishedSlug.removePrefix("yt-")
                        } else {
                            YouTubeExtractor.extractVideoId(playingItem.directUrl).orEmpty()
                        }
                        if (vid.isNotBlank()) {
                            YouTubeBrowseEngine.fetchRelatedAndMeta(vid).getOrNull()
                                ?.relatedVideos?.firstOrNull()?.toMediaItem("YouTube")
                                ?: autoNextItem
                        } else {
                            autoNextItem
                        }
                    } else {
                        autoNextItem
                    }
                    if (
                        playerController.isEnded &&
                        (!playerController.isExpanded || isInPipMode) &&
                        autoPlayNext &&
                        nextCandidate != null &&
                        autoAdvancedFromSlug != finishedSlug
                    ) {
                        delay(2000L)
                        if (
                            playerController.isEnded &&
                            playerController.activeItem?.slug == finishedSlug &&
                            autoAdvancedFromSlug != finishedSlug
                        ) {
                            autoAdvancedFromSlug = finishedSlug
                            stepForwardTo(nextCandidate, restartRound = isExhaustedRound)
                        }
                    }
                }

                var ytWatchDetails by remember(playingItem?.slug) { mutableStateOf<YouTubeWatchDetails?>(null) }
                val isPlayingYouTube = playingItem != null &&
                    (playingItem.slug.startsWith("yt-") || YouTubeExtractor.isYouTubeUrl(playingItem.directUrl))

                LaunchedEffect(playingItem?.slug) {
                    ytWatchDetails = null
                    val current = playingItem ?: return@LaunchedEffect
                    if (isPlayingYouTube) {
                        val vid = if (current.slug.startsWith("yt-") && current.slug.length >= 14) {
                            current.slug.removePrefix("yt-")
                        } else {
                            YouTubeExtractor.extractVideoId(current.directUrl).orEmpty()
                        }
                        if (vid.isNotBlank()) {
                            YouTubeBrowseEngine.fetchRelatedAndMeta(vid).onSuccess { details ->
                                ytWatchDetails = details
                            }
                        }
                    }
                }

                val isPlayingVideo = playingItem != null
                val isExpandedPlayer = isPlayingVideo && playerController.isExpanded
                val isFullscreenPlayer = isExpandedPlayer && playerController.isFullscreen
                var miniVideoBounds by remember { mutableStateOf<IntRect?>(null) }

                StreamSystemUiEffect(isFullscreen = isFullscreenPlayer && !isInPipMode)

                Box(modifier = Modifier.fillMaxSize()) {
                    // Layer 1: Background tabs / watch page / MiniPlayer card
                    if (isInPipMode && playingItem != null) {
                        Box(
                            modifier = Modifier
                                .fillMaxSize()
                                .background(Color.Black)
                        )
                    } else if (isExpandedPlayer && playingItem != null && !isFullscreenPlayer) {
                        StreamPlayerWatchBody(
                            item = playingItem,
                            seriesShow = activeShow,
                            prevEpisode = prevEp,
                            nextEpisode = autoNextItem,
                            autoPlayNext = autoPlayNext,
                            recommendedNext = nextRecs,
                            activeQueueLabel = activeQueueLabel,
                            ytWatchDetails = ytWatchDetails,
                            likedSlugs = likedSlugs,
                            savedSlugs = savedSlugs,
                            onToggleAutoPlayNext = {
                                val next = !autoPlayNext
                                autoPlayNext = next
                                userStore.setAutoPlayNextEnabled(next)
                            },
                            onSelectEpisode = { ep ->
                                stepForwardTo(ep, restartRound = sessionPlayedSlugs.contains(ep.slug))
                            },
                            onPreviousClick = { stepBackPrevious(playingItem) },
                            onNextClick = {
                                autoNextItem?.let { stepForwardTo(it, restartRound = isExhaustedRound) }
                            },
                            onPlayShow = { chosenShow ->
                                val target = chosenShow.episodes.firstOrNull {
                                    !sessionPlayedSlugs.contains(it.slug)
                                } ?: chosenShow.primaryItem
                                stepForwardTo(target, restartRound = isExhaustedRound)
                            },
                            onToggleLike = { handleToggleLike(playingItem) },
                            onToggleSave = { handleToggleSave(playingItem) },
                            controller = playerController
                        )
                    } else if (isFullscreenPlayer) {
                        Box(
                            modifier = Modifier
                                .fillMaxSize()
                                .background(Color.Black)
                        )
                    } else {
                        Box(modifier = Modifier.fillMaxSize()) {
                            when (selectedTab) {
                                0 -> HomeTab(
                                    shows = shows,
                                    heroTitle = catalog.heroTitle,
                                    heroSlugs = catalog.heroSlugs,
                                    recommendations = recommendations,
                                    likedSlugs = likedSlugs,
                                    savedSlugs = savedSlugs,
                                    history = watchHistory,
                                    isBusy = isBusy,
                                    isDarkTheme = isDarkTheme,
                                    onOpenServerConsole = { showServerConsole = true },
                                    onOpenYouTubeTab = { selectedTab = 1 },
                                    onSearchSignal = { q ->
                                        userStore.recordSearchSignal(q, catalog.items)
                                        catWeights = userStore.getCategoryWeights()
                                        tagWeights = userStore.getTagWeights()
                                    },
                                    onReshuffle = { shuffleSeed = System.currentTimeMillis() },
                                    onToggleTheme = {
                                        val next = !isDarkTheme
                                        isDarkTheme = next
                                        userStore.setDarkMode(next)
                                    },
                                    onRefreshCatalog = {
                                        shuffleSeed = System.currentTimeMillis()
                                        syncLiveCatalog(silent = false)
                                    },
                                    onPlayShow = { openShow(it) },
                                    onToggleLike = { handleToggleLike(it) },
                                    onToggleSave = { handleToggleSave(it) }
                                )
                                1 -> YouTubeTab(
                                    likedSlugs = likedSlugs,
                                    savedSlugs = savedSlugs,
                                    onOpenServerConsole = { showServerConsole = true },
                                    onPlayYouTubeVideo = { yt, feed -> playYouTubeInApp(yt, feed) },
                                    onToggleLike = { handleToggleLike(it) },
                                    onToggleSave = { handleToggleSave(it) }
                                )
                                2 -> MusicTab(
                                    shows = shows,
                                    allItems = catalog.items,
                                    likedSlugs = likedSlugs,
                                    savedSlugs = savedSlugs,
                                    history = watchHistory,
                                    categoryWeights = catWeights,
                                    tagWeights = tagWeights,
                                    personalSeed = shuffleSeed,
                                    activePlayingSlug = playingItem?.slug,
                                    onSearchSignal = { q ->
                                        userStore.recordSearchSignal(q, catalog.items)
                                        catWeights = userStore.getCategoryWeights()
                                        tagWeights = userStore.getTagWeights()
                                    },
                                    onReshuffle = { shuffleSeed = System.currentTimeMillis() },
                                    onPlaySong = { openShow(it) },
                                    onPlayQueue = { title, list -> openPlayQueue(title, list) }
                                )
                                3 -> KidsTab(
                                    shows = shows,
                                    allItems = catalog.items,
                                    likedSlugs = likedSlugs,
                                    savedSlugs = savedSlugs,
                                    history = watchHistory,
                                    categoryWeights = catWeights,
                                    tagWeights = tagWeights,
                                    personalSeed = shuffleSeed,
                                    activePlayingSlug = playingItem?.slug,
                                    onSearchSignal = { q ->
                                        userStore.recordSearchSignal(q, catalog.items)
                                        catWeights = userStore.getCategoryWeights()
                                        tagWeights = userStore.getTagWeights()
                                    },
                                    onReshuffle = { shuffleSeed = System.currentTimeMillis() },
                                    onPlayKidsShow = { openShow(it) },
                                    onPlayQueue = { title, list -> openPlayQueue(title, list) }
                                )
                                4 -> ProfileTab(
                                    profileName = profileName,
                                    catalog = catalog,
                                    shows = shows,
                                    allItems = catalog.items,
                                    likedSlugs = likedSlugs,
                                    savedSlugs = savedSlugs,
                                    lastSyncedLabel = lastSyncedLabel,
                                    autoSyncEnabled = autoSyncEnabled,
                                    isDarkTheme = isDarkTheme,
                                    likedCount = likedSlugs.size,
                                    savedCount = savedSlugs.size,
                                    history = watchHistory,
                                    categoryWeights = catWeights,
                                    tagWeights = tagWeights,
                                    onPlayShow = { openShow(it) },
                                    onPlayQueue = { title, list -> openPlayQueue(title, list) },
                                    onToggleLike = { handleToggleLike(it) },
                                    onToggleSave = { handleToggleSave(it) },
                                    onUpdateProfileName = { name ->
                                        userStore.setProfileName(name)
                                        profileName = userStore.getProfileName()
                                    },
                                    onToggleAutoSync = { enabled ->
                                        autoSyncEnabled = enabled
                                        userStore.setAutoSyncEnabled(enabled)
                                    },
                                    onToggleTheme = { enabled ->
                                        isDarkTheme = enabled
                                        userStore.setDarkMode(enabled)
                                    },
                                    onSyncNow = { syncLiveCatalog(silent = false) },
                                    cacheSizeLabel = remember(selectedTab, liveBanner) {
                                        LuminaCacheManager.getTotalCacheMbLabel(applicationContext)
                                    },
                                    onClearCache = {
                                        playerController.closePlayer()
                                        LuminaCacheManager.clearAllSeparatedCaches(applicationContext)
                                        liveBanner = "Media, poster & player caches cleared"
                                    },
                                    onOpenServerConsole = { showServerConsole = true },
                                    onToggleLanServer = { enableLan ->
                                        if (enableLan) {
                                            LuminaServerService.startLanServer(applicationContext)
                                        } else {
                                            LuminaServerService.stopLanServer(applicationContext)
                                        }
                                    },
                                    onResetLearning = {
                                        userStore.clearLearningAndHistory()
                                        watchHistory = emptyMap()
                                        catWeights = emptyMap()
                                        tagWeights = emptyMap()
                                        liveBanner = "History and recommendations reset"
                                    }
                                )
                            }

                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .align(Alignment.BottomCenter)
                            ) {
                                if (playingItem != null && !playerController.isExpanded) {
                                    MiniPlayerBar(
                                        controller = playerController,
                                        hasPrevious = prevEp != null,
                                        hasNext = autoNextItem != null,
                                        onPrevious = {
                                            playingItem.let { stepBackPrevious(it) }
                                        },
                                        onNext = {
                                            autoNextItem?.let { stepForwardTo(it, restartRound = isExhaustedRound) }
                                        },
                                        onExpand = { playerController.expandFromMiniPlayer() },
                                        onEnterPip = { enterSystemPipIfPlaying() },
                                        onClose = {
                                            activeQueueLabel = null
                                            activeQueueItems = emptyList()
                                            miniVideoBounds = null
                                            playerController.closePlayer()
                                        },
                                        onVideoSlotPositioned = { rect -> miniVideoBounds = rect },
                                        onVideoSlotCleared = { miniVideoBounds = null }
                                    )
                                }
                                FloatingNavDock(
                                    selectedTab = selectedTab,
                                    onSelectTab = { selectedTab = it }
                                )
                            }
                        }
                    }

                    // Layer 2: Single persistent video surface (zero detach/recreate across Portrait, Fullscreen, MiniPlayer & PiP)
                    key("persistent_video_surface") {
                        if (isPlayingVideo) {
                            val density = LocalDensity.current
                            val activeMiniRect = miniVideoBounds
                            val surfaceModifier = when {
                                isInPipMode || isFullscreenPlayer -> Modifier.fillMaxSize()
                                isExpandedPlayer -> Modifier
                                    .fillMaxWidth()
                                    .statusBarsPadding()
                                    .aspectRatio(16f / 9f)
                                activeMiniRect != null -> Modifier
                                    .offset { IntOffset(activeMiniRect.left, activeMiniRect.top) }
                                    .size(
                                        width = with(density) { activeMiniRect.width.toDp() },
                                        height = with(density) { activeMiniRect.height.toDp() }
                                    )
                                    .clip(RoundedCornerShape(10.dp))
                                else -> Modifier
                                    .size(1.dp)
                                    .alpha(0f)
                            }
                            LuminaVideoSurface(
                                controller = playerController,
                                modifier = surfaceModifier
                            )
                        }
                    }

                    // Layer 3: Interactive controls HUD (Portrait/Fullscreen) or MiniPlayer video thumbnail tap target
                    if (!isInPipMode && isExpandedPlayer && playingItem != null) {
                        val hudModifier = if (isFullscreenPlayer) {
                            Modifier.fillMaxSize()
                        } else {
                            Modifier
                                .fillMaxWidth()
                                .statusBarsPadding()
                                .aspectRatio(16f / 9f)
                        }
                        StreamPlayerVideoHud(
                            item = playingItem,
                            seriesShow = activeShow,
                            prevEpisode = prevEp,
                            recentPrevious = recentPrevious3,
                            nextEpisode = autoNextItem,
                            autoPlayNext = autoPlayNext,
                            recommendedNext = nextRecs,
                            activeQueueLabel = activeQueueLabel,
                            ytWatchDetails = ytWatchDetails,
                            likedSlugs = likedSlugs,
                            savedSlugs = savedSlugs,
                            onSelectEpisode = { ep ->
                                stepForwardTo(ep, restartRound = sessionPlayedSlugs.contains(ep.slug))
                            },
                            onPreviousClick = { stepBackPrevious(playingItem) },
                            onNextClick = {
                                autoNextItem?.let { stepForwardTo(it, restartRound = isExhaustedRound) }
                            },
                            onPlayShow = { chosenShow ->
                                val target = chosenShow.episodes.firstOrNull {
                                    !sessionPlayedSlugs.contains(it.slug)
                                } ?: chosenShow.primaryItem
                                stepForwardTo(target, restartRound = isExhaustedRound)
                            },
                            onToggleLike = { handleToggleLike(playingItem) },
                            onToggleSave = { handleToggleSave(playingItem) },
                            onMinimizeToMiniPlayer = { playerController.minimizeToMiniPlayer() },
                            onEnterPip = { enterSystemPipIfPlaying() },
                            controller = playerController,
                            modifier = hudModifier
                        )
                    } else if (!isInPipMode && isPlayingVideo && !isExpandedPlayer) {
                        miniVideoBounds?.let { rect ->
                            val density = LocalDensity.current
                            Box(
                                modifier = Modifier
                                    .offset { IntOffset(rect.left, rect.top) }
                                    .size(
                                        width = with(density) { rect.width.toDp() },
                                        height = with(density) { rect.height.toDp() }
                                    )
                                    .clip(RoundedCornerShape(10.dp))
                                    .clickable { playerController.expandFromMiniPlayer() }
                            )
                        }
                    }

                    AnimatedVisibility(
                        visible = liveBanner != null && !isInPipMode,
                        enter = slideInVertically(initialOffsetY = { -it }) + fadeIn(),
                        exit = slideOutVertically(targetOffsetY = { -it }) + fadeOut(),
                        modifier = Modifier
                            .align(Alignment.TopCenter)
                            .statusBarsPadding()
                            .padding(horizontal = 16.dp, vertical = 10.dp)
                    ) {
                        Surface(
                            shape = RoundedCornerShape(14.dp),
                            color = MaterialTheme.colorScheme.surface,
                            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                            shadowElevation = 10.dp,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Text(
                                    text = liveBanner.orEmpty(),
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurface,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f)
                                )
                                val retryTarget = failedStreamItem
                                if (retryTarget != null) {
                                    Spacer(modifier = Modifier.width(10.dp))
                                    Text(
                                        text = "RETRY",
                                        style = MaterialTheme.typography.labelLarge,
                                        fontWeight = FontWeight.Bold,
                                        color = MaterialTheme.colorScheme.primary,
                                        modifier = Modifier.clickable {
                                            liveBanner = null
                                            failedStreamItem = null
                                            startPlaybackDirect(retryTarget, restartRoundIfNeeded = false)
                                        }
                                    )
                                }
                                Spacer(modifier = Modifier.width(10.dp))
                                Text(
                                    text = "DISMISS",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.clickable {
                                        liveBanner = null
                                        failedStreamItem = null
                                    }
                                )
                            }
                        }
                    }

                    if (showServerConsole) {
                        ServerConsoleSheet(
                            onToggleLanMode = { enableLan ->
                                if (enableLan) {
                                    LuminaServerService.startLanServer(applicationContext)
                                } else {
                                    LuminaServerService.stopLanServer(applicationContext)
                                }
                            },
                            onRestartLocal = {
                                LuminaLocalServer.start(applicationContext, enableLan = LuminaLocalServer.lanEnabled)
                            },
                            onDismiss = { showServerConsole = false }
                        )
                    }
                }
            }
        }
    }
}
