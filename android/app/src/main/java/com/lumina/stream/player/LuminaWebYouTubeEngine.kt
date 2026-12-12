package com.lumina.stream.player

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import com.lumina.stream.data.LuminaCacheManager

/**
 * Intercepts all touch events at the ViewGroup boundary so WebView never steals
 * taps, double-taps, or vertical swipe gestures from Compose VideoViewport.
 */
class NonInteractiveVideoHost(context: Context) : FrameLayout(context) {
    override fun onInterceptTouchEvent(ev: MotionEvent?): Boolean = true
    override fun onTouchEvent(event: MotionEvent?): Boolean = false
}

/**
 * On-device Chromium SABR/MSE HD Engine for YouTube videos.
 * - Uses native hardware-composited rendering (no redundant FBO layer that stalls after ~60s).
 * - Seamless ABR via non-disruptive setPlaybackQualityRange transitions (zero quality-switch lag).
 * - Self-heals Chromium render-process crashes or frozen frames without needing app storage clears.
 */
class LuminaWebYouTubeEngine(
    private val context: Context,
    private val onProgress: (posMs: Long, durMs: Long, bufMs: Long) -> Unit,
    private val onState: (playing: Boolean, buffering: Boolean, ended: Boolean) -> Unit,
    private val onFirstFrameReady: () -> Unit,
    private val onQualityChanged: (label: String) -> Unit,
    private val onCaptionsDetected: (available: Boolean) -> Unit,
    private val onFallbackRequested: (reason: String) -> Unit
) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private var webView: WebView? = null
    private var attachedHost: FrameLayout? = null
    private var activeVideoId: String? = null
    private var currentFilterCss: String = "none"
    private var currentZoomFill: Boolean = false
    private var currentSpeed: Float = 1f
    private var currentCaptions: Boolean = false
    private var currentNetworkModeName: String = "AUTO"
    private var receivedVideoFrame: Boolean = false
    private var fallbackTriggered: Boolean = false
    private var endedReportedForLoad: Boolean = false
    private var styleConfirmedReady: Boolean = false
    private var userPaused: Boolean = false
    private var measuredKbpsHint: Int = 2_400

    private var lastKnownPosMs: Long = 0L
    private var lastProgressAdvanceAtMs: Long = 0L
    private var pendingResumeSec: Double = 0.0
    private var healAttemptsForLoad: Int = 0
    private val firstFrameTimeoutRunnable = Runnable {
        if (activeVideoId != null && !receivedVideoFrame && !fallbackTriggered) {
            fallbackTriggered = true
            onFallbackRequested("Slow network — switching player")
        }
    }

    private inner class Bridge {
        @JavascriptInterface
        fun onTelemetry(
            posMs: Long,
            durMs: Long,
            bufMs: Long,
            playing: Boolean,
            buffering: Boolean,
            ended: Boolean,
            videoWidth: Int,
            videoHeight: Int,
            qualityStr: String,
            hasCaptions: Boolean,
            styleReady: Boolean
        ) {
            mainHandler.post {
                if (activeVideoId == null) return@post
                val nowMs = System.currentTimeMillis()
                if (styleReady) styleConfirmedReady = true
                if (posMs > lastKnownPosMs + 50L || (playing && posMs > 0L && kotlin.math.abs(posMs - lastKnownPosMs) > 250L)) {
                    lastKnownPosMs = posMs
                    lastProgressAdvanceAtMs = nowMs
                } else if (lastProgressAdvanceAtMs == 0L) {
                    lastProgressAdvanceAtMs = nowMs
                }

                if (!receivedVideoFrame && styleReady && (videoHeight > 0 || durMs > 0L) && (playing || posMs > 0L)) {
                    receivedVideoFrame = true
                    mainHandler.removeCallbacks(firstFrameTimeoutRunnable)
                    onFirstFrameReady()
                } else if (receivedVideoFrame && playing && videoHeight == 0 && !userPaused && !ended &&
                    lastProgressAdvanceAtMs > 0L && (nowMs - lastProgressAdvanceAtMs) > 10_000L
                ) {
                    recoverFrozenPlayback()
                    return@post
                } else if (receivedVideoFrame && !userPaused && !ended && !buffering &&
                    lastProgressAdvanceAtMs > 0L && (nowMs - lastProgressAdvanceAtMs) > 12_000L
                ) {
                    recoverFrozenPlayback()
                    return@post
                }

                val resolvedRes = when {
                    videoHeight >= 2160 || videoWidth >= 3800 -> "2160p 4K"
                    videoHeight >= 1440 || videoWidth >= 2500 -> "1440p QHD"
                    videoHeight >= 1000 || videoWidth >= 1900 -> "1080p HD"
                    videoHeight >= 700 || videoWidth >= 1260 -> "720p HD"
                    videoHeight > 0 -> "${videoHeight}p"
                    qualityStr == "highres" || qualityStr == "hd2880" || qualityStr == "hd2160" -> "2160p 4K"
                    qualityStr == "hd1440" -> "1440p QHD"
                    qualityStr == "hd1080" -> "1080p HD"
                    qualityStr == "hd720" -> "720p HD"
                    qualityStr == "large" -> "480p"
                    qualityStr == "medium" -> "360p"
                    qualityStr == "small" -> "240p"
                    qualityStr == "tiny" -> "144p"
                    else -> ""
                }
                onProgress(posMs.coerceAtLeast(0L), durMs.coerceAtLeast(0L), bufMs.coerceAtLeast(0L))
                val reportEnded = ended && !endedReportedForLoad
                if (reportEnded) endedReportedForLoad = true
                if (!ended) endedReportedForLoad = false
                onState(playing, buffering, reportEnded)
                onCaptionsDetected(hasCaptions)
                if (resolvedRes.isNotBlank()) {
                    onQualityChanged(resolvedRes)
                }
            }
        }

        @JavascriptInterface
        fun onEmbedError(code: Int) {
            mainHandler.post {
                if (activeVideoId != null && !fallbackTriggered) {
                    fallbackTriggered = true
                    onFallbackRequested("Embed restricted ($code)")
                }
            }
        }
    }

    private fun recoverFrozenPlayback() {
        val vid = activeVideoId ?: return
        val resumeSec = (lastKnownPosMs / 1000.0).coerceAtLeast(0.0)
        if (healAttemptsForLoad >= 2) {
            if (!fallbackTriggered) {
                fallbackTriggered = true
                onFallbackRequested("Stream stalled")
            }
            return
        }
        healAttemptsForLoad++
        lastProgressAdvanceAtMs = System.currentTimeMillis()
        // First nudge active video in place; only recreate WebView if second stall occurs
        if (healAttemptsForLoad == 1) {
            evalJs("window.__luminaResumeIfNeeded && window.__luminaResumeIfNeeded();")
        } else {
            recreateWebViewAndReload(vid, resumeSec)
        }
    }

    private fun recreateWebViewAndReload(vid: String, resumeSec: Double) {
        val host = attachedHost
        webView?.let { old ->
            runCatching { old.stopLoading() }
            runCatching { old.loadUrl("about:blank") }
            runCatching { (old.parent as? ViewGroup)?.removeView(old) }
            runCatching { old.destroy() }
        }
        webView = null
        LuminaCacheManager.clearWebPlayerCacheOnly(context)
        val fresh = ensureWebView()
        if (host != null) {
            attachToHost(host)
        }
        loadVideo(
            videoId = vid,
            filterCss = currentFilterCss,
            zoomFill = currentZoomFill,
            speed = currentSpeed,
            captionsEnabled = currentCaptions,
            resumeMs = (resumeSec * 1000.0).toLong()
        )
        fresh.onResume()
        fresh.resumeTimers()
    }

    @SuppressLint("SetJavaScriptEnabled", "ClickableViewAccessibility")
    private fun ensureWebView(): WebView {
        webView?.let { return it }

        return WebView(context.applicationContext).apply {
            setBackgroundColor(Color.BLACK)
            // Keep default LAYER_TYPE_NONE so Chromium GPU video compositor does not evict an offscreen FBO after ~60s
            setLayerType(View.LAYER_TYPE_NONE, null)
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            isClickable = false
            isFocusable = false
            isFocusableInTouchMode = false
            setOnTouchListener { _, _ -> false }

            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = false
                useWideViewPort = true
                loadWithOverviewMode = true
                userAgentString =
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36"
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                cacheMode = WebSettings.LOAD_DEFAULT
            }

            addJavascriptInterface(Bridge(), "LuminaYtBridge")

            webChromeClient = object : WebChromeClient() {
                override fun getDefaultVideoPoster(): Bitmap {
                    return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888)
                }

                override fun onProgressChanged(view: WebView?, newProgress: Int) {
                    super.onProgressChanged(view, newProgress)
                    val currUrl = view?.url.orEmpty()
                    if (newProgress >= 20 && currUrl.contains("youtube.com") && activeVideoId != null) {
                        view?.evaluateJavascript(buildControllerScript(), null)
                    }
                }
            }

            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean {
                    val target = request?.url?.toString().orEmpty()
                    if (target.startsWith("vnd.youtube:", true) || target.startsWith("intent:", true)) {
                        return true
                    }
                    if (request?.isForMainFrame == false) {
                        return false
                    }
                    val allowed = target.startsWith("https://www.youtube.com/embed/") ||
                        target.startsWith("https://www.youtube-nocookie.com/embed/") ||
                        target == "about:blank"
                    // Block any main-frame navigation out to watch?v= or external YouTube app
                    return !allowed
                }

                override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                    super.onPageStarted(view, url, favicon)
                    if (url?.contains("youtube.com") == true) {
                        view?.evaluateJavascript(buildPreloadScript(), null)
                    }
                }

                override fun onPageCommitVisible(view: WebView?, url: String?) {
                    super.onPageCommitVisible(view, url)
                    if (url?.contains("youtube.com") == true && activeVideoId != null) {
                        view?.evaluateJavascript(buildControllerScript(), null)
                    }
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    if (url?.contains("youtube.com") == true && activeVideoId != null) {
                        view?.evaluateJavascript(buildControllerScript(), null)
                    }
                }

                override fun onReceivedError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    error: WebResourceError?
                ) {
                    super.onReceivedError(view, request, error)
                    if (request?.isForMainFrame == true && activeVideoId != null && !fallbackTriggered) {
                        mainHandler.post {
                            if (activeVideoId != null && !fallbackTriggered) {
                                fallbackTriggered = true
                                onFallbackRequested("Network error (${error?.errorCode ?: -1})")
                            }
                        }
                    }
                }

                override fun onRenderProcessGone(
                    view: WebView?,
                    detail: RenderProcessGoneDetail?
                ): Boolean {
                    val vid = activeVideoId
                    val resumeSec = (lastKnownPosMs / 1000.0).coerceAtLeast(0.0)
                    mainHandler.post {
                        if (vid != null) {
                            recreateWebViewAndReload(vid, resumeSec)
                        } else {
                            destroy()
                        }
                    }
                    return true
                }
            }
        }.also { webView = it }
    }

    fun attachToHost(container: FrameLayout) {
        attachedHost = container
        val wv = ensureWebView()
        wv.onResume()
        wv.resumeTimers()
        val oldParent = wv.parent as? ViewGroup
        if (oldParent === container) return
        oldParent?.removeView(wv)
        container.removeAllViews()
        container.addView(
            wv,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )
        if (activeVideoId != null && !userPaused) {
            evalJs("window.__luminaResumeIfNeeded && window.__luminaResumeIfNeeded();")
        }
    }

    fun detachHost(container: FrameLayout) {
        val wv = webView ?: return
        if (wv.parent === container) {
            container.removeView(wv)
        }
        if (attachedHost === container) {
            attachedHost = null
        }
    }

    fun loadVideo(
        videoId: String,
        filterCss: String,
        zoomFill: Boolean,
        speed: Float,
        captionsEnabled: Boolean,
        resumeMs: Long = 0L
    ) {
        val isNewVideo = activeVideoId != videoId
        activeVideoId = videoId
        currentFilterCss = filterCss
        currentZoomFill = zoomFill
        currentSpeed = speed
        currentCaptions = captionsEnabled
        receivedVideoFrame = false
        styleConfirmedReady = false
        fallbackTriggered = false
        endedReportedForLoad = false
        userPaused = false
        lastKnownPosMs = resumeMs.coerceAtLeast(0L)
        lastProgressAdvanceAtMs = System.currentTimeMillis()
        pendingResumeSec = (resumeMs.coerceAtLeast(0L) / 1000.0)
        if (isNewVideo) {
            healAttemptsForLoad = 0
        }

        val wv = ensureWebView()
        wv.onResume()
        wv.resumeTimers()
        mainHandler.removeCallbacks(firstFrameTimeoutRunnable)
        mainHandler.postDelayed(firstFrameTimeoutRunnable, 18_000L)

        val initialVq = when {
            currentNetworkModeName == "TURBO" -> "hd1080"
            currentNetworkModeName == "DATA_SAVER" -> "medium"
            measuredKbpsHint in 1..450 -> "small"
            measuredKbpsHint in 451..1500 -> "medium"
            measuredKbpsHint in 1501..3500 -> "hd720"
            else -> "hd1080"
        }
        val startParam = if (pendingResumeSec >= 2.0) "&start=${pendingResumeSec.toInt()}" else ""
        val url =
            "https://www.youtube.com/embed/$videoId?autoplay=1&playsinline=1&controls=0&enablejsapi=1&rel=0&iv_load_policy=3&modestbranding=1&fs=0&disablekb=1&cc_load_policy=0&vq=$initialVq$startParam"
        val headers = mapOf("Referer" to "https://com.lumina.stream/")
        wv.loadUrl(url, headers)
    }

    fun reloadCurrent() {
        val vid = activeVideoId ?: return
        loadVideo(
            videoId = vid,
            filterCss = currentFilterCss,
            zoomFill = currentZoomFill,
            speed = currentSpeed,
            captionsEnabled = currentCaptions,
            resumeMs = lastKnownPosMs
        )
    }

    fun play() {
        userPaused = false
        evalJs("window.__luminaPlay && window.__luminaPlay();")
    }

    fun pause() {
        userPaused = true
        evalJs("window.__luminaPause && window.__luminaPause();")
    }

    fun seekToMs(ms: Long) {
        val sec = (ms.coerceAtLeast(0L) / 1000.0)
        userPaused = false
        endedReportedForLoad = false
        lastKnownPosMs = ms.coerceAtLeast(0L)
        lastProgressAdvanceAtMs = System.currentTimeMillis()
        evalJs("window.__luminaSeek && window.__luminaSeek($sec);")
    }

    fun setSpeed(rate: Float) {
        currentSpeed = rate
        evalJs("window.__luminaSetSpeed && window.__luminaSetSpeed($rate);")
    }

    fun applyVisual(filterCss: String, zoomFill: Boolean) {
        currentFilterCss = filterCss
        currentZoomFill = zoomFill
        val escapedFilter = filterCss.replace("'", "\\'")
        evalJs("window.__luminaSetVisual && window.__luminaSetVisual('$escapedFilter', $zoomFill);")
    }

    fun setCaptions(enabled: Boolean) {
        currentCaptions = enabled
        evalJs("window.__luminaSetCaptions && window.__luminaSetCaptions($enabled);")
    }

    fun setThroughputKbps(kbps: Int) {
        measuredKbpsHint = kbps
        evalJs("window.__luminaSetThroughput && window.__luminaSetThroughput($kbps);")
    }

    fun setNetworkMode(mode: NetworkMode) {
        currentNetworkModeName = mode.name
        evalJs("window.__luminaSetNetworkMode && window.__luminaSetNetworkMode('${mode.name}');")
    }

    fun stop() {
        mainHandler.removeCallbacks(firstFrameTimeoutRunnable)
        activeVideoId = null
        userPaused = true
        lastProgressAdvanceAtMs = 0L
        webView?.let { wv ->
            // Release WebView <video> MediaCodec decoder immediately before blanking
            wv.evaluateJavascript(
                "try{if(window.__luminaTickTimer){clearInterval(window.__luminaTickTimer);window.__luminaTickTimer=null;}window.__luminaLoopInstalled=false;var mp=document.getElementById('movie_player');if(mp&&mp.stopVideo)mp.stopVideo();var v=document.querySelector('video');if(v){v.pause();v.removeAttribute('src');v.load();}}catch(e){}",
                null
            )
            wv.stopLoading()
            wv.loadUrl("about:blank")
        }
    }

    fun destroy() {
        stop()
        attachedHost = null
        webView?.let { wv ->
            runCatching { (wv.parent as? ViewGroup)?.removeView(wv) }
            runCatching { wv.destroy() }
        }
        webView = null
    }

    private fun evalJs(script: String) {
        webView?.post {
            webView?.evaluateJavascript(script, null)
        }
    }

    private fun buildCssText(filterCss: String, zoomFill: Boolean, captionsOn: Boolean): String {
        val fit = if (zoomFill) "cover" else "contain"
        val captionRule = if (captionsOn) {
            ""
        } else {
            ".ytp-caption-window-container,.captions-text,.caption-window{display:none!important;opacity:0!important;visibility:hidden!important;}"
        }
        return (
            "html,body{margin:0!important;padding:0!important;background:#000!important;width:100%!important;height:100%!important;overflow:hidden!important;user-select:none!important;}" +
                "#player,#movie_player,.html5-video-player,.html5-video-container{width:100vw!important;height:100vh!important;position:fixed!important;inset:0!important;background:#000!important;pointer-events:none!important;}" +
                "#movie_player > :not(.html5-video-container):not(.ytp-error)${if (captionsOn) ":not(.ytp-caption-window-container)" else ""}{display:none!important;opacity:0!important;visibility:hidden!important;pointer-events:none!important;}" +
                "video{width:100vw!important;height:100vh!important;left:0!important;top:0!important;object-fit:$fit!important;filter:$filterCss!important;pointer-events:none!important;}" +
                ".ytp-chrome-top,.ytp-chrome-top-buttons,.ytp-chrome-bottom,.ytp-chrome-controls,.ytp-title,.ytp-title-text,.ytp-title-channel,.ytp-title-link,.ytp-share-button,.ytp-watch-later-button,.ytp-pause-overlay,.ytp-pause-overlay-container,.ytp-scroll-min,.ytp-endscreen-content,.html5-endscreen,.ytp-ce-element,.ytp-ce-covering-overlay,.ytp-cards-button,.ytp-cards-teaser,.ytp-watermark,.ytp-youtube-button,.ytp-gradient-top,.ytp-gradient-bottom,.ytp-bezel,.ytp-bezel-text-wrapper,.ytp-cued-thumbnail-overlay,.ytp-large-play-button,.ytp-spinner,.ytp-paid-content-overlay,.ytp-suggested-action,.ytp-related-videos,.iv-branding,.annotation{display:none!important;opacity:0!important;visibility:hidden!important;pointer-events:none!important;width:0!important;height:0!important;}" +
                captionRule
            )
    }

    private fun buildPreloadScript(): String {
        val css = buildCssText(currentFilterCss, currentZoomFill, currentCaptions)
            .replace("'", "\\'")
        val initialQualityVal = when {
            currentNetworkModeName == "TURBO" -> 1080
            currentNetworkModeName == "DATA_SAVER" -> 360
            measuredKbpsHint in 1..450 -> 240
            measuredKbpsHint in 451..1500 -> 360
            measuredKbpsHint in 1501..3500 -> 720
            else -> 1080
        }
        return """
            (function() {
              try {
                var now = Date.now();
                var q = JSON.stringify({
                  data: JSON.stringify({ quality: $initialQualityVal, previousQuality: 360 }),
                  expiration: now + 2592000000,
                  creation: now
                });
                localStorage.setItem('yt-player-quality', q);
                sessionStorage.setItem('yt-player-quality', q);
                localStorage.setItem('yt-player-caption-display-settings', JSON.stringify({ data: '{}', expiration: now + 2592000000, creation: now }));
                var st = document.getElementById('lumina-hd-css');
                if (!st) {
                  st = document.createElement('style');
                  st.id = 'lumina-hd-css';
                  (document.head || document.documentElement).appendChild(st);
                }
                st.textContent = '$css';
              } catch (e) {}
            })();
        """.trimIndent()
    }

    private fun buildControllerScript(): String {
        val escapedFilter = currentFilterCss.replace("'", "\\'")
        return """
            (function() {
              try {
                var now = Date.now();
                var initQ = ('$currentNetworkModeName' === 'TURBO') ? 1080
                          : (('$currentNetworkModeName' === 'DATA_SAVER') ? 360
                          : (($measuredKbpsHint > 0 && $measuredKbpsHint <= 450) ? 240
                          : (($measuredKbpsHint <= 1500) ? 360 : (($measuredKbpsHint <= 3500) ? 720 : 1080))));
                var qPref = JSON.stringify({
                  data: JSON.stringify({ quality: initQ, previousQuality: 360 }),
                  expiration: now + 2592000000,
                  creation: now
                });
                localStorage.setItem('yt-player-quality', qPref);
                sessionStorage.setItem('yt-player-quality', qPref);
              } catch (e) {}

              var activeFilter = window.__luminaActiveFilter || '$escapedFilter';
              var activeZoom = (typeof window.__luminaActiveZoom === 'boolean') ? window.__luminaActiveZoom : $currentZoomFill;
              var activeCaptions = (typeof window.__luminaActiveCaptions === 'boolean') ? window.__luminaActiveCaptions : $currentCaptions;
              window.__luminaActiveFilter = activeFilter;
              window.__luminaActiveZoom = activeZoom;
              window.__luminaActiveCaptions = activeCaptions;
              window.__luminaThroughputKbps = $measuredKbpsHint;
              window.__luminaNetworkMode = '$currentNetworkModeName';
              window.__luminaUserPaused = $userPaused;

              window.__luminaSetThroughput = function(kbps) {
                window.__luminaThroughputKbps = Number(kbps) || 0;
              };

              window.__luminaSetNetworkMode = function(mode) {
                window.__luminaNetworkMode = mode || 'AUTO';
                window.__luminaForceRangeCheck = true;
              };

              function buildDynamicCss() {
                var fit = window.__luminaActiveZoom ? 'cover' : 'contain';
                var capHide = window.__luminaActiveCaptions ? '' : 'html body .ytp-caption-window-container,html body .captions-text,html body .caption-window{display:none!important;opacity:0!important;visibility:hidden!important;}';
                var notCap = window.__luminaActiveCaptions ? ':not(.ytp-caption-window-container)' : '';
                return 'html,body{margin:0!important;padding:0!important;background:#000!important;width:100%!important;height:100%!important;overflow:hidden!important;user-select:none!important;}' +
                  'html body > :not(#player):not(script):not(style){display:none!important;opacity:0!important;visibility:hidden!important;}' +
                  'html body #player,html body #movie_player,html body .html5-video-player,html body .html5-video-container{width:100vw!important;height:100vh!important;position:fixed!important;inset:0!important;background:#000!important;pointer-events:none!important;}' +
                  'html body #player #movie_player > :not(.html5-video-container):not(.ytp-error)' + notCap + '{display:none!important;opacity:0!important;visibility:hidden!important;pointer-events:none!important;width:0!important;height:0!important;}' +
                  'html body #player #movie_player video{width:100vw!important;height:100vh!important;left:0!important;top:0!important;object-fit:' + fit + '!important;filter:' + window.__luminaActiveFilter + '!important;pointer-events:none!important;}' +
                  'html body .ytp-chrome-top,html body .ytp-chrome-top-buttons,html body .ytp-chrome-bottom,html body .ytp-chrome-controls,html body .ytp-title,html body .ytp-title-text,html body .ytp-title-channel,html body .ytp-title-link,html body .ytp-share-button,html body .ytp-watch-later-button,html body .ytp-pause-overlay,html body .ytp-pause-overlay-container,html body .ytp-scroll-min,html body .ytp-endscreen-content,html body .html5-endscreen,html body .ytp-ce-element,html body .ytp-ce-covering-overlay,html body .ytp-cards-button,html body .ytp-cards-teaser,html body .ytp-watermark,html body .ytp-youtube-button,html body .ytp-gradient-top,html body .ytp-gradient-bottom,html body .ytp-bezel,html body .ytp-bezel-text-wrapper,html body .ytp-cued-thumbnail-overlay,html body .ytp-large-play-button,html body .ytp-spinner,html body .ytp-paid-content-overlay,html body .ytp-suggested-action,html body .ytp-related-videos,html body .iv-branding,html body .annotation{display:none!important;opacity:0!important;visibility:hidden!important;pointer-events:none!important;width:0!important;height:0!important;}' +
                  capHide;
              }

              function ensureStyle() {
                var targetParent = document.head || document.documentElement;
                if (!targetParent) return false;
                var nextCss = buildDynamicCss();
                var st = document.getElementById('lumina-hd-css');
                if (!st) {
                  st = document.createElement('style');
                  st.id = 'lumina-hd-css';
                  targetParent.appendChild(st);
                } else if (targetParent.lastElementChild !== st) {
                  targetParent.appendChild(st);
                }
                if (st.textContent !== nextCss) {
                  st.textContent = nextCss;
                }
                return true;
              }
              ensureStyle();

              window.__luminaSetVisual = function(fCss, zFill) {
                window.__luminaActiveFilter = fCss || 'none';
                window.__luminaActiveZoom = Boolean(zFill);
                ensureStyle();
                var v = document.querySelector('video');
                if (v) {
                  v.style.objectFit = window.__luminaActiveZoom ? 'cover' : 'contain';
                  v.style.filter = window.__luminaActiveFilter;
                }
              };

              window.__luminaPlay = function() {
                window.__luminaUserPaused = false;
                ensureStyle();
                var mp = document.getElementById('movie_player');
                var v = document.querySelector('video');
                if (mp && typeof mp.unMute === 'function') mp.unMute();
                if (mp && typeof mp.setVolume === 'function') mp.setVolume(100);
                if (mp && typeof mp.playVideo === 'function') mp.playVideo();
                if (v && v.paused) v.play().catch(function(){});
              };

              window.__luminaPause = function() {
                window.__luminaUserPaused = true;
                ensureStyle();
                var mp = document.getElementById('movie_player');
                var v = document.querySelector('video');
                if (mp && typeof mp.pauseVideo === 'function') mp.pauseVideo();
                if (v && !v.paused) v.pause();
              };

              window.__luminaResumeIfNeeded = function() {
                if (window.__luminaUserPaused) return;
                var mp = document.getElementById('movie_player');
                var v = document.querySelector('video');
                if (v && v.paused && !v.ended) {
                  if (mp && typeof mp.playVideo === 'function') mp.playVideo();
                  v.play().catch(function(){});
                }
              };

              window.__luminaSeek = function(sec) {
                window.__luminaUserPaused = false;
                ensureStyle();
                var mp = document.getElementById('movie_player');
                if (mp && typeof mp.seekTo === 'function') {
                  mp.seekTo(sec, true);
                  if (typeof mp.playVideo === 'function') mp.playVideo();
                } else {
                  var v = document.querySelector('video');
                  if (v && isFinite(sec)) v.currentTime = sec;
                }
              };

              window.__luminaSetSpeed = function(rate) {
                var mp = document.getElementById('movie_player');
                var v = document.querySelector('video');
                if (mp && typeof mp.setPlaybackRate === 'function') mp.setPlaybackRate(rate);
                if (v) v.playbackRate = rate;
              };

              window.__luminaSetCaptions = function(on) {
                window.__luminaActiveCaptions = Boolean(on);
                ensureStyle();
                var mp = document.getElementById('movie_player');
                if (!mp) return;
                try {
                  if (window.__luminaActiveCaptions) {
                    if (typeof mp.loadModule === 'function') mp.loadModule('captions');
                    var tracks = mp.getOption && mp.getOption('captions', 'tracklist');
                    if (tracks && tracks.length && mp.setOption) {
                      mp.setOption('captions', 'track', tracks[0]);
                    }
                  } else {
                    if (mp.setOption) mp.setOption('captions', 'track', {});
                    if (typeof mp.unloadModule === 'function') mp.unloadModule('captions');
                  }
                } catch (e) {}
              };

              if (window.__luminaLoopInstalled) return;
              window.__luminaLoopInstalled = true;

              var lastQualityPush = 0;
              var autoKickCount = 0;
              var hasStartedPlayback = false;
              var captionsAppliedOnce = false;
              var stallTicks = 0;
              var smoothTicks = 0;
              var currentTierIndex = ($measuredKbpsHint > 3500 || '$currentNetworkModeName' === 'TURBO') ? 4
                                   : (($measuredKbpsHint > 1500) ? 3
                                   : (($measuredKbpsHint > 0 && $measuredKbpsHint <= 450) ? 0 : 2));
              var lastAppliedRangeKey = '';

              function superviseAdaptiveQuality(mp, bufferedAheadSec, isBufferingNow, isPlayingNow) {
                if (!mp || typeof mp.getAvailableQualityLevels !== 'function') return '';
                var levels = mp.getAvailableQualityLevels() || [];
                var realLevels = [];
                for (var i = 0; i < levels.length; i++) {
                  if (levels[i] && levels[i] !== 'auto') realLevels.push(levels[i]);
                }
                if (!realLevels.length) return '';
                var order = ['highres', 'hd2880', 'hd2160', 'hd1440', 'hd1080', 'hd720', 'large', 'medium', 'small', 'tiny'];
                realLevels.sort(function(a, b) {
                  var ia = order.indexOf(a);
                  var ib = order.indexOf(b);
                  return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
                });

                var kbps = Number(window.__luminaThroughputKbps) || 0;
                var mode = window.__luminaNetworkMode || 'AUTO';
                var netCapTier = 4;
                if (mode === 'DATA_SAVER') {
                  netCapTier = (kbps > 0 && kbps <= 450) ? 0 : 1;
                } else if (mode === 'TURBO') {
                  netCapTier = 4;
                } else {
                  if (kbps > 0 && kbps <= 450) netCapTier = 0;
                  else if (kbps > 450 && kbps <= 1100) netCapTier = 1;
                  else if (kbps > 1100 && kbps <= 2500) netCapTier = 2;
                  else if (kbps > 2500 && kbps <= 5000) netCapTier = 3;
                }

                if (isBufferingNow) {
                  stallTicks++;
                  smoothTicks = 0;
                } else if (isPlayingNow) {
                  stallTicks = Math.max(0, stallTicks - 1);
                  smoothTicks++;
                }

                var desiredTier = currentTierIndex;
                if (netCapTier < desiredTier) {
                  desiredTier = netCapTier;
                }
                if (stallTicks >= 8 && desiredTier > 0) {
                  desiredTier = Math.max(0, desiredTier - 1);
                  stallTicks = 0;
                  smoothTicks = 0;
                } else if (smoothTicks >= 10 && bufferedAheadSec >= 2.5 && desiredTier < netCapTier) {
                  desiredTier = Math.min(netCapTier, desiredTier + 1);
                  smoothTicks = 0;
                }

                var nowTs = Date.now();
                var tierChanged = desiredTier !== currentTierIndex;
                var modeForced = Boolean(window.__luminaForceRangeCheck);
                if (modeForced) window.__luminaForceRangeCheck = false;

                // Only force quality range when user explicitly toggles Network Mode (avoid mid-stream 44s SABR resets)
                if (modeForced) {
                  currentTierIndex = desiredTier;
                  lastQualityPush = nowTs;
                  var pickClosest = function(prefList, fallbackVal) {
                    for (var j = 0; j < prefList.length; j++) {
                      if (realLevels.indexOf(prefList[j]) >= 0) return prefList[j];
                    }
                    return fallbackVal;
                  };
                  var minQ = 'tiny';
                  var maxQ = realLevels[0];
                  if (desiredTier === 0) {
                    minQ = pickClosest(['tiny', 'small'], realLevels[realLevels.length - 1]);
                    maxQ = pickClosest(['small', 'tiny', 'medium'], realLevels[realLevels.length - 1]);
                  } else if (desiredTier === 1) {
                    minQ = pickClosest(['small', 'tiny'], realLevels[realLevels.length - 1]);
                    maxQ = pickClosest(['medium', 'small'], realLevels[0]);
                  } else if (desiredTier === 2) {
                    minQ = pickClosest(['medium', 'small'], realLevels[realLevels.length - 1]);
                    maxQ = pickClosest(['large', 'medium'], realLevels[0]);
                  } else if (desiredTier === 3) {
                    minQ = pickClosest(['large', 'medium'], realLevels[realLevels.length - 1]);
                    maxQ = pickClosest(['hd720', 'large'], realLevels[0]);
                  } else {
                    minQ = pickClosest(['hd720', 'large'], realLevels[0]);
                    maxQ = realLevels[0];
                  }
                  var rangeKey = minQ + '..' + maxQ;
                  if (rangeKey !== lastAppliedRangeKey && typeof mp.setPlaybackQualityRange === 'function') {
                    lastAppliedRangeKey = rangeKey;
                    // Use setPlaybackQualityRange ONLY (zero MSE buffer flush -> zero black frame or lag!)
                    mp.setPlaybackQualityRange(minQ, maxQ);
                  }
                }
                var currQ = typeof mp.getPlaybackQuality === 'function' ? mp.getPlaybackQuality() : '';
                return currQ || realLevels[0];
              }

              if (window.__luminaTickTimer) {
                clearInterval(window.__luminaTickTimer);
              }
              window.__luminaTickTimer = setInterval(function() {
                try {
                  var styleOk = ensureStyle();
                  var errEl = document.querySelector('.ytp-error');
                  if (errEl && (errEl.offsetHeight > 0 || (errEl.textContent && errEl.textContent.trim().length > 0)) && window.LuminaYtBridge) {
                    window.LuminaYtBridge.onEmbedError(150);
                    return;
                  }

                  var mp = document.getElementById('movie_player');
                  var adShowing = mp && mp.classList && mp.classList.contains('ad-showing');
                  if (adShowing) {
                    var skip = document.querySelector('.ytp-ad-skip-button, .ytp-skip-ad-button, .ytp-ad-skip-button-modern');
                    if (skip) skip.click();
                  }

                  var v = document.querySelector('video');
                  if (v && !v.paused && v.currentTime > 0.05) {
                    hasStartedPlayback = true;
                  }

                  var bufAhead = 0;
                  if (v && v.buffered && v.buffered.length > 0 && isFinite(v.currentTime)) {
                    bufAhead = Math.max(0, v.buffered.end(v.buffered.length - 1) - v.currentTime);
                  }
                  var playingPre = Boolean(v && !v.paused && !v.ended && v.readyState >= 2);
                  var bufferingPre = Boolean(v && !v.paused && !v.ended && v.readyState < 3);

                  var qStr = '';
                  if (mp && !adShowing) {
                    qStr = superviseAdaptiveQuality(mp, bufAhead, bufferingPre, playingPre);
                    if (!captionsAppliedOnce) {
                      captionsAppliedOnce = true;
                      window.__luminaSetCaptions(window.__luminaActiveCaptions);
                      if (${currentSpeed} !== 1.0) window.__luminaSetSpeed(${currentSpeed});
                    }
                    if (!window.__luminaUserPaused && !adShowing) {
                      if (!hasStartedPlayback && autoKickCount < 45) {
                        autoKickCount++;
                        if (typeof mp.unMute === 'function') mp.unMute();
                        if (typeof mp.setVolume === 'function') mp.setVolume(100);
                        if (typeof mp.playVideo === 'function') mp.playVideo();
                        if (v && v.paused) v.play().catch(function(){});
                      } else if (hasStartedPlayback && v && v.paused && !v.ended && v.readyState >= 2) {
                        // Recover if WebView re-parenting or background timer momentarily paused playback
                        if (typeof mp.playVideo === 'function') mp.playVideo();
                        v.play().catch(function(){});
                      }
                    }
                  }

                  if (!v) return;
                  v.style.objectFit = window.__luminaActiveZoom ? 'cover' : 'contain';
                  v.style.filter = window.__luminaActiveFilter;
                  if (v.muted) { v.muted = false; v.volume = 1.0; }

                  var posMs = !adShowing && isFinite(v.currentTime) ? Math.round(v.currentTime * 1000) : 0;
                  var durMs = !adShowing && isFinite(v.duration) ? Math.round(v.duration * 1000) : 0;
                  var bufMs = 0;
                  if (v.buffered && v.buffered.length > 0 && isFinite(v.duration)) {
                    bufMs = Math.round(v.buffered.end(v.buffered.length - 1) * 1000);
                  }
                  var playing = !v.paused && !v.ended && v.readyState >= 2;
                  var buffering = !v.paused && !v.ended && v.readyState < 3;
                  var ended = hasStartedPlayback && !adShowing && (v.ended || (durMs > 5000 && posMs >= durMs - 250));
                  var vw = v.videoWidth || 0;
                  var vh = v.videoHeight || 0;

                  var hasCaptions = false;
                  if (mp && typeof mp.getOption === 'function') {
                    var tlist = mp.getOption('captions', 'tracklist');
                    hasCaptions = Boolean(tlist && tlist.length > 0);
                  }

                  if (window.LuminaYtBridge) {
                    window.LuminaYtBridge.onTelemetry(
                      posMs, durMs, bufMs, playing, buffering, ended, vw, vh, qStr, hasCaptions, Boolean(styleOk)
                    );
                  }
                } catch (err) {}
              }, 200);
            })();
        """.trimIndent()
    }
}
