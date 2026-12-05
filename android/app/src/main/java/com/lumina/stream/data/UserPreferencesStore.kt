package com.lumina.stream.data

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

class UserPreferencesStore(context: Context) {

    private val prefs = context.getSharedPreferences("lumina_user_v2", Context.MODE_PRIVATE)

    companion object {
        private const val KEY_DARK_MODE = "dark_mode"
        private const val KEY_PROFILE_NAME = "profile_name"
        private const val KEY_AUTO_SYNC = "auto_sync_enabled"
        private const val KEY_AUTO_PLAY_NEXT = "auto_play_next"
        private const val KEY_LIKED_SLUGS = "liked_slugs"
        private const val KEY_SAVED_SLUGS = "saved_slugs"
        private const val KEY_HISTORY_JSON = "watch_history_json"
        private const val KEY_TAG_WEIGHTS_JSON = "tag_weights_json"
        private const val KEY_CAT_WEIGHTS_JSON = "cat_weights_json"
        private const val KEY_PERSONA_SEED = "user_persona_seed"
    }

    fun getOrCreatePersonaSeed(): Long {
        val existing = prefs.getLong(KEY_PERSONA_SEED, 0L)
        if (existing != 0L) return existing
        val generated = kotlin.random.Random.nextLong(100_000L, Long.MAX_VALUE)
        prefs.edit().putLong(KEY_PERSONA_SEED, generated).apply()
        return generated
    }

    fun isDarkMode(): Boolean = prefs.getBoolean(KEY_DARK_MODE, false)

