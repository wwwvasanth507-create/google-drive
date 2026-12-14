package com.lumina.stream.player

import android.content.Context
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Paint
import android.media.audiofx.LoudnessEnhancer
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.TrafficStats
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.view.View
import android.widget.FrameLayout
import androidx.annotation.OptIn
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.media3.common.C
import androidx.media3.common.MediaItem as ExoMediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.Tracks
import androidx.media3.common.VideoSize
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.HttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.MergingMediaSource
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.exoplayer.upstream.DefaultBandwidthMeter
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import com.lumina.stream.R
import com.lumina.stream.data.CatalogRepository
import com.lumina.stream.data.LuminaCacheManager
import com.lumina.stream.data.LuminaNetwork
import com.lumina.stream.data.LuminaStreamDataSource
import com.lumina.stream.data.MediaItem
import com.lumina.stream.data.ResolvedStream

enum class PictureMode(val label: String) {
    NATURAL("Natural"),
    CRISP_HD("Crisp HD"),
    VIVID("Vivid"),
    HDR_BOOST("HDR Boost"),
    EYE_COMFORT("Eye Comfort")
}

enum class NetworkMode(val label: String) {
    AUTO("Fast Auto"),
    DATA_SAVER("Data Saver"),
    TURBO("Turbo Buffer")
}

