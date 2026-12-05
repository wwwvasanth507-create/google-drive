package com.lumina.stream.data

object RecommendationEngine {

    /**
     * Ranks catalog items based on the user's learned category weights, tag affinities,
     * liked/saved signals, and watch history, returning clear reason badges.
     */
    fun recommend(
        items: List<MediaItem>,
        likedSlugs: Set<String>,
        savedSlugs: Set<String>,
        history: Map<String, WatchHistoryEntry>,
        categoryWeights: Map<String, Double>,
        tagWeights: Map<String, Double>
    ): List<RecommendedItem> {
        if (items.isEmpty()) return emptyList()

        val hasLearnedSignals = categoryWeights.isNotEmpty() || tagWeights.isNotEmpty() ||
            likedSlugs.isNotEmpty() || savedSlugs.isNotEmpty() || history.isNotEmpty()

        val lastWatchedTitle = history.values
            .maxByOrNull { it.lastWatchedAt }
            ?.let { h -> items.find { it.slug == h.slug } }

        return items.mapIndexed { index, item ->
            if (!hasLearnedSignals) {
                return@mapIndexed RecommendedItem(
                    item = item,
                    score = (items.size - index).toDouble(),
                    reason = "Popular Pick • ${item.category}"
                )
            }

            var score = 0.0
            val catWeight = categoryWeights[item.category] ?: 0.0
            score += catWeight * 1.4

            val matchedTags = item.tags
                .map { tag -> tag to (tagWeights[tag] ?: 0.0) }
                .filter { it.second > 0.0 }
                .sortedByDescending { it.second }

            score += matchedTags.sumOf { it.second }

            if (likedSlugs.contains(item.slug)) score += 3.0
            if (savedSlugs.contains(item.slug)) score += 2.0

            val watchInfo = history[item.slug]
            if (watchInfo == null) {
                // Discovery boost for fresh titles matching learned taste
                if (catWeight > 0 || matchedTags.isNotEmpty()) {
                    score += 4.5
                }
            } else {
                score += (watchInfo.watchCount.coerceAtMost(5)) * 0.8
            }

            val reason = when {
                watchInfo == null && matchedTags.isNotEmpty() ->
                    "Recommended • Matches ${matchedTags.take(2).joinToString(" • ") { it.first }}"
                watchInfo == null && catWeight > 0 ->
                    "For Your ${item.category} Taste"
                lastWatchedTitle != null && lastWatchedTitle.slug != item.slug &&
                    lastWatchedTitle.category == item.category ->
                    "Because you watched ${lastWatchedTitle.title}"
                likedSlugs.contains(item.slug) ->
                    "From Your Liked Picks"
                savedSlugs.contains(item.slug) ->
                    "In Your Watchlist"
                matchedTags.isNotEmpty() ->
                    "Matches ${matchedTags.first().first}"
                else ->
                    "Featured • ${item.category}"
            }

            RecommendedItem(item = item, score = score, reason = reason)
        }.sortedByDescending { it.score }
    }
}
