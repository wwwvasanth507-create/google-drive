package com.lumina.stream.data

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject

data class ExtractedYouTubeStreams(
    val videoUrl: String,
    val audioUrl: String?,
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
                "ANDROID_VR",
                VR_UA,
                JSONObject()
                    .put("clientName", "ANDROID_VR")
                    .put("clientVersion", "1.62.27")
                    .put("androidSdkVersion", 32)
                    .put("deviceMake", "Oculus")
                    .put("deviceModel", "Quest 3")
                    .put("osName", "Android")
                    .put("osVersion", "12L")
            ),
            Triple(
                "IOS",
                IOS_UA,
                JSONObject()
                    .put("clientName", "IOS")
                    .put("clientVersion", "20.11.6")
                    .put("deviceMake", "Apple")
                    .put("deviceModel", "iPhone16,2")
                    .put("osName", "iPhone")
                    .put("osVersion", "18_3_2")
            ),
            Triple(
                "ANDROID",
                ANDROID_UA,
                JSONObject()
                    .put("clientName", "ANDROID")
                    .put("clientVersion", "20.10.38")
                    .put("androidSdkVersion", 34)
                    .put("osName", "Android")
                    .put("osVersion", "14")
            )
        )

        var fallbackMuxedUrl: String? = null
        var fallbackUa: String = ANDROID_UA
        for ((_, ua, clientJson) in clients) {
            try {
                // Probe direct adaptive ExoPlayer streams first (no 44s WebView embed stall)
                val res = queryInnerTubeClient(videoId, ua, clientJson, probeAdaptive = true)
                if (fallbackMuxedUrl.isNullOrBlank()) {
                    fallbackMuxedUrl = res.muxedFallbackUrl ?: res.videoUrl
                    fallbackUa = res.userAgent
                }
                if (!res.audioUrl.isNullOrBlank() && res.videoUrl.isNotBlank()) {
                    return ExtractedYouTubeStreams(
                        videoUrl = res.videoUrl,
                        audioUrl = res.audioUrl,
                        muxedFallbackUrl = fallbackMuxedUrl,
                        fallbackVideoUrl = fallbackMuxedUrl,
                        primaryQualityLabel = res.primaryQualityLabel,
                        fallbackQualityLabel = res.fallbackQualityLabel,
                        userAgent = res.userAgent,
                        videoId = videoId,
                        preferWebHdEngine = false
                    )
                }
                val heightNum = res.primaryQualityLabel.removeSuffix("p").toIntOrNull() ?: 0
                if (heightNum >= 720 && res.videoUrl.isNotBlank() && tailProbe206(res.videoUrl, 0L, res.userAgent)) {
                    return ExtractedYouTubeStreams(
                        videoUrl = res.videoUrl,
                        audioUrl = null,
                        muxedFallbackUrl = res.muxedFallbackUrl,
                        fallbackVideoUrl = res.fallbackVideoUrl,
                        primaryQualityLabel = res.primaryQualityLabel,
                        fallbackQualityLabel = res.fallbackQualityLabel,
                        userAgent = res.userAgent,
                        videoId = videoId,
                        preferWebHdEngine = false
                    )
                }
            } catch (_: Throwable) {
                // Continue to next InnerTube client
            }
        }
        if (!fallbackMuxedUrl.isNullOrBlank() && tailProbe206(fallbackMuxedUrl, 0L, fallbackUa)) {
            return ExtractedYouTubeStreams(
                videoUrl = fallbackMuxedUrl,
                audioUrl = null,
                muxedFallbackUrl = fallbackMuxedUrl,
                fallbackVideoUrl = fallbackMuxedUrl,
                primaryQualityLabel = "HD",
                fallbackQualityLabel = "360p",
                userAgent = fallbackUa,
                videoId = videoId,
                preferWebHdEngine = false
            )
        }
        return ExtractedYouTubeStreams(
            videoUrl = fallbackMuxedUrl.orEmpty(),
            audioUrl = null,
            muxedFallbackUrl = fallbackMuxedUrl,
            fallbackVideoUrl = fallbackMuxedUrl,
            primaryQualityLabel = "Auto HD",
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

    private fun tailProbe206(url: String, knownLength: Long, userAgent: String): Boolean {
        var length = knownLength
        if (length <= 0L) {
            val probeReq = Request.Builder()
                .url(url)
                .header("User-Agent", userAgent)
                .header("Accept", "*/*")
                .header("Accept-Encoding", "identity")
                .header("Range", "bytes=0-0")
                .build()
            length = runCatching {
                LuminaNetwork.getClient().newCall(probeReq).execute().use { res ->
                    val cr = res.header("Content-Range").orEmpty()
                    Regex("""bytes\s+\d+-\d+/(\d+)""", RegexOption.IGNORE_CASE)
                        .find(cr)?.groupValues?.getOrNull(1)?.toLongOrNull() ?: 0L
                }
            }.getOrDefault(0L)
        }
        val tailStart = if (length > 2048L) length - 1024L else 0L
        val tailEnd = if (length > 1L) length - 1L else 1023L
        val req = Request.Builder()
            .url(url)
            .header("User-Agent", userAgent)
            .header("Accept", "*/*")
            .header("Accept-Encoding", "identity")
            .header("Range", "bytes=$tailStart-$tailEnd")
            .build()
        return runCatching {
            LuminaNetwork.getClient().newCall(req).execute().use { res ->
                res.isSuccessful || res.code == 206
            }
        }.getOrDefault(false)
    }

    private fun queryInnerTubeClient(
        videoId: String,
        userAgent: String,
        clientJson: JSONObject,
        probeAdaptive: Boolean = false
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

        LuminaNetwork.getClient().newCall(request).execute().use { res ->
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
            val bestMuxed = muxed.maxByOrNull { it.first }?.second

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
                        // Prefer AAC MP4 slightly when close in bitrate for universal hardware HAL support
                        val audioScore = if (mime.startsWith("audio/mp4")) bitrate + 30_000 else bitrate
                        adaptiveAudios.add(Triple(audioScore, clen, url))
                    }
                }
            }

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

            // Verify highest available adaptive tiers when direct ExoPlayer adaptive probing is requested
            if (probeAdaptive && topByTier.isNotEmpty() && bestAudio != null) {
                val audioOk = tailProbe206(bestAudio.third, bestAudio.second, userAgent)
                if (audioOk) {
                    val workingCandidates = topByTier.filter { it.height >= 480 }
                    for (idx in workingCandidates.indices) {
                        val cand = workingCandidates[idx]
                        if (tailProbe206(cand.url, cand.contentLength, userAgent)) {
                            val nextCand = workingCandidates.getOrNull(idx + 1)
                            return ExtractedYouTubeStreams(
                                videoUrl = cand.url,
                                audioUrl = bestAudio.third,
                                muxedFallbackUrl = top1Muxed?.second,
                                fallbackVideoUrl = nextCand?.url,
                                primaryQualityLabel = "${cand.height}p",
                                fallbackQualityLabel = "${nextCand?.height ?: top1Muxed?.first ?: cand.height}p",
                                userAgent = userAgent
                            )
                        }
                    }
                }
            }

            if (top1Muxed != null) {
                return ExtractedYouTubeStreams(
                    videoUrl = top1Muxed.second,
                    audioUrl = null,
                    muxedFallbackUrl = top2Muxed?.second,
                    fallbackVideoUrl = top2Muxed?.second,
                    primaryQualityLabel = "${top1Muxed.first}p",
                    fallbackQualityLabel = "${(top2Muxed ?: top1Muxed).first}p",
                    userAgent = userAgent
                )
            }

            throw IllegalStateException("No playable stream found")
        }
    }
}
