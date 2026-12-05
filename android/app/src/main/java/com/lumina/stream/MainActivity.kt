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
import com.lumina.stream.data.CatalogRepository
import com.lumina.stream.data.MediaItem
import com.lumina.stream.ui.HomeScreen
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
            var isBusy by remember { mutableStateOf(false) }
            var statusMessage by remember { mutableStateOf<String?>(null) }

            var activeItem by remember { mutableStateOf<MediaItem?>(null) }
            var activeStreamUrl by remember { mutableStateOf<String?>(null) }

            fun refreshLive() {
                scope.launch {
                    isBusy = true
                    statusMessage = null
                    repository.fetchLiveCatalog()
                        .onSuccess { liveDb ->
                            catalog = liveDb
                            statusMessage = "Live catalog ready (${liveDb.items.size} titles)"
                        }
                        .onFailure {
                            statusMessage = "Offline mode — using cached catalog"
                        }
                    isBusy = false
                }
            }

            fun openAndPlay(item: MediaItem) {
                scope.launch {
                    isBusy = true
                    statusMessage = "Preparing ${item.title}..."
                    repository.resolveStandaloneStreamUrl(item, catalog.vault)
                        .onSuccess { resolvedUrl ->
                            statusMessage = null
                            activeItem = item
                            activeStreamUrl = resolvedUrl
                        }
                        .onFailure {
                            statusMessage = "Could not start stream right now. Please try again."
                        }
                    isBusy = false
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
                        isBusy = isBusy,
                        isDarkTheme = isDarkTheme,
                        statusMessage = statusMessage,
                        onToggleTheme = {
                            val next = !isDarkTheme
                            isDarkTheme = next
                            repository.setDarkMode(next)
                        },
                        onRefreshCatalog = { refreshLive() },
                        onPlayItem = { item -> openAndPlay(item) }
                    )
                }
            }
        }
    }
}
