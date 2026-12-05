package com.lumina.stream.player

import android.content.Context
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Paint
import android.media.audiofx.LoudnessEnhancer
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.view.View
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
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import com.lumina.stream.data.CatalogRepository
import com.lumina.stream.data.MediaItem

enum class PictureMode(val label: String) {
    NATURAL("Natural"),
    CRISP_HD("Crisp HD"),
    VIVID("Vivid"),
    HDR_BOOST("HDR Boost"),
    EYE_COMFORT("Eye Comfort")
}

enum class NetworkMode(val label: String) {
    AUTO("Adaptive"),
    DATA_SAVER("Data Saver"),
    TURBO("High Buffer")
}

@OptIn(UnstableApi::class)
class LuminaPlayerController(
    private val context: Context,
    private val onProgressPersist: (slug: String, positionMs: Long) -> Unit
) {
    var activeItem by mutableStateOf<MediaItem?>(null)
        private set
    var isExpanded by mutableStateOf(false)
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
    var soundBoostLevel by mutableIntStateOf(1) // 0=Standard, 1=Studio +6dB, 2=Max +10dB
        private set
    var playbackSpeed by mutableFloatStateOf(1f)
        private set
    var networkLabel by mutableStateOf("Auto")
        private set

    private var player: ExoPlayer? = null
    private var loudnessEnhancer: LoudnessEnhancer? = null
    private var currentStreamUrl: String? = null

    fun getOrCreatePlayer(): ExoPlayer {
        player?.let { return it }

        val (minBuf, maxBuf, startBuf, rebuf) = when (networkMode) {
            NetworkMode.DATA_SAVER -> arrayOf(8_000, 22_000, 900, 1_800)
            NetworkMode.TURBO -> arrayOf(20_000, 80_000, 1_500, 3_000)
            NetworkMode.AUTO -> arrayOf(15_000, 60_000, 1_100, 2_200)
        }

        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(minBuf, maxBuf, startBuf, rebuf)
            .build()

        val httpFactory = DefaultHttpDataSource.Factory()
            .setUserAgent(CatalogRepository.PLAYER_USER_AGENT)
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(15_000)

        return ExoPlayer.Builder(context)
            .setLoadControl(loadControl)
            .setMediaSourceFactory(DefaultMediaSourceFactory(httpFactory))
            .build()
            .also { exo ->
                exo.addListener(object : Player.Listener {
                    override fun onIsPlayingChanged(playing: Boolean) {
                        isPlaying = playing
                    }

                    override fun onPlaybackStateChanged(playbackState: Int) {
                        isBuffering = playbackState == Player.STATE_BUFFERING
                        isEnded = playbackState == Player.STATE_ENDED
                        if (playbackState == Player.STATE_READY) {
                            errorMessage = null
                            isEnded = false
                            durationMs = exo.duration.coerceAtLeast(0L)
                            applySoundBoost(exo.audioSessionId, soundBoostLevel)
                        }
                    }

                    override fun onAudioSessionIdChanged(audioSessionId: Int) {
                        applySoundBoost(audioSessionId, soundBoostLevel)
                    }

                    override fun onTracksChanged(tracks: Tracks) {
                        hasCaptionTrack = tracks.groups.any { it.type == C.TRACK_TYPE_TEXT }
                    }

                    override fun onPlayerError(error: PlaybackException) {
                        isBuffering = false
                        errorMessage = "Connection bump (${error.errorCodeName}). Tap retry to continue."
                    }
                })
                applyNetworkTrackSelection(exo, networkMode, captionsEnabled)
                player = exo
            }
    }

    fun startStream(item: MediaItem, streamUrl: String, resumeMs: Long) {
        refreshNetworkStatus()
        val sameSource = activeItem?.slug == item.slug && currentStreamUrl == streamUrl && player != null
        activeItem = item
        isExpanded = true
        isEnded = false
        errorMessage = null

        val exo = getOrCreatePlayer()
        if (!sameSource) {
            currentStreamUrl = streamUrl
            exo.setMediaItem(ExoMediaItem.fromUri(streamUrl))
            if (resumeMs > 2000L) {
                exo.seekTo(resumeMs)
            }
            exo.prepare()
        }
        exo.playWhenReady = true
        exo.setPlaybackSpeed(playbackSpeed)
        applyNetworkTrackSelection(exo, networkMode, captionsEnabled)
    }

    fun pollProgress() {
        val exo = player ?: return
        currentPositionMs = exo.currentPosition.coerceAtLeast(0L)
        durationMs = exo.duration.coerceAtLeast(0L)
        bufferedPositionMs = exo.bufferedPosition.coerceAtLeast(0L)
        val slug = activeItem?.slug ?: return
        if (exo.isPlaying && currentPositionMs > 1500L) {
            onProgressPersist(slug, currentPositionMs)
        }
    }

    fun togglePlayPause() {
        val exo = player ?: return
        if (exo.isPlaying) {
            exo.pause()
        } else {
            exo.play()
        }
    }

    fun seekTo(positionMs: Long) {
        val exo = player ?: return
        isEnded = false
        val clamped = positionMs.coerceIn(0L, durationMs.coerceAtLeast(positionMs))
        exo.seekTo(clamped)
        currentPositionMs = clamped
    }

    fun seekBy(deltaMs: Long) {
        seekTo((player?.currentPosition ?: currentPositionMs) + deltaMs)
    }

    fun retry() {
        val exo = player ?: return
        errorMessage = null
        val saved = exo.currentPosition
        exo.prepare()
        if (saved > 0L) exo.seekTo(saved)
        exo.playWhenReady = true
    }

    fun minimizeToMiniPlayer() {
        isExpanded = false
    }

    fun expandFromMiniPlayer() {
        if (activeItem != null) {
            isExpanded = true
        }
    }

    fun pauseOnLeaveApp() {
        val exo = player ?: return
        if (exo.isPlaying) {
            exo.pause()
        }
        activeItem?.slug?.let { slug ->
            if (exo.currentPosition > 1500L) {
                onProgressPersist(slug, exo.currentPosition)
            }
        }
    }

    fun closePlayer() {
        activeItem?.slug?.let { slug ->
            player?.currentPosition?.let { pos ->
                if (pos > 1500L) onProgressPersist(slug, pos)
            }
        }
        activeItem = null
        currentStreamUrl = null
        isExpanded = false
        isPlaying = false
        player?.stop()
        player?.clearMediaItems()
    }

    fun cyclePictureMode() {
        val values = PictureMode.entries
        pictureMode = values[(values.indexOf(pictureMode) + 1) % values.size]
    }

    fun cycleSoundBoost() {
        soundBoostLevel = (soundBoostLevel + 1) % 3
        player?.let { applySoundBoost(it.audioSessionId, soundBoostLevel) }
    }

    fun cycleSpeed() {
        val speeds = listOf(0.75f, 1f, 1.25f, 1.5f, 2f)
        playbackSpeed = speeds[(speeds.indexOf(playbackSpeed) + 1) % speeds.size]
        player?.setPlaybackSpeed(playbackSpeed)
    }

    fun toggleCaptions() {
        captionsEnabled = !captionsEnabled
        player?.let { applyNetworkTrackSelection(it, networkMode, captionsEnabled) }
    }

    fun toggleZoomFill() {
        zoomFill = !zoomFill
    }

    fun cycleNetworkMode() {
        val values = NetworkMode.entries
        networkMode = values[(values.indexOf(networkMode) + 1) % values.size]
        refreshNetworkStatus()
        player?.let { applyNetworkTrackSelection(it, networkMode, captionsEnabled) }
    }

    fun refreshNetworkStatus() {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
        val caps = cm?.getNetworkCapabilities(cm.activeNetwork)
        networkLabel = when {
            caps == null -> "Offline"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi HD"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ->
                if (networkMode == NetworkMode.DATA_SAVER) "Mobile Saver" else "Mobile Data"
            else -> "Connected"
        }
    }

    fun applyVisualEffects(playerView: PlayerView) {
        playerView.resizeMode = if (zoomFill) {
            AspectRatioFrameLayout.RESIZE_MODE_ZOOM
        } else {
            AspectRatioFrameLayout.RESIZE_MODE_FIT
        }

        val surfaceView = playerView.videoSurfaceView ?: return
        val paint = buildPicturePaint(pictureMode)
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
                applyContrastBrightness(matrix, contrast = 1.12f, brightness = 5f)
                val sat = ColorMatrix().apply { setSaturation(1.16f) }
                matrix.postConcat(sat)
            }
            PictureMode.VIVID -> {
                applyContrastBrightness(matrix, contrast = 1.18f, brightness = 8f)
                val sat = ColorMatrix().apply { setSaturation(1.32f) }
                matrix.postConcat(sat)
            }
            PictureMode.HDR_BOOST -> {
                applyContrastBrightness(matrix, contrast = 1.24f, brightness = 12f)
                val sat = ColorMatrix().apply { setSaturation(1.22f) }
                matrix.postConcat(sat)
            }
            PictureMode.EYE_COMFORT -> {
                matrix.setScale(1.02f, 0.98f, 0.85f, 1f)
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

    private fun applyNetworkTrackSelection(exo: ExoPlayer, mode: NetworkMode, captionsOn: Boolean) {
        val builder = exo.trackSelectionParameters
            .buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, !captionsOn)

        if (mode == NetworkMode.DATA_SAVER) {
            builder.setMaxVideoBitrate(1_500_000)
        } else {
            builder.clearVideoSizeConstraints()
            builder.setMaxVideoBitrate(Int.MAX_VALUE)
        }
        exo.trackSelectionParameters = builder.build()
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
        loudnessEnhancer?.release()
        loudnessEnhancer = null
        player?.release()
        player = null
    }
}
