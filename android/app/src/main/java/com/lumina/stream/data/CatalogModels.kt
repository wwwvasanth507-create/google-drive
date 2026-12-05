package com.lumina.stream.data

data class MediaChapter(
    val label: String,
    val timeSeconds: Long,
    val description: String,
    val tint: String
)

data class MediaItem(
    val slug: String,
    val title: String,
    val subtitle: String,
    val description: String,
    val category: String,
    val badge: String,
    val year: String,
    val durationLabel: String,
    val quality: String,
    val sizeLabel: String,
    val formatNote: String?,
    val posterUrl: String,
    val bannerUrl: String,
    val directUrl: String,
    val seriesId: String? = null,
    val seriesTitle: String? = null,
    val season: Int? = null,
    val episode: Int? = null,
    val featured: Boolean = false,
    val heroBadge: String? = null,
    val tags: List<String>,
    val chapters: List<MediaChapter>
)

data class CatalogShow(
    val id: String,
    val title: String,
    val subtitle: String,
    val category: String,
    val posterUrl: String,
    val bannerUrl: String,
    val quality: String,
    val episodes: List<MediaItem>,
    val seasons: Map<Int, List<MediaItem>>,
    val isSeries: Boolean
) {
    val primaryItem: MediaItem get() = episodes.first()
}

data class VaultSource(
    val r2Url: String,
    val youtubeId: String,
    val sourceId: String,
    val mimeType: String,
    val r2Key: String = ""
)

data class ResolvedStream(
    val videoUrl: String,
    val audioUrl: String? = null,
    val mimeType: String? = null,
    val userAgent: String = CatalogRepository.PLAYER_USER_AGENT,
    val fallbackVideoUrl: String? = null,
    val fallbackAudioUrl: String? = null,
    val fallbackMimeType: String? = null,
    val qualityLabel: String = "",
    val isYouTube: Boolean = false,
    val youtubeId: String? = null,
    val preferWebHdEngine: Boolean = false
)

data class CatalogDatabase(
    val version: String,
    val heroTitle: String = "This Week Special",
    val heroSlugs: List<String> = emptyList(),
    val items: List<MediaItem>,
    val vault: Map<String, VaultSource>
)

data class WatchHistoryEntry(
    val slug: String,
    val positionMs: Long,
    val watchCount: Int,
    val lastWatchedAt: Long
)

data class RecommendedItem(
    val show: CatalogShow,
    val score: Double,
    val reason: String
)

fun groupItemsIntoShows(items: List<MediaItem>): List<CatalogShow> {
    val grouped = linkedMapOf<String, MutableList<MediaItem>>()
    items.forEach { item ->
        val key = item.seriesId ?: item.slug
        grouped.getOrPut(key) { mutableListOf() }.add(item)
    }

    return grouped.map { (key, rawEpisodes) ->
        val sorted = rawEpisodes.sortedWith(
            compareBy<MediaItem> { it.season ?: 0 }.thenBy { it.episode ?: 0 }
        )
        val first = sorted.first()
        val isSeries = sorted.size > 1 || !first.seriesId.isNullOrBlank()
        val seasonsMap = sorted.groupBy { it.season ?: 1 }

        CatalogShow(
            id = key,
            title = first.seriesTitle ?: first.title,
            subtitle = if (isSeries) {
                "${seasonsMap.size} Seasons • ${sorted.size} Episodes"
            } else {
                first.subtitle
            },
            category = first.category,
            posterUrl = first.posterUrl,
            bannerUrl = first.bannerUrl.ifBlank { first.posterUrl },
            quality = first.quality,
            episodes = sorted,
            seasons = seasonsMap,
            isSeries = isSeries
        )
    }
}

fun findAdjacentEpisode(
    items: List<MediaItem>,
    current: MediaItem,
    offset: Int
): MediaItem? {
    val seriesKey = current.seriesId ?: return null
    val episodes = items
        .filter { it.seriesId == seriesKey }
        .sortedWith(compareBy<MediaItem> { it.season ?: 0 }.thenBy { it.episode ?: 0 })
    val idx = episodes.indexOfFirst { it.slug == current.slug }
    if (idx == -1) return null
    val targetIdx = idx + offset
    return episodes.getOrNull(targetIdx)
}
