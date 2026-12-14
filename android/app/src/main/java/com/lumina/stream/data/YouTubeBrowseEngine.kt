package com.lumina.stream.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap

data class YouTubeVideoItem(
    val videoId: String,
    val title: String,
    val channelName: String,
    val channelAvatarUrl: String = "",
    val durationText: String = "",
    val viewCountText: String = "",
    val publishedText: String = "",
    val thumbnailUrl: String = "https://i.ytimg.com/vi/$videoId/hqdefault.jpg",
    val isLive: Boolean = false,
    val isShort: Boolean = false,
    val description: String = ""
) {
    fun toMediaItem(categoryOverride: String = "YouTube"): MediaItem {
        val metaParts = listOfNotNull(
            channelName.takeIf { it.isNotBlank() },
            viewCountText.takeIf { it.isNotBlank() },
            publishedText.takeIf { it.isNotBlank() }
        )
        return MediaItem(
            slug = "yt-$videoId",
            title = title.ifBlank { "YouTube Video" },
            subtitle = metaParts.joinToString(" • ").ifBlank { "In-App YouTube HD" },
            description = description.ifBlank { "Streaming directly inside LUMINA Player from $channelName" },
            category = categoryOverride,
            badge = if (isLive) "LIVE" else channelName.ifBlank { "YOUTUBE" },
            year = publishedText.ifBlank { "2026" },
            durationLabel = if (isLive) "LIVE" else durationText.ifBlank { "HD" },
            quality = "Auto HD",
            sizeLabel = "In-App Stream",
            formatNote = "YouTube Adaptive HD",
            posterUrl = thumbnailUrl.ifBlank { "https://i.ytimg.com/vi/$videoId/hqdefault.jpg" },
            bannerUrl = "https://i.ytimg.com/vi/$videoId/maxresdefault.jpg",
            directUrl = "https://www.youtube.com/watch?v=$videoId",
            tags = listOf("YouTube", channelName, categoryOverride).filter { it.isNotBlank() }.distinct(),
            chapters = emptyList()
        )
    }

    fun toCatalogShow(categoryOverride: String = "YouTube"): CatalogShow {
        val media = toMediaItem(categoryOverride)
        return CatalogShow(
            id = media.slug,
            title = media.title,
            subtitle = media.subtitle,
            category = media.category,
            posterUrl = media.posterUrl,
            bannerUrl = media.bannerUrl,
            quality = media.quality,
            episodes = listOf(media),
            seasons = mapOf(1 to listOf(media)),
            isSeries = false
        )
    }
}

data class YouTubeWatchDetails(
    val currentVideo: YouTubeVideoItem?,
    val relatedVideos: List<YouTubeVideoItem>
)

object YouTubeBrowseEngine {

    private const val WEB_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36"
    private const val WEB_CLIENT_VERSION = "2.20250522.01.00"

    private val feedCache = ConcurrentHashMap<String, Pair<Long, List<YouTubeVideoItem>>>()
    private val relatedCache = ConcurrentHashMap<String, Pair<Long, YouTubeWatchDetails>>()
    private const val FEED_CACHE_TTL_MS = 3 * 60 * 1000L

    val FEED_CATEGORIES = listOf(
        "All",
        "Shorts",
        "Trending",
        "Tamil",
        "Music",
        "Movies",
        "Gaming",
        "Live",
        "Tech",
        "Anime",
        "Podcasts"
    )

    private fun webContext(): JSONObject {
        return JSONObject().put(
            "client",
            JSONObject()
                .put("clientName", "WEB")
                .put("clientVersion", WEB_CLIENT_VERSION)
                .put("hl", "en")
                .put("gl", "IN")
                .put("utcOffsetMinutes", 330)
        )
    }

