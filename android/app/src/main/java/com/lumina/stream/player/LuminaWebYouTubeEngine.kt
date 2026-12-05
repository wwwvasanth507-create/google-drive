package com.lumina.stream.player

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout

/**
 * On-device Chromium SABR/MSE HD Engine for YouTube videos.
 * Automatically activates when direct adaptive URLs are gated by HTTP 403/PoToken,
 * locking the embedded YouTube player to top available HD/1080p/1440p/4K tiers
 * with seamless re-parenting across Portrait, Fullscreen, MiniPlayer, and PiP.
 */
class LuminaWebYouTubeEngine(
    private val context: Context,
    private val onProgress: (posMs: Long, durMs: Long, bufMs: Long) -> Unit,
    private val onState: (playing: Boolean, buffering: Boolean, ended: Boolean) -> Unit,
    private val onQualityChanged: (label: String) -> Unit,
    private val onCaptionsDetected: (available: Boolean) -> Unit,
    private val onFallbackRequested: (reason: String) -> Unit
) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private var webView: WebView? = null
    private var activeVideoId: String? = null
    private var currentFilterCss: String = "none"
    private var currentZoomFill: Boolean = false
    private var currentSpeed: Float = 1f
    private var currentCaptions: Boolean = false
    private var receivedVideoFrame: Boolean = false
    private var fallbackTriggered: Boolean = false
    private var endedReportedForLoad: Boolean = false

    private val loadWatchdog = Runnable {
        if (activeVideoId != null && !receivedVideoFrame && !fallbackTriggered) {
            fallbackTriggered = true
            onFallbackRequested("HD stream timeout")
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
            hasCaptions: Boolean
        ) {
            mainHandler.post {
                if (activeVideoId == null) return@post
                if (videoHeight > 0 || durMs > 0L) {
                    receivedVideoFrame = true
                    mainHandler.removeCallbacks(loadWatchdog)
                }
                onProgress(posMs.coerceAtLeast(0L), durMs.coerceAtLeast(0L), bufMs.coerceAtLeast(0L))
                val reportEnded = ended && !endedReportedForLoad
                if (reportEnded) endedReportedForLoad = true
                if (!ended) endedReportedForLoad = false
                onState(playing, buffering, reportEnded)
                onCaptionsDetected(hasCaptions)

                val resLabel = when {
                    videoHeight >= 2160 -> "2160p 4K"
                    videoHeight >= 1440 -> "1440p QHD"
                    videoHeight >= 1080 -> "1080p HD"
                    videoHeight >= 720 -> "720p HD"
                    videoHeight > 0 -> "${videoHeight}p"
                    qualityStr == "hd2160" -> "2160p 4K"
                    qualityStr == "hd1440" -> "1440p QHD"
                    qualityStr == "hd1080" -> "1080p HD"
                    qualityStr == "hd720" -> "720p HD"
                    qualityStr == "large" -> "480p"
                    else -> ""
                }
                if (resLabel.isNotBlank()) {
                    onQualityChanged(resLabel)
                }
            }
        }

        @JavascriptInterface
        fun onEmbedError(code: Int) {
            mainHandler.post {
                if (activeVideoId != null && !fallbackTriggered) {
                    fallbackTriggered = true
                    mainHandler.removeCallbacks(loadWatchdog)
                    onFallbackRequested("Embed restricted ($code)")
                }
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled", "ClickableViewAccessibility")
    private fun ensureWebView(): WebView {
        webView?.let { return it }

        return WebView(context.applicationContext).apply {
            setBackgroundColor(Color.BLACK)
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_NEVER
            // Compose VideoViewport layer handles tap, double-tap seek, and swipe-up drawer
            setOnTouchListener { _, _ -> true }

            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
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
            }

            webViewClient = object : WebViewClient() {
                override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                    super.onPageStarted(view, url, favicon)
                    if (url?.contains("youtube.com") == true) {
                        view?.evaluateJavascript(buildPreloadQualityScript(), null)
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
                        fallbackTriggered = true
                        mainHandler.removeCallbacks(loadWatchdog)
                        onFallbackRequested("WebView network error")
                    }
                }
            }
        }.also { webView = it }
    }

    fun attachToHost(container: FrameLayout) {
        val wv = ensureWebView()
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
    }

    fun detachHost(container: FrameLayout) {
        val wv = webView ?: return
        if (wv.parent === container) {
            container.removeView(wv)
        }
    }

    fun loadVideo(
        videoId: String,
        filterCss: String,
        zoomFill: Boolean,
        speed: Float,
        captionsEnabled: Boolean
    ) {
        activeVideoId = videoId
        currentFilterCss = filterCss
        currentZoomFill = zoomFill
        currentSpeed = speed
        currentCaptions = captionsEnabled
        receivedVideoFrame = false
        fallbackTriggered = false
        endedReportedForLoad = false

        mainHandler.removeCallbacks(loadWatchdog)
        mainHandler.postDelayed(loadWatchdog, 14_000L)

        val wv = ensureWebView()
        wv.onResume()
        val ccFlag = if (captionsEnabled) 1 else 0
        val url =
            "https://www.youtube.com/embed/$videoId?autoplay=1&playsinline=1&controls=0&enablejsapi=1&rel=0&iv_load_policy=3&modestbranding=1&fs=0&disablekb=1&cc_load_policy=$ccFlag&vq=hd1080"
        val headers = mapOf("Referer" to "https://com.lumina.stream/")
        wv.loadUrl(url, headers)
    }

    fun reloadCurrent() {
        val vid = activeVideoId ?: return
        loadVideo(vid, currentFilterCss, currentZoomFill, currentSpeed, currentCaptions)
    }

    fun play() {
        evalJs("window.__luminaPlay && window.__luminaPlay();")
    }

    fun pause() {
        evalJs("window.__luminaPause && window.__luminaPause();")
    }

    fun seekToMs(ms: Long) {
        val sec = (ms.coerceAtLeast(0L) / 1000.0)
        endedReportedForLoad = false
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

    fun stop() {
        activeVideoId = null
        mainHandler.removeCallbacks(loadWatchdog)
        webView?.let { wv ->
            wv.stopLoading()
            wv.loadUrl("about:blank")
        }
    }

    fun destroy() {
        stop()
        webView?.let { wv ->
            (wv.parent as? ViewGroup)?.removeView(wv)
            wv.destroy()
        }
        webView = null
    }

    private fun evalJs(script: String) {
        webView?.post {
            webView?.evaluateJavascript(script, null)
        }
    }

    private fun buildPreloadQualityScript(): String {
        return """
            (function() {
              try {
                var now = Date.now();
                var q = JSON.stringify({
                  data: JSON.stringify({ quality: 2160, previousQuality: 1080 }),
                  expiration: now + 2592000000,
                  creation: now
                });
                localStorage.setItem('yt-player-quality', q);
                sessionStorage.setItem('yt-player-quality', q);
              } catch (e) {}
            })();
        """.trimIndent()
    }

    private fun buildControllerScript(): String {
        val escapedFilter = currentFilterCss.replace("'", "\\'")
        val cropMode = if (currentZoomFill) "cover" else "contain"
        return """
            (function() {
              try {
                var now = Date.now();
                var qPref = JSON.stringify({
                  data: JSON.stringify({ quality: 2160, previousQuality: 1080 }),
                  expiration: now + 2592000000,
                  creation: now
                });
                localStorage.setItem('yt-player-quality', qPref);
                sessionStorage.setItem('yt-player-quality', qPref);
              } catch (e) {}

              function ensureStyle(filterCss, zoomFill) {
                var st = document.getElementById('lumina-hd-css');
                if (!st) {
                  st = document.createElement('style');
                  st.id = 'lumina-hd-css';
                  (document.head || document.documentElement).appendChild(st);
                }
                var fit = zoomFill ? 'cover' : 'contain';
                st.textContent =
                  'html,body{margin:0!important;padding:0!important;background:#000!important;width:100%!important;height:100%!important;overflow:hidden!important;}' +
                  '#player,#movie_player,.html5-video-player,.html5-video-container{width:100vw!important;height:100vh!important;position:fixed!important;inset:0!important;background:#000!important;}' +
                  'video{width:100vw!important;height:100vh!important;left:0!important;top:0!important;object-fit:' + fit + '!important;filter:' + filterCss + '!important;}' +
                  '.ytp-chrome-top,.ytp-chrome-bottom,.ytp-gradient-top,.ytp-gradient-bottom,.ytp-pause-overlay,.ytp-endscreen-content,.ytp-ce-element,.ytp-watermark,.ytp-show-cards-title,.ytp-spinner{display:none!important;opacity:0!important;pointer-events:none!important;}';
              }

              var activeFilter = '$escapedFilter';
              var activeZoom = $currentZoomFill;
              ensureStyle(activeFilter, activeZoom);

              window.__luminaSetVisual = function(fCss, zFill) {
                activeFilter = fCss || 'none';
                activeZoom = Boolean(zFill);
                ensureStyle(activeFilter, activeZoom);
                var v = document.querySelector('video');
                if (v) {
                  v.style.objectFit = activeZoom ? 'cover' : 'contain';
                  v.style.filter = activeFilter;
                }
              };

              window.__luminaPlay = function() {
                var mp = document.getElementById('movie_player');
                var v = document.querySelector('video');
                if (mp && typeof mp.unMute === 'function') mp.unMute();
                if (mp && typeof mp.setVolume === 'function') mp.setVolume(100);
                if (mp && typeof mp.playVideo === 'function') mp.playVideo();
                if (v && v.paused) v.play().catch(function(){});
              };

              window.__luminaPause = function() {
                var mp = document.getElementById('movie_player');
                var v = document.querySelector('video');
                if (mp && typeof mp.pauseVideo === 'function') mp.pauseVideo();
                if (v && !v.paused) v.pause();
              };

              window.__luminaSeek = function(sec) {
                var mp = document.getElementById('movie_player');
                var v = document.querySelector('video');
                if (mp && typeof mp.seekTo === 'function') mp.seekTo(sec, true);
                if (v && isFinite(sec)) v.currentTime = sec;
              };

              window.__luminaSetSpeed = function(rate) {
                var mp = document.getElementById('movie_player');
                var v = document.querySelector('video');
                if (mp && typeof mp.setPlaybackRate === 'function') mp.setPlaybackRate(rate);
                if (v) v.playbackRate = rate;
              };

              window.__luminaSetCaptions = function(on) {
                var mp = document.getElementById('movie_player');
                if (!mp) return;
                try {
                  if (on) {
                    if (typeof mp.loadModule === 'function') mp.loadModule('captions');
                    var tracks = mp.getOption && mp.getOption('captions', 'tracklist');
                    if (tracks && tracks.length && mp.setOption) {
                      mp.setOption('captions', 'track', tracks[0]);
                    }
                  } else {
                    if (typeof mp.unloadModule === 'function') mp.unloadModule('captions');
                  }
                } catch (e) {}
              };

              var lastQualityPush = 0;
              var startedPlayOnce = false;

              function lockTopQuality(mp) {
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
                var best = realLevels[0];
                var floor = realLevels.indexOf('hd1080') >= 0 ? 'hd1080'
                          : (realLevels.indexOf('hd720') >= 0 ? 'hd720' : best);
                var nowTs = Date.now();
                var currQ = typeof mp.getPlaybackQuality === 'function' ? mp.getPlaybackQuality() : '';
                if (currQ !== best || nowTs - lastQualityPush > 2500) {
                  lastQualityPush = nowTs;
                  if (typeof mp.setPlaybackQualityRange === 'function') {
                    mp.setPlaybackQualityRange(floor, best);
                  }
                  if (typeof mp.setPlaybackQuality === 'function') {
                    mp.setPlaybackQuality(best);
                  }
                }
                return currQ || best;
              }

              if (window.__luminaTickTimer) {
                clearInterval(window.__luminaTickTimer);
              }
              window.__luminaTickTimer = setInterval(function() {
                try {
                  var errEl = document.querySelector('.ytp-error');
                  if (errEl && errEl.offsetHeight > 0 && window.LuminaYtBridge) {
                    window.LuminaYtBridge.onEmbedError(150);
                    return;
                  }

                  var mp = document.getElementById('movie_player');
                  var adShowing = mp && mp.classList && mp.classList.contains('ad-showing');
                  if (adShowing) {
                    var skip = document.querySelector('.ytp-ad-skip-button, .ytp-skip-ad-button, .ytp-ad-skip-button-modern');
                    if (skip) skip.click();
                  }

                  var qStr = '';
                  if (mp && !adShowing) {
                    qStr = lockTopQuality(mp);
                    if (!startedPlayOnce) {
                      startedPlayOnce = true;
                      if (typeof mp.unMute === 'function') mp.unMute();
                      if (typeof mp.setVolume === 'function') mp.setVolume(100);
                      if (typeof mp.playVideo === 'function') mp.playVideo();
                      if (${currentCaptions}) window.__luminaSetCaptions(true);
                      if (${currentSpeed} !== 1.0) window.__luminaSetSpeed(${currentSpeed});
                    }
                  }

                  var v = document.querySelector('video');
                  if (!v) return;
                  v.style.objectFit = activeZoom ? 'cover' : 'contain';
                  v.style.filter = activeFilter;
                  if (v.muted) { v.muted = false; v.volume = 1.0; }

                  var posMs = !adShowing && isFinite(v.currentTime) ? Math.round(v.currentTime * 1000) : 0;
                  var durMs = !adShowing && isFinite(v.duration) ? Math.round(v.duration * 1000) : 0;
                  var bufMs = 0;
                  if (v.buffered && v.buffered.length > 0 && isFinite(v.duration)) {
                    bufMs = Math.round(v.buffered.end(v.buffered.length - 1) * 1000);
                  }
                  var playing = !v.paused && !v.ended && v.readyState >= 2;
                  var buffering = !v.paused && !v.ended && v.readyState < 3;
                  var ended = !adShowing && (v.ended || (durMs > 5000 && posMs >= durMs - 250));
                  var vw = v.videoWidth || 0;
                  var vh = v.videoHeight || 0;

                  var hasCaptions = false;
                  if (mp && typeof mp.getOption === 'function') {
                    var tlist = mp.getOption('captions', 'tracklist');
                    hasCaptions = Boolean(tlist && tlist.length > 0);
                  }

                  if (window.LuminaYtBridge) {
                    window.LuminaYtBridge.onTelemetry(
                      posMs, durMs, bufMs, playing, buffering, ended, vw, vh, qStr, hasCaptions
                    );
                  }
                } catch (err) {}
              }, 250);
            })();
        """.trimIndent()
    }
}
