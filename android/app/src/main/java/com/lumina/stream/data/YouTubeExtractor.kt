package com.lumina.stream.data

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject

data class ExtractedYouTubeStreams(
    val videoUrl: String,
    val audioUrl: String?,
    val muxedFallbackUrl: String?,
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

            val adaptiveVideos = mutableListOf<Pair<Int, String>>()
            val adaptiveAudios = mutableListOf<Pair<Int, String>>()
            val adaptive = streamingData.optJSONArray("adaptiveFormats")
            if (adaptive != null) {
                for (i in 0 until adaptive.length()) {
                    val f = adaptive.getJSONObject(i)
                    val url = f.optString("url", "")
                    val mime = f.optString("mimeType", "").lowercase()
                    if (url.isBlank()) continue

                    if (mime.startsWith("video/mp4")) {
                        val height = f.optInt("height", 0)
                        if (height in 360..1080) {
                            adaptiveVideos.add(height to url)
                        }
                    } else if (mime.startsWith("audio/mp4")) {
                        val bitrate = f.optInt("bitrate", 0)
                        adaptiveAudios.add(bitrate to url)
                    }
                }
            }

            val bestAudio = adaptiveAudios.maxByOrNull { it.first }?.second
            val maxTargetHeight = if (preferDataSaver) 480 else 1080
            val chosenAdaptiveVideo = adaptiveVideos
                .filter { it.first <= maxTargetHeight }
                .maxByOrNull { it.first }
                ?.second

            if (chosenAdaptiveVideo != null && bestAudio != null) {
                return ExtractedYouTubeStreams(
                    videoUrl = chosenAdaptiveVideo,
                    audioUrl = bestAudio,
                    muxedFallbackUrl = bestMuxed,
                    userAgent = userAgent
                )
            }

            val finalSingle = bestMuxed ?: chosenAdaptiveVideo
                ?: throw IllegalStateException("No playable stream found")

            return ExtractedYouTubeStreams(
                videoUrl = finalSingle,
                audioUrl = null,
                muxedFallbackUrl = bestMuxed,
                userAgent = userAgent
            )
        }
    }
}
