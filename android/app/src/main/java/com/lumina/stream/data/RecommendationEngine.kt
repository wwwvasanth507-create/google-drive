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
}
