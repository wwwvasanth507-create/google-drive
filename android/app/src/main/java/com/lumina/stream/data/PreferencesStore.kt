package com.lumina.stream.data

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

class PreferencesStore(private val context: Context) {

    private val sp = context.getSharedPreferences("lumina_native_prefs_v2", Context.MODE_PRIVATE)
    private val autoBackupFile = File(context.filesDir, "offline_backup/user_state_backup.json")

    private val _watchlist = MutableStateFlow(loadWatchlist())
    val watchlist: StateFlow<Set<String>> = _watchlist.asStateFlow()

    private val _progress = MutableStateFlow(loadProgress())
    val progress: StateFlow<Map<String, WatchProgressEntry>> = _progress.asStateFlow()

    private val _history = MutableStateFlow(loadHistory())
    val history: StateFlow<List<HistoryEntry>> = _history.asStateFlow()

    private val _networkSettings = MutableStateFlow(loadNetworkSettings())
    val networkSettings: StateFlow<NetworkSettings> = _networkSettings.asStateFlow()

    private val _lastBackupTime = MutableStateFlow(sp.getLong(KEY_LAST_BACKUP_AT, 0L))
    val lastBackupTime: StateFlow<Long> = _lastBackupTime.asStateFlow()

    fun toggleWatchlist(showId: String): Boolean {
        val next = _watchlist.value.toMutableSet()
        val added = if (next.contains(showId)) {
            next.remove(showId); false
        } else {
            next.add(showId); true
        }
        _watchlist.value = next
        sp.edit().putStringSet(KEY_WATCHLIST, next).apply()
        saveInternalAutoBackup()
        return added
    }

    fun saveProgress(slug: String, currentTimeMs: Long, durationMs: Long) {
        if (durationMs <= 0L) return
        val next = _progress.value.toMutableMap()
        next[slug] = WatchProgressEntry(
            currentTimeMs = currentTimeMs.coerceAtLeast(0L),
            durationMs = durationMs,
            updatedAt = System.currentTimeMillis()
        )
        _progress.value = next
        persistProgress(next)
    }

    fun removeProgress(slug: String) {
        val next = _progress.value.toMutableMap()
        next.remove(slug)
        _progress.value = next
        persistProgress(next)
    }

    fun addHistory(item: MediaItem) {
        val entry = HistoryEntry(
            slug = item.slug,
            title = item.title,
            category = item.category,
            poster = item.poster,
            watchedAt = System.currentTimeMillis()
        )
        val next = (listOf(entry) + _history.value.filterNot { it.slug == item.slug }).take(60)
        _history.value = next
        persistHistory(next)
    }

    fun clearHistory() {
        _history.value = emptyList()
        sp.edit().remove(KEY_HISTORY).apply()
    }

    fun updateNetworkSettings(update: (NetworkSettings) -> NetworkSettings) {
        val next = update(_networkSettings.value)
        _networkSettings.value = next
        sp.edit()
            .putString(KEY_DATA_MODE, next.dataMode.name)
            .putString(KEY_BUFFER_PROFILE, next.bufferProfile.name)
            .putBoolean(KEY_WIFI_ONLY, next.wifiOnlyDownloads)
            .putBoolean(KEY_AUTO_RECONNECT, next.autoReconnect)
            .putBoolean(KEY_AUTO_PLAY_NEXT, next.autoPlayNext)
            .apply()
        saveInternalAutoBackup()
    }

    fun buildBackupJson(offlineSlugs: List<String>): String {
        val root = JSONObject()
        root.put("schema", "lumina-mobile-backup-v1")
        root.put("exportedAt", System.currentTimeMillis())

        val wl = JSONArray()
        _watchlist.value.forEach { wl.put(it) }
        root.put("watchlist", wl)

        val prog = JSONObject()
        _progress.value.forEach { (slug, p) ->
            prog.put(
                slug,
                JSONObject()
                    .put("currentTimeMs", p.currentTimeMs)
                    .put("durationMs", p.durationMs)
                    .put("updatedAt", p.updatedAt)
            )
        }
        root.put("progress", prog)

        val hist = JSONArray()
        _history.value.forEach { h ->
            hist.put(
                JSONObject()
                    .put("slug", h.slug)
                    .put("title", h.title)
                    .put("category", h.category)
                    .put("poster", h.poster)
                    .put("watchedAt", h.watchedAt)
            )
        }
        root.put("history", hist)

        val ns = _networkSettings.value
        root.put(
            "networkSettings",
            JSONObject()
                .put("dataMode", ns.dataMode.name)
                .put("bufferProfile", ns.bufferProfile.name)
                .put("wifiOnlyDownloads", ns.wifiOnlyDownloads)
                .put("autoReconnect", ns.autoReconnect)
                .put("autoPlayNext", ns.autoPlayNext)
        )

        val off = JSONArray()
        offlineSlugs.forEach { off.put(it) }
        root.put("offlineIndex", off)
        return root.toString(2)
    }