    private fun postInnerTube(endpoint: String, body: JSONObject): JSONObject {
        body.put("context", webContext())
        val payloadBytes = body.toString().toRequestBody("application/json; charset=utf-8".toMediaType())
        var lastError: Throwable? = null
        for (attempt in 0..2) {
            try {
                val req = Request.Builder()
                    .url("https://www.youtube.com/youtubei/v1/$endpoint?prettyPrint=false")
                    .header("Content-Type", "application/json")
                    .header("User-Agent", WEB_UA)
                    .header("Origin", "https://www.youtube.com")
                    .header("Referer", "https://www.youtube.com/")
                    .header("X-YouTube-Client-Name", "1")
                    .header("X-YouTube-Client-Version", WEB_CLIENT_VERSION)
                    .post(payloadBytes)
                    .build()

                LuminaNetwork.getClient().newCall(req).execute().use { res ->
                    if (!res.isSuccessful) {
                        throw IllegalStateException("YouTube InnerTube HTTP ${res.code}")
                    }
                    val text = res.body?.string().orEmpty()
                    return JSONObject(text)
                }
            } catch (t: Throwable) {
                lastError = t
                if (attempt < 2) {
                    runCatching { Thread.sleep(350L * (attempt + 1)) }
                }
            }
        }
        throw lastError ?: IllegalStateException("Network request failed")
    }

    suspend fun fetchSuggestions(query: String): List<String> = withContext(Dispatchers.IO) {
        val clean = query.trim()
        if (clean.length < 2) return@withContext emptyList()
        runCatching {
            val encoded = URLEncoder.encode(clean, "UTF-8")
            val url = "https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&q=$encoded"
            val req = Request.Builder()
                .url(url)
                .header("User-Agent", WEB_UA)
                .build()
            LuminaNetwork.getClient().newCall(req).execute().use { res ->
                if (!res.isSuccessful) return@use emptyList()
                val arr = JSONArray(res.body?.string().orEmpty())
                val items = arr.optJSONArray(1) ?: return@use emptyList()
                buildList {
                    for (i in 0 until minOf(items.length(), 8)) {
                        val s = items.optString(i).trim()
                        if (s.isNotBlank()) add(s)
                    }
                }
            }
        }.getOrElse { emptyList() }
    }

    suspend fun fetchFeed(category: String, forceRefresh: Boolean = false): Result<List<YouTubeVideoItem>> =
        withContext(Dispatchers.IO) {
            runCatching {
                val key = category.trim().ifBlank { "All" }
                if (!forceRefresh) {
                    val cached = feedCache[key]
                    if (cached != null && (System.currentTimeMillis() - cached.first) < FEED_CACHE_TTL_MS) {
                        return@runCatching cached.second
                    }
                }

                val list = when (key.lowercase()) {
                    "all" -> {
                        val homeItems = runCatching {
                            val json = postInnerTube("browse", JSONObject().put("browseId", "FEwhat_to_watch"))
                            extractVideosFromTree(json)
                        }.getOrElse { emptyList() }
                        val trendingItems = if (homeItems.size < 8) {
                            runCatching {
                                val json = postInnerTube("browse", JSONObject().put("browseId", "FEtrending"))
                                extractVideosFromTree(json)
                            }.getOrElse { emptyList() }
                        } else {
                            emptyList()
                        }
                        val combined = (homeItems + trendingItems).ifEmpty {
                            searchInnerTube("trending official music movies 2026")
                        }
                        val hasShorts = combined.any { it.isShort }
                        if (!hasShorts) {
                            val shorts = runCatching {
                                searchInnerTube("#shorts trending viral india").take(6).map { it.copy(isShort = true) }
                            }.getOrElse { emptyList() }
                            combined + shorts
                        } else {
                            combined
                        }
                    }
                    "shorts" -> {
                        searchInnerTube("#shorts trending viral music tamil").map { it.copy(isShort = true) }
                    }
                    "trending" -> {
                        val browseItems = runCatching {
                            val json = postInnerTube("browse", JSONObject().put("browseId", "FEtrending"))
                            extractVideosFromTree(json)
                        }.getOrElse { emptyList() }
                        if (browseItems.size >= 6) browseItems
                        else searchInnerTube("trending viral official videos 2026")
                    }
                    "tamil" -> searchInnerTube("tamil new movies songs trailers 4k 2026")
                    "music" -> searchInnerTube("official music video 4k new songs")
                    "movies" -> searchInnerTube("full movie tamil hollywood dubbed action hd")
                    "anime" -> searchInnerTube("anime opening fight scene 4k amv trailer")
                    "tech" -> searchInnerTube("android technology coding gadgets review 2026")
                    "gaming" -> searchInnerTube("gaming gameplay walkthrough 4k")
                    "live" -> searchInnerTube("live stream music lofi news", params = "EgJAAQ%3D%3D")
                    "podcasts" -> searchInnerTube("tamil podcast interview tech talk")
                    else -> searchInnerTube(key)
                }.distinctBy { it.videoId }

                if (list.isNotEmpty()) {
                    feedCache[key] = System.currentTimeMillis() to list
                }
                list
            }
        }

