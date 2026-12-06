package com.lumina.stream.data

import kotlin.random.Random

object RecommendationEngine {

    /**
     * Ranks shows (bundled Series + standalone Movies) based on learned taste + session shuffle.
     */
    fun recommendShows(
        shows: List<CatalogShow>,
        likedSlugs: Set<String>,
        savedSlugs: Set<String>,
        history: Map<String, WatchHistoryEntry>,
        categoryWeights: Map<String, Double>,
        tagWeights: Map<String, Double>,
        shuffleSeed: Long
    ): List<RecommendedItem> {
        if (shows.isEmpty()) return emptyList()

        val rng = Random(shuffleSeed)
        val hasLearnedSignals = categoryWeights.isNotEmpty() || tagWeights.isNotEmpty() ||
            likedSlugs.isNotEmpty() || savedSlugs.isNotEmpty() || history.isNotEmpty()

        return shows.map { show ->
            val rep = show.primaryItem
            val jitter = rng.nextDouble(0.0, 2.2)

            if (!hasLearnedSignals) {
                return@map RecommendedItem(
                    show = show,
                    score = jitter,
                    reason = if (show.isSeries) "${show.seasons.size} Seasons" else rep.quality
                )
            }

            var score = jitter
            val catWeight = categoryWeights[show.category] ?: 0.0
            score += catWeight * 1.3

            val matchedTags = rep.tags
                .map { tag -> tag to (tagWeights[tag] ?: 0.0) }
                .filter { it.second > 0.0 }
                .sortedByDescending { it.second }

            score += matchedTags.sumOf { it.second }

            val anyLiked = show.episodes.any { likedSlugs.contains(it.slug) }
            val anySaved = show.episodes.any { savedSlugs.contains(it.slug) }
            if (anyLiked) score += 3.0
            if (anySaved) score += 2.0

            val reason = when {
                anyLiked -> "❤️ Liked"
                anySaved -> "🔖 Saved"
                matchedTags.isNotEmpty() -> matchedTags.first().first
                show.isSeries -> "${show.seasons.size} Seasons"
                else -> rep.quality
            }

            RecommendedItem(show = show, score = score, reason = reason)
        }.sortedByDescending { it.score }
    }

    fun categoryBucket(category: String): String {
        val c = category.trim().lowercase()
        return when {
            c.contains("music") || c.contains("song") -> "songs"
            c.contains("comedy") || c.contains("funny") -> "comedy"
            c.contains("anime") -> "anime"
            c.contains("kid") || c.contains("cartoon") -> "kids"
            c.contains("movie") || c.contains("film") -> "movies"
            else -> c
        }
    }

    fun isSongItem(item: MediaItem): Boolean = categoryBucket(item.category) == "songs"

    fun isKidsItem(item: MediaItem): Boolean {
        if (categoryBucket(item.category) == "kids") return true
        return item.tags.any { tag ->
            val t = tag.trim().lowercase()
            t == "kids" || t == "cartoon" || t == "cartoons" || t == "rhymes" || t == "children"
        }
    }

    fun nextHeadingForCategory(category: String): String {
        return when (categoryBucket(category)) {
            "songs" -> "Next Recommended Songs"
            "comedy" -> "Next Recommended Comedy"
            "movies" -> "Next Recommended Movies"
            "anime" -> "Next Recommended Anime"
            "kids" -> "Next Recommended Kids"
            else -> "Next in $category"
        }
    }

    /**
     * Strictly recommends up to [limit] UNPLAYED shows from the SAME category bucket
     * based on the user's local learned watch history, tag similarity, likes, and saves.
     * Any slug in [excludedSlugs] is strictly excluded so already-played videos never replay.
     */
    fun recommendNextInCategory(
        shows: List<CatalogShow>,
        activeItem: MediaItem,
        likedSlugs: Set<String>,
        savedSlugs: Set<String>,
        history: Map<String, WatchHistoryEntry>,
        categoryWeights: Map<String, Double>,
        tagWeights: Map<String, Double>,
        excludedSlugs: Set<String> = emptySet(),
        limit: Int = 10
    ): List<RecommendedItem> {
        val targetBucket = categoryBucket(activeItem.category)
        val activeTagsLower = activeItem.tags.map { it.trim().lowercase() }.toSet()
        val blocked = excludedSlugs + activeItem.slug

        return shows
            .asSequence()
            .filter { show ->
                if (categoryBucket(show.category) != targetBucket) return@filter false
                if (show.isSeries) {
                    show.episodes.any { !blocked.contains(it.slug) }
                } else {
                    !blocked.contains(show.primaryItem.slug)
                }
            }
            .map { show ->
                val rep = show.primaryItem
                var score = (categoryWeights[show.category] ?: 0.0) * 0.6

                // Boost items sharing genre / artist tags with what is playing right now
                val sharedTags = rep.tags.filter { activeTagsLower.contains(it.trim().lowercase()) }
                score += sharedTags.size * 3.5

                // Boost items aligned with locally learned listener/viewer tag weights
                val learnedTags = rep.tags
                    .map { tag -> tag to (tagWeights[tag] ?: 0.0) }
                    .filter { it.second > 0.0 }
                    .sortedByDescending { it.second }
                score += learnedTags.sumOf { it.second * 1.4 }

                val anyLiked = show.episodes.any { likedSlugs.contains(it.slug) }
                val anySaved = show.episodes.any { savedSlugs.contains(it.slug) }
                if (anyLiked) score += 4.0
                if (anySaved) score += 2.5

                val watchCount = show.episodes.sumOf { history[it.slug]?.watchCount ?: 0 }
                val lastWatchedAt = show.episodes.maxOfOrNull { history[it.slug]?.lastWatchedAt ?: 0L } ?: 0L
                if (watchCount == 0) {
                    score += 5.0
                } else {
                    score -= watchCount * 2.5
                }
                if (lastWatchedAt > 0L) {
                    val ageMinutes = ((System.currentTimeMillis() - lastWatchedAt) / 60_000L).coerceAtLeast(0L)
                    if (ageMinutes < 30L) score -= 4.0
                }

                val reason = when {
                    sharedTags.isNotEmpty() -> sharedTags.first()
                    anyLiked -> "❤️ Liked"
                    anySaved -> "🔖 Saved"
                    learnedTags.isNotEmpty() -> learnedTags.first().first
                    else -> "Next Up"
                }
                RecommendedItem(show = show, score = score, reason = reason)
            }
            .sortedByDescending { it.score }
            .take(limit)
            .toList()
    }
}
