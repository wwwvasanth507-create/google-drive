package com.lumina.stream

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import com.lumina.stream.data.CatalogDatabase
import com.lumina.stream.data.CatalogRepository
import com.lumina.stream.data.MediaItem
import com.lumina.stream.ui.HomeScreen
import com.lumina.stream.ui.ServerEndpointDialog
import com.lumina.stream.ui.StreamPlayerScreen
import com.lumina.stream.ui.theme.LuminaTheme
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val repository = CatalogRepository(applicationContext)

        setContent {
            val scope = rememberCoroutineScope()
            var isDarkTheme by remember { mutableStateOf(repository.isDarkMode()) }
            var catalog by remember { mutableStateOf(repository.loadFallbackCatalog()) }
            var customBaseUrl by remember { mutableStateOf(repository.getCustomBaseUrl()) }
            var isRefreshing by remember { mutableStateOf(false) }
            var statusMessage by remember { mutableStateOf<String?>(null) }

            var activeItem by remember { mutableStateOf<MediaItem?>(null) }
            var activeStreamUrl by remember { mutableStateOf<String?>(null) }
            var pendingItemForUrlPrompt by remember { mutableStateOf<MediaItem?>(null) }

            fun refreshLive() {
                scope.launch {
                    isRefreshing = true
                    statusMessage = null
                    repository.fetchLiveCatalog()
                        .onSuccess { liveDb ->
                            catalog = liveDb
                            statusMessage = "Synced live catalog (${liveDb.items.size} titles)"
                        }
                        .onFailure {
                            statusMessage = "Offline mode — using cached catalog"
                        }
                    isRefreshing = false
                }
            }

            LaunchedEffect(Unit) {
                refreshLive()
            }

            BackHandler(enabled = activeItem != null) {
                activeItem = null
                activeStreamUrl = null
            }

            LuminaTheme(darkTheme = isDarkTheme) {
                val playing = activeItem
                val streamUrl = activeStreamUrl

                if (playing != null && streamUrl != null) {
                    StreamPlayerScreen(
                        item = playing,
                        streamUrl = streamUrl,
                        initialPositionMs = repository.getSavedPositionMs(playing.slug),
                        onSaveProgress = { posMs -> repository.savePositionMs(playing.slug, posMs) },
                        onBack = {
                            activeItem = null
                            activeStreamUrl = null
                        }
                    )
                } else {
                    HomeScreen(
                        catalog = catalog,
                        isRefreshing = isRefreshing,
                        isDarkTheme = isDarkTheme,
                        customBaseUrl = customBaseUrl,
                        statusMessage = statusMessage,
                        onToggleTheme = {
                            val next = !isDarkTheme
                            isDarkTheme = next
                            repository.setDarkMode(next)
                        },
                        onRefreshCatalog = { refreshLive() },
                        onSaveBaseUrl = { newUrl ->
                            repository.setCustomBaseUrl(newUrl)
                            customBaseUrl = repository.getCustomBaseUrl()
                        },
                        onPlayItem = { item ->
                            val resolved = repository.resolvePlaybackUrl(item, catalog.streamBaseUrl)
                            if (resolved != null) {
                                activeItem = item
                                activeStreamUrl = resolved
                            } else {
                                pendingItemForUrlPrompt = item
                            }
                        }
                    )

                    pendingItemForUrlPrompt?.let { pending ->
                        ServerEndpointDialog(
                            initialUrl = customBaseUrl.ifBlank { catalog.streamBaseUrl },
                            onDismiss = { pendingItemForUrlPrompt = null },
                            onSave = { newUrl ->
                                repository.setCustomBaseUrl(newUrl)
                                customBaseUrl = repository.getCustomBaseUrl()
                                pendingItemForUrlPrompt = null
                                val resolved = repository.resolvePlaybackUrl(pending, catalog.streamBaseUrl)
                                if (resolved != null) {
                                    activeItem = pending
                                    activeStreamUrl = resolved
                                }
                            }
                        )
                    }
                }
            }
        }
    }
}
