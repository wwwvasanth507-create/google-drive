package com.lumina.stream.data

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

class CatalogRepository(private val context: Context) {

    private val prefs = context.getSharedPreferences("lumina_prefs", Context.MODE_PRIVATE)

    companion object {
        private const val RAW_BASE =
            "https://raw.githubusercontent.com/wwwvasanth507-create/google-drive/main/public"
        private const val LIVE_CATALOG_URL = "$RAW_BASE/data/catalog.json"
        private const val KEY_DARK_MODE = "dark_mode"
        private const val KEY_STREAM_BASE_URL = "stream_base_url"
    }

    fun isDarkMode(): Boolean = prefs.getBoolean(KEY_DARK_MODE, false)

    fun setDarkMode(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_DARK_MODE, enabled).apply()
    }

    fun getCustomBaseUrl(): String = prefs.getString(KEY_STREAM_BASE_URL, "") ?: ""

    fun setCustomBaseUrl(url: String) {
        prefs.edit().putString(KEY_STREAM_BASE_URL, url.trim().trimEnd('/')).apply()
    }

    fun getSavedPositionMs(slug: String): Long = prefs.getLong("pos_$slug", 0L)

    fun savePositionMs(slug: String, positionMs: Long) {
        if (positionMs > 2000L) {
            prefs.edit().putLong("pos_$slug", positionMs).apply()
        }
    }

    suspend fun fetchLiveCatalog(): Result<CatalogDatabase> = withContext(Dispatchers.IO) {
        runCatching {
            val url = URL("$LIVE_CATALOG_URL?t=${System.currentTimeMillis()}")
            val conn = (url.openConnection() as HttpURLConnection).apply {
                connectTimeout = 8000
                readTimeout = 8000
                setRequestProperty("Cache-Control", "no-cache")
            }
            try {
                val code = conn.responseCode
                if (code !in 200..299) {
                    throw IllegalStateException("HTTP $code")
                }
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                parseCatalogJson(body)
            } finally {
                conn.disconnect()
            }
        }
    }

    fun loadFallbackCatalog(): CatalogDatabase {
        val raw = context.assets.open("catalog.json").bufferedReader().use { it.readText() }
        return parseCatalogJson(raw)
    }

    fun resolvePlaybackUrl(item: MediaItem, catalogBaseUrl: String): String? {
        if (item.directUrl.isNotBlank()) {
            return item.directUrl.trim()
        }
        val effectiveBase = getCustomBaseUrl().ifBlank { catalogBaseUrl.trim().trimEnd('/') }
        if (effectiveBase.isBlank()) {
            return null
        }
        return "$effectiveBase/api/v/${item.slug}"
    }

    private fun parseCatalogJson(raw: String): CatalogDatabase {
        val root = JSONObject(raw)
        val version = root.optString("version", "1.0")
        val streamBaseUrl = root.optString("streamBaseUrl", "").trim().trimEnd('/')
        val itemsArr = root.optJSONArray("items")
        val items = mutableListOf<MediaItem>()

        if (itemsArr != null) {
            for (i in 0 until itemsArr.length()) {
                val obj = itemsArr.getJSONObject(i)
                val rawPoster = obj.optString("poster", "")
                val posterUrl = when {
                    rawPoster.startsWith("http") -> rawPoster
                    rawPoster.startsWith("/") -> "$RAW_BASE$rawPoster"
                    else -> "$RAW_BASE/$rawPoster"
                }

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
                                    tint = ch.optString("tint", "#1A73E8")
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
                        directUrl = obj.optString("directUrl", ""),
                        tags = tags,
                        chapters = chapters
                    )
                )
            }
        }

        return CatalogDatabase(
            version = version,
            streamBaseUrl = streamBaseUrl,
            items = items
        )
    }
}