    suspend fun searchVideos(query: String): Result<List<YouTubeVideoItem>> = withContext(Dispatchers.IO) {
        runCatching {
            val clean = query.trim()
            if (clean.isBlank()) return@runCatching emptyList()

            val directVideoId = YouTubeExtractor.extractVideoId(clean)
            if (directVideoId != null && (YouTubeExtractor.isYouTubeUrl(clean) || clean.length == 11)) {
                val watchDetails = runCatching { fetchRelatedAndMeta(directVideoId).getOrNull() }.getOrNull()
                val directItem = watchDetails?.currentVideo ?: fetchSingleVideoViaPlayer(directVideoId)
                val related = watchDetails?.relatedVideos.orEmpty()
                return@runCatching (listOfNotNull(directItem) + related).distinctBy { it.videoId }
            }

            searchInnerTube(clean)
        }
    }

    suspend fun fetchRelatedAndMeta(videoId: String): Result<YouTubeWatchDetails> = withContext(Dispatchers.IO) {
        runCatching {
            val cleanId = YouTubeExtractor.extractVideoId(videoId) ?: videoId.trim()
            val cached = relatedCache[cleanId]
            if (cached != null && (System.currentTimeMillis() - cached.first) < FEED_CACHE_TTL_MS) {
                return@runCatching cached.second
            }

            val json = postInnerTube("next", JSONObject().put("videoId", cleanId))
            val related = extractVideosFromTree(json)
                .filter { it.videoId != cleanId }
                .distinctBy { it.videoId }
                .take(20)

            val current = parsePrimaryVideoFromNext(json, cleanId)
                ?: runCatching { fetchSingleVideoViaPlayer(cleanId) }.getOrNull()

            val details = YouTubeWatchDetails(currentVideo = current, relatedVideos = related)
            relatedCache[cleanId] = System.currentTimeMillis() to details
            details
        }
    }

    private fun fetchSingleVideoViaPlayer(videoId: String): YouTubeVideoItem? {
        val json = postInnerTube("player", JSONObject().put("videoId", videoId))
        val vd = json.optJSONObject("videoDetails") ?: return null
        val title = vd.optString("title", "YouTube Video")
        val author = vd.optString("author", "YouTube")
        val lenSec = vd.optString("lengthSeconds", "0").toLongOrNull() ?: 0L
        val views = vd.optString("viewCount", "")
        val isLive = vd.optBoolean("isLiveContent", false)
        val desc = vd.optString("shortDescription", "")
        return YouTubeVideoItem(
            videoId = videoId,
            title = title,
            channelName = author,
            durationText = if (lenSec > 0) formatDurationSec(lenSec) else "",
            viewCountText = formatViewCount(views),
            thumbnailUrl = "https://i.ytimg.com/vi/$videoId/hqdefault.jpg",
            isLive = isLive,
            description = desc
        )
    }

    private fun searchInnerTube(query: String, params: String? = null): List<YouTubeVideoItem> {
        val body = JSONObject().put("query", query)
        if (!params.isNullOrBlank()) {
            body.put("params", params)
        }
        val json = postInnerTube("search", body)
        return extractVideosFromTree(json).distinctBy { it.videoId }
    }

    private fun parsePrimaryVideoFromNext(root: JSONObject, videoId: String): YouTubeVideoItem? {
        var title = ""
        var viewCount = ""
        var published = ""
        var channelName = ""
        var avatar = ""

        val results = root.optJSONObject("contents")
            ?.optJSONObject("twoColumnWatchNextResults")
            ?.optJSONObject("results")
            ?.optJSONObject("results")
            ?.optJSONArray("contents")

        if (results != null) {
            for (i in 0 until results.length()) {
                val obj = results.optJSONObject(i) ?: continue
                obj.optJSONObject("videoPrimaryInfoRenderer")?.let { p ->
                    title = readText(p.optJSONObject("title")).ifBlank { title }
                    val vc = p.optJSONObject("viewCount")?.optJSONObject("videoViewCountRenderer")
                    viewCount = readText(vc?.optJSONObject("shortViewCount")).ifBlank {
                        readText(vc?.optJSONObject("viewCount"))
                    }
                    published = readText(p.optJSONObject("relativeDateText")).ifBlank {
                        readText(p.optJSONObject("dateText"))
                    }
                }
                obj.optJSONObject("videoSecondaryInfoRenderer")?.let { s ->
                    val owner = s.optJSONObject("owner")?.optJSONObject("videoOwnerRenderer")
                    channelName = readText(owner?.optJSONObject("title")).ifBlank { channelName }
                    val thumbs = owner?.optJSONObject("thumbnail")?.optJSONArray("thumbnails")
                    if (thumbs != null && thumbs.length() > 0) {
                        avatar = thumbs.optJSONObject(thumbs.length() - 1)?.optString("url", "").orEmpty()
                    }
                }
            }
        }

        if (title.isBlank()) return null
        return YouTubeVideoItem(
            videoId = videoId,
            title = title,
            channelName = channelName.ifBlank { "YouTube" },
            channelAvatarUrl = avatar,
            viewCountText = viewCount,
            publishedText = published,
            thumbnailUrl = "https://i.ytimg.com/vi/$videoId/hqdefault.jpg"
        )
    }

