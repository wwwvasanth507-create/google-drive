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
    val directUrl: String,
    val tags: List<String>,
    val chapters: List<MediaChapter>
)

data class VaultSource(
    val r2Url: String,
    val sourceId: String,
    val mimeType: String
)

data class CatalogDatabase(
    val version: String,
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
    val item: MediaItem,
    val score: Double,
    val reason: String
)