    fun saveInternalAutoBackup(offlineSlugs: List<String>? = null) {
        try {
            autoBackupFile.parentFile?.mkdirs()
            val resolvedOffline = offlineSlugs ?: runCatching {
                if (!autoBackupFile.exists()) return@runCatching emptyList()
                val arr = JSONObject(autoBackupFile.readText()).optJSONArray("offlineIndex") ?: return@runCatching emptyList()
                List(arr.length()) { arr.optString(it) }.filter { it.isNotBlank() }
            }.getOrDefault(emptyList())
            val payload = buildBackupJson(resolvedOffline)
            val tmp = File(autoBackupFile.parentFile, "${autoBackupFile.name}.tmp")
            tmp.writeText(payload)
            if (!tmp.renameTo(autoBackupFile)) {
                autoBackupFile.writeText(payload)
                tmp.delete()
            }
            val now = System.currentTimeMillis()
            _lastBackupTime.value = now
            sp.edit().putLong(KEY_LAST_BACKUP_AT, now).apply()
        } catch (_: Exception) {
            // Non-fatal
        }
    }

    fun hasInternalAutoBackup(): Boolean = autoBackupFile.exists() && autoBackupFile.length() > 10L

    fun restoreFromInternalAutoBackup(): Result<Int> {
        return try {
            if (!hasInternalAutoBackup()) return Result.failure(IllegalStateException("No internal backup found"))
            restoreFromBackupJson(autoBackupFile.readText())
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    fun restoreFromBackupJson(rawJson: String): Result<Int> {
        return try {
            val root = JSONObject(rawJson)
            var restoredCount = 0

            val wlArr = root.optJSONArray("watchlist")
            if (wlArr != null) {
                val set = mutableSetOf<String>()
                for (i in 0 until wlArr.length()) {
                    val v = wlArr.optString(i)
                    if (v.isNotBlank()) set.add(v)
                }
                _watchlist.value = set
                sp.edit().putStringSet(KEY_WATCHLIST, set).apply()
                restoredCount += set.size
            }

            val progObj = root.optJSONObject("progress")
            if (progObj != null) {
                val map = mutableMapOf<String, WatchProgressEntry>()
                val keys = progObj.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    val o = progObj.optJSONObject(k) ?: continue
                    map[k] = WatchProgressEntry(
                        currentTimeMs = o.optLong("currentTimeMs", 0L),
                        durationMs = o.optLong("durationMs", 0L),
                        updatedAt = o.optLong("updatedAt", System.currentTimeMillis())
                    )
                }
                _progress.value = map
                persistProgress(map)
                restoredCount += map.size
            }

            val histArr = root.optJSONArray("history")
            if (histArr != null) {
                val list = mutableListOf<HistoryEntry>()
                for (i in 0 until histArr.length()) {
                    val o = histArr.optJSONObject(i) ?: continue
                    val slug = o.optString("slug")
                    if (slug.isBlank()) continue
                    list.add(
                        HistoryEntry(
                            slug = slug,
                            title = o.optString("title", slug),
                            category = o.optString("category", ""),
                            poster = o.optString("poster", ""),
                            watchedAt = o.optLong("watchedAt", 0L)
                        )
                    )
                }
                _history.value = list
                persistHistory(list)
                restoredCount += list.size
            }

            val nsObj = root.optJSONObject("networkSettings")
            if (nsObj != null) {
                val dm = DataMode.entries.firstOrNull { it.name == nsObj.optString("dataMode") } ?: DataMode.AUTO
                val bp = BufferProfile.entries.firstOrNull { it.name == nsObj.optString("bufferProfile") } ?: BufferProfile.BALANCED
                updateNetworkSettings {
                    NetworkSettings(
                        dataMode = dm,
                        bufferProfile = bp,
                        wifiOnlyDownloads = nsObj.optBoolean("wifiOnlyDownloads", false),
                        autoReconnect = nsObj.optBoolean("autoReconnect", true),
                        autoPlayNext = nsObj.optBoolean("autoPlayNext", true)
                    )
                }
            }

            Result.success(restoredCount)
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    private fun loadWatchlist(): Set<String> =
        sp.getStringSet(KEY_WATCHLIST, emptySet())?.toSet() ?: emptySet()

    private fun loadProgress(): Map<String, WatchProgressEntry> {
        val raw = sp.getString(KEY_PROGRESS, null) ?: return emptyMap()
        return try {
            val obj = JSONObject(raw)
            val map = LinkedHashMap<String, WatchProgressEntry>()
            val keys = obj.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                val o = obj.optJSONObject(k) ?: continue
                map[k] = WatchProgressEntry(
                    currentTimeMs = o.optLong("currentTimeMs", 0L),
                    durationMs = o.optLong("durationMs", 0L),
                    updatedAt = o.optLong("updatedAt", 0L)
                )
            }
            map
        } catch (_: Exception) {
            emptyMap()
        }
    }

    private fun persistProgress(map: Map<String, WatchProgressEntry>) {
        val obj = JSONObject()
        map.forEach { (k, v) ->
            obj.put(
                k,
                JSONObject()
                    .put("currentTimeMs", v.currentTimeMs)
                    .put("durationMs", v.durationMs)
                    .put("updatedAt", v.updatedAt)
            )
        }
        sp.edit().putString(KEY_PROGRESS, obj.toString()).apply()
    }

    private fun loadHistory(): List<HistoryEntry> {
        val raw = sp.getString(KEY_HISTORY, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            buildList {
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    val slug = o.optString("slug")
                    if (slug.isBlank()) continue
                    add(
                        HistoryEntry(
                            slug = slug,
                            title = o.optString("title", slug),
                            category = o.optString("category", ""),
                            poster = o.optString("poster", ""),
                            watchedAt = o.optLong("watchedAt", 0L)
                        )
                    )
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun persistHistory(list: List<HistoryEntry>) {
        val arr = JSONArray()
        list.forEach { h ->
            arr.put(
                JSONObject()
                    .put("slug", h.slug)
                    .put("title", h.title)
                    .put("category", h.category)
                    .put("poster", h.poster)
                    .put("watchedAt", h.watchedAt)
            )
        }
        sp.edit().putString(KEY_HISTORY, arr.toString()).apply()
    }

    private fun loadNetworkSettings(): NetworkSettings {
        val dm = DataMode.entries.firstOrNull { it.name == sp.getString(KEY_DATA_MODE, null) } ?: DataMode.AUTO
        val bp = BufferProfile.entries.firstOrNull { it.name == sp.getString(KEY_BUFFER_PROFILE, null) } ?: BufferProfile.BALANCED
        return NetworkSettings(
            dataMode = dm,
            bufferProfile = bp,
            wifiOnlyDownloads = sp.getBoolean(KEY_WIFI_ONLY, false),
            autoReconnect = sp.getBoolean(KEY_AUTO_RECONNECT, true),
            autoPlayNext = sp.getBoolean(KEY_AUTO_PLAY_NEXT, true)
        )
    }

    companion object {
        private const val KEY_WATCHLIST = "watchlist"
        private const val KEY_PROGRESS = "progress"
        private const val KEY_HISTORY = "history"
        private const val KEY_DATA_MODE = "data_mode"
        private const val KEY_BUFFER_PROFILE = "buffer_profile"
        private const val KEY_WIFI_ONLY = "wifi_only_dl"
        private const val KEY_AUTO_RECONNECT = "auto_reconnect"
        private const val KEY_AUTO_PLAY_NEXT = "auto_play_next"
        private const val KEY_LAST_BACKUP_AT = "last_backup_at"
    }
}
