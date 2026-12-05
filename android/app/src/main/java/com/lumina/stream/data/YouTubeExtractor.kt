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
    val userAgent: String
)

object YouTubeExtractor {

    private const val ANDROID_UA =
        "com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip"
    private const val IOS_UA =
        "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)"
    private const val VR_UA =
        "com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12; en_US) gzip"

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
                "ANDROID",
                ANDROID_UA,
                JSONObject()
                    .put("clientName", "ANDROID")
                    .put("clientVersion", "20.10.38")
                    .put("androidSdkVersion", 34)
                    .put("osName", "Android")
                    .put("osVersion", "14")
            ),
            Triple(
                "IOS",
                IOS_UA,
                JSONObject()
                    .put("clientName", "IOS")
                    .put("clientVersion", "20.10.4")
                    .put("deviceMake", "Apple")
                    .put("deviceModel", "iPhone16,2")
                    .put("osName", "iPhone")
                    .put("osVersion", "18.3.2")
            ),
            Triple(
                "ANDROID_VR",
                VR_UA,
                JSONObject()
                    .put("clientName", "ANDROID_VR")
                    .put("clientVersion", "1.60.19")
                    .put("androidSdkVersion", 32)
                    .put("osName", "Android")
                    .put("osVersion", "12")
            )
        )

        var lastError: Throwable? = null
        for ((_, ua, clientJson) in clients) {
            try {
                return queryInnerTubeClient(videoId, ua, clientJson, preferDataSaver)
            } catch (t: Throwable) {
                lastError = t
            }
        }
        throw (lastError ?: IllegalStateException("Stream unavailable"))
    }

    private data class AdaptiveCandidate(
        val height: Int,
        val fps: Int,
        val codecRank: Int,
        val bitrate: Int,
        val url: String
    )

    private fun queryInnerTubeClient(
        videoId: String,
        userAgent: String,
        clientJson: JSONObject,
        preferDataSaver: Boolean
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
            val adaptiveAudios = mutableListOf<Pair<Int, String>>()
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
                        if (height >= 360) {
                            adaptiveVideos.add(AdaptiveCandidate(height, fps, codecRank, bitrate, url))
                        }
                    } else if (mime.startsWith("audio/mp4") || mime.startsWith("audio/webm")) {
                        val bitrate = f.optInt("bitrate", 0)
                        // Prefer AAC MP4 slightly when close in bitrate for universal hardware HAL support
                        val audioScore = if (mime.startsWith("audio/mp4")) bitrate + 30_000 else bitrate
                        adaptiveAudios.add(audioScore to url)
                    }
                }
            }

            // Pick the highest-resolution complete progressive stream first so playback
            // never hits YouTube's PO-token HTTP 403 cutoff partway through the track.
            val muxedSorted = muxed.sortedByDescending { it.first }
            val top1Muxed = muxedSorted.getOrNull(0)
            val top2Muxed = muxedSorted.getOrNull(1)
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

            // If no progressive stream exists on this client, pick strictly from the top 2 adaptive tiers.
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

            val top1 = topByTier.getOrNull(0)
            val top2 = topByTier.getOrNull(1)
            val bestAudio = adaptiveAudios.maxByOrNull { it.first }?.second

            val primary = top1 ?: throw IllegalStateException("No playable stream found")
            val secondary = top2 ?: primary

            return ExtractedYouTubeStreams(
                videoUrl = primary.url,
                audioUrl = bestAudio,
                muxedFallbackUrl = secondary.url,
                fallbackVideoUrl = secondary.url,
                primaryQualityLabel = "${primary.height}p",
                fallbackQualityLabel = "${secondary.height}p",
                userAgent = userAgent
            )
        }
    }
}
