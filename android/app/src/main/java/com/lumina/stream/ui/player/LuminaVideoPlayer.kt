package com.lumina.stream.ui.player

import android.app.Activity
import android.content.pm.ActivityInfo
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.RenderEffect
import android.net.Uri
import android.os.Build
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import androidx.activity.compose.BackHandler
import androidx.annotation.OptIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.AspectRatio
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.FastForward
import androidx.compose.material.icons.rounded.FastRewind
import androidx.compose.material.icons.rounded.Fullscreen
import androidx.compose.material.icons.rounded.FullscreenExit
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.ScreenRotation
import androidx.compose.material.icons.rounded.SkipNext
import androidx.compose.material.icons.rounded.SkipPrevious
import androidx.compose.material.icons.rounded.Speed
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.media3.common.C
import androidx.media3.common.MediaItem as ExoMediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.hls.HlsMediaSource
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import com.lumina.stream.R
import com.lumina.stream.data.BufferProfile
import com.lumina.stream.data.LuminaNetwork
import com.lumina.stream.data.MediaItem
import com.lumina.stream.data.R2QuotaStatus
import com.lumina.stream.data.formatClock
import com.lumina.stream.data.formatCountdown
import com.lumina.stream.ui.LocalIsTv
import com.lumina.stream.ui.tvFocusRing
import com.lumina.stream.ui.theme.LuminaColors
import kotlinx.coroutines.delay
import java.io.File

private val SPEED_STEPS = listOf(0.75f, 1.0f, 1.25f, 1.5f, 1.75f, 2.0f)

