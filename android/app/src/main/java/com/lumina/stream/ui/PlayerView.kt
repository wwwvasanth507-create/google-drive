package com.lumina.stream.ui

import android.app.Activity
import android.content.pm.ActivityInfo
import android.view.LayoutInflater
import android.widget.FrameLayout
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.VolumeUp
import androidx.compose.material.icons.rounded.AspectRatio
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Bookmark
import androidx.compose.material.icons.rounded.BookmarkBorder
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ClosedCaption
import androidx.compose.material.icons.rounded.ClosedCaptionOff
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.Favorite
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.Forward10
import androidx.compose.material.icons.rounded.Fullscreen
import androidx.compose.material.icons.rounded.FullscreenExit
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.KeyboardArrowUp
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PictureInPictureAlt
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Repeat
import androidx.compose.material.icons.rounded.Replay10
import androidx.compose.material.icons.rounded.SkipNext
import androidx.compose.material.icons.rounded.SkipPrevious
import androidx.compose.material.icons.rounded.Speed
import androidx.compose.material.icons.rounded.Wifi
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.ui.PlayerView
import coil.compose.AsyncImage
import com.lumina.stream.R
import com.lumina.stream.data.CatalogShow
import com.lumina.stream.data.MediaItem
import com.lumina.stream.data.RecommendationEngine
import com.lumina.stream.data.RecommendedItem
import com.lumina.stream.data.YouTubeBrowseEngine
import com.lumina.stream.data.YouTubeExtractor
import com.lumina.stream.player.LuminaPlayerController
import com.lumina.stream.player.NonInteractiveVideoHost
import com.lumina.stream.server.LuminaLocalServer
import com.lumina.stream.ui.components.GradientActionButton
import com.lumina.stream.ui.components.GradientCategoryPill
import com.lumina.stream.ui.components.YouTubeNextRowCard
import com.lumina.stream.ui.components.YouTubeNextThumbCard
import com.lumina.stream.ui.theme.LuminaGradients
import kotlinx.coroutines.delay

@Composable
fun LuminaVideoSurface(
    controller: LuminaPlayerController,
    modifier: Modifier = Modifier
) {
    if (controller.isWebHdMode) {
        val keepScreenOn = controller.isPlaying || controller.isBuffering
        Box(modifier = modifier.background(Color.Black)) {
            AndroidView(
                factory = { ctx ->
                    NonInteractiveVideoHost(ctx).apply {
                        this.keepScreenOn = keepScreenOn
                        controller.attachWebHdHost(this)
                    }
                },
                update = { container ->
                    if (container.keepScreenOn != keepScreenOn) {
                        container.keepScreenOn = keepScreenOn
                    }
                    controller.attachWebHdHost(container)
                },
                onRelease = { container ->
                    container.keepScreenOn = false
                    controller.detachWebHdHost(container)
                },
                modifier = Modifier.fillMaxSize()
            )
            if (!controller.hasFirstVideoFrame && controller.errorMessage == null) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color.Black)
                )
            }
        }
    } else {
        val exo = controller.getOrCreatePlayer()
        val keepScreenOn = controller.isPlaying || controller.isBuffering
        AndroidView(
            factory = { ctx ->
                NonInteractiveVideoHost(ctx).apply {
                    this.keepScreenOn = keepScreenOn
                    val pv = (LayoutInflater.from(ctx)
                        .inflate(R.layout.lumina_player_surface, this, false) as PlayerView).apply {
                        player = exo
                        useController = false
                        isClickable = false
                        isFocusable = false
                        controller.applyVisualEffects(this)
                    }
                    addView(pv)
                }
            },
            update = { host ->
                if (host.keepScreenOn != keepScreenOn) {
                    host.keepScreenOn = keepScreenOn
                }
                val pv = host.getChildAt(0) as? PlayerView ?: return@AndroidView
                if (pv.player !== exo) pv.player = exo
                controller.applyVisualEffects(pv)
            },
            onRelease = { host ->
                host.keepScreenOn = false
            },
            modifier = modifier
        )
    }
}