@OptIn(UnstableApi::class)
class LuminaPlayerController(
    private val context: Context,
    private val onProgressPersist: (slug: String, positionMs: Long) -> Unit,
    private val onRefreshStream: ((item: MediaItem, resumeMs: Long) -> Unit)? = null
) {
    var activeItem by mutableStateOf<MediaItem?>(null)
        private set
    var isExpanded by mutableStateOf(false)
        private set
    var isFullscreen by mutableStateOf(false)
        private set
    var isPlaying by mutableStateOf(false)
        private set
    var isBuffering by mutableStateOf(false)
        private set
    var isEnded by mutableStateOf(false)
        private set
    var currentPositionMs by mutableLongStateOf(0L)
        private set
    var durationMs by mutableLongStateOf(0L)
        private set
    var bufferedPositionMs by mutableLongStateOf(0L)
        private set
    var errorMessage by mutableStateOf<String?>(null)
        private set

    var pictureMode by mutableStateOf(PictureMode.CRISP_HD)
        private set
    var networkMode by mutableStateOf(NetworkMode.AUTO)
        private set
    var captionsEnabled by mutableStateOf(false)
        private set
    var hasCaptionTrack by mutableStateOf(false)
        private set
    var zoomFill by mutableStateOf(false)
        private set
    var soundBoostLevel by mutableIntStateOf(1)
        private set
    var playbackSpeed by mutableFloatStateOf(1f)
        private set
    var networkLabel by mutableStateOf("Fast Auto")
        private set
    var activeQualityLabel by mutableStateOf("HD")
        private set
    var isWebHdMode by mutableStateOf(false)
        private set
    var hasFirstVideoFrame by mutableStateOf(false)
        private set
    var streamOriginLabel by mutableStateOf("LOCAL SERVER")
        private set

    private var player: ExoPlayer? = null
    private var trackSelector: DefaultTrackSelector? = null
    private var webEngine: LuminaWebYouTubeEngine? = null
    private var loudnessEnhancer: LoudnessEnhancer? = null
    private var currentStreamKey: String? = null
    private var activeUserAgent: String = CatalogRepository.PLAYER_USER_AGENT
    private var topQualityLocked: Boolean = false
    private var pendingFallbackStream: ResolvedStream? = null
    private var isWeakNetwork: Boolean = false
    private var measuredThroughputKbps: Int = 1_600
    private var lastTrafficSampleBytes: Long = TrafficStats.getUidRxBytes(Process.myUid()).coerceAtLeast(0L)
    private var lastTrafficSampleAtMs: Long = System.currentTimeMillis()
    private var pendingSeekGuardUntilMs: Long = 0L
    private var transientRetryCount: Int = 0
    private var streamRefreshAttempted: Boolean = false
    private var lastAppliedMaxBitrateBps: Int = -1
    private var bufferingSinceMs: Long = 0L
    private var lastProgressCheckBufferedMs: Long = 0L
    private val cachedPicturePaints = mutableMapOf<PictureMode, Paint?>()
    private val mainHandler = Handler(Looper.getMainLooper())
    private val pendingRetryRunnable = Runnable {
        if (activeItem != null) {
            retry()
        }
    }
    private val connectivityManager =
        context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            mainHandler.post {
                refreshNetworkStatus()
                if (activeItem != null && (errorMessage != null || isBuffering)) {
                    transientRetryCount = 0
                    if (errorMessage != null) {
                        retry()
                    } else if (isWebHdMode && !hasFirstVideoFrame) {
                        webEngine?.reloadCurrent()
                    }
                }
            }
        }

        override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
            mainHandler.post {
                updateBandwidthHint(networkCapabilities)
            }
        }

        override fun onLost(network: Network) {
            mainHandler.post {
                networkLabel = "Offline"
                isWeakNetwork = true
                measuredThroughputKbps = 0
                webEngine?.setThroughputKbps(0)
            }
        }
    }

    init {
        runCatching {
            connectivityManager?.registerDefaultNetworkCallback(networkCallback)
        }
        refreshNetworkStatus()
    }

    private val extractorsFactory = DefaultExtractorsFactory()
        .setConstantBitrateSeekingEnabled(true)

    private val upstreamDataSourceFactory = LuminaStreamDataSource.Factory(
        client = LuminaNetwork.getStreamClient(),
        userAgentProvider = { activeUserAgent },
        measuredKbpsProvider = { measuredThroughputKbps }
    )

    private val cachedMediaDataSourceFactory = LuminaCacheManager.createSmartMediaDataSourceFactory(
        context = context,
        upstreamFactory = upstreamDataSourceFactory
    )

    private val mediaSourceFactory = DefaultMediaSourceFactory(cachedMediaDataSourceFactory, extractorsFactory)

    fun getOrCreatePlayer(): ExoPlayer {
        player?.let { return it }

        // Aggressive 4-minute network read-ahead buffer (96 MB allowance) with fast start/resume
        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(
                45_000,  // minBufferMs
                240_000, // maxBufferMs
                400,     // bufferForPlaybackMs
                1_200    // bufferForPlaybackAfterRebufferMs
            )
            .setTargetBufferBytes(96 * 1024 * 1024)
            .setBackBuffer(45_000, true)
            .setPrioritizeTimeOverSizeThresholds(true)
            .build()

        val bandwidthMeter = DefaultBandwidthMeter.Builder(context)
            .setInitialBitrateEstimate(4_000_000L)
            .build()

        val selector = DefaultTrackSelector(context).apply {
            parameters = buildUponParameters()
                .setAllowVideoNonSeamlessAdaptiveness(true)
                .setAllowVideoMixedMimeTypeAdaptiveness(true)
                .setExceedVideoConstraintsIfNecessary(true)
                .build()
        }.also { trackSelector = it }

        val renderersFactory = DefaultRenderersFactory(context)
            .setEnableDecoderFallback(true)

        return ExoPlayer.Builder(context, renderersFactory)
            .setBandwidthMeter(bandwidthMeter)
            .setTrackSelector(selector)
            .setLoadControl(loadControl)
            .setMediaSourceFactory(mediaSourceFactory)
            .build()
            .also { exo ->
                exo.addListener(object : Player.Listener {
                    override fun onIsPlayingChanged(playing: Boolean) {
                        isPlaying = playing
                    }

                    override fun onPlaybackStateChanged(playbackState: Int) {
                        isBuffering = playbackState == Player.STATE_BUFFERING
                        if (isBuffering) {
                            if (bufferingSinceMs == 0L) {
                                bufferingSinceMs = System.currentTimeMillis()
                                lastProgressCheckBufferedMs = exo.bufferedPosition.coerceAtLeast(0L)
                            }
                        } else {
                            bufferingSinceMs = 0L
                        }
                        isEnded = playbackState == Player.STATE_ENDED &&
                            (exo.duration > 0L || currentPositionMs > 1_000L)
                        if (playbackState == Player.STATE_READY) {
                            errorMessage = null
                            isEnded = false
                            hasFirstVideoFrame = true
                            transientRetryCount = 0
                            streamRefreshAttempted = false
                            durationMs = exo.duration.coerceAtLeast(0L)
                            applySoundBoost(exo.audioSessionId, soundBoostLevel)
                        }
                    }

                    override fun onAudioSessionIdChanged(audioSessionId: Int) {
                        applySoundBoost(audioSessionId, soundBoostLevel)
                    }

                    override fun onTracksChanged(tracks: Tracks) {
                        hasCaptionTrack = tracks.groups.any { it.type == C.TRACK_TYPE_TEXT }
                        applyNetworkTrackSelection(exo, networkMode, captionsEnabled)
                    }

                    override fun onVideoSizeChanged(videoSize: VideoSize) {
                        if (videoSize.height > 0) {
                            hasFirstVideoFrame = true
                            activeQualityLabel = formatStandardQualityLabel(videoSize.width, videoSize.height)
                        }
                    }

                    override fun onPlayerError(error: PlaybackException) {
                        val currentItem = activeItem
                        val httpCode = findHttpStatusCode(error)
                        val resumeAt = exo.currentPosition.coerceAtLeast(currentPositionMs).coerceAtLeast(0L)
                        if (httpCode == 403 || httpCode == 410 || httpCode == 429) {
                            LuminaStreamDataSource.clearCachedUrlState()
                        }

                        val fallback = pendingFallbackStream
                        if (fallback != null && fallback.preferWebHdEngine && currentItem != null) {
                            pendingFallbackStream = null
                            startStream(currentItem, fallback, resumeAt)
                            return
                        }

                        if (!streamRefreshAttempted && currentItem != null && onRefreshStream != null &&
                            (httpCode == 403 || httpCode == 410 || httpCode == 429 || transientRetryCount >= 3)
                        ) {
                            streamRefreshAttempted = true
                            isBuffering = true
                            errorMessage = null
                            onRefreshStream.invoke(currentItem, resumeAt)
                            return
                        }

                        if (fallback != null && currentItem != null) {
                            pendingFallbackStream = null
                            startStream(currentItem, fallback, resumeAt)
                            return
                        }

                        val isPermanentHttp = httpCode == 400 || httpCode == 401 || httpCode == 403 || httpCode == 404 || httpCode == 410
                        if (!isPermanentHttp && transientRetryCount < 3 && currentItem != null) {
                            val delayMs = when (transientRetryCount) {
                                0 -> 1_000L
                                1 -> 2_200L
                                else -> 3_500L
                            }
                            transientRetryCount++
                            isBuffering = true
                            errorMessage = null
                            mainHandler.removeCallbacks(pendingRetryRunnable)
                            mainHandler.postDelayed(pendingRetryRunnable, delayMs)
                            return
                        }
                        isBuffering = false
                        errorMessage = if (httpCode != null) {
                            "Connection paused (HTTP $httpCode). Waiting for signal or tap Retry."
                        } else {
                            "Connection paused (${error.errorCodeName}). Waiting for signal or tap Retry."
                        }
                    }
                })
                applyNetworkTrackSelection(exo, networkMode, captionsEnabled)
                player = exo
            }
    }

    private fun findHttpStatusCode(error: Throwable?): Int? {
        var cursor: Throwable? = error
        var depth = 0
        while (cursor != null && depth < 8) {
            if (cursor is HttpDataSource.InvalidResponseCodeException) {
                return cursor.responseCode
            }
            cursor = cursor.cause
            depth++
        }
        return null
    }

    fun attachWebHdHost(container: FrameLayout) {
        getOrCreateWebEngine().attachToHost(container)
    }

    fun detachWebHdHost(container: FrameLayout) {
        webEngine?.detachHost(container)
    }

    private fun getOrCreateWebEngine(): LuminaWebYouTubeEngine {
        webEngine?.let { return it }
        return LuminaWebYouTubeEngine(
            context = context,
            onProgress = { posMs, durMs, bufMs ->
                val nowMs = System.currentTimeMillis()
                if (nowMs >= pendingSeekGuardUntilMs || kotlin.math.abs(posMs - currentPositionMs) < 3_000L) {
                    currentPositionMs = posMs
                }
                if (durMs > 0L) durationMs = durMs
                bufferedPositionMs = bufMs
            },
            onState = { playing, buffering, ended ->
                isPlaying = playing
                isBuffering = buffering
                if (ended) isEnded = true
                if (playing) errorMessage = null
            },
            onFirstFrameReady = {
                hasFirstVideoFrame = true
            },
            onQualityChanged = { label ->
                if (label.isNotBlank()) activeQualityLabel = label
            },
            onCaptionsDetected = { available ->
                hasCaptionTrack = available
            },
            onFallbackRequested = { reason ->
                val fallback = pendingFallbackStream
                val currentItem = activeItem
                if (fallback != null && currentItem != null) {
                    pendingFallbackStream = null
                    isWebHdMode = false
                    startStream(currentItem, fallback, currentPositionMs)
                } else if (currentItem != null && !streamRefreshAttempted && onRefreshStream != null) {
                    streamRefreshAttempted = true
                    isWebHdMode = false
                    isBuffering = true
                    errorMessage = null
                    onRefreshStream.invoke(currentItem, currentPositionMs)
                } else {
                    isBuffering = false
                    errorMessage = "Network slow ($reason). Tap Retry."
                }
            }
        ).also { webEngine = it }
    }

    private fun pictureModeCssFilter(mode: PictureMode): String = when (mode) {
        PictureMode.NATURAL -> "none"
        PictureMode.CRISP_HD -> "contrast(1.10) brightness(1.03) saturate(1.15)"
        PictureMode.VIVID -> "contrast(1.16) brightness(1.04) saturate(1.30)"
        PictureMode.HDR_BOOST -> "contrast(1.18) brightness(1.05) saturate(1.24)"
        PictureMode.EYE_COMFORT -> "sepia(0.18) brightness(0.96) contrast(1.02)"
    }

    /**
     * Synchronously clears isEnded and pauses active playback before resolving the next stream URL
     * asynchronously so auto-next can never re-trigger and skip multiple videos.
     */
    fun beginStreamTransition() {
        mainHandler.removeCallbacks(pendingRetryRunnable)
        isEnded = false
        isPlaying = false
        isBuffering = true
        errorMessage = null
        hasFirstVideoFrame = false
        bufferingSinceMs = 0L
        if (isWebHdMode) {
            webEngine?.stop()
        } else {
            player?.pause()
            player?.stop()
        }
    }

    fun startStream(item: MediaItem, stream: ResolvedStream, resumeMs: Long) {
        refreshNetworkStatus()
        activeItem = item
        isExpanded = true
        isEnded = false
        errorMessage = null
        hasFirstVideoFrame = false
        captionsEnabled = false
        currentPositionMs = resumeMs.coerceAtLeast(0L)
        if (resumeMs > 2000L) {
            pendingSeekGuardUntilMs = System.currentTimeMillis() + 1_200L
        }
        durationMs = 0L
        bufferedPositionMs = 0L

        activeUserAgent = stream.userAgent
        topQualityLocked = false
        transientRetryCount = 0
        bufferingSinceMs = 0L
        lastProgressCheckBufferedMs = 0L
        lastTrafficSampleBytes = TrafficStats.getUidRxBytes(Process.myUid()).coerceAtLeast(0L)
        lastTrafficSampleAtMs = System.currentTimeMillis()
        mainHandler.removeCallbacks(pendingRetryRunnable)
        activeQualityLabel = stream.qualityLabel.ifBlank { item.quality.ifBlank { "HD" } }
        if (stream.isYouTube) {
            pictureMode = PictureMode.HDR_BOOST
        } else if (pictureMode == PictureMode.HDR_BOOST) {
            pictureMode = PictureMode.CRISP_HD
        }
        pendingFallbackStream = if (stream.isYouTube && !stream.preferWebHdEngine && !stream.youtubeId.isNullOrBlank()) {
            ResolvedStream(
                videoUrl = stream.fallbackVideoUrl ?: stream.videoUrl,
                audioUrl = null,
                mimeType = null,
                userAgent = stream.userAgent,
                qualityLabel = "Auto HD",
                isYouTube = true,
                youtubeId = stream.youtubeId,
                preferWebHdEngine = true
            )
        } else {
            stream.fallbackVideoUrl
                ?.takeIf { it.isNotBlank() && (stream.preferWebHdEngine || it != stream.videoUrl) }
                ?.let {
                    ResolvedStream(
                        videoUrl = it,
                        audioUrl = stream.fallbackAudioUrl,
                        mimeType = stream.fallbackMimeType,
                        userAgent = stream.userAgent,
                        qualityLabel = if (stream.isYouTube) "360p" else "Fallback",
                        isYouTube = stream.isYouTube,
                        youtubeId = stream.youtubeId
                    )
                }
        }

        if (stream.preferWebHdEngine && !stream.youtubeId.isNullOrBlank()) {
            streamOriginLabel = "IN-APP YT HD"
            // Release ExoPlayer immediately so hardware MediaCodec decoder slots are never exhausted across switches
            loudnessEnhancer?.release()
            loudnessEnhancer = null
            player?.apply {
                pause()
                stop()
                clearMediaItems()
                release()
            }
            player = null
            trackSelector = null
            isWebHdMode = true
            isBuffering = true
            isPlaying = false
            captionsEnabled = false
            currentStreamKey = "${item.slug}:webhd:${stream.youtubeId}"
            getOrCreateWebEngine().setNetworkMode(networkMode)
            getOrCreateWebEngine().setThroughputKbps(measuredThroughputKbps)
            getOrCreateWebEngine().loadVideo(
                videoId = stream.youtubeId,
                filterCss = pictureModeCssFilter(pictureMode),
                zoomFill = zoomFill,
                speed = playbackSpeed,
                captionsEnabled = false,
                resumeMs = resumeMs
            )
            return
        }

        isWebHdMode = false
        streamOriginLabel = when {
            stream.videoUrl.startsWith("http://127.0.0.1:") -> "LOCAL SERVER"
            stream.isYouTube && stream.mimeType?.contains("mpegurl", ignoreCase = true) == true -> "AD-FREE HLS"
            stream.isYouTube -> "AD-FREE HD"
            stream.mimeType?.contains("mpegurl", ignoreCase = true) == true -> "HLS ADAPTIVE"
            else -> "DIRECT HD"
        }
        webEngine?.stop()

        val streamKey = "${item.slug}:${stream.videoUrl}"
        val sameSource = currentStreamKey == streamKey && player != null
        val exo = getOrCreatePlayer()

        if (!sameSource) {
            currentStreamKey = streamKey
            val videoItem = ExoMediaItem.Builder()
                .setUri(stream.videoUrl)
                .apply {
                    if (!stream.mimeType.isNullOrBlank()) {
                        setMimeType(stream.mimeType)
                    }
                }
                .build()
            if (!stream.audioUrl.isNullOrBlank()) {
                val videoSource = mediaSourceFactory.createMediaSource(videoItem)
                val audioSource = mediaSourceFactory.createMediaSource(ExoMediaItem.fromUri(stream.audioUrl))
                exo.setMediaSource(MergingMediaSource(videoSource, audioSource))
            } else {
                exo.setMediaSource(mediaSourceFactory.createMediaSource(videoItem))
            }
            if (resumeMs > 2000L) {
                exo.seekTo(resumeMs)
            }
            isBuffering = true
            bufferingSinceMs = System.currentTimeMillis()
            lastAppliedMaxBitrateBps = -1
            applyNetworkTrackSelection(exo, networkMode, captionsEnabled)
            exo.prepare()
        } else {
            if (resumeMs > 2000L) {
                exo.seekTo(resumeMs)
            } else if (resumeMs == 0L) {
                exo.seekTo(0L)
            }
            if (exo.playbackState == Player.STATE_ENDED || exo.playbackState == Player.STATE_IDLE) {
                exo.prepare()
            }
            applyNetworkTrackSelection(exo, networkMode, captionsEnabled)
        }

        exo.playWhenReady = true
        exo.setPlaybackSpeed(playbackSpeed)
    }

    fun pollProgress() {
        val slug = activeItem?.slug ?: return
        sampleLiveThroughput()
        if (isWebHdMode) {
            if (isPlaying && currentPositionMs > 1500L) {
                onProgressPersist(slug, currentPositionMs)
            }
            return
        }
        val exo = player ?: return
        val nowMs = System.currentTimeMillis()
        val exoPos = exo.currentPosition.coerceAtLeast(0L)
        if (nowMs >= pendingSeekGuardUntilMs || kotlin.math.abs(exoPos - currentPositionMs) < 3_000L) {
            currentPositionMs = exoPos
        }
        durationMs = exo.duration.coerceAtLeast(0L)
        bufferedPositionMs = exo.bufferedPosition.coerceAtLeast(0L)
        if (isBuffering && bufferingSinceMs > 0L) {
            if (bufferedPositionMs > lastProgressCheckBufferedMs + 16_384L) {
                // Buffer is actively filling even on 10-50 KB/s link: reset stall timer
                lastProgressCheckBufferedMs = bufferedPositionMs
                bufferingSinceMs = nowMs
            } else if ((nowMs - bufferingSinceMs) > 20_000L) {
                val fallback = pendingFallbackStream
                val item = activeItem
                if (fallback != null && item != null) {
                    pendingFallbackStream = null
                    bufferingSinceMs = 0L
                    startStream(item, fallback, currentPositionMs)
                    return
                }
            }
        }
        if (exo.isPlaying && currentPositionMs > 1500L) {
            onProgressPersist(slug, currentPositionMs)
        }
    }

    private fun sampleLiveThroughput() {
        val nowMs = System.currentTimeMillis()
        val elapsedMs = nowMs - lastTrafficSampleAtMs
        if (elapsedMs < 950L) return
        val currentRx = TrafficStats.getUidRxBytes(Process.myUid())
        if (currentRx <= 0L) return
        val deltaBytes = (currentRx - lastTrafficSampleBytes).coerceAtLeast(0L)
        lastTrafficSampleBytes = currentRx
        lastTrafficSampleAtMs = nowMs

        // Only update speed estimate while actively transferring (> 1 KB) or clearly buffering/playing
        val instKbps = ((deltaBytes * 8.0) / elapsedMs.toDouble()).toInt().coerceAtLeast(0)
        if (deltaBytes > 1024L || isBuffering) {
            measuredThroughputKbps = if (measuredThroughputKbps <= 0) {
                instKbps
            } else {
                ((measuredThroughputKbps * 0.45) + (instKbps * 0.55)).toInt()
            }
            val nextWeak = measuredThroughputKbps in 1..600 || networkLabel == "Offline"
            val nextTargetCap = computeAdaptiveMaxBitrateBps(networkMode, measuredThroughputKbps)
            if (nextWeak != isWeakNetwork || nextTargetCap != lastAppliedMaxBitrateBps) {
                isWeakNetwork = nextWeak
                player?.let { applyNetworkTrackSelection(it, networkMode, captionsEnabled) }
            }
            if (isWebHdMode) {
                webEngine?.setThroughputKbps(measuredThroughputKbps)
            }
            val kbPerSec = (measuredThroughputKbps / 8).coerceAtLeast(0)
            networkLabel = when {
                networkLabel == "Offline" -> "Offline"
                kbPerSec >= 1024 -> String.format("%.1f MB/s", kbPerSec / 1024f)
                kbPerSec > 0 -> "$kbPerSec KB/s"
                else -> networkLabel
            }
        }
    }

    fun togglePlayPause() {
        if (isWebHdMode) {
            if (isPlaying) webEngine?.pause() else webEngine?.play()
            return
        }
        val exo = player ?: return
        if (exo.isPlaying) exo.pause() else exo.play()
    }

    fun seekTo(positionMs: Long) {
        isEnded = false
        val clamped = positionMs.coerceIn(0L, durationMs.coerceAtLeast(positionMs))
        currentPositionMs = clamped
        pendingSeekGuardUntilMs = System.currentTimeMillis() + 850L
        if (isWebHdMode) {
            isBuffering = true
            webEngine?.seekToMs(clamped)
            return
        }
        val exo = player ?: return
        exo.seekTo(clamped)
    }

    fun seekBy(deltaMs: Long) {
        val base = if (isWebHdMode) currentPositionMs else (player?.currentPosition ?: currentPositionMs)
        seekTo(base + deltaMs)
    }

    fun retry() {
        val prevError = errorMessage
        errorMessage = null
        val item = activeItem
        if (isWebHdMode) {
            if (item != null && !streamRefreshAttempted && onRefreshStream != null) {
                streamRefreshAttempted = true
                isWebHdMode = false
                isBuffering = true
                onRefreshStream.invoke(item, currentPositionMs.coerceAtLeast(0L))
            } else {
                isBuffering = true
                webEngine?.reloadCurrent()
            }
            return
        }
        if (item != null && onRefreshStream != null && (prevError != null || player == null)) {
            isBuffering = true
            streamRefreshAttempted = false
            onRefreshStream.invoke(item, currentPositionMs.coerceAtLeast(0L))
            return
        }
        val exo = player ?: return
        val saved = exo.currentPosition
        exo.prepare()
        if (saved > 0L) exo.seekTo(saved)
        exo.playWhenReady = true
    }

    fun setFullscreenMode(enable: Boolean) {
        isFullscreen = enable
    }

    fun minimizeToMiniPlayer() {
        isFullscreen = false
        isExpanded = false
    }

    fun expandFromMiniPlayer() {
        if (activeItem != null) {
            isFullscreen = false
            isExpanded = true
        }
    }

    fun pauseOnLeaveApp() {
        if (isWebHdMode) {
            if (isPlaying) webEngine?.pause()
            activeItem?.slug?.let { slug ->
                if (currentPositionMs > 1500L) {
                    onProgressPersist(slug, currentPositionMs)
                }
            }
            return
        }
        val exo = player ?: return
        if (exo.isPlaying) exo.pause()
        activeItem?.slug?.let { slug ->
            if (exo.currentPosition > 1500L) {
                onProgressPersist(slug, exo.currentPosition)
            }
        }
    }

    fun closePlayer() {
        activeItem?.slug?.let { slug ->
            val pos = if (isWebHdMode) currentPositionMs else (player?.currentPosition ?: 0L)
            if (pos > 1500L) onProgressPersist(slug, pos)
        }
        webEngine?.stop()
        isWebHdMode = false
        hasFirstVideoFrame = false
        activeItem = null
        currentStreamKey = null
        isExpanded = false
        isFullscreen = false
        isPlaying = false
        isEnded = false
        player?.stop()
        player?.clearMediaItems()
    }

    fun cyclePictureMode() {
        val values = PictureMode.entries
        pictureMode = values[(values.indexOf(pictureMode) + 1) % values.size]
        if (isWebHdMode) {
            webEngine?.applyVisual(pictureModeCssFilter(pictureMode), zoomFill)
        }
    }

    fun cycleSoundBoost() {
        soundBoostLevel = (soundBoostLevel + 1) % 3
        player?.let { applySoundBoost(it.audioSessionId, soundBoostLevel) }
    }

    fun cycleSpeed() {
        val speeds = listOf(0.75f, 1f, 1.25f, 1.5f, 2f)
        playbackSpeed = speeds[(speeds.indexOf(playbackSpeed) + 1) % speeds.size]
        if (isWebHdMode) {
            webEngine?.setSpeed(playbackSpeed)
        }
        player?.setPlaybackSpeed(playbackSpeed)
    }

    fun toggleCaptions() {
        captionsEnabled = !captionsEnabled
        if (isWebHdMode) {
            webEngine?.setCaptions(captionsEnabled)
        }
        player?.let { applyNetworkTrackSelection(it, networkMode, captionsEnabled) }
    }

    fun toggleZoomFill() {
        zoomFill = !zoomFill
        if (isWebHdMode) {
            webEngine?.applyVisual(pictureModeCssFilter(pictureMode), zoomFill)
        }
    }

    fun cycleNetworkMode() {
        val values = NetworkMode.entries
        networkMode = values[(values.indexOf(networkMode) + 1) % values.size]
        webEngine?.setNetworkMode(networkMode)
        val caps = connectivityManager?.getNetworkCapabilities(connectivityManager.activeNetwork)
        updateBandwidthHint(caps)
        player?.let { applyNetworkTrackSelection(it, networkMode, captionsEnabled) }
    }

    fun refreshNetworkStatus() {
        val caps = connectivityManager?.getNetworkCapabilities(connectivityManager.activeNetwork)
        networkLabel = when {
            caps == null -> "Offline"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi HD"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ->
                if (networkMode == NetworkMode.DATA_SAVER) "Saver" else "Mobile"
            else -> "Online"
        }
        updateBandwidthHint(caps)
    }

    private fun updateBandwidthHint(caps: NetworkCapabilities?) {
        val downKbps = caps?.linkDownstreamBandwidthKbps ?: 0
        val nextWeak = caps == null ||
            networkMode == NetworkMode.DATA_SAVER ||
            (downKbps in 1..1500)
        if (caps == null) {
            measuredThroughputKbps = 0
            webEngine?.setThroughputKbps(0)
        } else if (measuredThroughputKbps <= 0 && downKbps > 0) {
            measuredThroughputKbps = downKbps.coerceAtMost(4_000)
            webEngine?.setThroughputKbps(measuredThroughputKbps)
        }
        if (nextWeak != isWeakNetwork) {
            isWeakNetwork = nextWeak
            player?.let { applyNetworkTrackSelection(it, networkMode, captionsEnabled) }
        }
    }

    fun applyVisualEffects(playerView: PlayerView) {
        val stateTag = "${pictureMode.name}:$zoomFill"
        if (playerView.getTag(R.id.lumina_player_view) == stateTag) return
        playerView.setTag(R.id.lumina_player_view, stateTag)

        playerView.resizeMode = if (zoomFill) {
            AspectRatioFrameLayout.RESIZE_MODE_ZOOM
        } else {
            AspectRatioFrameLayout.RESIZE_MODE_FIT
        }

        val surfaceView = playerView.videoSurfaceView ?: return
        val paint = cachedPicturePaints.getOrPut(pictureMode) { buildPicturePaint(pictureMode) }
        if (paint == null) {
            surfaceView.setLayerType(View.LAYER_TYPE_NONE, null)
        } else {
            surfaceView.setLayerType(View.LAYER_TYPE_HARDWARE, paint)
        }
    }

    private fun buildPicturePaint(mode: PictureMode): Paint? {
        if (mode == PictureMode.NATURAL) return null

        val matrix = ColorMatrix()
        when (mode) {
            PictureMode.CRISP_HD -> {
                applyContrastBrightness(matrix, contrast = 1.14f, brightness = 6f)
                val sat = ColorMatrix().apply { setSaturation(1.18f) }
                matrix.postConcat(sat)
            }
            PictureMode.VIVID -> {
                applyContrastBrightness(matrix, contrast = 1.20f, brightness = 9f)
                val sat = ColorMatrix().apply { setSaturation(1.34f) }
                matrix.postConcat(sat)
            }
            PictureMode.HDR_BOOST -> {
                applyContrastBrightness(matrix, contrast = 1.26f, brightness = 14f)
                val sat = ColorMatrix().apply { setSaturation(1.24f) }
                matrix.postConcat(sat)
            }
            PictureMode.EYE_COMFORT -> {
                matrix.setScale(1.02f, 0.98f, 0.84f, 1f)
            }
            PictureMode.NATURAL -> Unit
        }
        return Paint(Paint.FILTER_BITMAP_FLAG or Paint.DITHER_FLAG).apply {
            colorFilter = ColorMatrixColorFilter(matrix)
        }
    }

    private fun applyContrastBrightness(matrix: ColorMatrix, contrast: Float, brightness: Float) {
        val translate = (-0.5f * contrast + 0.5f) * 255f + brightness
        matrix.set(
            floatArrayOf(
                contrast, 0f, 0f, 0f, translate,
                0f, contrast, 0f, 0f, translate,
                0f, 0f, contrast, 0f, translate,
                0f, 0f, 0f, 1f, 0f
            )
        )
    }

    private fun formatStandardQualityLabel(width: Int, height: Int): String = when {
        height >= 2100 || width >= 3800 -> "4K"
        height >= 1400 || width >= 2500 -> "1440p"
        height >= 1000 || width >= 1900 -> "1080p"
        height >= 700 || width >= 1260 -> "720p"
        height >= 460 || width >= 840 -> "480p"
        height >= 340 || width >= 620 -> "360p"
        else -> "${height}p"
    }

    private fun computeAdaptiveMaxBitrateBps(mode: NetworkMode, kbps: Int): Int {
        if (mode == NetworkMode.TURBO) return Int.MAX_VALUE
        if (mode == NetworkMode.DATA_SAVER) {
            return when {
                kbps in 1..450 -> 550_000
                kbps in 451..900 -> 1_000_000
                else -> 1_300_000
            }
        }
        return when {
            kbps <= 0 -> 2_800_000 // Pull fast HD by default when signal allows; drops cleanly if slow measured
            kbps <= 450 -> 550_000 // 10-55 KB/s: lowest smooth ABR tier
            kbps <= 1100 -> 1_150_000 // 55-135 KB/s: 360p/480p
            kbps <= 2500 -> 2_800_000 // 135-310 KB/s: 720p
            else -> Int.MAX_VALUE // Fast network: unlock 1080p/4K
        }
    }

    private fun applyNetworkTrackSelection(exo: ExoPlayer, mode: NetworkMode, captionsOn: Boolean) {
        var videoFormatCount = 0
        var minVideoBitrate = Int.MAX_VALUE
        val tracks = exo.currentTracks
        for (group in tracks.groups) {
            if (group.type == C.TRACK_TYPE_VIDEO) {
                for (i in 0 until group.length) {
                    videoFormatCount++
                    val br = group.getTrackFormat(i).bitrate
                    if (br > 0 && br < minVideoBitrate) {
                        minVideoBitrate = br
                    }
                }
            }
        }

        // Single-track progressive R2/Drive MP4/MKV streams have no lower variant to switch to:
        // never apply a maxVideoBitrate cap that disables or stalls the single video track.
        val desiredCap = if (videoFormatCount <= 1) {
            Int.MAX_VALUE
        } else {
            val rawCap = computeAdaptiveMaxBitrateBps(mode, measuredThroughputKbps)
            if (rawCap < Int.MAX_VALUE && minVideoBitrate < Int.MAX_VALUE) {
                maxOf(rawCap, minVideoBitrate)
            } else {
                rawCap
            }
        }

        lastAppliedMaxBitrateBps = desiredCap
        val ts = trackSelector
        if (ts != null) {
            val nextParams = ts.buildUponParameters()
                .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, !captionsOn)
                .setSelectUndeterminedTextLanguage(false)
                .setForceHighestSupportedBitrate(false)
                .setAllowVideoNonSeamlessAdaptiveness(true)
                .setAllowVideoMixedMimeTypeAdaptiveness(true)
                .setExceedVideoConstraintsIfNecessary(true)
                .clearVideoSizeConstraints()
                .setMaxVideoBitrate(desiredCap)
                .build()
            if (nextParams != ts.parameters) {
                ts.parameters = nextParams
            }
        } else {
            val nextParams = exo.trackSelectionParameters
                .buildUpon()
                .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, !captionsOn)
                .setSelectUndeterminedTextLanguage(false)
                .setForceHighestSupportedBitrate(false)
                .clearVideoSizeConstraints()
                .setMaxVideoBitrate(desiredCap)
                .build()
            if (nextParams != exo.trackSelectionParameters) {
                exo.trackSelectionParameters = nextParams
            }
        }
    }

    private fun applySoundBoost(sessionId: Int, level: Int) {
        if (sessionId == 0) return
        try {
            loudnessEnhancer?.release()
            if (level == 0) {
                loudnessEnhancer = null
                return
            }
            val gainMb = if (level == 1) 650 else 1100
            loudnessEnhancer = LoudnessEnhancer(sessionId).apply {
                setTargetGain(gainMb)
                enabled = true
            }
        } catch (_: Throwable) {
            // Audio HAL without LoudnessEnhancer support
        }
    }

    fun release() {
        mainHandler.removeCallbacks(pendingRetryRunnable)
        runCatching {
            connectivityManager?.unregisterNetworkCallback(networkCallback)
        }
        webEngine?.destroy()
        webEngine = null
        loudnessEnhancer?.release()
        loudnessEnhancer = null
        player?.release()
        player = null
    }
}