@OptIn(UnstableApi::class)
@Composable
fun LuminaVideoPlayer(
    item: MediaItem,
    streamUrl: String,
    offlineFile: File?,
    bufferProfile: BufferProfile,
    autoReconnect: Boolean,
    startPositionMs: Long,
    isFullscreen: Boolean,
    onFullscreenChange: (Boolean) -> Unit,
    onBack: () -> Unit,
    network: LuminaNetwork,
    hasPrev: Boolean,
    hasNext: Boolean,
    onPrev: () -> Unit,
    onNext: () -> Unit,
    onProgress: (slug: String, currentMs: Long, durationMs: Long) -> Unit,
    onEnded: () -> Unit,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val activity = context as? Activity
    val lifecycleOwner = LocalLifecycleOwner.current
    val isTv = LocalIsTv.current
    val playerFocusRequester = remember { FocusRequester() }

    var isPlaying by remember { mutableStateOf(true) }
    var isBuffering by remember { mutableStateOf(true) }
    var currentMs by remember { mutableLongStateOf(0L) }
    var durationMs by remember { mutableLongStateOf(0L) }
    var isSeeking by remember { mutableStateOf(false) }
    var seekFraction by remember { mutableFloatStateOf(0f) }
    var controlsVisible by remember { mutableStateOf(true) }
    var speedIdx by remember { mutableIntStateOf(1) } // 1.0x
    var zoomMode by remember { mutableStateOf(false) }
    var clarity4kEnabled by remember { mutableStateOf(true) }
    var portraitFullscreen by remember { mutableStateOf(false) }
    var seekFlash by remember { mutableStateOf<String?>(null) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var quotaBlock by remember { mutableStateOf<R2QuotaStatus?>(null) }
    var retryCount by remember { mutableIntStateOf(0) }
    var hideTrigger by remember { mutableIntStateOf(0) }
    var quotaTick by remember { mutableLongStateOf(0L) }

    val isOffline = offlineFile != null && offlineFile.exists()
    var forceHls by remember(item.slug) { mutableStateOf(false) }
    val isHls = !isOffline && (
        forceHls ||
            item.streamType.equals("hls", ignoreCase = true) ||
            streamUrl.contains("/api/hls/", ignoreCase = true) ||
            streamUrl.endsWith(".m3u8", ignoreCase = true)
        )
    val latestIsHls by rememberUpdatedState(isHls)
    val latestIsOffline by rememberUpdatedState(isOffline)
    val currentItem by rememberUpdatedState(item)
    val latestOnProgress by rememberUpdatedState(onProgress)
    val latestOnEnded by rememberUpdatedState(onEnded)
    var latestResumeMs by remember(item.slug) { mutableLongStateOf(startPositionMs) }

    LaunchedEffect(item.slug) {
        retryCount = 0
        forceHls = false
        latestResumeMs = startPositionMs
    }

    val mediaDataSourceFactory = remember(context, network.streamClient) {
        val httpFactory = OkHttpDataSource.Factory(network.streamClient)
        DefaultDataSource.Factory(context, httpFactory)
    }

    // Resilient retry policy for unstable / fluctuating mobile internet
    val resilientErrorPolicy = remember {
        object : DefaultLoadErrorHandlingPolicy(8) {
            override fun getRetryDelayMsFor(loadErrorInfo: LoadErrorHandlingPolicy.LoadErrorInfo): Long {
                val baseDelay = super.getRetryDelayMsFor(loadErrorInfo)
                if (baseDelay == C.TIME_UNSET) return C.TIME_UNSET
                return minOf(5_000L, 600L * loadErrorInfo.errorCount)
            }
        }
    }

    val hlsMediaSourceFactory = remember(mediaDataSourceFactory, resilientErrorPolicy) {
        HlsMediaSource.Factory(mediaDataSourceFactory)
            .setLoadErrorHandlingPolicy(resilientErrorPolicy)
    }

    val exoPlayer = remember(bufferProfile, mediaDataSourceFactory, resilientErrorPolicy) {
        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(
                bufferProfile.minMs,
                bufferProfile.maxMs,
                bufferProfile.playbackMs,
                bufferProfile.rebufferMs
            )
            .setBackBuffer(30_000, true)
            .setPrioritizeTimeOverSizeThresholds(true)
            .build()

        ExoPlayer.Builder(context)
            .setMediaSourceFactory(
                DefaultMediaSourceFactory(mediaDataSourceFactory)
                    .setLoadErrorHandlingPolicy(resilientErrorPolicy)
            )
            .setLoadControl(loadControl)
            .setHandleAudioBecomingNoisy(true)
            .build()
            .apply {
                // Always keep subtitles/CC OFF, strongly prefer Tamil audio, and lock max available HD/4K quality
                trackSelectionParameters = trackSelectionParameters
                    .buildUpon()
                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                    .setIgnoredTextSelectionFlags(C.SELECTION_FLAG_DEFAULT or C.SELECTION_FLAG_FORCED)
                    .setPreferredAudioLanguages("ta", "tam", "ta-IN", "tamil")
                    .setPreferredAudioRoleFlags(C.ROLE_FLAG_MAIN)
                    .setMaxVideoSize(3840, 2160)
                    .setMaxVideoBitrate(Int.MAX_VALUE)
                    .setForceHighestSupportedBitrate(true)
                    .build()
            }
    }

    // Keep screen ALWAYS awake while video is playing OR in fullscreen (never turn off mid-movie!)
    DisposableEffect(isPlaying, isFullscreen) {
        val window = activity?.window
        if (window != null) {
            if (isPlaying || isFullscreen) {
                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            } else {
                window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }
        onDispose {
            // Handled cleanly on state change & watch screen dispose
        }
    }

    // Apply orientation & immersive system bars cleanly when fullscreen changes
    DisposableEffect(isFullscreen, portraitFullscreen) {
        val window = activity?.window
        if (window != null) {
            val controller = WindowCompat.getInsetsController(window, window.decorView)
            controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            if (isFullscreen) {
                controller.hide(WindowInsetsCompat.Type.systemBars())
                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                if (!isTv) {
                    activity.requestedOrientation = if (portraitFullscreen) {
                        ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                    } else {
                        ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                    }
                }
            } else {
                controller.show(WindowInsetsCompat.Type.systemBars())
                if (!isPlaying) {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                }
                if (!isTv) {
                    activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                }
            }
        }
        onDispose {
            val w = activity?.window
            if (w != null && !isFullscreen && !isPlaying) {
                w.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }
    }

    // Cleanly restore orientation when leaving watch screen
    DisposableEffect(Unit) {
        onDispose {
            activity?.window?.let { w ->
                WindowCompat.getInsetsController(w, w.decorView).show(WindowInsetsCompat.Type.systemBars())
                w.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                if (!isTv) {
                    activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                }
            }
            latestOnProgress(currentItem.slug, exoPlayer.currentPosition, exoPlayer.duration.coerceAtLeast(0L))
            exoPlayer.release()
        }
    }

    // Handle Android system Back button cleanly in fullscreen
    BackHandler(enabled = isFullscreen) {
        portraitFullscreen = false
        onFullscreenChange(false)
        if (isTv) {
            onBack()
        }
    }

    // Lifecycle pause/resume handling
    DisposableEffect(lifecycleOwner, exoPlayer) {
        val obs = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_PAUSE -> {
                    latestOnProgress(currentItem.slug, exoPlayer.currentPosition, exoPlayer.duration.coerceAtLeast(0L))
                    exoPlayer.pause()
                }
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(obs)
        onDispose { lifecycleOwner.lifecycle.removeObserver(obs) }
    }

    // Pre-check quota when playing online
    LaunchedEffect(item.slug, isOffline, retryCount, forceHls) {
        errorMsg = null
        quotaBlock = null
        if (!isOffline && item.directUrl.isBlank()) {
            val q = network.fetchQuotaStatus(false)
            if (q != null && q.blocked) {
                quotaBlock = q
                quotaTick = q.retryAfterSeconds
                exoPlayer.pause()
                return@LaunchedEffect
            }
        }

        val uri = if (isOffline && offlineFile != null) Uri.fromFile(offlineFile) else Uri.parse(streamUrl)
        val itemBuilder = ExoMediaItem.Builder().setUri(uri)
        if (isHls) {
            itemBuilder.setMimeType(MimeTypes.APPLICATION_M3U8)
            exoPlayer.setMediaSource(hlsMediaSourceFactory.createMediaSource(itemBuilder.build()))
        } else {
            exoPlayer.setMediaItem(itemBuilder.build())
        }
        exoPlayer.prepare()
        val seekTarget = if (retryCount > 0 && latestResumeMs > 0L) latestResumeMs else startPositionMs
        if (seekTarget > 5_000L) {
            exoPlayer.seekTo(seekTarget)
        }
        exoPlayer.playbackParameters = PlaybackParameters(SPEED_STEPS[speedIdx])
        exoPlayer.playWhenReady = true
    }

    // Live quota countdown tick
    LaunchedEffect(quotaBlock) {
        if (quotaBlock != null) {
            while (quotaTick > 0L) {
                delay(1000L)
                quotaTick = (quotaTick - 1L).coerceAtLeast(0L)
            }
        }
    }

    // Player listener
    DisposableEffect(exoPlayer) {
        val listener = object : Player.Listener {
            override fun onIsPlayingChanged(playing: Boolean) {
                isPlaying = playing
            }

            override fun onPlaybackStateChanged(state: Int) {
                isBuffering = state == Player.STATE_BUFFERING
                if (state == Player.STATE_READY) {
                    durationMs = exoPlayer.duration.coerceAtLeast(0L)
                    errorMsg = null
                } else if (state == Player.STATE_ENDED) {
                    latestOnProgress(currentItem.slug, exoPlayer.duration, exoPlayer.duration)
                    latestOnEnded()
                }
            }

            override fun onTracksChanged(tracks: Tracks) {
                // Guarantee subtitles/CC stay disabled on every track update
                val currentParams = exoPlayer.trackSelectionParameters
                val builder = currentParams.buildUpon()
                    .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
                    .setIgnoredTextSelectionFlags(C.SELECTION_FLAG_DEFAULT or C.SELECTION_FLAG_FORCED)
                    .setPreferredAudioLanguages("ta", "tam", "ta-IN", "tamil")
                    .setPreferredAudioRoleFlags(C.ROLE_FLAG_MAIN)

                var paramsChanged = !currentParams.disabledTrackTypes.contains(C.TRACK_TYPE_TEXT)

                // Explicitly lock Tamil audio track even when files only label it in metadata (no ISO code)
                val audioGroups = tracks.groups.filter { it.type == C.TRACK_TYPE_AUDIO }
                if (audioGroups.size > 1 || (audioGroups.size == 1 && audioGroups[0].length > 1)) {
                    var foundTamilGroup: Tracks.Group? = null
                    var foundTamilTrackIdx = -1
                    var alreadySelected = false

                    outer@ for (group in audioGroups) {
                        for (i in 0 until group.length) {
                            val fmt = group.getTrackFormat(i)
                            val lang = fmt.language.orEmpty().trim().lowercase()
                            val label = fmt.label.orEmpty().trim().lowercase()
                            val isTamil = lang == "ta" ||
                                lang == "tam" ||
                                lang.startsWith("ta-") ||
                                lang.contains("tamil") ||
                                label.contains("tamil") ||
                                label.contains("தமிழ்") ||
                                Regex("\\btam\\b").containsMatchIn(label)
                            if (isTamil && group.isTrackSupported(i)) {
                                foundTamilGroup = group
                                foundTamilTrackIdx = i
                                alreadySelected = group.isTrackSelected(i)
                                break@outer
                            }
                        }
                    }

                    if (foundTamilGroup != null && foundTamilTrackIdx >= 0 && !alreadySelected) {
                        builder.setOverrideForType(
                            TrackSelectionOverride(foundTamilGroup.mediaTrackGroup, foundTamilTrackIdx)
                        )
                        paramsChanged = true
                    }
                }

                if (paramsChanged) {
                    exoPlayer.trackSelectionParameters = builder.build()
                }
            }

            override fun onPlayerError(error: PlaybackException) {
                isBuffering = false
                isPlaying = false
                val curPos = exoPlayer.currentPosition.coerceAtLeast(0L)
                if (curPos > 0L) latestResumeMs = curPos
                val offlineNow = latestIsOffline
                val hlsNow = latestIsHls
                if (!offlineNow && !hlsNow &&
                    (error.errorCode == PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED ||
                        error.errorCode == PlaybackException.ERROR_CODE_PARSING_MANIFEST_MALFORMED ||
                        error.errorCode == PlaybackException.ERROR_CODE_PARSING_MANIFEST_UNSUPPORTED)
                ) {
                    forceHls = true
                    retryCount += 1
                    errorMsg = null
                    isBuffering = true
                } else if (!offlineNow && error.errorCode == PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS &&
                    (error.message?.contains("429") == true)
                ) {
                    errorMsg = "Monthly request limit completed. Tap Check Status."
                } else if (autoReconnect && !offlineNow && retryCount < 6 &&
                    (error.errorCode == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED ||
                        error.errorCode == PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT ||
                        error.errorCode == PlaybackException.ERROR_CODE_IO_UNSPECIFIED ||
                        error.errorCode == PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS)
                ) {
                    retryCount += 1
                    errorMsg = null
                    isBuffering = true
                } else if (error.errorCode == PlaybackException.ERROR_CODE_DECODER_INIT_FAILED ||
                    error.errorCode == PlaybackException.ERROR_CODE_DECODER_QUERY_FAILED ||
                    error.errorCode == PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED
                ) {
                    errorMsg = "Unsupported video/audio codec (${error.errorCodeName}). Re-upload in PC HLS Pipeline (auto H.264/AAC)."
                } else {
                    errorMsg = if (offlineNow) {
                        "Unable to play offline copy (${error.errorCodeName}). Try re-downloading."
                    } else {
                        "Stream interrupted (${error.errorCodeName}). Check your network and tap Retry."
                    }
                }
            }
        }
        exoPlayer.addListener(listener)
        onDispose { exoPlayer.removeListener(listener) }
    }

    // Progress polling & periodic auto-save
    LaunchedEffect(exoPlayer, item.slug) {
        var lastSavedAt = 0L
        while (true) {
            if (!isSeeking) {
                val pos = exoPlayer.currentPosition.coerceAtLeast(0L)
                currentMs = pos
                if (pos > 0L) latestResumeMs = pos
                durationMs = exoPlayer.duration.coerceAtLeast(0L)
            }
            val now = System.currentTimeMillis()
            if (exoPlayer.isPlaying && durationMs > 0L && now - lastSavedAt >= 2500L) {
                lastSavedAt = now
                latestOnProgress(currentItem.slug, currentMs, durationMs)
            }
            delay(400L)
        }
    }

    // Auto-hide controls after 3.2s when playing
    LaunchedEffect(controlsVisible, isPlaying, hideTrigger) {
        if (controlsVisible && isPlaying && errorMsg == null && quotaBlock == null) {
            delay(3200L)
            controlsVisible = false
        }
    }

    // Clear seek flash ripple
    LaunchedEffect(seekFlash) {
        if (seekFlash != null) {
            delay(500L)
            seekFlash = null
        }
    }

    // Auto-focus the player on Android TV so remote media/D-pad keys work immediately
    LaunchedEffect(isTv, item.slug, isFullscreen) {
        if (isTv && errorMsg == null && quotaBlock == null) {
            runCatching { playerFocusRequester.requestFocus() }
        }
    }

    val containerMod = (if (isFullscreen) {
        modifier.fillMaxSize().background(Color.Black)
    } else {
        modifier.fillMaxWidth().aspectRatio(16f / 9f).background(Color.Black)
    })
        .focusRequester(playerFocusRequester)
        .focusable()
        .onPreviewKeyEvent { ev ->
            if (ev.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
            fun seekBy(deltaMs: Long) {
                val dur = exoPlayer.duration.coerceAtLeast(0L)
                val target = (exoPlayer.currentPosition + deltaMs).coerceIn(0L, if (dur > 0L) dur else Long.MAX_VALUE)
                exoPlayer.seekTo(target)
                currentMs = target
                seekFlash = if (deltaMs < 0L) "-10s" else "+10s"
                hideTrigger += 1
            }
            when (ev.key) {
                Key.MediaPlayPause, Key.Spacebar -> {
                    if (exoPlayer.isPlaying) exoPlayer.pause() else exoPlayer.play()
                    controlsVisible = true
                    hideTrigger += 1
                    true
                }
                Key.MediaPlay -> {
                    exoPlayer.play()
                    controlsVisible = true
                    hideTrigger += 1
                    true
                }
                Key.MediaPause -> {
                    exoPlayer.pause()
                    controlsVisible = true
                    hideTrigger += 1
                    true
                }
                Key.MediaRewind -> {
                    seekBy(-10_000L)
                    true
                }
                Key.MediaFastForward -> {
                    seekBy(10_000L)
                    true
                }
                Key.MediaNext -> {
                    if (hasNext) {
                        onNext()
                        true
                    } else false
                }
                Key.MediaPrevious -> {
                    if (hasPrev) {
                        onPrev()
                        true
                    } else false
                }
                Key.DirectionLeft -> {
                    if (!controlsVisible && errorMsg == null && quotaBlock == null) {
                        seekBy(-10_000L)
                        true
                    } else false
                }
                Key.DirectionRight -> {
                    if (!controlsVisible && errorMsg == null && quotaBlock == null) {
                        seekBy(10_000L)
                        true
                    } else false
                }
                Key.DirectionCenter, Key.Enter, Key.NumPadEnter -> {
                    if (!controlsVisible && errorMsg == null && quotaBlock == null) {
                        if (exoPlayer.isPlaying) exoPlayer.pause() else exoPlayer.play()
                        controlsVisible = true
                        hideTrigger += 1
                        true
                    } else false
                }
                Key.DirectionUp, Key.DirectionDown -> {
                    if (!controlsVisible && errorMsg == null && quotaBlock == null) {
                        controlsVisible = true
                        hideTrigger += 1
                        true
                    } else false
                }
                else -> false
            }
        }

    Box(modifier = containerMod) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { ctx ->
                val inflated = LayoutInflater.from(ctx)
                    .inflate(R.layout.lumina_player_view, null, false) as PlayerView
                inflated.apply {
                    player = exoPlayer
                    useController = false
                    subtitleView?.visibility = View.GONE
                    resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
                    layoutParams = FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                }
            },
            update = { view ->
                if (view.player !== exoPlayer) view.player = exoPlayer
                view.resizeMode = if (zoomMode) {
                    AspectRatioFrameLayout.RESIZE_MODE_ZOOM
                } else {
                    AspectRatioFrameLayout.RESIZE_MODE_FIT
                }
                // Hardware-accelerated cinema clarity & contrast boost on Android 12+ (API 31+)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    val targetSurface = view.videoSurfaceView ?: view
                    if (clarity4kEnabled) {
                        val satMatrix = ColorMatrix().apply { setSaturation(1.16f) }
                        val contrast = 1.12f
                        val offset = (-0.5f * contrast + 0.5f) * 255f + 4f
                        val contrastMatrix = ColorMatrix(
                            floatArrayOf(
                                contrast, 0f, 0f, 0f, offset,
                                0f, contrast, 0f, 0f, offset,
                                0f, 0f, contrast, 0f, offset,
                                0f, 0f, 0f, 1f, 0f
                            )
                        )
                        satMatrix.postConcat(contrastMatrix)
                        targetSurface.setRenderEffect(
                            RenderEffect.createColorFilterEffect(ColorMatrixColorFilter(satMatrix))
                        )
                    } else {
                        targetSurface.setRenderEffect(null)
                    }
                }
            }
        )

        // Tap & double-tap gesture layer
        Box(
            modifier = Modifier
                .fillMaxSize()
                .pointerInput(Unit) {
                    detectTapGestures(
                        onTap = {
                            controlsVisible = !controlsVisible
                            if (controlsVisible) hideTrigger += 1
                        },
                        onDoubleTap = { offset ->
                            val isLeft = offset.x < size.width * 0.45f
                            val delta = if (isLeft) -10_000L else 10_000L
                            val target = (exoPlayer.currentPosition + delta)
                                .coerceIn(0L, exoPlayer.duration.coerceAtLeast(0L))
                            exoPlayer.seekTo(target)
                            currentMs = target
                            seekFlash = if (isLeft) "-10s" else "+10s"
                            hideTrigger += 1
                        }
                    )
                }
        )

        // Seek flash indicator
        AnimatedVisibility(
            visible = seekFlash != null,
            enter = fadeIn(),
            exit = fadeOut(),
            modifier = Modifier.align(if (seekFlash == "-10s") Alignment.CenterStart else Alignment.CenterEnd)
                .padding(horizontal = 36.dp)
        ) {
            Surface(
                shape = CircleShape,
                color = Color.Black.copy(alpha = 0.65f)
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Icon(
                        imageVector = if (seekFlash == "-10s") Icons.Rounded.FastRewind else Icons.Rounded.FastForward,
                        contentDescription = null,
                        tint = Color.White,
                        modifier = Modifier.size(18.dp)
                    )
                    Text(seekFlash.orEmpty(), color = Color.White, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                }
            }
        }

        // Top & Bottom Controls Overlay
        AnimatedVisibility(
            visible = (controlsVisible || !isPlaying) && quotaBlock == null && errorMsg == null,
            enter = fadeIn(),
            exit = fadeOut(),
            modifier = Modifier.fillMaxSize()
        ) {
            Box(modifier = Modifier.fillMaxSize()) {
                // Top scrim & bar (strong dark fade so text stays readable on bright frames)
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .align(Alignment.TopCenter)
                        .background(
                            Brush.verticalGradient(
                                listOf(
                                    Color(0xE6000000),
                                    Color(0x99000000),
                                    Color.Transparent
                                )
                            )
                        )
                        .padding(start = 6.dp, end = 8.dp, top = 6.dp, bottom = 18.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    IconButton(
                        onClick = {
                            if (isFullscreen) {
                                portraitFullscreen = false
                                onFullscreenChange(false)
                                if (isTv) onBack()
                            } else {
                                onBack()
                            }
                        },
                        modifier = Modifier
                            .tvFocusRing(CircleShape, borderWidth = 2.dp)
                            .size(36.dp)
                    ) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
                            contentDescription = "Back",
                            tint = Color.White,
                            modifier = Modifier.size(20.dp)
                        )
                    }

                    Spacer(Modifier.width(4.dp))

                    Column(modifier = Modifier.weight(1f)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            if (isOffline) {
                                Text(
                                    text = "OFFLINE",
                                    color = Color(0xFF022C22),
                                    fontSize = 9.sp,
                                    fontWeight = FontWeight.ExtraBold,
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(4.dp))
                                        .background(LuminaColors.Emerald)
                                        .padding(horizontal = 5.dp, vertical = 1.dp)
                                )
                            }
                            Text(
                                text = item.title,
                                color = Color.White,
                                fontWeight = FontWeight.Bold,
                                fontSize = 14.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                style = TextStyle(shadow = Shadow(Color.Black, Offset(0f, 1f), 4f))
                            )
                        }
                        Text(
                            text = "${item.quality} • ${item.category}",
                            color = Color.White.copy(alpha = 0.85f),
                            fontSize = 10.sp,
                            maxLines = 1,
                            style = TextStyle(shadow = Shadow(Color.Black, Offset(0f, 1f), 3f))
                        )
                    }

                    if (isFullscreen && !isTv) {
                        IconButton(onClick = { portraitFullscreen = !portraitFullscreen }, modifier = Modifier.size(36.dp)) {
                            Icon(
                                imageVector = Icons.Rounded.ScreenRotation,
                                contentDescription = "Rotate",
                                tint = Color.White,
                                modifier = Modifier.size(19.dp)
                            )
                        }
                        IconButton(
                            onClick = {
                                portraitFullscreen = false
                                onFullscreenChange(false)
                            },
                            modifier = Modifier
                                .size(36.dp)
                                .clip(RoundedCornerShape(9.dp))
                                .background(Color.White.copy(alpha = 0.16f))
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.FullscreenExit,
                                contentDescription = "Exit fullscreen",
                                tint = Color.White,
                                modifier = Modifier.size(20.dp)
                            )
                        }
                    }
                }

                // Center Play / Pause / Buffering
                Box(
                    modifier = Modifier
                        .align(Alignment.Center)
                        .tvFocusRing(CircleShape, borderWidth = 2.5.dp, scaleOnFocus = 1.08f)
                        .size(64.dp)
                        .clip(CircleShape)
                        .background(Color.Black.copy(alpha = 0.6f))
                        .clickable {
                            if (exoPlayer.isPlaying) exoPlayer.pause() else exoPlayer.play()
                            hideTrigger += 1
                        },
                    contentAlignment = Alignment.Center
                ) {
                    if (isBuffering) {
                        CircularProgressIndicator(
                            color = LuminaColors.RubyLight,
                            strokeWidth = 3.dp,
                            modifier = Modifier.size(30.dp)
                        )
                    } else {
                        Icon(
                            imageVector = if (isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                            contentDescription = if (isPlaying) "Pause" else "Play",
                            tint = Color.White,
                            modifier = Modifier.size(36.dp)
                        )
                    }
                }

                // Bottom scrim & sleek YouTube/Netflix-style controls
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .align(Alignment.BottomCenter)
                        .background(
                            Brush.verticalGradient(
                                listOf(
                                    Color.Transparent,
                                    Color(0xB8000000),
                                    Color(0xF0000000)
                                )
                            )
                        )
                        .padding(start = 10.dp, end = 10.dp, top = 16.dp, bottom = 6.dp)
                ) {
                    val progress = if (isSeeking) seekFraction
                    else if (durationMs > 0L) (currentMs.toFloat() / durationMs.toFloat()).coerceIn(0f, 1f)
                    else 0f

                    // Ultra-slim custom cinema scrubber (3dp track + crisp 11dp circular thumb)
                    BoxWithConstraints(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(20.dp)
                            .pointerInput(durationMs) {
                                detectTapGestures { offset ->
                                    if (durationMs > 0L && size.width > 0) {
                                        val ratio = (offset.x / size.width.toFloat()).coerceIn(0f, 1f)
                                        val target = (ratio * durationMs).toLong()
                                        exoPlayer.seekTo(target)
                                        currentMs = target
                                        hideTrigger += 1
                                    }
                                }
                            }
                            .pointerInput(durationMs) {
                                detectHorizontalDragGestures(
                                    onDragStart = { offset ->
                                        if (durationMs > 0L && size.width > 0) {
                                            isSeeking = true
                                            seekFraction = (offset.x / size.width.toFloat()).coerceIn(0f, 1f)
                                            hideTrigger += 1
                                        }
                                    },
                                    onHorizontalDrag = { change, _ ->
                                        if (durationMs > 0L && size.width > 0) {
                                            change.consume()
                                            seekFraction = (change.position.x / size.width.toFloat()).coerceIn(0f, 1f)
                                            hideTrigger += 1
                                        }
                                    },
                                    onDragEnd = {
                                        if (isSeeking && durationMs > 0L) {
                                            val target = (seekFraction * durationMs).toLong()
                                            exoPlayer.seekTo(target)
                                            currentMs = target
                                        }
                                        isSeeking = false
                                    },
                                    onDragCancel = { isSeeking = false }
                                )
                            },
                        contentAlignment = Alignment.CenterStart
                    ) {
                        val trackW = maxWidth
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(3.dp)
                                .clip(RoundedCornerShape(50))
                                .background(Color.White.copy(alpha = 0.28f))
                        ) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth(progress.coerceIn(0f, 1f))
                                    .fillMaxHeight()
                                    .background(LuminaColors.Ruby)
                            )
                        }
                        Box(
                            modifier = Modifier
                                .offset(x = ((trackW - 11.dp) * progress.coerceIn(0f, 1f)))
                                .size(11.dp)
                                .clip(CircleShape)
                                .background(Color.White)
                        )
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        if (hasPrev) {
                            IconButton(
                                onClick = onPrev,
                                modifier = Modifier.tvFocusRing(CircleShape, borderWidth = 2.dp).size(32.dp)
                            ) {
                                Icon(Icons.Rounded.SkipPrevious, contentDescription = "Previous", tint = Color.White, modifier = Modifier.size(20.dp))
                            }
                        }
                        IconButton(
                            onClick = {
                                if (exoPlayer.isPlaying) exoPlayer.pause() else exoPlayer.play()
                                hideTrigger += 1
                            },
                            modifier = Modifier.tvFocusRing(CircleShape, borderWidth = 2.dp).size(34.dp)
                        ) {
                            Icon(
                                imageVector = if (isPlaying) Icons.Rounded.Pause else Icons.Rounded.PlayArrow,
                                contentDescription = "Play/Pause",
                                tint = Color.White,
                                modifier = Modifier.size(22.dp)
                            )
                        }
                        if (hasNext) {
                            IconButton(
                                onClick = onNext,
                                modifier = Modifier.tvFocusRing(CircleShape, borderWidth = 2.dp).size(32.dp)
                            ) {
                                Icon(Icons.Rounded.SkipNext, contentDescription = "Next", tint = Color.White, modifier = Modifier.size(20.dp))
                            }
                        }

                        Text(
                            text = "${formatClock(if (isSeeking) (seekFraction * durationMs).toLong() else currentMs)} / ${formatClock(durationMs)}",
                            color = Color.White,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                            modifier = Modifier.padding(start = 2.dp)
                        )

                        Spacer(modifier = Modifier.weight(1f))

                        // 4K Clarity Enhancer pill
                        Surface(
                            onClick = {
                                clarity4kEnabled = !clarity4kEnabled
                                hideTrigger += 1
                            },
                            shape = RoundedCornerShape(7.dp),
                            color = if (clarity4kEnabled) LuminaColors.Ruby.copy(alpha = 0.85f) else Color.White.copy(alpha = 0.14f),
                            modifier = Modifier.tvFocusRing(RoundedCornerShape(7.dp), borderWidth = 2.dp)
                        ) {
                            Text(
                                text = if (clarity4kEnabled) "4K" else "HD",
                                color = Color.White,
                                fontSize = 10.sp,
                                fontWeight = FontWeight.ExtraBold,
                                modifier = Modifier.padding(horizontal = 6.dp, vertical = 3.dp)
                            )
                        }

                        Spacer(modifier = Modifier.width(4.dp))

                        // Speed toggle pill
                        Surface(
                            onClick = {
                                speedIdx = (speedIdx + 1) % SPEED_STEPS.size
                                exoPlayer.playbackParameters = PlaybackParameters(SPEED_STEPS[speedIdx])
                                hideTrigger += 1
                            },
                            shape = RoundedCornerShape(7.dp),
                            color = Color.White.copy(alpha = 0.14f),
                            modifier = Modifier.tvFocusRing(RoundedCornerShape(7.dp), borderWidth = 2.dp)
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 6.dp, vertical = 3.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(2.dp)
                            ) {
                                Icon(Icons.Rounded.Speed, contentDescription = null, tint = Color.White, modifier = Modifier.size(12.dp))
                                Text("${SPEED_STEPS[speedIdx]}x", color = Color.White, fontSize = 10.sp, fontWeight = FontWeight.Bold)
                            }
                        }

                        Spacer(modifier = Modifier.width(4.dp))

                        // Aspect Ratio toggle
                        IconButton(
                            onClick = {
                                zoomMode = !zoomMode
                                hideTrigger += 1
                            },
                            modifier = Modifier.tvFocusRing(CircleShape, borderWidth = 2.dp).size(32.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.AspectRatio,
                                contentDescription = "Fit/Zoom",
                                tint = if (zoomMode) LuminaColors.RubyLight else Color.White,
                                modifier = Modifier.size(18.dp)
                            )
                        }

                        if (!isTv) {
                            Spacer(modifier = Modifier.width(2.dp))

                            // Single prominent Fullscreen toggle (Mobile only — TV runs fullscreen)
                            IconButton(
                                onClick = {
                                    if (isFullscreen) portraitFullscreen = false
                                    onFullscreenChange(!isFullscreen)
                                },
                                modifier = Modifier
                                    .size(34.dp)
                                    .clip(RoundedCornerShape(9.dp))
                                    .background(LuminaColors.Ruby.copy(alpha = 0.85f))
                            ) {
                                Icon(
                                    imageVector = if (isFullscreen) Icons.Rounded.FullscreenExit else Icons.Rounded.Fullscreen,
                                    contentDescription = "Fullscreen",
                                    tint = Color.White,
                                    modifier = Modifier.size(19.dp)
                                )
                            }
                        }
                    }
                }
            }
        }

        // Monthly Quota Exceeded Overlay
        quotaBlock?.let { q ->
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color(0xF00A0A0D))
                    .padding(20.dp),
                contentAlignment = Alignment.Center
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        text = "MONTHLY LIMIT REACHED",
                        color = LuminaColors.RubySoft,
                        fontSize = 10.sp,
                        fontWeight = FontWeight.ExtraBold,
                        modifier = Modifier
                            .clip(RoundedCornerShape(50))
                            .background(LuminaColors.Ruby.copy(alpha = 0.22f))
                            .padding(horizontal = 10.dp, vertical = 4.dp)
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = "Sorry, Request Limit Completed",
                        color = Color.White,
                        fontWeight = FontWeight.ExtraBold,
                        fontSize = 17.sp,
                        textAlign = TextAlign.Center
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "Try after: ${formatCountdown(quotaTick)}",
                        color = Color.White,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier
                            .clip(RoundedCornerShape(10.dp))
                            .background(LuminaColors.Ruby.copy(alpha = 0.18f))
                            .padding(horizontal = 14.dp, vertical = 8.dp)
                    )
                    if (q.resetAt.isNotBlank()) {
                        Spacer(Modifier.height(4.dp))
                        Text(q.resetAt, color = LuminaColors.InkMuted, fontSize = 11.sp)
                    }
                    Spacer(Modifier.height(10.dp))
                    Button(
                        onClick = { retryCount += 1 },
                        colors = ButtonDefaults.buttonColors(containerColor = LuminaColors.CtaBg, contentColor = LuminaColors.CtaInk),
                        modifier = Modifier.tvFocusRing(RoundedCornerShape(50), borderWidth = 2.5.dp)
                    ) {
                        Text("Recheck Status", fontWeight = FontWeight.Bold)
                    }
                }
            }
        }

        // Error Overlay
        if (errorMsg != null && quotaBlock == null) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color(0xE80A0A0D))
                    .padding(20.dp),
                contentAlignment = Alignment.Center
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(Icons.Rounded.ErrorOutline, contentDescription = null, tint = LuminaColors.RubyLight, modifier = Modifier.size(34.dp))
                    Spacer(Modifier.height(8.dp))
                    Text(errorMsg.orEmpty(), color = Color.White, textAlign = TextAlign.Center, fontSize = 13.sp)
                    Spacer(Modifier.height(12.dp))
                    Button(
                        onClick = {
                            errorMsg = null
                            retryCount += 1
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = LuminaColors.CtaBg, contentColor = LuminaColors.CtaInk),
                        modifier = Modifier.tvFocusRing(RoundedCornerShape(50), borderWidth = 2.5.dp)
                    ) {
                        Text("Retry", fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
    }
}
