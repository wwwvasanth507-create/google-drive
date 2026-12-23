package com.lumina.stream.data

import androidx.compose.runtime.Immutable

@Immutable
data class MediaChapter(
    val label: String,
    val timeSeconds: Long,
    val description: String,
    val tint: String
)

@Immutable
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
    val formatNote: String = "",
    val poster: String,
    val banner: String = "",
    val directUrl: String = "",
    val seriesId: String = "",
    val seriesTitle: String = "",
    val season: Int = 1,
    val episode: Int = 0,
    val featured: Boolean = false,
    val heroBadge: String = "",
    val hidden: Boolean = false,
    val tags: List<String> = emptyList(),
    val chapters: List<MediaChapter> = emptyList()
) {
    val displayBanner: String get() = banner.ifBlank { poster }
}

@Immutable
data class CatalogShow(
    val id: String,
    val title: String,
    val subtitle: String,
    val category: String,
    val poster: String,
    val banner: String,
    val quality: String,
    val primaryItem: MediaItem,
    val episodes: List<MediaItem>,
    val seasons: Map<Int, List<MediaItem>>,
    val isSeries: Boolean
)

@Immutable
data class SiteConfig(
    val siteUrl: String = "",
    val brandName: String = "LUMINA",
    val tagline: String = "Cinema Stream",
    val logoUrl: String = "",
    val announcementText: String = "",
    val announcementEnabled: Boolean = false,
    val announcementColor: String = "blue",
    val autoPlayNextDefault: Boolean = true,
    val resumePlaybackEnabled: Boolean = true,
    val showHeroSection: Boolean = true,
    val exploreHeading: String = "Explore",
    val searchPlaceholder: String = "Search shows, movies, music...",
    val footerText: String = "",
    val maintenanceMode: Boolean = false,
    val maintenanceMessage: String = "We are updating the library. Please check back shortly.",
    val liveSyncSeconds: Int = 60,
    val r2QuotaEnabled: Boolean = true,
    val r2MonthlyLimit: Long = 1_000_000L,
    val r2QuotaMessage: String = "Sorry, monthly video request limit reached. Please come back and try after the countdown ends."
)

@Immutable
data class CatalogDatabase(
    val version: String,
    val streamBaseUrl: String,
    val heroTitle: String,
    val heroSlugs: List<String>,
    val siteConfig: SiteConfig,
    val items: List<MediaItem>
)

@Immutable
data class R2QuotaStatus(
    val ok: Boolean = true,
    val enabled: Boolean = true,
    val blocked: Boolean = false,
    val used: Long = 0L,
    val limit: Long = 1_000_000L,
    val remaining: Long = 1_000_000L,
    val percentUsed: Double = 0.0,
    val month: String = "",
    val resetAt: String = "",
    val retryAfterSeconds: Long = 0L,
    val message: String = ""
)

@Immutable
data class SourceInfo(
    val slug: String,
    val sourceKind: String, // "r2", "drive", "youtube"
    val downloadable: Boolean,
    val mimeType: String = "video/mp4",
    val ext: String = "mp4"
)

@Immutable
data class WorkerHealth(
    val ok: Boolean,
    val latencyMs: Long,
    val service: String = "",
    val quota: R2QuotaStatus? = null,
    val error: String = ""
)

@Immutable
data class WatchProgressEntry(
    val currentTimeMs: Long,
    val durationMs: Long,
    val updatedAt: Long
) {
    val percent: Float
        get() = if (durationMs > 0L) (currentTimeMs.toFloat() / durationMs.toFloat()).coerceIn(0f, 1f) else 0f

    val isResumable: Boolean
        get() = durationMs > 30_000L && currentTimeMs > 10_000L && percent < 0.94f
}

@Immutable
data class HistoryEntry(
    val slug: String,
    val title: String,
    val category: String,
    val poster: String,
    val watchedAt: Long
)

enum class BufferProfile(val label: String, val minMs: Int, val maxMs: Int, val playbackMs: Int, val rebufferMs: Int) {
    FAST("Fast Start", 10_000, 30_000, 1_500, 3_000),
    BALANCED("Balanced", 18_000, 60_000, 2_500, 5_000),
    STABLE("Unstable Net", 30_000, 120_000, 4_500, 8_000)
}

enum class DataMode(val label: String, val subtitle: String) {
    AUTO("Adaptive", "Auto balances quality & buffer"),
    SMOOTH_HD("Smooth HD", "Higher preload for crisp playback"),
    DATA_SAVER("Data Saver", "Minimizes pre-buffering on mobile data")
}

@Immutable
data class NetworkSettings(
    val dataMode: DataMode = DataMode.AUTO,
    val bufferProfile: BufferProfile = BufferProfile.BALANCED,
    val wifiOnlyDownloads: Boolean = false,
    val autoReconnect: Boolean = true,
    val autoPlayNext: Boolean = true
)

