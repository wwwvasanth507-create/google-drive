package com.lumina.stream.data

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.json.JSONObject
import java.net.URLEncoder

class CatalogRepository(private val context: Context) {

    private val bundledPosters: Set<String> by lazy {
        runCatching { context.assets.list("posters")?.toSet() ?: emptySet() }
            .getOrElse { emptySet() }
    }

    companion object {
        private const val REPO_RAW =
            "https://raw.githubusercontent.com/wwwvasanth507-create/google-drive/main"
        private const val REPO_CDN =
            "https://cdn.jsdelivr.net/gh/wwwvasanth507-create/google-drive@main"
        private const val LIVE_CATALOG_URL = "$REPO_RAW/public/data/catalog.json"
        private const val LIVE_VAULT_URL = "$REPO_RAW/src/worker/vault.json"
        const val PLAYER_USER_AGENT =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36"
    }

    suspend fun fetchLiveCatalog(): Result<CatalogDatabase> = withContext(Dispatchers.IO) {
        runCatching {
            val stamp = System.currentTimeMillis()
            coroutineScope {
                val catalogDeferred = async { fetchText("$LIVE_CATALOG_URL?t=$stamp") }
                val vaultDeferred = async {
                    runCatching { fetchText("$LIVE_VAULT_URL?t=$stamp") }
                        .getOrElse { loadAssetText("vault.json") }
                }
                parseCatalogDatabase(catalogDeferred.await(), vaultDeferred.await())
            }
        }
    }

    fun loadFallbackCatalog(): CatalogDatabase {
        return parseCatalogDatabase(loadAssetText("catalog.json"), loadAssetText("vault.json"))
    }

    suspend fun resolveStandaloneStreamUrl(
        item: MediaItem,
        vault: Map<String, VaultSource>,
        preferDataSaver: Boolean = false
    ): Result<ResolvedStream> = withContext(Dispatchers.IO) {
        runCatching {
            val direct = item.directUrl.trim()
            if (direct.isNotBlank()) {
                if (YouTubeExtractor.isYouTubeUrl(direct)) {
                    val yt = YouTubeExtractor.resolveDirectStreams(direct, preferDataSaver = false)
                    val fbVid = yt.fallbackVideoUrl
                    return@runCatching ResolvedStream(
                        videoUrl = yt.videoUrl,
                        audioUrl = yt.audioUrl,
                        userAgent = yt.userAgent,
                        fallbackVideoUrl = fbVid ?: yt.muxedFallbackUrl,
                        fallbackAudioUrl = if (fbVid != null && fbVid != yt.muxedFallbackUrl) yt.audioUrl else null,
                        qualityLabel = yt.primaryQualityLabel,
                        isYouTube = true,
                        youtubeId = yt.videoId.ifBlank { YouTubeExtractor.extractVideoId(direct) },
                        preferWebHdEngine = yt.preferWebHdEngine
                    )
                }
                val driveMatch = Regex("""(?:/file/d/|/d/|[?&]id=)([a-zA-Z0-9_-]{10,120})""").find(direct)
                if (direct.contains("drive.google.com", ignoreCase = true) && driveMatch != null) {
                    val encodedId = URLEncoder.encode(driveMatch.groupValues[1], "UTF-8")
                    return@runCatching ResolvedStream(
                        videoUrl = "https://drive.usercontent.google.com/download?id=$encodedId&export=download&confirm=t",
                        audioUrl = null,
                        userAgent = PLAYER_USER_AGENT
                    )
                }
                return@runCatching ResolvedStream(direct)
            }

            val entry = vault[item.slug]
                ?: throw IllegalStateException("Media source unavailable")

            if (entry.r2Url.isNotBlank()) {
                return@runCatching ResolvedStream(entry.r2Url.trim())
            }

            if (entry.youtubeId.isNotBlank()) {
                val yt = YouTubeExtractor.resolveDirectStreams(entry.youtubeId, preferDataSaver = false)
                val fbVid = yt.fallbackVideoUrl
                return@runCatching ResolvedStream(
                    videoUrl = yt.videoUrl,
                    audioUrl = yt.audioUrl,
                    userAgent = yt.userAgent,
                    fallbackVideoUrl = fbVid ?: yt.muxedFallbackUrl,
                    fallbackAudioUrl = if (fbVid != null && fbVid != yt.muxedFallbackUrl) yt.audioUrl else null,
                    qualityLabel = yt.primaryQualityLabel,
                    isYouTube = true,
                    youtubeId = yt.videoId.ifBlank { YouTubeExtractor.extractVideoId(entry.youtubeId) },
                    preferWebHdEngine = yt.preferWebHdEngine
                )
            }

            if (entry.sourceId.isBlank()) {
                throw IllegalStateException("Media source not configured")
            }

            // Pass direct download URL straight to OkHttpDataSource with zero blocking pre-probe!
            val encoded = URLEncoder.encode(entry.sourceId, "UTF-8")
            ResolvedStream(
                videoUrl = "https://drive.usercontent.google.com/download?id=$encoded&export=download&confirm=t",
                audioUrl = null,
                userAgent = PLAYER_USER_AGENT
            )
        }
    }