    fun setDarkMode(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_DARK_MODE, enabled).apply()
    }

    fun getProfileName(): String = prefs.getString(KEY_PROFILE_NAME, "Lumina Viewer") ?: "Lumina Viewer"

    fun setProfileName(name: String) {
        prefs.edit().putString(KEY_PROFILE_NAME, name.trim().ifBlank { "Lumina Viewer" }).apply()
    }

    fun isAutoSyncEnabled(): Boolean = prefs.getBoolean(KEY_AUTO_SYNC, true)

    fun setAutoSyncEnabled(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_AUTO_SYNC, enabled).apply()
    }

    fun isAutoPlayNextEnabled(): Boolean = prefs.getBoolean(KEY_AUTO_PLAY_NEXT, true)

    fun setAutoPlayNextEnabled(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_AUTO_PLAY_NEXT, enabled).apply()
    }

    fun getLikedSlugs(): Set<String> = prefs.getStringSet(KEY_LIKED_SLUGS, emptySet())?.toSet() ?: emptySet()

    fun getSavedSlugs(): Set<String> = prefs.getStringSet(KEY_SAVED_SLUGS, emptySet())?.toSet() ?: emptySet()

    fun toggleLike(item: MediaItem): Set<String> {
        val current = getLikedSlugs().toMutableSet()
        val added = if (current.contains(item.slug)) {
            current.remove(item.slug)
            false
        } else {
            current.add(item.slug)
            true
        }
        prefs.edit().putStringSet(KEY_LIKED_SLUGS, current).apply()
        if (added) {
            boostTaste(item, categoryDelta = 5.0, tagDelta = 3.5)
        }
        return current
    }

    fun toggleSave(item: MediaItem): Set<String> {
        val current = getSavedSlugs().toMutableSet()
        val added = if (current.contains(item.slug)) {
            current.remove(item.slug)
            false
        } else {
            current.add(item.slug)
            true
        }
        prefs.edit().putStringSet(KEY_SAVED_SLUGS, current).apply()
        if (added) {
            boostTaste(item, categoryDelta = 3.0, tagDelta = 2.0)
        }
        return current
    }

    fun recordWatchStart(item: MediaItem): Map<String, WatchHistoryEntry> {
        val map = getWatchHistory().toMutableMap()
        val prev = map[item.slug]
        map[item.slug] = WatchHistoryEntry(
            slug = item.slug,
            positionMs = 0L,
            watchCount = (prev?.watchCount ?: 0) + 1,
            lastWatchedAt = System.currentTimeMillis()
        )
        persistHistory(map)
        boostTaste(item, categoryDelta = 4.0, tagDelta = 2.5)
        return map
    }

    fun updateWatchPosition(slug: String, positionMs: Long): Map<String, WatchHistoryEntry> {
        val map = getWatchHistory().toMutableMap()
        val prev = map[slug]
        if (prev != null || positionMs > 1500L) {
            map[slug] = WatchHistoryEntry(
                slug = slug,
                positionMs = 0L,
                watchCount = prev?.watchCount ?: 1,
                lastWatchedAt = prev?.lastWatchedAt ?: System.currentTimeMillis()
            )
            persistHistory(map)
        }
        return map
    }

    fun recordSearchSignal(query: String, items: List<MediaItem>) {
        val q = query.trim().lowercase()
        if (q.length < 2) return
        items.filter {
            it.title.lowercase().contains(q) ||
                it.category.lowercase().contains(q) ||
                it.tags.any { tag -> tag.lowercase().contains(q) }
        }.take(3).forEach { matched ->
            boostTaste(matched, categoryDelta = 1.0, tagDelta = 0.8)
        }
    }

    fun getWatchHistory(): Map<String, WatchHistoryEntry> {
        val raw = prefs.getString(KEY_HISTORY_JSON, null) ?: return emptyMap()
        return runCatching {
            val arr = JSONArray(raw)
            buildMap {
                for (i in 0 until arr.length()) {
                    val o = arr.getJSONObject(i)
                    val slug = o.getString("slug")
                    put(
                        slug,
                        WatchHistoryEntry(
                            slug = slug,
                            positionMs = o.optLong("positionMs", 0L),
                            watchCount = o.optInt("watchCount", 1),
                            lastWatchedAt = o.optLong("lastWatchedAt", 0L)
                        )
                    )
                }
            }
        }.getOrElse { emptyMap() }
    }

    fun getCategoryWeights(): Map<String, Double> = readWeightMap(KEY_CAT_WEIGHTS_JSON)

    fun getTagWeights(): Map<String, Double> = readWeightMap(KEY_TAG_WEIGHTS_JSON)

    fun clearLearningAndHistory() {
        prefs.edit()
            .remove(KEY_HISTORY_JSON)
            .remove(KEY_TAG_WEIGHTS_JSON)
            .remove(KEY_CAT_WEIGHTS_JSON)
            .apply()
    }

    private fun boostTaste(item: MediaItem, categoryDelta: Double, tagDelta: Double) {
        val cats = getCategoryWeights().toMutableMap()
        cats[item.category] = (cats[item.category] ?: 0.0) + categoryDelta
        writeWeightMap(KEY_CAT_WEIGHTS_JSON, cats)

        val tags = getTagWeights().toMutableMap()
        item.tags.forEach { tag ->
            tags[tag] = (tags[tag] ?: 0.0) + tagDelta
        }
        writeWeightMap(KEY_TAG_WEIGHTS_JSON, tags)
    }

    private fun persistHistory(map: Map<String, WatchHistoryEntry>) {
        val arr = JSONArray()
        map.values.sortedByDescending { it.lastWatchedAt }.take(100).forEach { entry ->
            arr.put(
                JSONObject().apply {
                    put("slug", entry.slug)
                    put("positionMs", entry.positionMs)
                    put("watchCount", entry.watchCount)
                    put("lastWatchedAt", entry.lastWatchedAt)
                }
            )
        }
        prefs.edit().putString(KEY_HISTORY_JSON, arr.toString()).apply()
    }

    private fun readWeightMap(key: String): Map<String, Double> {
        val raw = prefs.getString(key, null) ?: return emptyMap()
        return runCatching {
            val obj = JSONObject(raw)
            buildMap {
                val keys = obj.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    put(k, obj.optDouble(k, 0.0))
                }
            }
        }.getOrElse { emptyMap() }
    }

    private fun writeWeightMap(key: String, map: Map<String, Double>) {
        val obj = JSONObject()
        map.forEach { (k, v) -> obj.put(k, v) }
        prefs.edit().putString(key, obj.toString()).apply()
    }
}
