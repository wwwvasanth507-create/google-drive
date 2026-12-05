package com.lumina.stream.data

import androidx.media3.common.MimeTypes
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder

data class ExtractedDriveStream(
    val primaryUrl: String,
    val primaryMimeType: String?,
    val fallbackUrl: String,
    val fallbackMimeType: String?,
    val qualityLabel: String
)

/**
 * Resolves Google Drive video streams via Drive's official playback API (adaptive multi-quality
 * HLS + progressive MP4 transcodes, immune to raw download quota limits) with raw UC download
 * fallback for non-transcoded or newly uploaded files.
 */
object GoogleDriveExtractor {

    private const val WORKSPACE_VIDEO_API_KEY = "AIzaSyDVQw45DwoYh632gvsP5vPDqEKvb-Ywnb8"

    fun extractDriveId(input: String): String? {
        val clean = input.trim()
        if (clean.isEmpty()) return null
        val match = Regex("""(?:/file/d/|/d/|[?&]id=)([a-zA-Z0-9_-]{10,120})""").find(clean)
        if (match != null) return match.groupValues[1]
        if (Regex("""^[a-zA-Z0-9_-]{20,120}$""").matches(clean) && !clean.contains("http")) {
            return clean
        }
        return null
    }

    fun resolveDriveStream(fileId: String, preferDataSaver: Boolean = false): ExtractedDriveStream {
        val encodedId = URLEncoder.encode(fileId.trim(), "UTF-8")
        // Start from drive.google.com/uc WITHOUT confirm=t so Drive issues a fresh virus-scan uuid when needed
        val rawUcUrl = "https://drive.google.com/uc?export=download&id=$encodedId"

        val playbackResult = runCatching {
            val apiUrl = "https://workspacevideo-pa.googleapis.com/v1/drive/media/$encodedId/playback?key=$WORKSPACE_VIDEO_API_KEY"
            val req = Request.Builder()
                .url(apiUrl)
                .header("User-Agent", CatalogRepository.PLAYER_USER_AGENT)
                .header("Referer", "https://drive.google.com/")
                .header("Origin", "https://drive.google.com")
                .header("Accept", "application/json")
                .build()

            LuminaNetwork.getClient().newCall(req).execute().use { res ->
                if (!res.isSuccessful) return@runCatching null
                val body = res.body?.string().orEmpty()
                if (body.isBlank()) return@runCatching null
                parsePlaybackJson(body, rawUcUrl, preferDataSaver)
            }
        }.getOrNull()

        if (playbackResult != null) {
            return playbackResult
        }

        return ExtractedDriveStream(
            primaryUrl = rawUcUrl,
            primaryMimeType = null,
            fallbackUrl = rawUcUrl,
            fallbackMimeType = null,
            qualityLabel = "HD"
        )
    }

    private fun parsePlaybackJson(
        rawJson: String,
        rawUcUrl: String,
        preferDataSaver: Boolean
    ): ExtractedDriveStream? {
        val root = JSONObject(rawJson)
        val msd = root.optJSONObject("mediaStreamingData") ?: return null
        val hlsUrl = msd.optString("hlsManifestUrl", "").trim()

        val formats = mutableListOf<Pair<Int, String>>()
        val serializedPlayer = msd.optString("serializedHouseBrandPlayerResponse", "").trim()
        if (serializedPlayer.isNotBlank()) {
            runCatching {
                val pr = JSONObject(serializedPlayer)
                val sd = pr.optJSONObject("streamingData")
                collectFormats(sd?.optJSONArray("formats"), formats)
                val maxAdaptiveHeight = collectMaxHeight(sd?.optJSONArray("adaptiveFormats"))
                if (maxAdaptiveHeight > 0 && formats.none { it.first >= maxAdaptiveHeight }) {
                    // Track max resolution present in HLS/adaptive variants for badge labeling
                    formats.add(maxAdaptiveHeight to "")
                }
            }
        }

        val formatStreaming = msd.optJSONObject("formatStreamingData")
        collectFormats(formatStreaming?.optJSONArray("progressiveTranscodes"), formats)

        val playableProgressive = formats.filter { it.second.isNotBlank() }.sortedByDescending { it.first }
        val maxHeight = formats.maxOfOrNull { it.first } ?: 0
        val bestQualityLabel = formatQualityFromDim(maxHeight)
        val bestProgressive = if (preferDataSaver) {
            playableProgressive.lastOrNull()?.second
        } else {
            playableProgressive.firstOrNull()?.second
        }

        return when {
            hlsUrl.isNotBlank() -> ExtractedDriveStream(
                primaryUrl = hlsUrl,
                primaryMimeType = MimeTypes.APPLICATION_M3U8,
                fallbackUrl = bestProgressive ?: rawUcUrl,
                fallbackMimeType = if (bestProgressive != null) MimeTypes.VIDEO_MP4 else null,
                qualityLabel = bestQualityLabel
            )
            bestProgressive != null -> ExtractedDriveStream(
                primaryUrl = bestProgressive,
                primaryMimeType = MimeTypes.VIDEO_MP4,
                fallbackUrl = rawUcUrl,
                fallbackMimeType = null,
                qualityLabel = bestQualityLabel
            )
            else -> null
        }
    }

    private fun collectFormats(arr: JSONArray?, out: MutableList<Pair<Int, String>>) {
        if (arr == null) return
        for (i in 0 until arr.length()) {
            val f = arr.optJSONObject(i) ?: continue
            val url = f.optString("url", "").trim()
            if (url.isBlank()) continue
            val mime = f.optString("mimeType", "").lowercase()
            if (mime.isNotBlank() && !mime.contains("video/")) continue
            val w = f.optInt("width", 0)
            val h = f.optInt("height", 0)
            val normH = normalizeCinemaHeight(w, h)
            out.add(normH to url)
        }
    }

    private fun collectMaxHeight(arr: JSONArray?): Int {
        if (arr == null) return 0
        var best = 0
        for (i in 0 until arr.length()) {
            val f = arr.optJSONObject(i) ?: continue
            val mime = f.optString("mimeType", "").lowercase()
            if (!mime.startsWith("video/")) continue
            val w = f.optInt("width", 0)
            val h = f.optInt("height", 0)
            best = maxOf(best, normalizeCinemaHeight(w, h))
        }
        return best
    }

    private fun normalizeCinemaHeight(width: Int, height: Int): Int = when {
        height >= 2100 || width >= 3800 -> 2160
        height >= 1400 || width >= 2500 -> 1440
        height >= 1000 || width >= 1900 -> 1080
        height >= 700 || width >= 1260 -> 720
        height >= 460 || width >= 840 -> 480
        height >= 340 || width >= 620 -> 360
        height > 0 -> height
        else -> 0
    }

    private fun formatQualityFromDim(height: Int): String = when {
        height >= 2160 -> "4K"
        height >= 720 -> "${height}p"
        height > 0 -> "${height}p"
        else -> "Auto HD"
    }
}
