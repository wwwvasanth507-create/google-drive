package com.lumina.stream.data

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

class CatalogRepository(
    private val context: Context,
    private val network: LuminaNetwork
) {
    private val backupFile = File(context.filesDir, "offline_backup/catalog_backup.json")

    fun backupExists(): Boolean = backupFile.exists() && backupFile.length() > 32L
    fun backupUpdatedAt(): Long = if (backupFile.exists()) backupFile.lastModified() else 0L
    fun backupSizeBytes(): Long = if (backupFile.exists()) backupFile.length() else 0L

    suspend fun loadCachedOrBundled(): CatalogDatabase = withContext(Dispatchers.IO) {
        if (backupExists()) {
            runCatching { parseCatalog(backupFile.readText()) }.getOrNull()?.let { return@withContext it }
        }
        val bundled = context.assets.open("catalog.json").bufferedReader().use { it.readText() }
        parseCatalog(bundled)
    }

    suspend fun syncLive(fresh: Boolean = false): Result<CatalogDatabase> = withContext(Dispatchers.IO) {
        val freshQuery = if (fresh) "&fresh=1" else ""
        val metaFresh = if (fresh) "?fresh=1" else ""

        // Priority 1: New O(1) paginated backend (Home PC SQLite -> R2 1GB Meta -> GitHub Shards)
        runCatching {
            val metaReq = Request.Builder()
                .url("${network.baseUrl}/api/catalog/meta$metaFresh")
                .header("Cache-Control", "no-cache")
                .header("X-Lumina-App", "android")
                .get()
                .build()
            val metaBody = network.apiClient.newCall(metaReq).execute().use { res ->
                if (!res.isSuccessful) return@use null
                res.body?.string()
            } ?: return@runCatching null

            val metaObj = JSONObject(metaBody)
            val totalPages = metaObj.optInt("totalPagesAll", 1).coerceAtLeast(1)
            val allItemsArr = JSONArray()
            var pageFetchFailed = false
            for (p in 1..totalPages) {
                val pageReq = Request.Builder()
                    .url("${network.baseUrl}/api/catalog/page?category=all&page=$p$freshQuery")
                    .header("Cache-Control", "no-cache")
                    .header("X-Lumina-App", "android")
                    .get()
                    .build()
                val pageBody = network.apiClient.newCall(pageReq).execute().use { res ->
                    if (!res.isSuccessful) return@use null
                    res.body?.string()
                }
                if (pageBody == null) {
                    pageFetchFailed = true
                    break
                }
                val pageObj = JSONObject(pageBody)
                val arr = pageObj.optJSONArray("items") ?: JSONArray()
                for (i in 0 until arr.length()) {
                    allItemsArr.put(arr.get(i))
                }
            }
            if (!pageFetchFailed && allItemsArr.length() > 0) {
                metaObj.put("items", allItemsArr)
                val combined = metaObj.toString()
                val db = parseCatalog(combined)
                if (db.items.isNotEmpty()) {
                    writeAtomicText(backupFile, combined)
                    return@withContext Result.success(db)
                }
            }
            null
        }

        // Fallback: legacy monolithic /data/catalog.json
        val url = if (fresh) "${network.baseUrl}/data/catalog.json?fresh=1"
        else "${network.baseUrl}/data/catalog.json"
        val req = Request.Builder()
            .url(url)
            .header("Cache-Control", "no-cache")
            .header("X-Lumina-App", "android")
            .get()
            .build()
        try {
            network.apiClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) {
                    return@withContext Result.failure(IllegalStateException("HTTP ${res.code}"))
                }
                val body = res.body?.string() ?: return@withContext Result.failure(IllegalStateException("Empty catalog"))
                val db = parseCatalog(body)
                if (db.items.isNotEmpty()) {
                    writeAtomicText(backupFile, body)
                }
                Result.success(db)
            }
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    private fun writeAtomicText(target: File, content: String) {
        target.parentFile?.mkdirs()
        val tmp = File(target.parentFile, "${target.name}.tmp")
        tmp.writeText(content)
        if (!tmp.renameTo(target)) {
            target.writeText(content)
            tmp.delete()
        }
    }

    private fun parseCatalog(raw: String): CatalogDatabase {
        val root = JSONObject(raw)
        val scObj = root.optJSONObject("siteConfig") ?: JSONObject()
        val siteConfig = SiteConfig(
            siteUrl = scObj.optString("siteUrl", network.baseUrl),
            brandName = scObj.optString("brandName", "LUMINA").ifBlank { "LUMINA" },
            tagline = scObj.optString("tagline", "Cinema Stream"),
            logoUrl = scObj.optString("logoUrl", ""),
            announcementText = scObj.optString("announcementText", ""),
            announcementEnabled = scObj.optBoolean("announcementEnabled", false),
            announcementColor = scObj.optString("announcementColor", "blue"),
            autoPlayNextDefault = scObj.optBoolean("autoPlayNextDefault", true),
            resumePlaybackEnabled = scObj.optBoolean("resumePlaybackEnabled", true),
            showHeroSection = scObj.optBoolean("showHeroSection", true),
            exploreHeading = scObj.optString("exploreHeading", "Explore").ifBlank { "Explore" },
            searchPlaceholder = scObj.optString("searchPlaceholder", "Search shows, movies, music..."),
            footerText = scObj.optString("footerText", ""),
            maintenanceMode = scObj.optBoolean("maintenanceMode", false),
            maintenanceMessage = scObj.optString("maintenanceMessage", "We are updating the library. Please check back shortly."),
            liveSyncSeconds = scObj.optInt("liveSyncSeconds", 60),
            r2QuotaEnabled = scObj.optBoolean("r2QuotaEnabled", true),
            r2MonthlyLimit = scObj.optLong("r2MonthlyLimit", 1_000_000L),
            r2QuotaMessage = scObj.optString(
                "r2QuotaMessage",
                "Sorry, monthly video request limit reached. Please come back and try after the countdown ends."
            )
        )

        val heroSlugs = mutableListOf<String>()
        val heroArr = root.optJSONArray("heroSlugs") ?: JSONArray()
        for (i in 0 until heroArr.length()) {
            heroArr.optString(i).takeIf { it.isNotBlank() }?.let { heroSlugs.add(it) }
        }

        val itemsArr = root.optJSONArray("items") ?: JSONArray()
        val items = ArrayList<MediaItem>(itemsArr.length())
        for (i in 0 until itemsArr.length()) {
            val o = itemsArr.optJSONObject(i) ?: continue
            if (o.optBoolean("hidden", false)) continue
            val slug = o.optString("slug").trim()
            if (slug.isBlank()) continue

            val tagsArr = o.optJSONArray("tags") ?: JSONArray()
            val tags = buildList {
                for (t in 0 until tagsArr.length()) {
                    tagsArr.optString(t).takeIf { it.isNotBlank() }?.let { add(it) }
                }
            }

            val chArr = o.optJSONArray("chapters") ?: JSONArray()
            val chapters = buildList {
                for (c in 0 until chArr.length()) {
                    val co = chArr.optJSONObject(c) ?: continue
                    add(
                        MediaChapter(
                            label = co.optString("label", "Scene ${c + 1}"),
                            timeSeconds = co.optLong("timeSeconds", 0L),
                            description = co.optString("description", ""),
                            tint = co.optString("tint", "#e50914")
                        )
                    )
                }
            }

            val poster = normalizeAssetUrl(o.optString("poster", ""))
            val banner = normalizeAssetUrl(o.optString("banner", ""))

            items.add(
                MediaItem(
                    slug = slug,
                    title = o.optString("title", slug),
                    subtitle = o.optString("subtitle", ""),
                    description = o.optString("description", ""),
                    category = o.optString("category", "Movies"),
                    badge = o.optString("badge", ""),
                    year = o.optString("year", ""),
                    durationLabel = o.optString("durationLabel", ""),
                    quality = o.optString("quality", "HD"),
                    sizeLabel = o.optString("sizeLabel", ""),
                    formatNote = o.optString("formatNote", ""),
                    poster = poster,
                    banner = banner,
                    directUrl = o.optString("directUrl", ""),
                    streamType = o.optString("streamType", "mp4"),
                    seriesId = o.optString("seriesId", ""),
                    seriesTitle = o.optString("seriesTitle", ""),
                    season = o.optInt("season", 1).coerceAtLeast(1),
                    episode = o.optInt("episode", 0),
                    featured = o.optBoolean("featured", false),
                    heroBadge = o.optString("heroBadge", ""),
                    hidden = false,
                    tags = tags,
                    chapters = chapters
                )
            )
        }

        return CatalogDatabase(
            version = root.optString("version", "1.0"),
            streamBaseUrl = root.optString("streamBaseUrl", ""),
            heroTitle = root.optString("heroTitle", "Today Special").ifBlank { "Today Special" },
            heroSlugs = heroSlugs,
            siteConfig = siteConfig,
            items = items
        )
    }

    private fun normalizeAssetUrl(raw: String): String {
        val clean = raw.trim()
        if (clean.isBlank()) return ""
        return if (clean.startsWith("/")) "${network.baseUrl}$clean" else clean
    }
}
