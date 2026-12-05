package com.lumina.stream

import android.app.PictureInPictureParams
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.util.Rational
import android.view.LayoutInflater
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.media3.ui.PlayerView
import coil.Coil
import com.lumina.stream.data.CatalogRepository
import com.lumina.stream.data.CatalogShow
import com.lumina.stream.data.LuminaNetwork
import com.lumina.stream.data.MediaItem
import com.lumina.stream.data.RecommendationEngine
import com.lumina.stream.data.RecommendedItem
import com.lumina.stream.data.UserPreferencesStore
import com.lumina.stream.data.findAdjacentEpisode
import com.lumina.stream.data.groupItemsIntoShows
import com.lumina.stream.player.LuminaPlayerController
import com.lumina.stream.player.NetworkMode
import com.lumina.stream.ui.HomeTab
import com.lumina.stream.ui.LibraryTab
import com.lumina.stream.ui.MiniPlayerBar
import com.lumina.stream.ui.ProfileTab
import com.lumina.stream.ui.SearchTab
import com.lumina.stream.ui.StreamPlayerScreen
import com.lumina.stream.ui.components.FloatingNavDock
import com.lumina.stream.ui.theme.LuminaTheme
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class MainActivity : ComponentActivity() {
    private var isInPipMode by mutableStateOf(false)
    private var activeController: LuminaPlayerController? = null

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

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        Coil.setImageLoader(LuminaNetwork.getImageLoader(applicationContext))
        val repository = CatalogRepository(applicationContext)
        val userStore = UserPreferencesStore(applicationContext)

        setContent {
            val scope = rememberCoroutineScope()
            val lifecycleOwner = LocalLifecycleOwner.current

            var isDarkTheme by remember { mutableStateOf(userStore.isDarkMode()) }
            var profileName by remember { mutableStateOf(userStore.getProfileName()) }
            var autoSyncEnabled by remember { mutableStateOf(userStore.isAutoSyncEnabled()) }
            var autoPlayNext by remember { mutableStateOf(userStore.isAutoPlayNextEnabled()) }
            var shuffleSeed by remember { mutableLongStateOf(System.currentTimeMillis()) }

            var catalog by remember { mutableStateOf(repository.loadFallbackCatalog()) }
            var likedSlugs by remember { mutableStateOf(userStore.getLikedSlugs()) }
            var savedSlugs by remember { mutableStateOf(userStore.getSavedSlugs()) }
            var watchHistory by remember { mutableStateOf(userStore.getWatchHistory()) }
            var catWeights by remember { mutableStateOf(userStore.getCategoryWeights()) }
            var tagWeights by remember { mutableStateOf(userStore.getTagWeights()) }

            var selectedTab by remember { mutableIntStateOf(0) }
            var isBusy by remember { mutableStateOf(false) }
            var liveBanner by remember { mutableStateOf<String?>(null) }
            var lastSyncedLabel by remember { mutableStateOf("On launch") }

            val shows = remember(catalog.items) {
                groupItemsIntoShows(catalog.items)
            }

            val playerController = remember {
                LuminaPlayerController(applicationContext) { slug, posMs ->
                    watchHistory = userStore.updateWatchPosition(slug, posMs)
                }
            }
            activeController = playerController

            var activeQueueLabel by remember { mutableStateOf<String?>(null) }
            var activeQueueItems by remember { mutableStateOf<List<MediaItem>>(emptyList()) }

            LaunchedEffect(playerController.activeItem, playerController.isPlaying) {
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
                            val changed = liveDb.version != catalog.version ||
                                liveDb.items.map { it.slug } != catalog.items.map { it.slug }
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

            fun openAndPlayEpisode(item: MediaItem, clearQueue: Boolean = true) {
                if (clearQueue) {
                    activeQueueLabel = null
                    activeQueueItems = emptyList()
                }
                scope.launch {
                    isBusy = true
                    watchHistory = userStore.recordWatchStart(item)
                    catWeights = userStore.getCategoryWeights()
                    tagWeights = userStore.getTagWeights()

                    repository.resolveStandaloneStreamUrl(
                        item = item,
                        vault = catalog.vault,
                        preferDataSaver = false
                    )
                        .onSuccess { resolvedStream ->
                            liveBanner = null
                            // Track which video was watched in memory/history, but always start playback from 0:00
                            playerController.startStream(item, resolvedStream, 0L)
                        }
                        .onFailure {
                            liveBanner = "Could not start stream right now. Please retry."
                        }
                    isBusy = false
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
                            if (playerController.activeItem == null) {
                                syncLiveCatalog(silent = true)
                            }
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
                    delay(45_000L)
                    if (playerController.activeItem == null) {
                        syncLiveCatalog(silent = true)
                    }
                }
            }

            BackHandler(enabled = playerController.isExpanded || selectedTab != 0) {
                if (playerController.isExpanded) {
                    playerController.minimizeToMiniPlayer()
                } else {
                    selectedTab = 0
                }
            }

            LuminaTheme(darkTheme = isDarkTheme) {
                val playingItem = playerController.activeItem

                if (isInPipMode && playingItem != null) {
                    val exo = playerController.getOrCreatePlayer()
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(Color.Black)
                    ) {
                        AndroidView(
                            factory = { ctx ->
                                (LayoutInflater.from(ctx)
                                    .inflate(R.layout.lumina_player_surface, null) as PlayerView).apply {
                                    player = exo
                                    useController = false
                                    playerController.applyVisualEffects(this)
                                }
                            },
                            update = { pv ->
                                if (pv.player !== exo) pv.player = exo
                                playerController.applyVisualEffects(pv)
                            },
                            modifier = Modifier.fillMaxSize()
                        )
                    }
                } else if (playingItem != null && playerController.isExpanded) {
                    val activeShow = shows.find { s -> s.episodes.any { it.slug == playingItem.slug } }
                    val prevEp = findAdjacentEpisode(catalog.items, playingItem, -1)
                    val seriesNextEp = findAdjacentEpisode(catalog.items, playingItem, 1)
                    val nextRecs = remember(
                        shows,
                        playingItem.slug,
                        likedSlugs,
                        savedSlugs,
                        watchHistory,
                        catWeights,
                        tagWeights,
                        activeQueueItems
                    ) {
                        if (activeQueueItems.size > 1) {
                            val currIdx = activeQueueItems.indexOfFirst { it.slug == playingItem.slug }
                            val ordered = if (currIdx >= 0) {
                                activeQueueItems.drop(currIdx + 1) + activeQueueItems.take(currIdx)
                            } else {
                                activeQueueItems
                            }
                            ordered.take(10).mapNotNull { qItem ->
                                shows.find { s -> s.episodes.any { it.slug == qItem.slug } }?.let { qShow ->
                                    RecommendedItem(show = qShow, score = 100.0, reason = activeQueueLabel ?: "Queue")
                                }
                            }
                        } else {
                            RecommendationEngine.recommendNextInCategory(
                                shows = shows,
                                activeItem = playingItem,
                                likedSlugs = likedSlugs,
                                savedSlugs = savedSlugs,
                                history = watchHistory,
                                categoryWeights = catWeights,
                                tagWeights = tagWeights,
                                limit = 10
                            )
                        }
                    }

                    val autoNextItem = remember(playingItem.slug, activeQueueItems, seriesNextEp, nextRecs) {
                        if (activeQueueItems.isNotEmpty()) {
                            val idx = activeQueueItems.indexOfFirst { it.slug == playingItem.slug }
                            if (idx >= 0 && activeQueueItems.size > 1) {
                                activeQueueItems[(idx + 1) % activeQueueItems.size]
                            } else {
                                null
                            }
                        } else {
                            seriesNextEp ?: nextRecs.firstOrNull()?.show?.primaryItem
                        }
                    }

                    StreamPlayerScreen(
                        item = playingItem,
                        seriesShow = activeShow,
                        prevEpisode = prevEp,
                        nextEpisode = autoNextItem,
                        autoPlayNext = autoPlayNext,
                        recommendedNext = nextRecs,
                        activeQueueLabel = activeQueueLabel,
                        likedSlugs = likedSlugs,
                        savedSlugs = savedSlugs,
                        onToggleAutoPlayNext = {
                            val next = !autoPlayNext
                            autoPlayNext = next
                            userStore.setAutoPlayNextEnabled(next)
                        },
                        onSelectEpisode = { ep ->
                            openAndPlayEpisode(ep, clearQueue = activeQueueItems.isEmpty())
                        },
                        onPlayShow = { chosenShow ->
                            if (activeQueueItems.isNotEmpty()) {
                                val matchingEp = activeQueueItems.find { q ->
                                    chosenShow.episodes.any { it.slug == q.slug }
                                }
                                if (matchingEp != null) {
                                    openAndPlayEpisode(matchingEp, clearQueue = false)
                                } else {
                                    openShow(chosenShow)
                                }
                            } else {
                                openShow(chosenShow)
                            }
                        },
                        onToggleLike = { handleToggleLike(playingItem) },
                        onToggleSave = { handleToggleSave(playingItem) },
                        onToggleShowLike = { handleToggleLike(it) },
                        onToggleShowSave = { handleToggleSave(it) },
                        onMinimizeToMiniPlayer = { playerController.minimizeToMiniPlayer() },
                        onEnterPip = { enterSystemPipIfPlaying() },
                        controller = playerController
                    )
                } else {
                    Box(modifier = Modifier.fillMaxSize()) {
                        when (selectedTab) {
                            0 -> HomeTab(
                                shows = shows,
                                recommendations = recommendations,
                                likedSlugs = likedSlugs,
                                savedSlugs = savedSlugs,
                                history = watchHistory,
                                shuffleSeed = shuffleSeed,
                                isBusy = isBusy,
                                isDarkTheme = isDarkTheme,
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
                            1 -> SearchTab(
                                shows = shows,
                                allItems = catalog.items,
                                likedSlugs = likedSlugs,
                                savedSlugs = savedSlugs,
                                onSearchSignal = { q ->
                                    userStore.recordSearchSignal(q, catalog.items)
                                    catWeights = userStore.getCategoryWeights()
                                    tagWeights = userStore.getTagWeights()
                                },
                                onPlayShow = { openShow(it) },
                                onToggleLike = { handleToggleLike(it) },
                                onToggleSave = { handleToggleSave(it) }
                            )
                            2 -> LibraryTab(
                                shows = shows,
                                allItems = catalog.items,
                                likedSlugs = likedSlugs,
                                savedSlugs = savedSlugs,
                                history = watchHistory,
                                onPlayShow = { openShow(it) },
                                onPlayQueue = { title, list -> openPlayQueue(title, list) },
                                onToggleLike = { handleToggleLike(it) },
                                onToggleSave = { handleToggleSave(it) }
                            )
                            3 -> ProfileTab(
                                profileName = profileName,
                                catalog = catalog,
                                lastSyncedLabel = lastSyncedLabel,
                                autoSyncEnabled = autoSyncEnabled,
                                isDarkTheme = isDarkTheme,
                                likedCount = likedSlugs.size,
                                savedCount = savedSlugs.size,
                                history = watchHistory,
                                categoryWeights = catWeights,
                                tagWeights = tagWeights,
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
                            AnimatedVisibility(
                                visible = playingItem != null && !playerController.isExpanded,
                                enter = slideInVertically(initialOffsetY = { it }) + fadeIn(),
                                exit = slideOutVertically(targetOffsetY = { it }) + fadeOut()
                            ) {
                                MiniPlayerBar(
                                    controller = playerController,
                                    onExpand = { playerController.expandFromMiniPlayer() },
                                    onEnterPip = { enterSystemPipIfPlaying() },
                                    onClose = {
                                        activeQueueLabel = null
                                        activeQueueItems = emptyList()
                                        playerController.closePlayer()
                                    }
                                )
                            }
                            FloatingNavDock(
                                selectedTab = selectedTab,
                                onSelectTab = { selectedTab = it }
                            )
                        }
                    }
                }
            }
        }
    }
}