@kotlin.OptIn(ExperimentalLayoutApi::class)
@Composable
fun StreamPlayerScreen(
    item: MediaItem,
    seriesShow: CatalogShow?,
    prevEpisode: MediaItem?,
    recentPrevious: List<MediaItem> = emptyList(),
    nextEpisode: MediaItem?,
    autoPlayNext: Boolean,
    recommendedNext: List<RecommendedItem> = emptyList(),
    activeQueueLabel: String? = null,
    likedSlugs: Set<String>,
    savedSlugs: Set<String>,
    onToggleAutoPlayNext: () -> Unit,
    onSelectEpisode: (MediaItem) -> Unit,
    onPreviousClick: (() -> Unit)? = null,
    onNextClick: (() -> Unit)? = null,
    onPlayShow: (CatalogShow) -> Unit = {},
    onToggleLike: () -> Unit,
    onToggleSave: () -> Unit,
    onToggleShowLike: (MediaItem) -> Unit = {},
    onToggleShowSave: (MediaItem) -> Unit = {},
    onMinimizeToMiniPlayer: () -> Unit,
    onEnterPip: () -> Unit = {},
    controller: LuminaPlayerController
) {
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val activity = context as? Activity
    val isLiked = likedSlugs.contains(item.slug)
    val isSaved = savedSlugs.contains(item.slug)

    var isFullscreen by remember { mutableStateOf(false) }
    var controlsVisible by remember { mutableStateOf(true) }
    var captionToast by remember { mutableStateOf<String?>(null) }
    var selectedSeason by remember(item.slug) { mutableIntStateOf(item.season ?: 1) }
    var showFullscreenUpNext by remember(item.slug, isFullscreen) { mutableStateOf(false) }
    var showFullscreenPrevious by remember(item.slug, isFullscreen) { mutableStateOf(false) }
    var ytRelatedShows by remember(item.slug) { mutableStateOf<List<RecommendedItem>>(emptyList()) }

    val isYouTubeItem = item.slug.startsWith("yt-") || YouTubeExtractor.isYouTubeUrl(item.directUrl)
    LaunchedEffect(item.slug) {
        if (isYouTubeItem) {
            val vid = if (item.slug.startsWith("yt-") && item.slug.length >= 14) {
                item.slug.removePrefix("yt-")
            } else {
                YouTubeExtractor.extractVideoId(item.directUrl).orEmpty()
            }
            if (vid.isNotBlank()) {
                YouTubeBrowseEngine.fetchRelatedAndMeta(vid).onSuccess { details ->
                    ytRelatedShows = details.relatedVideos.map { yt ->
                        RecommendedItem(
                            show = yt.toCatalogShow("YouTube"),
                            score = 95.0,
                            reason = yt.channelName
                        )
                    }
                }
            }
        }
    }

    val effectiveRecommendedNext = remember(recommendedNext, ytRelatedShows, isYouTubeItem) {
        if (isYouTubeItem && ytRelatedShows.isNotEmpty()) {
            ytRelatedShows
        } else {
            recommendedNext
        }
    }
    val effectiveNextEpisode = remember(nextEpisode, effectiveRecommendedNext, isYouTubeItem) {
        if (isYouTubeItem && effectiveRecommendedNext.isNotEmpty()) {
            effectiveRecommendedNext.first().show.primaryItem
        } else {
            nextEpisode
        }
    }

    LaunchedEffect(isFullscreen) {
        controlsVisible = true
    }

    var countdownSeconds by remember(item.slug, controller.isEnded) { mutableStateOf<Int?>(null) }
    var countdownCancelled by remember(item.slug) { mutableStateOf(false) }
    var autoFiredForSlug by remember(item.slug) { mutableStateOf(false) }

    // Trigger brisk 3-second Auto-Play Next countdown strictly once per ended video
    LaunchedEffect(controller.isEnded, item.slug, autoPlayNext, countdownCancelled) {
        val targetNext = effectiveNextEpisode
        if (controller.isEnded && autoPlayNext && targetNext != null && !countdownCancelled && !autoFiredForSlug) {
            if (isFullscreen && effectiveRecommendedNext.isNotEmpty()) {
                showFullscreenUpNext = true
            }
            for (sec in 3 downTo 1) {
                if (!controller.isEnded || countdownCancelled) {
                    countdownSeconds = null
                    return@LaunchedEffect
                }
                countdownSeconds = sec
                delay(1000L)
            }
            countdownSeconds = null
            if (controller.isEnded && !countdownCancelled && !autoFiredForSlug) {
                autoFiredForSlug = true
                if (!isYouTubeItem && onNextClick != null) onNextClick() else onSelectEpisode(targetNext)
            }
        } else {
            if (isFullscreen && controller.isEnded && effectiveRecommendedNext.isNotEmpty()) {
                showFullscreenUpNext = true
            }
            countdownSeconds = null
        }
    }

    LaunchedEffect(controlsVisible, controller.isPlaying) {
        if (controlsVisible && controller.isPlaying) {
            delay(3000L)
            controlsVisible = false
        }
    }

    LaunchedEffect(captionToast) {
        if (captionToast != null) {
            delay(2200L)
            captionToast = null
        }
    }

    fun setFullscreen(enable: Boolean) {
        isFullscreen = enable
        activity?.let { act ->
            act.requestedOrientation = if (enable) {
                ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            } else {
                ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            }
            val insetsController = WindowCompat.getInsetsController(act.window, act.window.decorView)
            if (enable) {
                insetsController.systemBarsBehavior =
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                insetsController.hide(WindowInsetsCompat.Type.systemBars())
            } else {
                insetsController.show(WindowInsetsCompat.Type.systemBars())
            }
        }
    }

    DisposableEffect(Unit) {
        onDispose {
            activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            activity?.window?.let { win ->
                WindowCompat.getInsetsController(win, win.decorView)
                    .show(WindowInsetsCompat.Type.systemBars())
            }
        }
    }

    @Composable
    fun VideoViewport(modifier: Modifier) {
        Box(
            modifier = modifier.background(Color.Black)
        ) {
            LuminaVideoSurface(
                controller = controller,
                modifier = Modifier.fillMaxSize()
            )

            // Dedicated Compose gesture capture layer directly above video surface
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .pointerInput(isFullscreen, effectiveRecommendedNext.size, recentPrevious.size) {
                        detectTapGestures(
                            onTap = {
                                if (showFullscreenUpNext || showFullscreenPrevious) {
                                    showFullscreenUpNext = false
                                    showFullscreenPrevious = false
                                }
                                controlsVisible = !controlsVisible
                            },
                            onDoubleTap = { offset ->
                                if (offset.x < size.width / 2f) {
                                    controller.seekBy(-10_000L)
                                } else {
                                    controller.seekBy(10_000L)
                                }
                                controlsVisible = true
                            }
                        )
                    }
                    .pointerInput(isFullscreen, effectiveRecommendedNext.size) {
                        if (isFullscreen && effectiveRecommendedNext.isNotEmpty()) {
                            detectVerticalDragGestures { _, dragAmount ->
                                if (dragAmount < -18f) {
                                    showFullscreenPrevious = false
                                    showFullscreenUpNext = true
                                    controlsVisible = true
                                } else if (dragAmount > 18f) {
                                    showFullscreenUpNext = false
                                    showFullscreenPrevious = false
                                }
                            }
                        }
                    }
            )

            if (controller.isBuffering && controller.errorMessage == null && countdownSeconds == null) {
                CircularProgressIndicator(
                    modifier = Modifier.align(Alignment.Center),
                    color = Color(0xFF60A5FA)
                )
            }

            captionToast?.let { note ->
                Surface(
                    color = Color(0xCC0B1020),
                    shape = RoundedCornerShape(999.dp),
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .padding(top = 46.dp)
                ) {
                    Text(
                        text = note,
                        color = Color.White,
                        style = MaterialTheme.typography.labelSmall,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 5.dp)
                    )
                }
            }

            // Auto-Play Next Episode 3s Countdown Card
            if (countdownSeconds != null && effectiveNextEpisode != null) {
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color(0xD9070A14))
                        .padding(20.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center
                ) {
                    Text(
                        text = if (seriesShow?.isSeries == true) {
                            "NEXT EPISODE IN ${countdownSeconds}s"
                        } else {
                            "UP NEXT IN ${countdownSeconds}s"
                        },
                        color = Color(0xFF93C5FD),
                        style = MaterialTheme.typography.labelLarge
                    )
                    Spacer(modifier = Modifier.height(6.dp))
                    Text(
                        text = effectiveNextEpisode.title,
                        color = Color.White,
                        style = MaterialTheme.typography.titleMedium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Spacer(modifier = Modifier.height(14.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        GradientActionButton(
                            text = "Play Now",
                            icon = Icons.Rounded.PlayArrow,
                            brush = LuminaGradients.Prism,
                            onClick = {
                                if (!isYouTubeItem && onNextClick != null) onNextClick() else onSelectEpisode(effectiveNextEpisode)
                            }
                        )
                        OutlinedButton(
                            onClick = { countdownCancelled = true },
                            border = BorderStroke(1.dp, Color(0x66FFFFFF))
                        ) {
                            Icon(Icons.Rounded.Close, contentDescription = null, tint = Color.White)
                            Spacer(modifier = Modifier.width(4.dp))
                            Text("Stop", color = Color.White)
                        }
                    }
                }
            }

            controller.errorMessage?.let { msg ->
                Column(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color(0xE6080B16))
                        .padding(20.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center
                ) {
                    Text(text = msg, color = Color.White)
                    Spacer(modifier = Modifier.height(10.dp))
                    Button(onClick = { controller.retry() }) {
                        Icon(Icons.Rounded.Refresh, contentDescription = null)
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("Retry")
                    }
                }
            }

            AnimatedVisibility(
                visible = controlsVisible && controller.errorMessage == null && countdownSeconds == null,
                enter = fadeIn(),
                exit = fadeOut(),
                modifier = Modifier.fillMaxSize()
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(
                            Brush.verticalGradient(
                                colors = listOf(
                                    Color(0x99000000),
                                    Color.Transparent,
                                    Color(0xB3000000)
                                )
                            )
                        )
                ) {
                    // Top Bar: Down arrow, Title, CC, Zoom, Like, Save
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .align(Alignment.TopCenter)
                            .padding(horizontal = 6.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        IconButton(onClick = {
                            if (isFullscreen) setFullscreen(false) else onMinimizeToMiniPlayer()
                        }) {
                            Icon(
                                imageVector = Icons.Rounded.KeyboardArrowDown,
                                contentDescription = "Minimize",
                                tint = Color.White,
                                modifier = Modifier.size(28.dp)
                            )
                        }

                        Text(
                            text = item.title,
                            color = Color.White,
                            fontWeight = FontWeight.Bold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f)
                        )

                        IconButton(onClick = {
                            controller.toggleCaptions()
                            captionToast = when {
                                !controller.captionsEnabled -> "Captions: OFF"
                                controller.hasCaptionTrack -> "Captions: ON"
                                else -> "Captions: ON (No subtitle track)"
                            }
                        }) {
                            Icon(
                                imageVector = if (controller.captionsEnabled) {
                                    Icons.Rounded.ClosedCaption
                                } else {
                                    Icons.Rounded.ClosedCaptionOff
                                },
                                contentDescription = "Captions",
                                tint = if (controller.captionsEnabled) Color(0xFF60A5FA) else Color.White
                            )
                        }

                        IconButton(onClick = { onEnterPip() }) {
                            Icon(
                                imageVector = Icons.Rounded.PictureInPictureAlt,
                                contentDescription = "Picture in Picture",
                                tint = Color.White
                            )
                        }

                        IconButton(onClick = { controller.toggleZoomFill() }) {
                            Icon(
                                imageVector = Icons.Rounded.AspectRatio,
                                contentDescription = "Zoom",
                                tint = if (controller.zoomFill) Color(0xFF34D399) else Color.White
                            )
                        }

                        IconButton(onClick = onToggleLike) {
                            Icon(
                                imageVector = if (isLiked) Icons.Rounded.Favorite else Icons.Rounded.FavoriteBorder,
                                contentDescription = "Like",
                                tint = if (isLiked) Color(0xFFF43F5E) else Color.White
                            )
                        }

                        IconButton(onClick = onToggleSave) {
                            Icon(
                                imageVector = if (isSaved) Icons.Rounded.Bookmark else Icons.Rounded.BookmarkBorder,
                                contentDescription = "Save",
                                tint = if (isSaved) Color(0xFF60A5FA) else Color.White
                            )
                        }
                    }

                    // Center Controls: Prev Ep | -10s | Play/Pause | +10s | Next Ep
                    Row(
                        modifier = Modifier.align(Alignment.Center),
                        horizontalArrangement = Arrangement.spacedBy(14.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        if (prevEpisode != null) {
                            IconButton(
                                onClick = {
                                    if (onPreviousClick != null) onPreviousClick()
                                    else onSelectEpisode(prevEpisode)
                                },
                                modifier = Modifier
                                    .size(40.dp)
                                    .clip(CircleShape)
                                    .background(Color(0x66000000))
                            ) {
                                Icon(
                                    Icons.Rounded.SkipPrevious,
                                    contentDescription = "Previous",
                                    tint = Color.White
                                )
                            }
                        }

                        IconButton(
                            onClick = {
                                controller.seekBy(-10_000L)
                                controlsVisible = true
                            },
                            modifier = Modifier
                                .size(44.dp)
                                .clip(CircleShape)
                                .background(Color(0x66000000))
                        ) {
                            Icon(Icons.Rounded.Replay10, contentDescription = "Back 10s", tint = Color.White)
                        }

                        Box(
                            modifier = Modifier
                                .size(58.dp)
                                .clip(CircleShape)
                                .background(Color(0x99000000))
                                .clickable {
                                    controller.togglePlayPause()
                                    controlsVisible = true
                                },
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = if (controller.isPlaying) {
                                    Icons.Rounded.Pause
                                } else {
                                    Icons.Rounded.PlayArrow
                                },
                                contentDescription = "Play/Pause",
                                tint = Color.White,
                                modifier = Modifier.size(34.dp)
                            )
                        }

                        IconButton(
                            onClick = {
                                controller.seekBy(10_000L)
                                controlsVisible = true
                            },
                            modifier = Modifier
                                .size(44.dp)
                                .clip(CircleShape)
                                .background(Color(0x66000000))
                        ) {
                            Icon(Icons.Rounded.Forward10, contentDescription = "Forward 10s", tint = Color.White)
                        }

                        if (effectiveNextEpisode != null) {
                            IconButton(
                                onClick = {
                                    if (!isYouTubeItem && onNextClick != null) onNextClick()
                                    else onSelectEpisode(effectiveNextEpisode)
                                },
                                modifier = Modifier
                                    .size(40.dp)
                                    .clip(CircleShape)
                                    .background(Color(0x66000000))
                            ) {
                                Icon(
                                    Icons.Rounded.SkipNext,
                                    contentDescription = "Up Next",
                                    tint = Color.White
                                )
                            }
                        }
                    }

                    // YouTube-style flush Bottom SeekBar + Timestamp + Fullscreen
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .align(Alignment.BottomCenter)
                            .padding(
                                start = 10.dp,
                                end = 10.dp,
                                bottom = if (isFullscreen) 10.dp else 4.dp
                            )
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = "${formatMs(controller.currentPositionMs)} / ${formatMs(controller.durationMs)}",
                                color = Color.White,
                                style = MaterialTheme.typography.labelMedium,
                                modifier = Modifier.padding(start = 4.dp)
                            )

                            Row(verticalAlignment = Alignment.CenterVertically) {
                                if (isFullscreen && recentPrevious.isNotEmpty()) {
                                    Surface(
                                        color = if (showFullscreenPrevious) Color(0xFF7C3AED) else Color(0x66000000),
                                        shape = RoundedCornerShape(8.dp),
                                        modifier = Modifier
                                            .padding(end = 6.dp)
                                            .clip(RoundedCornerShape(8.dp))
                                            .clickable {
                                                showFullscreenPrevious = !showFullscreenPrevious
                                                if (showFullscreenPrevious) showFullscreenUpNext = false
                                            }
                                    ) {
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                                        ) {
                                            Icon(
                                                imageVector = Icons.Rounded.SkipPrevious,
                                                contentDescription = "Previous History",
                                                tint = Color.White,
                                                modifier = Modifier.size(14.dp)
                                            )
                                            Spacer(modifier = Modifier.width(3.dp))
                                            Text(
                                                text = "Prev (${recentPrevious.size})",
                                                color = Color.White,
                                                style = MaterialTheme.typography.labelSmall
                                            )
                                        }
                                    }
                                }

                                if (isFullscreen && effectiveRecommendedNext.isNotEmpty()) {
                                    Surface(
                                        color = if (showFullscreenUpNext) Color(0xFF2563EB) else Color(0x66000000),
                                        shape = RoundedCornerShape(8.dp),
                                        modifier = Modifier
                                            .padding(end = 6.dp)
                                            .clip(RoundedCornerShape(8.dp))
                                            .clickable {
                                                showFullscreenUpNext = !showFullscreenUpNext
                                                if (showFullscreenUpNext) showFullscreenPrevious = false
                                            }
                                    ) {
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                                        ) {
                                            Icon(
                                                imageVector = if (showFullscreenUpNext) {
                                                    Icons.Rounded.KeyboardArrowDown
                                                } else {
                                                    Icons.Rounded.KeyboardArrowUp
                                                },
                                                contentDescription = "Up Next",
                                                tint = Color.White,
                                                modifier = Modifier.size(14.dp)
                                            )
                                            Spacer(modifier = Modifier.width(3.dp))
                                            Text(
                                                text = "Up Next (${effectiveRecommendedNext.size})",
                                                color = Color.White,
                                                style = MaterialTheme.typography.labelSmall
                                            )
                                        }
                                    }
                                }

                                val isHdPlus = controller.activeQualityLabel.contains("1080") ||
                                    controller.activeQualityLabel.contains("1440") ||
                                    controller.activeQualityLabel.contains("2160") ||
                                    controller.activeQualityLabel.contains("720") ||
                                    controller.activeQualityLabel.contains("4K")
                                Surface(
                                    color = if (isHdPlus) Color(0xBB16A34A) else Color(0x442563EB),
                                    shape = RoundedCornerShape(8.dp),
                                    modifier = Modifier.padding(end = 6.dp)
                                ) {
                                    Text(
                                        text = "${controller.activeQualityLabel} • ${controller.networkLabel}",
                                        color = Color.White,
                                        style = MaterialTheme.typography.labelSmall,
                                        fontWeight = FontWeight.Bold,
                                        modifier = Modifier.padding(horizontal = 7.dp, vertical = 3.dp)
                                    )
                                }

                                Surface(
                                    color = Color(0x55FFFFFF),
                                    shape = RoundedCornerShape(8.dp),
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(8.dp))
                                        .clickable { controller.cyclePictureMode() }
                                ) {
                                    Text(
                                        text = controller.pictureMode.label,
                                        color = Color.White,
                                        style = MaterialTheme.typography.labelSmall,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp)
                                    )
                                }

                                IconButton(
                                    onClick = { setFullscreen(!isFullscreen) },
                                    modifier = Modifier.size(34.dp)
                                ) {
                                    Icon(
                                        imageVector = if (isFullscreen) {
                                            Icons.Rounded.FullscreenExit
                                        } else {
                                            Icons.Rounded.Fullscreen
                                        },
                                        contentDescription = "Fullscreen",
                                        tint = Color.White
                                    )
                                }
                            }
                        }

                        YouTubeSeekBar(
                            positionMs = controller.currentPositionMs,
                            bufferedMs = controller.bufferedPositionMs,
                            durationMs = controller.durationMs,
                            onSeek = { targetMs ->
                                controller.seekTo(targetMs)
                                controlsVisible = true
                            }
                        )
                    }
                }
            }

            // YouTube-style Fullscreen Bottom-Up Category-Locked 10 Recommendations Drawer
            AnimatedVisibility(
                visible = isFullscreen && showFullscreenUpNext && effectiveRecommendedNext.isNotEmpty() && countdownSeconds == null,
                enter = slideInVertically(initialOffsetY = { it }) + fadeIn(),
                exit = slideOutVertically(targetOffsetY = { it }) + fadeOut(),
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .padding(bottom = if (controlsVisible) 66.dp else 12.dp, start = 12.dp, end = 12.dp)
            ) {
                Surface(
                    color = Color(0xEC070C1B),
                    shape = RoundedCornerShape(18.dp),
                    border = BorderStroke(1.dp, Color(0x33FFFFFF))
                ) {
                    Column(modifier = Modifier.padding(vertical = 10.dp)) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 14.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = activeQueueLabel ?: RecommendationEngine.nextHeadingForCategory(item.category),
                                color = Color.White,
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.Bold
                            )
                            IconButton(
                                onClick = { showFullscreenUpNext = false },
                                modifier = Modifier.size(28.dp)
                            ) {
                                Icon(
                                    Icons.Rounded.Close,
                                    contentDescription = "Hide Up Next",
                                    tint = Color.White,
                                    modifier = Modifier.size(18.dp)
                                )
                            }
                        }
                        Spacer(modifier = Modifier.height(8.dp))
                        LazyRow(
                            contentPadding = PaddingValues(horizontal = 14.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            itemsIndexed(effectiveRecommendedNext) { idx, rec ->
                                YouTubeNextThumbCard(
                                    title = rec.show.title,
                                    thumbnailUrl = rec.show.bannerUrl.ifBlank { rec.show.posterUrl },
                                    accentBrush = when (idx % 4) {
                                        0 -> LuminaGradients.Ocean
                                        1 -> LuminaGradients.Sunset
                                        2 -> LuminaGradients.Emerald
                                        else -> LuminaGradients.Prism
                                    },
                                    modifier = Modifier.width(172.dp),
                                    onClick = {
                                        showFullscreenUpNext = false
                                        onPlayShow(rec.show)
                                    }
                                )
                            }
                        }
                    }
                }
            }

            // Fullscreen Live Previous 3 Videos Drawer
            AnimatedVisibility(
                visible = isFullscreen && showFullscreenPrevious && recentPrevious.isNotEmpty() && countdownSeconds == null,
                enter = slideInVertically(initialOffsetY = { it }) + fadeIn(),
                exit = slideOutVertically(targetOffsetY = { it }) + fadeOut(),
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .padding(bottom = if (controlsVisible) 66.dp else 12.dp, start = 12.dp, end = 12.dp)
            ) {
                Surface(
                    color = Color(0xEC070C1B),
                    shape = RoundedCornerShape(18.dp),
                    border = BorderStroke(1.dp, Color(0x33FFFFFF))
                ) {
                    Column(modifier = Modifier.padding(vertical = 10.dp)) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 14.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = "Previous ${recentPrevious.size} Played Videos",
                                color = Color.White,
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.Bold
                            )
                            IconButton(
                                onClick = { showFullscreenPrevious = false },
                                modifier = Modifier.size(28.dp)
                            ) {
                                Icon(
                                    Icons.Rounded.Close,
                                    contentDescription = "Hide Previous",
                                    tint = Color.White,
                                    modifier = Modifier.size(18.dp)
                                )
                            }
                        }
                        Spacer(modifier = Modifier.height(8.dp))
                        LazyRow(
                            contentPadding = PaddingValues(horizontal = 14.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            itemsIndexed(recentPrevious) { idx, prevItem ->
                                Card(
                                    shape = RoundedCornerShape(12.dp),
                                    colors = CardDefaults.cardColors(containerColor = Color(0xFF141C33)),
                                    modifier = Modifier
                                        .width(164.dp)
                                        .clip(RoundedCornerShape(12.dp))
                                        .clickable {
                                            showFullscreenPrevious = false
                                            onSelectEpisode(prevItem)
                                        }
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .aspectRatio(16f / 9f)
                                    ) {
                                        AsyncImage(
                                            model = prevItem.posterUrl,
                                            contentDescription = prevItem.title,
                                            contentScale = ContentScale.Crop,
                                            modifier = Modifier.fillMaxSize()
                                        )
                                        Box(
                                            modifier = Modifier
                                                .fillMaxSize()
                                                .background(
                                                    Brush.verticalGradient(
                                                        colors = listOf(Color.Transparent, Color(0xE6050814))
                                                    )
                                                )
                                        )
                                        Box(
                                            modifier = Modifier
                                                .align(Alignment.TopStart)
                                                .padding(6.dp)
                                                .clip(RoundedCornerShape(999.dp))
                                                .background(Color(0xAA7C3AED))
                                                .padding(horizontal = 6.dp, vertical = 2.dp)
                                        ) {
                                            Text(
                                                text = if (idx == 0) "Last Played" else "#${idx + 1} Prev",
                                                color = Color.White,
                                                style = MaterialTheme.typography.labelSmall,
                                                maxLines = 1
                                            )
                                        }
                                        Text(
                                            text = prevItem.title,
                                            color = Color.White,
                                            style = MaterialTheme.typography.labelMedium,
                                            fontWeight = FontWeight.Bold,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                            modifier = Modifier
                                                .align(Alignment.BottomStart)
                                                .padding(8.dp)
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if (isFullscreen) {
        VideoViewport(modifier = Modifier.fillMaxSize())
        return
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .statusBarsPadding()
            .navigationBarsPadding()
            .verticalScroll(rememberScrollState())
    ) {
        // Airy Brand Header Gap above Video Player (Logo + LUMINA name)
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
                    contentDescription = "LUMINA",
                    contentScale = ContentScale.Crop,
                    modifier = Modifier
                        .size(32.dp)
                        .clip(RoundedCornerShape(10.dp))
                )
                Spacer(modifier = Modifier.width(9.dp))
                Text(
                    text = "LUMINA",
                    style = MaterialTheme.typography.titleLarge,
                    color = MaterialTheme.colorScheme.onBackground
                )
                Spacer(modifier = Modifier.width(8.dp))
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .background(
                            if (controller.streamOriginLabel.contains("YT")) LuminaGradients.Sunset
                            else LuminaGradients.Ocean
                        )
                        .padding(horizontal = 8.dp, vertical = 3.dp)
                ) {
                    Text(
                        text = controller.streamOriginLabel,
                        color = Color.White,
                        style = MaterialTheme.typography.labelSmall,
                        fontWeight = FontWeight.Bold
                    )
                }
            }

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Surface(
                    color = MaterialTheme.colorScheme.surfaceVariant,
                    shape = RoundedCornerShape(999.dp),
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .clickable { onEnterPip() }
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.PictureInPictureAlt,
                            contentDescription = "PiP",
                            tint = MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(modifier = Modifier.width(4.dp))
                        Text(
                            text = "PiP",
                            color = MaterialTheme.colorScheme.onSurface,
                            style = MaterialTheme.typography.labelMedium
                        )
                    }
                }

                Surface(
                    color = MaterialTheme.colorScheme.surfaceVariant,
                    shape = RoundedCornerShape(999.dp),
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .clickable { onMinimizeToMiniPlayer() }
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.KeyboardArrowDown,
                            contentDescription = "Mini Player",
                            tint = MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(modifier = Modifier.width(3.dp))
                        Text(
                            text = "Mini",
                            color = MaterialTheme.colorScheme.onSurface,
                            style = MaterialTheme.typography.labelMedium
                        )
                    }
                }
            }
        }

        VideoViewport(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp)
                .aspectRatio(16f / 9f)
                .clip(RoundedCornerShape(18.dp))
        )

        // Previous & Up Next Transport Controls (No-Replay Queue Navigation)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 14.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Surface(
                color = MaterialTheme.colorScheme.surfaceVariant,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(14.dp))
                    .clickable(enabled = prevEpisode != null) {
                        prevEpisode?.let {
                            if (onPreviousClick != null) onPreviousClick() else onSelectEpisode(it)
                        }
                    }
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 9.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.Rounded.SkipPrevious,
                        contentDescription = "Previous",
                        tint = if (prevEpisode != null) MaterialTheme.colorScheme.onSurface
                        else MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.45f),
                        modifier = Modifier.size(20.dp)
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "PREVIOUS",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.primary
                        )
                        Text(
                            text = prevEpisode?.title ?: "Start of session",
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurface,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
            }

            Surface(
                color = MaterialTheme.colorScheme.surfaceVariant,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(14.dp))
                    .clickable(enabled = effectiveNextEpisode != null) {
                        effectiveNextEpisode?.let {
                            if (!isYouTubeItem && onNextClick != null) onNextClick() else onSelectEpisode(it)
                        }
                    }
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 9.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = "UP NEXT",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.primary
                        )
                        Text(
                            text = effectiveNextEpisode?.title ?: "All unplayed done",
                            style = MaterialTheme.typography.labelMedium,
                            color = MaterialTheme.colorScheme.onSurface,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    Spacer(modifier = Modifier.width(6.dp))
                    Icon(
                        imageVector = Icons.Rounded.SkipNext,
                        contentDescription = "Up Next",
                        tint = if (effectiveNextEpisode != null) MaterialTheme.colorScheme.onSurface
                        else MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.45f),
                        modifier = Modifier.size(20.dp)
                    )
                }
            }
        }

        // Enhancement Strip: Auto-Next, Picture HD, Captions, Audio Boost, Network, Speed
        LazyRow(
            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            item {
                AssistChip(
                    onClick = onToggleAutoPlayNext,
                    leadingIcon = {
                        Icon(
                            Icons.Rounded.Repeat,
                            contentDescription = null,
                            tint = if (autoPlayNext) Color(0xFF10B981) else Color.Gray,
                            modifier = Modifier.size(17.dp)
                        )
                    },
                    label = { Text(if (autoPlayNext) "Auto-Next: ON" else "Auto-Next: OFF") }
                )
            }
            item {
                AssistChip(
                    onClick = { controller.cyclePictureMode() },
                    leadingIcon = {
                        Icon(
                            Icons.Rounded.AutoAwesome,
                            contentDescription = null,
                            tint = Color(0xFF7C3AED),
                            modifier = Modifier.size(17.dp)
                        )
                    },
                    label = { Text("Picture: ${controller.pictureMode.label}") }
                )
            }
            item {
                AssistChip(
                    onClick = {
                        controller.toggleCaptions()
                        captionToast = if (controller.captionsEnabled) {
                            if (controller.hasCaptionTrack) "Captions: ON" else "Captions: ON (No subtitle track)"
                        } else {
                            "Captions: OFF"
                        }
                    },
                    leadingIcon = {
                        Icon(
                            if (controller.captionsEnabled) Icons.Rounded.ClosedCaption else Icons.Rounded.ClosedCaptionOff,
                            contentDescription = null,
                            tint = Color(0xFF2563EB),
                            modifier = Modifier.size(17.dp)
                        )
                    },
                    label = { Text(if (controller.captionsEnabled) "CC: ON" else "CC: OFF") }
                )
            }
            item {
                val boostLabel = when (controller.soundBoostLevel) {
                    1 -> "Studio +6.5dB"
                    2 -> "Max +11dB"
                    else -> "Standard"
                }
                AssistChip(
                    onClick = { controller.cycleSoundBoost() },
                    leadingIcon = {
                        Icon(
                            Icons.AutoMirrored.Rounded.VolumeUp,
                            contentDescription = null,
                            tint = Color(0xFF10B981),
                            modifier = Modifier.size(17.dp)
                        )
                    },
                    label = { Text("Sound: $boostLabel") }
                )
            }
            item {
                AssistChip(
                    onClick = { controller.cycleNetworkMode() },
                    leadingIcon = {
                        Icon(
                            Icons.Rounded.Wifi,
                            contentDescription = null,
                            tint = Color(0xFFF59E0B),
                            modifier = Modifier.size(17.dp)
                        )
                    },
                    label = { Text("${controller.networkMode.label} (${controller.networkLabel})") }
                )
            }
            item {
                AssistChip(
                    onClick = { controller.cycleSpeed() },
                    leadingIcon = {
                        Icon(
                            Icons.Rounded.Speed,
                            contentDescription = null,
                            tint = Color(0xFFF43F5E),
                            modifier = Modifier.size(17.dp)
                        )
                    },
                    label = { Text("${controller.playbackSpeed}x") }
                )
            }
        }

        // Series Season 1 / Season 2 + Visual Numbered Episode Picker!
        if (seriesShow != null && seriesShow.isSeries) {
            val seasonNums = seriesShow.seasons.keys.sorted()
            val episodesInSeason = seriesShow.seasons[selectedSeason] ?: seriesShow.episodes

            Column(modifier = Modifier.padding(horizontal = 16.dp)) {
                Text(
                    text = seriesShow.title,
                    color = MaterialTheme.colorScheme.onBackground,
                    style = MaterialTheme.typography.titleLarge
                )
                Spacer(modifier = Modifier.height(10.dp))

                // Big clear Season 1 | Season 2 pills
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    seasonNums.forEach { sNum ->
                        val count = seriesShow.seasons[sNum]?.size ?: 0
                        GradientCategoryPill(
                            label = "S$sNum ($count)",
                            selected = selectedSeason == sNum,
                            brush = if (sNum == 1) LuminaGradients.Ocean else LuminaGradients.Sunset,
                            onClick = { selectedSeason = sNum }
                        )
                    }
                }

                Spacer(modifier = Modifier.height(12.dp))

                // Simple large numbered episode pills (easy for everyone, including non-readers!)
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    episodesInSeason.forEachIndexed { idx, ep ->
                        val epNum = ep.episode ?: (idx + 1)
                        val isCurrent = ep.slug == item.slug
                        Box(
                            modifier = Modifier
                                .width(64.dp)
                                .height(46.dp)
                                .clip(RoundedCornerShape(14.dp))
                                .background(
                                    if (isCurrent) LuminaGradients.Prism
                                    else Brush.linearGradient(
                                        listOf(
                                            MaterialTheme.colorScheme.surfaceVariant,
                                            MaterialTheme.colorScheme.surfaceVariant
                                        )
                                    )
                                )
                                .clickable { onSelectEpisode(ep) },
                            contentAlignment = Alignment.Center
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                if (isCurrent) {
                                    Icon(
                                        Icons.Rounded.PlayArrow,
                                        contentDescription = null,
                                        tint = Color.White,
                                        modifier = Modifier.size(16.dp)
                                    )
                                }
                                Text(
                                    text = String.format("%02d", epNum),
                                    color = if (isCurrent) Color.White else MaterialTheme.colorScheme.onSurface,
                                    style = MaterialTheme.typography.titleSmall,
                                    fontWeight = FontWeight.ExtraBold
                                )
                            }
                        }
                    }
                }
            }
            Spacer(modifier = Modifier.height(18.dp))
        } else {
            Column(modifier = Modifier.padding(horizontal = 16.dp)) {
                if (!activeQueueLabel.isNullOrBlank()) {
                    Box(
                        modifier = Modifier
                            .padding(bottom = 6.dp)
                            .clip(RoundedCornerShape(999.dp))
                            .background(LuminaGradients.Sunset)
                            .padding(horizontal = 10.dp, vertical = 4.dp)
                    ) {
                        Text(
                            text = activeQueueLabel,
                            color = Color.White,
                            style = MaterialTheme.typography.labelSmall
                        )
                    }
                }
                Text(
                    text = item.title,
                    color = MaterialTheme.colorScheme.onBackground,
                    style = MaterialTheme.typography.headlineSmall
                )
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = item.subtitle,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.primary
                )
                Spacer(modifier = Modifier.height(12.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    AssistChip(
                        onClick = onToggleLike,
                        leadingIcon = {
                            Icon(
                                imageVector = if (isLiked) Icons.Rounded.Favorite else Icons.Rounded.FavoriteBorder,
                                contentDescription = null,
                                tint = if (isLiked) Color(0xFFFF2D55) else MaterialTheme.colorScheme.onSurface,
                                modifier = Modifier.size(17.dp)
                            )
                        },
                        label = { Text(if (isLiked) "Liked" else "Like") }
                    )
                    AssistChip(
                        onClick = onToggleSave,
                        leadingIcon = {
                            Icon(
                                imageVector = if (isSaved) Icons.Rounded.Bookmark else Icons.Rounded.BookmarkBorder,
                                contentDescription = null,
                                tint = if (isSaved) Color(0xFF38BDF8) else MaterialTheme.colorScheme.onSurface,
                                modifier = Modifier.size(17.dp)
                            )
                        },
                        label = { Text(if (isSaved) "Saved" else "Watchlist") }
                    )
                    val streamShareUrl = remember(item.slug, LuminaLocalServer.lanUrl) {
                        val base = LuminaLocalServer.lanUrl ?: LuminaLocalServer.localUrl
                        val vid = if (item.slug.startsWith("yt-") && item.slug.length >= 14) {
                            item.slug.removePrefix("yt-")
                        } else {
                            YouTubeExtractor.extractVideoId(item.directUrl)
                        }
                        if (!vid.isNullOrBlank()) "$base/stream/yt/$vid" else "$base/stream/media/${item.slug}"
                    }
                    AssistChip(
                        onClick = {
                            clipboard.setText(AnnotatedString(streamShareUrl))
                            captionToast = "Server Stream URL copied!"
                        },
                        leadingIcon = {
                            Icon(
                                imageVector = Icons.Rounded.ContentCopy,
                                contentDescription = null,
                                tint = Color(0xFF10B981),
                                modifier = Modifier.size(16.dp)
                            )
                        },
                        label = { Text("Server Link") }
                    )
                }
            }
        }

        if (item.chapters.isNotEmpty() && seriesShow?.isSeries != true) {
            Spacer(modifier = Modifier.height(18.dp))
            Text(
                text = "Scenes",
                color = MaterialTheme.colorScheme.onBackground,
                style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.padding(horizontal = 16.dp)
            )
            Spacer(modifier = Modifier.height(10.dp))
            LazyRow(
                contentPadding = PaddingValues(horizontal = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                itemsIndexed(item.chapters) { index, ch ->
                    Card(
                        modifier = Modifier
                            .width(190.dp)
                            .clip(RoundedCornerShape(16.dp))
                            .clickable { controller.seekTo(ch.timeSeconds * 1000L) },
                        colors = CardDefaults.cardColors(
                            containerColor = MaterialTheme.colorScheme.surface
                        ),
                        elevation = CardDefaults.cardElevation(defaultElevation = 2.dp)
                    ) {
                        Column(modifier = Modifier.padding(14.dp)) {
                            Box(
                                modifier = Modifier
                                    .clip(RoundedCornerShape(7.dp))
                                    .background(LuminaGradients.Ocean)
                                    .padding(horizontal = 8.dp, vertical = 3.dp)
                            ) {
                                Text(
                                    text = "0${index + 1} • ${formatMs(ch.timeSeconds * 1000L)}",
                                    color = Color.White,
                                    style = MaterialTheme.typography.labelSmall
                                )
                            }
                            Spacer(modifier = Modifier.height(8.dp))
                            Text(
                                text = ch.label,
                                style = MaterialTheme.typography.titleSmall
                            )
                        }
                    }
                }
            }
        }

        if (effectiveRecommendedNext.isNotEmpty()) {
            Spacer(modifier = Modifier.height(20.dp))
            Text(
                text = when {
                    isYouTubeItem && ytRelatedShows.isNotEmpty() -> "Up Next on LUMINA YouTube"
                    activeQueueLabel != null -> "$activeQueueLabel Queue"
                    else -> RecommendationEngine.nextHeadingForCategory(item.category)
                },
                color = MaterialTheme.colorScheme.onBackground,
                style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.padding(horizontal = 16.dp)
            )
            Spacer(modifier = Modifier.height(10.dp))
            val rowAccents = listOf(
                LuminaGradients.Ocean,
                LuminaGradients.Sunset,
                LuminaGradients.Emerald,
                LuminaGradients.Prism
            )
            Column(
                modifier = Modifier.padding(horizontal = 14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                effectiveRecommendedNext.forEachIndexed { idx, rec ->
                    YouTubeNextRowCard(
                        title = rec.show.title,
                        thumbnailUrl = rec.show.bannerUrl.ifBlank { rec.show.posterUrl },
                        accentBrush = rowAccents[idx % rowAccents.size],
                        onClick = { onPlayShow(rec.show) }
                    )
                }
            }
        }

        Spacer(modifier = Modifier.height(28.dp))
    }
}

