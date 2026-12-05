package com.lumina.stream

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Bookmarks
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.Person
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.lumina.stream.data.CatalogRepository
import com.lumina.stream.data.MediaItem
import com.lumina.stream.data.RecommendationEngine
import com.lumina.stream.data.UserPreferencesStore
import com.lumina.stream.player.LuminaPlayerController
import com.lumina.stream.ui.HomeTab
import com.lumina.stream.ui.LibraryTab
import com.lumina.stream.ui.MiniPlayerBar
import com.lumina.stream.ui.ProfileTab
import com.lumina.stream.ui.SearchTab
import com.lumina.stream.ui.StreamPlayerScreen
import com.lumina.stream.ui.theme.LuminaTheme
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val repository = CatalogRepository(applicationContext)
        val userStore = UserPreferencesStore(applicationContext)

        setContent {
            val scope = rememberCoroutineScope()
            val lifecycleOwner = LocalLifecycleOwner.current

            var isDarkTheme by remember { mutableStateOf(userStore.isDarkMode()) }
            var profileName by remember { mutableStateOf(userStore.getProfileName()) }
            var autoSyncEnabled by remember { mutableStateOf(userStore.isAutoSyncEnabled()) }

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

            val playerController = remember {
                LuminaPlayerController(applicationContext) { slug, posMs ->
                    watchHistory = userStore.updateWatchPosition(slug, posMs)
                }
            }

            DisposableEffect(Unit) {
                onDispose {
                    playerController.release()
                }
            }

            val recommendations = remember(
                catalog.items,
                likedSlugs,
                savedSlugs,
                watchHistory,
                catWeights,
                tagWeights
            ) {
                RecommendationEngine.recommend(
                    items = catalog.items,
                    likedSlugs = likedSlugs,
                    savedSlugs = savedSlugs,
                    history = watchHistory,
                    categoryWeights = catWeights,
                    tagWeights = tagWeights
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
                                    "Updated live (${liveDb.items.size} titles)"
                                } else {
                                    "Catalog synced (${liveDb.items.size} titles)"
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

            fun openAndPlay(item: MediaItem) {
                scope.launch {
                    isBusy = true
                    liveBanner = "Starting ${item.title}..."
                    watchHistory = userStore.recordWatchStart(item)
                    catWeights = userStore.getCategoryWeights()
                    tagWeights = userStore.getTagWeights()

                    repository.resolveStandaloneStreamUrl(item, catalog.vault)
                        .onSuccess { resolvedUrl ->
                            liveBanner = null
                            val resumeMs = watchHistory[item.slug]?.positionMs ?: 0L
                            playerController.startStream(item, resolvedUrl, resumeMs)
                        }
                        .onFailure {
                            liveBanner = "Could not start stream right now. Please retry."
                        }
                    isBusy = false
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

            // Pause immediately when leaving the app (ON_STOP); sync live on ON_RESUME
            DisposableEffect(lifecycleOwner) {
                val observer = LifecycleEventObserver { _, event ->
                    when (event) {
                        Lifecycle.Event.ON_STOP -> {
                            if (!isChangingConfigurations) {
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

            // Smooth playback progress ticker for both Full Player & Mini-Player PiP
            LaunchedEffect(playerController.activeItem) {
                while (playerController.activeItem != null) {
                    playerController.pollProgress()
                    delay(500L)
                }
            }

            // Live background foreground-polling every 45 seconds
            LaunchedEffect(autoSyncEnabled) {
                syncLiveCatalog(silent = false)
                while (autoSyncEnabled) {
                    delay(45_000L)
                    if (playerController.activeItem == null) {
                        syncLiveCatalog(silent = true)
                    }
                }
            }

            // Back inside app minimizes video into bottom Mini-Player PiP!
            BackHandler(enabled = playerController.isExpanded || selectedTab != 0) {
                if (playerController.isExpanded) {
                    playerController.minimizeToMiniPlayer()
                } else {
                    selectedTab = 0
                }
            }

            LuminaTheme(darkTheme = isDarkTheme) {
                val playingItem = playerController.activeItem

                if (playingItem != null && playerController.isExpanded) {
                    StreamPlayerScreen(
                        item = playingItem,
                        controller = playerController,
                        isLiked = likedSlugs.contains(playingItem.slug),
                        isSaved = savedSlugs.contains(playingItem.slug),
                        onToggleLike = { handleToggleLike(playingItem) },
                        onToggleSave = { handleToggleSave(playingItem) },
                        onMinimizeToMiniPlayer = { playerController.minimizeToMiniPlayer() }
                    )
                } else {
                    Scaffold(
                        bottomBar = {
                            Column {
                                if (playingItem != null && !playerController.isExpanded) {
                                    MiniPlayerBar(
                                        controller = playerController,
                                        onExpand = { playerController.expandFromMiniPlayer() },
                                        onClose = { playerController.closePlayer() }
                                    )
                                }
                                NavigationBar {
                                    NavigationBarItem(
                                        selected = selectedTab == 0,
                                        onClick = { selectedTab = 0 },
                                        icon = { Icon(Icons.Rounded.Home, contentDescription = null) },
                                        label = { Text("Home") }
                                    )
                                    NavigationBarItem(
                                        selected = selectedTab == 1,
                                        onClick = { selectedTab = 1 },
                                        icon = { Icon(Icons.Rounded.Search, contentDescription = null) },
                                        label = { Text("Search") }
                                    )
                                    NavigationBarItem(
                                        selected = selectedTab == 2,
                                        onClick = { selectedTab = 2 },
                                        icon = { Icon(Icons.Rounded.Bookmarks, contentDescription = null) },
                                        label = { Text("Library") }
                                    )
                                    NavigationBarItem(
                                        selected = selectedTab == 3,
                                        onClick = { selectedTab = 3 },
                                        icon = { Icon(Icons.Rounded.Person, contentDescription = null) },
                                        label = { Text("Profile") }
                                    )
                                }
                            }
                        }
                    ) { innerPadding ->
                        Box(
                            modifier = Modifier
                                .fillMaxSize()
                                .padding(innerPadding)
                        ) {
                            when (selectedTab) {
                                0 -> HomeTab(
                                    catalog = catalog,
                                    recommendations = recommendations,
                                    likedSlugs = likedSlugs,
                                    savedSlugs = savedSlugs,
                                    history = watchHistory,
                                    isBusy = isBusy,
                                    isDarkTheme = isDarkTheme,
                                    liveUpdateBanner = liveBanner,
                                    onToggleTheme = {
                                        val next = !isDarkTheme
                                        isDarkTheme = next
                                        userStore.setDarkMode(next)
                                    },
                                    onRefreshCatalog = { syncLiveCatalog(silent = false) },
                                    onPlayItem = { openAndPlay(it) },
                                    onToggleLike = { handleToggleLike(it) },
                                    onToggleSave = { handleToggleSave(it) }
                                )
                                1 -> SearchTab(
                                    items = catalog.items,
                                    likedSlugs = likedSlugs,
                                    savedSlugs = savedSlugs,
                                    onSearchSignal = { q ->
                                        userStore.recordSearchSignal(q, catalog.items)
                                        catWeights = userStore.getCategoryWeights()
                                        tagWeights = userStore.getTagWeights()
                                    },
                                    onPlayItem = { openAndPlay(it) },
                                    onToggleLike = { handleToggleLike(it) },
                                    onToggleSave = { handleToggleSave(it) }
                                )
                                2 -> LibraryTab(
                                    items = catalog.items,
                                    likedSlugs = likedSlugs,
                                    savedSlugs = savedSlugs,
                                    history = watchHistory,
                                    onPlayItem = { openAndPlay(it) },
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
                        }
                    }
                }
            }
        }
    }
}
