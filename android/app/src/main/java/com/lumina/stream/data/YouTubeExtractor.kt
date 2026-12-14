package com.lumina.stream.data

import androidx.media3.common.MimeTypes
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

data class ExtractedYouTubeStreams(
    val videoUrl: String,
    val audioUrl: String?,
    val mimeType: String? = null,
    val muxedFallbackUrl: String? = null,
    val fallbackVideoUrl: String? = null,
    val primaryQualityLabel: String = "HD",
    val fallbackQualityLabel: String = "HD",
    val userAgent: String,
    val videoId: String = "",
    val preferWebHdEngine: Boolean = false
)

object YouTubeExtractor {

    private const val VR_UA =
        "com.google.android.apps.youtube.vr.oculus/1.62.27 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip"
    private const val ANDROID_UA =
        "com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip"
    private const val IOS_UA =
        "com.google.ios.youtube/20.11.6 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)"

    private val YT_ID_REGEX = Regex("^[a-zA-Z0-9_-]{11}$")

    private val probeClient: OkHttpClient by lazy {
        LuminaNetwork.getClient().newBuilder()
            .connectTimeout(3, TimeUnit.SECONDS)
            .readTimeout(4, TimeUnit.SECONDS)
            .writeTimeout(3, TimeUnit.SECONDS)
            .build()
    }

    fun extractVideoId(input: String): String? {
        val trimmed = input.trim()
        if (trimmed.isEmpty()) return null
        if (YT_ID_REGEX.matches(trimmed)) return trimmed

        val regex = Regex(
            """(?:youtube\.com/watch\?(?:.*&)?v=|youtu\.be/|youtube\.com/shorts/|youtube\.com/live/|youtube\.com/embed/)([a-zA-Z0-9_-]{11})"""
        )
        return regex.find(trimmed)?.groupValues?.getOrNull(1)
    }

    fun isYouTubeUrl(input: String): Boolean {
        val lower = input.lowercase()
        return lower.contains("youtube.com/") || lower.contains("youtu.be/")
    }

    fun resolveDirectStreams(videoIdOrUrl: String, preferDataSaver: Boolean = false): ExtractedYouTubeStreams {
        val videoId = extractVideoId(videoIdOrUrl)
            ?: throw IllegalArgumentException("Invalid stream reference")

        val clients = listOf(
            Triple(
                "IOS",
                false,
                IOS_UA to JSONObject()
                    .put("clientName", "IOS")
                    .put("clientVersion", "20.11.6")
                    .put("deviceMake", "Apple")
                    .put("deviceModel", "iPhone16,2")
                    .put("osName", "iPhone")
                    .put("osVersion", "18_3_2")
            ),
            Triple(
                "ANDROID_VR",
                true,
                VR_UA to JSONObject()
                    .put("clientName", "ANDROID_VR")
                    .put("clientVersion", "1.62.27")
                    .put("androidSdkVersion", 32)
                    .put("deviceMake", "Oculus")
                    .put("deviceModel", "Quest 3")
                    .put("osName", "Android")
                    .put("osVersion", "12L")
            ),
            Triple(
                "ANDROID",
                false,
                ANDROID_UA to JSONObject()
                    .put("clientName", "ANDROID")
                    .put("clientVersion", "20.10.38")
                    .put("androidSdkVersion", 34)
                    .put("osName", "Android")
                    .put("osVersion", "14")
            )
        )

        var fallbackMuxedUrl: String? = null
        var fallbackUa: String = ANDROID_UA
        var bestHeight = 0
        for ((_, probeAdaptive, uaAndClient) in clients) {
            val (ua, clientJson) = uaAndClient
            try {
                val res = queryInnerTubeClient(
                    videoId = videoId,
                    userAgent = ua,
                    clientJson = clientJson,
                    probeAdaptive = probeAdaptive,
                    preferDataSaver = preferDataSaver
                )
                if (!res.preferWebHdEngine && res.videoUrl.isNotBlank()) {
                    return res
                }
                val candidateUrl = res.muxedFallbackUrl ?: res.videoUrl
                if (fallbackMuxedUrl.isNullOrBlank() && candidateUrl.isNotBlank()) {
                    fallbackMuxedUrl = candidateUrl
                    fallbackUa = res.userAgent
                    bestHeight = res.primaryQualityLabel.removeSuffix("p").toIntOrNull() ?: 0
                }
            } catch (_: Throwable) {
                // Continue to next InnerTube client
            }
        }
        return ExtractedYouTubeStreams(
            videoUrl = fallbackMuxedUrl.orEmpty(),
            audioUrl = null,
            mimeType = null,
            muxedFallbackUrl = fallbackMuxedUrl,
            fallbackVideoUrl = fallbackMuxedUrl,
            primaryQualityLabel = if (bestHeight >= 720) "${bestHeight}p" else "Auto HD",
            fallbackQualityLabel = "360p",
            userAgent = fallbackUa,
            videoId = videoId,
            preferWebHdEngine = true
        )
    }