enum class DownloadStatus {
    QUEUED,
    DOWNLOADING,
    PAUSED,
    COMPLETED,
    FAILED,
    QUOTA_BLOCKED
}

@Immutable
data class OfflineDownloadItem(
    val slug: String,
    val idHash: String,
    val title: String,
    val subtitle: String,
    val category: String,
    val durationLabel: String,
    val quality: String,
    val mimeType: String,
    val sourceKind: String,
    val posterUrl: String,
    val localThumbPath: String,
    val localMediaPath: String,
    val downloadedBytes: Long,
    val totalBytes: Long,
    val speedBytesPerSec: Long = 0L,
    val status: DownloadStatus,
    val errorMessage: String = "",
    val createdAt: Long = System.currentTimeMillis(),
    val updatedAt: Long = System.currentTimeMillis()
) {
    val percent: Int
        get() = if (totalBytes > 0L) ((downloadedBytes * 100L) / totalBytes).toInt().coerceIn(0, 100) else 0
}

fun groupItemsIntoShows(items: List<MediaItem>): List<CatalogShow> {
    val map = LinkedHashMap<String, MutableList<MediaItem>>()
    for (item in items) {
        val key = item.seriesId.ifBlank { item.slug }
        map.getOrPut(key) { mutableListOf() }.add(item)
    }
    return map.entries.map { (id, rawEps) ->
        val sorted = rawEps.sortedWith(compareBy<MediaItem> { it.season }.thenBy { it.episode })
        val first = sorted.first()
        val isSeries = sorted.size > 1 || first.seriesId.isNotBlank()
        val seasons = LinkedHashMap<Int, List<MediaItem>>()
        sorted.groupBy { it.season.coerceAtLeast(1) }
            .toSortedMap()
            .forEach { (s, list) -> seasons[s] = list }
        CatalogShow(
            id = id,
            title = first.seriesTitle.ifBlank { first.title },
            subtitle = if (isSeries) "${seasons.size} Seasons • ${sorted.size} Episodes" else first.subtitle,
            category = first.category,
            poster = first.poster,
            banner = first.displayBanner,
            quality = first.quality,
            primaryItem = first,
            episodes = sorted,
            seasons = seasons,
            isSeries = isSeries
        )
    }
}

fun findAdjacentEpisode(items: List<MediaItem>, current: MediaItem, offset: Int): MediaItem? {
    if (current.seriesId.isBlank()) return null
    val eps = items.filter { it.seriesId == current.seriesId }
        .sortedWith(compareBy<MediaItem> { it.season }.thenBy { it.episode })
    val idx = eps.indexOfFirst { it.slug == current.slug }
    if (idx == -1) return null
    return eps.getOrNull(idx + offset)
}

fun categoryBucket(category: String): String {
    val c = category.trim().lowercase()
    return when {
        c.contains("music") || c.contains("song") -> "songs"
        c.contains("comedy") || c.contains("funny") -> "comedy"
        c.contains("anime") -> "anime"
        c.contains("kid") || c.contains("cartoon") -> "kids"
        c.contains("series") || c.contains("show") || c.contains("drama") -> "series"
        c.contains("movie") || c.contains("film") -> "movies"
        else -> c
    }
}

fun upNextHeadingForCategory(category: String): String = when (categoryBucket(category)) {
    "songs" -> "Up Next • Songs"
    "comedy" -> "Up Next • Comedy"
    "movies" -> "Up Next • Movies"
    "series" -> "Up Next • Series"
    "anime" -> "Up Next • Anime"
    "kids" -> "Up Next • Kids"
    else -> "Up Next • $category"
}

fun formatBytes(bytes: Long): String {
    if (bytes <= 0L) return "0 MB"
    val mb = bytes.toDouble() / (1024.0 * 1024.0)
    return if (mb >= 1024.0) String.format("%.2f GB", mb / 1024.0)
    else String.format("%.1f MB", mb)
}

fun formatClock(ms: Long): String {
    val totalSec = (ms / 1000L).coerceAtLeast(0L)
    val h = totalSec / 3600L
    val m = (totalSec % 3600L) / 60L
    val s = totalSec % 60L
    return if (h > 0) String.format("%d:%02d:%02d", h, m, s)
    else String.format("%d:%02d", m, s)
}

fun formatCountdown(seconds: Long): String {
    val safe = seconds.coerceAtLeast(0L)
    val d = safe / 86400L
    val h = (safe % 86400L) / 3600L
    val m = (safe % 3600L) / 60L
    val s = safe % 60L
    return if (d > 0) String.format("%dd %02dh : %02dm : %02ds", d, h, m, s)
    else String.format("%02dh : %02dm : %02ds", h, m, s)
}