    private fun extractVideosFromTree(node: Any?): List<YouTubeVideoItem> {
        val out = mutableListOf<YouTubeVideoItem>()
        walkJson(node, out)
        return out
    }

    private fun walkJson(node: Any?, out: MutableList<YouTubeVideoItem>) {
        when (node) {
            is JSONObject -> {
                node.optJSONObject("videoRenderer")?.let { vr ->
                    parseVideoRenderer(vr)?.let { out.add(it) }
                }
                node.optJSONObject("compactVideoRenderer")?.let { cvr ->
                    parseVideoRenderer(cvr)?.let { out.add(it) }
                }
                node.optJSONObject("gridVideoRenderer")?.let { gvr ->
                    parseVideoRenderer(gvr)?.let { out.add(it) }
                }
                node.optJSONObject("reelItemRenderer")?.let { rr ->
                    parseReelRenderer(rr)?.let { out.add(it) }
                }
                node.optJSONObject("shortsLockupViewModel")?.let { sl ->
                    parseShortsLockup(sl)?.let { out.add(it) }
                }
                val keys = node.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    if (k == "videoRenderer" ||
                        k == "compactVideoRenderer" ||
                        k == "gridVideoRenderer" ||
                        k == "reelItemRenderer" ||
                        k == "shortsLockupViewModel"
                    ) {
                        continue
                    }
                    walkJson(node.opt(k), out)
                }
            }
            is JSONArray -> {
                for (i in 0 until node.length()) {
                    walkJson(node.opt(i), out)
                }
            }
        }
    }

    private fun parseVideoRenderer(vr: JSONObject): YouTubeVideoItem? {
        val videoId = vr.optString("videoId", "").trim()
        if (videoId.length != 11) return null

        val title = readText(vr.optJSONObject("title"))
        if (title.isBlank()) return null

        val channel = readText(vr.optJSONObject("ownerText")).ifBlank {
            readText(vr.optJSONObject("longBylineText")).ifBlank {
                readText(vr.optJSONObject("shortBylineText"))
            }
        }

        val duration = readText(vr.optJSONObject("lengthText"))
        val isLive = duration.isBlank() && (
            vr.toString().contains("\"style\":\"LIVE\"") ||
                vr.toString().contains("\"LIVE\"")
            )

        val views = readText(vr.optJSONObject("shortViewCountText")).ifBlank {
            readText(vr.optJSONObject("viewCountText"))
        }
        val published = readText(vr.optJSONObject("publishedTimeText"))

        val thumbs = vr.optJSONObject("thumbnail")?.optJSONArray("thumbnails")
        val bestThumb = if (thumbs != null && thumbs.length() > 0) {
            thumbs.optJSONObject(thumbs.length() - 1)?.optString("url", "")
                ?.let { if (it.startsWith("//")) "https:$it" else it }
                .orEmpty()
        } else {
            "https://i.ytimg.com/vi/$videoId/hqdefault.jpg"
        }

        val avatarThumbs = vr.optJSONObject("channelThumbnailSupportedRenderers")
            ?.optJSONObject("channelThumbnailWithLinkRenderer")
            ?.optJSONObject("thumbnail")
            ?.optJSONArray("thumbnails")
        val avatarUrl = if (avatarThumbs != null && avatarThumbs.length() > 0) {
            avatarThumbs.optJSONObject(0)?.optString("url", "").orEmpty()
        } else {
            ""
        }

        val snippet = readText(vr.optJSONObject("detailedMetadataSnippets")
            ?.optJSONArray("detailedMetadataSnippets")
            ?.optJSONObject(0)
            ?.optJSONObject("snippetText"))

        val isShort = title.contains("#shorts", ignoreCase = true) ||
            vr.optJSONObject("navigationEndpoint")?.has("reelWatchEndpoint") == true

        return YouTubeVideoItem(
            videoId = videoId,
            title = title,
            channelName = channel.ifBlank { "YouTube" },
            channelAvatarUrl = avatarUrl,
            durationText = if (isLive) "LIVE" else duration,
            viewCountText = views,
            publishedText = published,
            thumbnailUrl = bestThumb.ifBlank { "https://i.ytimg.com/vi/$videoId/hqdefault.jpg" },
            isLive = isLive,
            isShort = isShort,
            description = snippet
        )
    }

    private fun parseReelRenderer(rr: JSONObject): YouTubeVideoItem? {
        val videoId = rr.optString("videoId", "").trim()
        if (videoId.length != 11) return null
        val title = readText(rr.optJSONObject("headline")).ifBlank { "Short Video" }
        val views = readText(rr.optJSONObject("viewCountText"))
        val thumbs = rr.optJSONObject("thumbnail")?.optJSONArray("thumbnails")
        val thumb = if (thumbs != null && thumbs.length() > 0) {
            thumbs.optJSONObject(thumbs.length() - 1)?.optString("url", "")
                ?.let { if (it.startsWith("//")) "https:$it" else it }
                .orEmpty()
        } else {
            "https://i.ytimg.com/vi/$videoId/hqdefault.jpg"
        }
        return YouTubeVideoItem(
            videoId = videoId,
            title = title,
            channelName = "Shorts",
            viewCountText = views,
            durationText = "SHORTS",
            thumbnailUrl = thumb.ifBlank { "https://i.ytimg.com/vi/$videoId/hqdefault.jpg" },
            isShort = true
        )
    }

    private fun parseShortsLockup(sl: JSONObject): YouTubeVideoItem? {
        val videoId = sl.optJSONObject("onTap")
            ?.optJSONObject("innertubeCommand")
            ?.optJSONObject("reelWatchEndpoint")
            ?.optString("videoId", "")
            ?.trim()
            .orEmpty()
        if (videoId.length != 11) return null
        val meta = sl.optJSONObject("overlayMetadata")
        val title = meta?.optJSONObject("primaryText")?.optString("content", "")?.trim().orEmpty()
            .ifBlank { "YouTube Short" }
        val views = meta?.optJSONObject("secondaryText")?.optString("content", "")?.trim().orEmpty()
        val thumb = sl.optJSONObject("thumbnail")
            ?.optJSONArray("sources")
            ?.optJSONObject(0)
            ?.optString("url", "")
            ?.let { if (it.startsWith("//")) "https:$it" else it }
            .orEmpty()
        return YouTubeVideoItem(
            videoId = videoId,
            title = title,
            channelName = "Shorts",
            viewCountText = views,
            durationText = "SHORTS",
            thumbnailUrl = thumb.ifBlank { "https://i.ytimg.com/vi/$videoId/hqdefault.jpg" },
            isShort = true
        )
    }

    private fun readText(obj: JSONObject?): String {
        if (obj == null) return ""
        val simple = obj.optString("simpleText", "")
        if (simple.isNotBlank()) return simple.trim()
        val runs = obj.optJSONArray("runs") ?: return ""
        val sb = StringBuilder()
        for (i in 0 until runs.length()) {
            sb.append(runs.optJSONObject(i)?.optString("text", "").orEmpty())
        }
        return sb.toString().trim()
    }

    private fun formatDurationSec(totalSec: Long): String {
        val h = totalSec / 3600
        val m = (totalSec % 3600) / 60
        val s = totalSec % 60
        return if (h > 0) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s)
    }

    private fun formatViewCount(raw: String): String {
        val n = raw.toLongOrNull() ?: return ""
        return when {
            n >= 1_000_000_000 -> String.format("%.1fB views", n / 1_000_000_000.0)
            n >= 1_000_000 -> String.format("%.1fM views", n / 1_000_000.0)
            n >= 1_000 -> String.format("%.1fK views", n / 1_000.0)
            else -> "$n views"
        }
    }
}
