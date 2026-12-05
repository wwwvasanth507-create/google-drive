package com.lumina.stream.data

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URLEncoder
import java.net.URL

class CatalogRepository(private val context: Context) {

    private val prefs = context.getSharedPreferences("lumina_prefs", Context.MODE_PRIVATE)

    companion object {
        private const val REPO_RAW =
            "https://raw.githubusercontent.com/wwwvasanth507-create/google-drive/main"
        private const val LIVE_CATALOG_URL = "$REPO_RAW/public/data/catalog.json"
        private const val LIVE_VAULT_URL = "$REPO_RAW/src/worker/vault.json"
        private const val KEY_DARK_MODE = "dark_mode"
        const val PLAYER_USER_AGENT =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36"
    }

    fun isDarkMode(): Boolean = prefs.getBoolean(KEY_DARK_MODE, false)

    fun setDarkMode(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_DARK_MODE, enabled).apply()
    }

    fun getSavedPositionMs(slug: String): Long = prefs.getLong("pos_$slug", 0L)

    fun savePositionMs(slug: String, positionMs: Long) {
        if (positionMs > 2000L) {
            prefs.edit().putLong("pos_$slug", positionMs).apply()
        }
    }

    suspend fun fetchLiveCatalog(): Result<CatalogDatabase> = withContext(Dispatchers.IO) {
        runCatching {
            val stamp = System.currentTimeMillis()
            val catalogRaw = fetchText("$LIVE_CATALOG_URL?t=$stamp")
            val vaultRaw = runCatching { fetchText("$LIVE_VAULT_URL?t=$stamp") }
                .getOrElse { loadAssetText("vault.json") }
            parseCatalogDatabase(catalogRaw, vaultRaw)
        }
    }

    fun loadFallbackCatalog(): CatalogDatabase {
        return parseCatalogDatabase(loadAssetText("catalog.json"), loadAssetText("vault.json"))
    }

    /**
     * Resolves a direct playable media URL standalone inside the app (no Cloudflare Workers).
     * Priority:
     * 1. item.directUrl (Cloudflare R2 public/custom domain URL)
     * 2. vault[slug].r2Url (Cloudflare R2 URL from vault.json)
     * 3. Direct upstream download stream resolved on-device
     */
    suspend fun resolveStandaloneStreamUrl(
        item: MediaItem,
        vault: Map<String, VaultSource>
    ): Result<String> = withContext(Dispatchers.IO) {
        runCatching {
            if (item.directUrl.isNotBlank()) {
                return@runCatching item.directUrl.trim()
            }

            val entry = vault[item.slug]
                ?: throw IllegalStateException("Media source unavailable")

            if (entry.r2Url.isNotBlank()) {
                return@runCatching entry.r2Url.trim()
            }

            if (entry.sourceId.isBlank()) {
                throw IllegalStateException("Media source not configured")
            }

            resolveDirectSourceUrl(entry.sourceId)
        }
    }

    private fun resolveDirectSourceUrl(sourceId: String): String {
        val encoded = URLEncoder.encode(sourceId, "UTF-8")
        val candidate = "https://drive.usercontent.google.com/download?id=$encoded&export=download&confirm=t"

        val conn = (URL(candidate).openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = true
            connectTimeout = 10000
            readTimeout = 10000
            setRequestProperty("User-Agent", PLAYER_USER_AGENT)
            setRequestProperty("Range", "bytes=0-0")
        }

        return try {
            val ct = (conn.contentType ?: "").lowercase()
            if (!ct.contains("text/html")) {
                conn.url.toString()
            } else {
                val html = conn.inputStream.bufferedReader().use { it.readText() }
                val actionMatch = Regex("action=\"([^\"]+)\"", RegexOption.IGNORE_CASE).find(html)
                val inputMatches = Regex(
                    "<input[^>]+type=\"hidden\"[^>]+name=\"([^\"]+)\"[^>]+value=\"([^\"]*)\"",
                    RegexOption.IGNORE_CASE
                ).findAll(html).toList()

                if (actionMatch != null && inputMatches.isNotEmpty()) {
                    val baseAction = actionMatch.groupValues[1].replace("&amp;", "&")
                    val separator = if (baseAction.contains("?")) "&" else "?"
                    val params = inputMatches.joinToString("&") {
                        "${URLEncoder.encode(it.groupValues[1], "UTF-8")}=${URLEncoder.encode(it.groupValues[2], "UTF-8")}"
                    }
                    "$baseAction$separator$params"
                } else {
                    candidate
                }
            }
        } finally {
            conn.disconnect()
        }
    }

    private fun fetchText(urlString: String): String {
        val conn = (URL(urlString).openConnection() as HttpURLConnection).apply {
            connectTimeout = 8000
            readTimeout = 8000
            setRequestProperty("Cache-Control", "no-cache")
        }
        return try {
            val code = conn.responseCode
            if (code !in 200..299) {
                throw IllegalStateException("HTTP $code")
            }
            conn.inputStream.bufferedReader().use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    private fun loadAssetText(name: String): String {
        return context.assets.open(name).bufferedReader().use { it.readText() }
    }

    private fun parseCatalogDatabase(catalogRaw: String, vaultRaw: String): CatalogDatabase {
        val root = JSONObject(catalogRaw)
        val version = root.optString("version", "1.0")
        val itemsArr = root.optJSONArray("items")
        val items = mutableListOf<MediaItem>()

        if (itemsArr != null) {
            for (i in 0 until itemsArr.length()) {
                val obj = itemsArr.getJSONObject(i)
                val rawPoster = obj.optString("poster", "")
                val posterUrl = when {
                    rawPoster.startsWith("http") -> rawPoster
                    rawPoster.startsWith("/") -> "$REPO_RAW/public$rawPoster"
                    else -> "$REPO_RAW/public/$rawPoster"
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
                        sourceId = v.optString("sourceId", ""),
                        mimeType = v.optString("mimeType", "video/mp4")
                    )
                )
            }
        }

        return CatalogDatabase(
            version = version,
            items = items,
            vault = vault
        )
    }
}