@Composable
private fun YouTubeSeekBar(
    positionMs: Long,
    bufferedMs: Long,
    durationMs: Long,
    onSeek: (Long) -> Unit
) {
    var widthPx by remember { mutableFloatStateOf(1f) }
    var draggingFraction by remember { mutableStateOf<Float?>(null) }

    val playedFraction = draggingFraction ?: if (durationMs > 0L) {
        (positionMs.toFloat() / durationMs.toFloat()).coerceIn(0f, 1f)
    } else 0f

    val bufferedFraction = if (durationMs > 0L) {
        (bufferedMs.toFloat() / durationMs.toFloat()).coerceIn(0f, 1f)
    } else 0f

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(24.dp)
            .onSizeChanged { widthPx = it.width.toFloat().coerceAtLeast(1f) }
            .pointerInput(durationMs) {
                detectTapGestures { offset ->
                    if (durationMs > 0L) {
                        val frac = (offset.x / widthPx).coerceIn(0f, 1f)
                        onSeek((frac * durationMs).toLong())
                    }
                }
            }
            .pointerInput(durationMs) {
                detectHorizontalDragGestures(
                    onDragStart = { offset ->
                        draggingFraction = (offset.x / widthPx).coerceIn(0f, 1f)
                    },
                    onHorizontalDrag = { change, _ ->
                        change.consume()
                        draggingFraction = (change.position.x / widthPx).coerceIn(0f, 1f)
                    },
                    onDragEnd = {
                        draggingFraction?.let { frac ->
                            if (durationMs > 0L) onSeek((frac * durationMs).toLong())
                        }
                        draggingFraction = null
                    },
                    onDragCancel = { draggingFraction = null }
                )
            },
        contentAlignment = Alignment.Center
    ) {
        Canvas(
            modifier = Modifier
                .fillMaxWidth()
                .height(24.dp)
        ) {
            val barH = if (draggingFraction != null) 5.dp.toPx() else 3.5.dp.toPx()
            val y = (size.height - barH) / 2f
            val radius = CornerRadius(barH / 2f, barH / 2f)

            drawRoundRect(
                color = Color(0x55FFFFFF),
                topLeft = Offset(0f, y),
                size = Size(size.width, barH),
                cornerRadius = radius
            )
            drawRoundRect(
                color = Color(0x88FFFFFF),
                topLeft = Offset(0f, y),
                size = Size(size.width * bufferedFraction, barH),
                cornerRadius = radius
            )
            val playedW = size.width * playedFraction
            drawRoundRect(
                brush = Brush.horizontalGradient(
                    colors = listOf(Color(0xFFFF1744), Color(0xFF7C3AED), Color(0xFF06B6D4))
                ),
                topLeft = Offset(0f, y),
                size = Size(playedW, barH),
                cornerRadius = radius
            )
            drawCircle(
                color = Color(0xFFFF1744),
                radius = if (draggingFraction != null) 8.dp.toPx() else 5.5.dp.toPx(),
                center = Offset(playedW.coerceIn(0f, size.width), size.height / 2f)
            )
        }
    }
}

private fun formatMs(ms: Long): String {
    val totalSec = (ms / 1000L).coerceAtLeast(0L)
    val hrs = totalSec / 3600
    val mins = (totalSec % 3600) / 60
    val secs = totalSec % 60
    return if (hrs > 0) "%d:%02d:%02d".format(hrs, mins, secs) else "%d:%02d".format(mins, secs)
}