    private data class AdaptiveCandidate(
        val height: Int,
        val fps: Int,
        val codecRank: Int,
        val bitrate: Int,
        val contentLength: Long,
        val url: String
    )

    private fun extractContentLength(f: JSONObject, url: String): Long {
        val jsonLen = f.optString("contentLength", "").toLongOrNull() ?: 0L
        if (jsonLen > 0L) return jsonLen
        val queryLen = Regex("""[?&]clen=(\d+)""").find(url)?.groupValues?.getOrNull(1)?.toLongOrNull()
        if (queryLen != null && queryLen > 0L) return queryLen
        return 0L
    }

    private fun quickManifestOk(url: String, userAgent: String): Boolean {
        val req = Request.Builder()
            .url(url)
            .header("User-Agent", userAgent)
            .header("Accept", "*/*")
            .build()
        return runCatching {
            probeClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return@use false
                val firstLine = res.body?.source()?.readUtf8Line().orEmpty()
                firstLine.contains("#EXTM3U")
            }
        }.getOrDefault(false)
    }

    private fun quickHeadRangeOk(url: String, userAgent: String): Boolean {
        val req = Request.Builder()
            .url(url)
            .header("User-Agent", userAgent)
            .header("Accept", "*/*")
            .header("Accept-Encoding", "identity")
            .header("Range", "bytes=0-1023")
            .build()
        return runCatching {
            probeClient.newCall(req).execute().use { res ->
                res.isSuccessful || res.code == 206
            }
        }.getOrDefault(false)
    }

    private fun queryInnerTubeClient(
        videoId: String,
        userAgent: String,
        clientJson: JSONObject,
        probeAdaptive: Boolean = false,
        preferDataSaver: Boolean = false
    ): ExtractedYouTubeStreams {
        val payload = JSONObject().apply {
            put("videoId", videoId)
            put("context", JSONObject().put("client", clientJson))
        }

        val request = Request.Builder()
            .url("https://www.youtube.com/youtubei/v1/player?prettyPrint=false")
            .header("Content-Type", "application/json")
            .header("User-Agent", userAgent)
            .post(payload.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
            .build()

        probeClient.newCall(request).execute().use { res ->
            if (!res.isSuccessful) {
                throw IllegalStateException("Resolver HTTP ${res.code}")
            }
            val body = res.body?.string() ?: throw IllegalStateException("Empty response")
            val json = JSONObject(body)
            val status = json.optJSONObject("playabilityStatus")?.optString("status", "")
            if (status != "OK") {
                throw IllegalStateException("Unplayable ($status)")
            }
            val streamingData = json.optJSONObject("streamingData")
                ?: throw IllegalStateException("Missing streamingData")

            val hlsManifestUrl = streamingData.optString("hlsManifestUrl", "")
            if (hlsManifestUrl.isNotBlank() && quickManifestOk(hlsManifestUrl, userAgent)) {
                return ExtractedYouTubeStreams(
                    videoUrl = hlsManifestUrl,
                    audioUrl = null,
                    mimeType = MimeTypes.APPLICATION_M3U8,
                    muxedFallbackUrl = null,
                    fallbackVideoUrl = null,
                    primaryQualityLabel = "Auto HD",
                    fallbackQualityLabel = "360p",
                    userAgent = userAgent,
                    videoId = videoId,
                    preferWebHdEngine = false
                )
            }

            val muxed = mutableListOf<Pair<Int, String>>()
            val formats = streamingData.optJSONArray("formats")
            if (formats != null) {
                for (i in 0 until formats.length()) {
                    val f = formats.getJSONObject(i)
                    val url = f.optString("url", "")
                    val height = f.optInt("height", 360)
                    if (url.isNotBlank()) muxed.add(height to url)
                }
            }

            val adaptiveVideos = mutableListOf<AdaptiveCandidate>()
            val adaptiveAudios = mutableListOf<Triple<Int, Long, String>>()
            val adaptive = streamingData.optJSONArray("adaptiveFormats")
            if (adaptive != null) {
                for (i in 0 until adaptive.length()) {
                    val f = adaptive.getJSONObject(i)
                    val url = f.optString("url", "")
                    val mime = f.optString("mimeType", "").lowercase()
                    if (url.isBlank()) continue

                    if (mime.startsWith("video/mp4") || mime.startsWith("video/webm")) {
                        val height = f.optInt("height", 0)
                        val fps = f.optInt("fps", 30)
                        val bitrate = f.optInt("bitrate", 0)
                        // Rank universal hardware codecs first at a given height (avc1 > vp9 > others > av01)
                        val codecRank = when {
                            mime.contains("avc1") -> 3
                            mime.contains("vp9") || mime.contains("vp09") -> 2
                            mime.contains("av01") -> 0
                            else -> 1
                        }
                        val clen = extractContentLength(f, url)
                        if (height >= 360) {
                            adaptiveVideos.add(AdaptiveCandidate(height, fps, codecRank, bitrate, clen, url))
                        }
                    } else if (mime.startsWith("audio/mp4") || mime.startsWith("audio/webm")) {
                        val bitrate = f.optInt("bitrate", 0)
                        val clen = extractContentLength(f, url)
                        val audioScore = if (mime.startsWith("audio/mp4")) bitrate + 30_000 else bitrate
                        adaptiveAudios.add(Triple(audioScore, clen, url))
                    }
                }
            }

            val capHeight = if (preferDataSaver) 480 else 1080
            val topByTier = adaptiveVideos
                .groupBy { it.height }
                .values
                .map { tierList ->
                    tierList.maxWithOrNull(
                        compareBy<AdaptiveCandidate> { it.codecRank }
                            .thenBy { it.fps }
                            .thenBy { it.bitrate }
                    )!!
                }
                .sortedByDescending { it.height }

            val bestAudio = adaptiveAudios.maxByOrNull { it.first }
            val muxedSorted = muxed.sortedByDescending { it.first }
            val top1Muxed = muxedSorted.getOrNull(0)
            val top2Muxed = muxedSorted.getOrNull(1)

            // Fast single-range verify (at most 2 candidates) so startup stays well under 3s
            if (probeAdaptive && topByTier.isNotEmpty() && bestAudio != null) {
                if (quickHeadRangeOk(bestAudio.third, userAgent)) {
                    val capped = topByTier.filter { it.height in 480..capHeight }.ifEmpty { topByTier }
                    for (cand in capped.take(2)) {
                        if (quickHeadRangeOk(cand.url, userAgent)) {
                            return ExtractedYouTubeStreams(
                                videoUrl = cand.url,
                                audioUrl = bestAudio.third,
                                mimeType = null,
                                muxedFallbackUrl = top1Muxed?.second,
                                fallbackVideoUrl = top1Muxed?.second,
                                primaryQualityLabel = "${cand.height}p",
                                fallbackQualityLabel = "${top1Muxed?.first ?: 360}p",
                                userAgent = userAgent,
                                videoId = videoId,
                                preferWebHdEngine = false
                            )
                        }
                    }
                }
            }

            if (top1Muxed != null && quickHeadRangeOk(top1Muxed.second, userAgent)) {
                return ExtractedYouTubeStreams(
                    videoUrl = top1Muxed.second,
                    audioUrl = null,
                    mimeType = null,
                    muxedFallbackUrl = top2Muxed?.second,
                    fallbackVideoUrl = top2Muxed?.second,
                    primaryQualityLabel = "${top1Muxed.first}p",
                    fallbackQualityLabel = "${(top2Muxed ?: top1Muxed).first}p",
                    userAgent = userAgent,
                    videoId = videoId,
                    preferWebHdEngine = false
                )
            }

            throw IllegalStateException("No playable native stream found")
        }
    }
}
