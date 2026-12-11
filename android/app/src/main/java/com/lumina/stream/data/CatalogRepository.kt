package com.lumina.stream.data

import android.content.Context
import androidx.media3.common.MimeTypes
import com.lumina.stream.server.LuminaLocalServer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import okhttp3.CacheControl
import okhttp3.Request
import org.json.JSONObject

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

    private fun sanitizeDirectUrl(raw: String): String {
        return raw.trim().replace(" ", "%20")
    }

    private fun inferAdaptiveMimeType(url: String, declaredMime: String? = null): String? {
        val cleanPath = url.substringBefore('?').substringBefore('#').lowercase()
        val decl = declaredMime?.lowercase().orEmpty()
        return when {
            cleanPath.endsWith(".m3u8") || decl.contains("mpegurl") -> MimeTypes.APPLICATION_M3U8
            cleanPath.endsWith(".mpd") || decl.contains("dash+xml") -> MimeTypes.APPLICATION_MPD
            else -> null
        }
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
                    val ytId = yt.videoId.ifBlank { YouTubeExtractor.extractVideoId(direct).orEmpty() }
                    val fbVid = yt.fallbackVideoUrl
                    val serverFallback = if (LuminaLocalServer.isRunning && ytId.isNotBlank()) {
                        LuminaLocalServer.buildYouTubeProxyUrl(ytId)
                    } else {
                        fbVid ?: yt.muxedFallbackUrl
                    }
                    return@runCatching ResolvedStream(
                        videoUrl = yt.videoUrl,
                        audioUrl = yt.audioUrl,
                        userAgent = yt.userAgent,
                        fallbackVideoUrl = serverFallback,
                        fallbackAudioUrl = if (fbVid != null && fbVid != yt.muxedFallbackUrl && !LuminaLocalServer.isRunning) yt.audioUrl else null,
                        qualityLabel = yt.primaryQualityLabel,
                        isYouTube = true,
                        youtubeId = ytId,
                        preferWebHdEngine = yt.preferWebHdEngine
                    )
                }
                val driveId = if (direct.contains("drive.google.com", ignoreCase = true) ||
                    direct.contains("drive.usercontent.google.com", ignoreCase = true)
                ) {
                    GoogleDriveExtractor.extractDriveId(direct)
                } else {
                    null
                }
                if (driveId != null) {
                    val drv = GoogleDriveExtractor.resolveDriveStream(driveId, preferDataSaver)
                    val useLocalProxy = LuminaLocalServer.isRunning && drv.primaryMimeType != MimeTypes.APPLICATION_M3U8
                    return@runCatching ResolvedStream(
                        videoUrl = if (useLocalProxy) LuminaLocalServer.buildDriveProxyUrl(driveId) else drv.primaryUrl,
                        audioUrl = null,
                        mimeType = drv.primaryMimeType,
                        userAgent = PLAYER_USER_AGENT,
                        fallbackVideoUrl = if (LuminaLocalServer.isRunning) LuminaLocalServer.buildDriveProxyUrl(driveId) else drv.fallbackUrl,
                        fallbackMimeType = drv.fallbackMimeType,
                        qualityLabel = drv.qualityLabel
                    )
                }
                val cleanDirect = sanitizeDirectUrl(direct)
                val adaptiveMime = inferAdaptiveMimeType(cleanDirect)
                val finalDirect = if (LuminaLocalServer.isRunning && adaptiveMime == null) {
                    LuminaLocalServer.buildMediaProxyUrl(item.slug)
                } else {
                    cleanDirect
                }
                return@runCatching ResolvedStream(
                    videoUrl = finalDirect,
                    mimeType = adaptiveMime,
                    userAgent = PLAYER_USER_AGENT
                )
            }

            val entry = vault[item.slug]
                ?: throw IllegalStateException("Media source unavailable")

            val r2Candidate = entry.r2Url.trim().ifBlank {
                entry.r2Key.trim().takeIf { it.startsWith("http://", true) || it.startsWith("https://", true) }.orEmpty()
            }
            if (r2Candidate.isNotBlank()) {
                val cleanR2 = sanitizeDirectUrl(r2Candidate)
                val adaptiveMime = inferAdaptiveMimeType(cleanR2, entry.mimeType)
                val finalR2 = if (LuminaLocalServer.isRunning && adaptiveMime == null) {
                    LuminaLocalServer.buildMediaProxyUrl(item.slug)
                } else {
                    cleanR2
                }
                return@runCatching ResolvedStream(
                    videoUrl = finalR2,
                    mimeType = adaptiveMime,
                    userAgent = PLAYER_USER_AGENT,
                    qualityLabel = item.quality.ifBlank { "HD" }
                )
            }

            if (entry.youtubeId.isNotBlank()) {
                val yt = YouTubeExtractor.resolveDirectStreams(entry.youtubeId, preferDataSaver = false)
                val ytId = yt.videoId.ifBlank { YouTubeExtractor.extractVideoId(entry.youtubeId).orEmpty() }
                val fbVid = yt.fallbackVideoUrl
                val serverFallback = if (LuminaLocalServer.isRunning && ytId.isNotBlank()) {
                    LuminaLocalServer.buildYouTubeProxyUrl(ytId)
                } else {
                    fbVid ?: yt.muxedFallbackUrl
                }
                return@runCatching ResolvedStream(
                    videoUrl = yt.videoUrl,
                    audioUrl = yt.audioUrl,
                    userAgent = yt.userAgent,
                    fallbackVideoUrl = serverFallback,
                    fallbackAudioUrl = if (fbVid != null && fbVid != yt.muxedFallbackUrl && !LuminaLocalServer.isRunning) yt.audioUrl else null,
                    qualityLabel = yt.primaryQualityLabel,
                    isYouTube = true,
                    youtubeId = ytId,
                    preferWebHdEngine = yt.preferWebHdEngine
                )
            }

            if (entry.sourceId.isBlank()) {
                throw IllegalStateException("Media source not configured")
            }

            val drv = GoogleDriveExtractor.resolveDriveStream(entry.sourceId, preferDataSaver)
            val useLocalProxy = LuminaLocalServer.isRunning && drv.primaryMimeType != MimeTypes.APPLICATION_M3U8
            ResolvedStream(
                videoUrl = if (useLocalProxy) LuminaLocalServer.buildMediaProxyUrl(item.slug) else drv.primaryUrl,
                audioUrl = null,
                mimeType = drv.primaryMimeType,
                userAgent = PLAYER_USER_AGENT,
                fallbackVideoUrl = if (LuminaLocalServer.isRunning) LuminaLocalServer.buildMediaProxyUrl(item.slug) else drv.fallbackUrl,
                fallbackMimeType = drv.fallbackMimeType,
                qualityLabel = drv.qualityLabel
            )
        }
    }

    private fun resolveFastPosterUrl(rawPath: String, catalogVersion: String = ""): String {
        val clean = rawPath.trim()
        if (clean.contains("drive.google.com", ignoreCase = true)) {
            val m = Regex("""(?:/file/d/|/d/|[?&]id=)([a-zA-Z0-9_-]{10,120})""").find(clean)
            if (m != null) {
                val verSuffix = if (catalogVersion.isNotBlank()) "&cv=${catalogVersion.trim()}" else ""
                return "https://lh3.googleusercontent.com/d/${m.groupValues[1]}=w1000$verSuffix"
            }
        }
        if (clean.startsWith("http")) {
            val isSigned = clean.contains("X-Amz-", true) || clean.contains("Signature=", true) || clean.contains("Expires=", true)
            if (catalogVersion.isNotBlank() && !isSigned && !clean.contains("cv=")) {
                val sep = if (clean.contains("?")) "&" else "?"
                return "${clean}${sep}cv=${catalogVersion.trim()}"
            }
            return clean
        }
        val filename = clean.substringAfterLast('/')
        if (filename.isNotBlank() && bundledPosters.contains(filename)) {
            return "file:///android_asset/posters/$filename"
        }
        val normalized = if (clean.startsWith("/")) clean else "/$clean"
        val verSuffix = if (catalogVersion.isNotBlank()) "?cv=${catalogVersion.trim()}" else ""
        return "$REPO_CDN/public$normalized$verSuffix"
    }

    private fun fetchText(urlString: String): String {
        val req = Request.Builder()
            .url(urlString)
            .cacheControl(CacheControl.FORCE_NETWORK)
            .header("Cache-Control", "no-cache, no-store, must-revalidate")
            .header("Pragma", "no-cache")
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
                val posterUrl = resolveFastPosterUrl(rawPoster, version)
                val rawBanner = obj.optString("banner", rawPoster)
                val bannerUrl = resolveFastPosterUrl(rawBanner, version)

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
                        mimeType = v.optString("mimeType", "video/mp4"),
                        r2Key = v.optString("r2Key", "")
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