    private fun resolveFastPosterUrl(rawPath: String): String {
        val clean = rawPath.trim()
        if (clean.contains("drive.google.com", ignoreCase = true)) {
            val m = Regex("""(?:/file/d/|/d/|[?&]id=)([a-zA-Z0-9_-]{10,120})""").find(clean)
            if (m != null) {
                return "https://lh3.googleusercontent.com/d/${m.groupValues[1]}=w1000"
            }
        }
        if (clean.startsWith("http")) return clean
        val filename = clean.substringAfterLast('/')
        if (filename.isNotBlank() && bundledPosters.contains(filename)) {
            return "file:///android_asset/posters/$filename"
        }
        val normalized = if (clean.startsWith("/")) clean else "/$clean"
        return "$REPO_CDN/public$normalized"
    }

    private fun fetchText(urlString: String): String {
        val req = Request.Builder()
            .url(urlString)
            .header("Cache-Control", "no-cache")
            .build()
        LuminaNetwork.getClient().newCall(req).execute().use { res ->
            if (!res.isSuccessful) {
                throw IllegalStateException("HTTP ${res.code}")
            }
            return res.body?.string() ?: throw IllegalStateException("Empty response")
        }
    }

    private fun loadAssetText(name: String): String {
        return context.assets.open(name).bufferedReader().use { it.readText() }
    }

    private fun parseCatalogDatabase(catalogRaw: String, vaultRaw: String): CatalogDatabase {
        val root = JSONObject(catalogRaw)
        val version = root.optString("version", "1.0")
        val heroTitle = root.optString("heroTitle", "This Week Special").ifBlank { "This Week Special" }
        val heroSlugsArr = root.optJSONArray("heroSlugs")
        val heroSlugs = buildList {
            if (heroSlugsArr != null) {
                for (h in 0 until heroSlugsArr.length()) {
                    val slug = heroSlugsArr.optString(h, "").trim()
                    if (slug.isNotBlank()) add(slug)
                }
            }
        }
        val itemsArr = root.optJSONArray("items")
        val items = mutableListOf<MediaItem>()

        if (itemsArr != null) {
            for (i in 0 until itemsArr.length()) {
                val obj = itemsArr.getJSONObject(i)
                val rawPoster = obj.optString("poster", "")
                val posterUrl = resolveFastPosterUrl(rawPoster)
                val rawBanner = obj.optString("banner", rawPoster)
                val bannerUrl = resolveFastPosterUrl(rawBanner)

                val tagsArr = obj.optJSONArray("tags")
                val tags = buildList {
                    if (tagsArr != null) {
                        for (t in 0 until tagsArr.length()) add(tagsArr.getString(t))
                    }
                }

                val chaptersArr = obj.optJSONArray("chapters")
                val chapters = buildList {
                    if (chaptersArr != null) {
                        for (c in 0 until chaptersArr.length()) {
                            val ch = chaptersArr.getJSONObject(c)
                            add(
                                MediaChapter(
                                    label = ch.optString("label", "Scene ${c + 1}"),
                                    timeSeconds = ch.optLong("timeSeconds", 0L),
                                    description = ch.optString("description", ""),
                                    tint = ch.optString("tint", "#2563EB")
                                )
                            )
                        }
                    }
                }

                items.add(
                    MediaItem(
                        slug = obj.getString("slug"),
                        title = obj.getString("title"),
                        subtitle = obj.optString("subtitle", ""),
                        description = obj.optString("description", ""),
                        category = obj.optString("category", "Movies"),
                        badge = obj.optString("badge", "FEATURED"),
                        year = obj.optString("year", ""),
                        durationLabel = obj.optString("durationLabel", ""),
                        quality = obj.optString("quality", "HD"),
                        sizeLabel = obj.optString("sizeLabel", ""),
                        formatNote = obj.optString("formatNote", "").ifBlank { null },
                        posterUrl = posterUrl,
                        bannerUrl = bannerUrl,
                        directUrl = obj.optString("directUrl", ""),
                        seriesId = obj.optString("seriesId", "").ifBlank { null },
                        seriesTitle = obj.optString("seriesTitle", "").ifBlank { null },
                        season = if (obj.has("season")) obj.optInt("season") else null,
                        episode = if (obj.has("episode")) obj.optInt("episode") else null,
                        featured = obj.optBoolean("featured", false),
                        heroBadge = obj.optString("heroBadge", "").ifBlank { null },
                        tags = tags,
                        chapters = chapters
                    )
                )
            }
        }

        val vaultObj = JSONObject(vaultRaw)
        val vault = buildMap {
            val keys = vaultObj.keys()
            while (keys.hasNext()) {
                val slug = keys.next()
                val v = vaultObj.getJSONObject(slug)
                put(
                    slug,
                    VaultSource(
                        r2Url = v.optString("r2Url", ""),
                        youtubeId = v.optString("youtubeId", ""),
                        sourceId = v.optString("sourceId", ""),
                        mimeType = v.optString("mimeType", "video/mp4")
                    )
                )
            }
        }

        return CatalogDatabase(
            version = version,
            heroTitle = heroTitle,
            heroSlugs = heroSlugs,
            items = items,
            vault = vault
        )
    }
}
