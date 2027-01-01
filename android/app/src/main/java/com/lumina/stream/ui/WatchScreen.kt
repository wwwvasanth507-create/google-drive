package com.lumina.stream.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Bookmark
import androidx.compose.material.icons.rounded.BookmarkBorder
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.lumina.stream.data.CatalogShow
import com.lumina.stream.data.DownloadStatus
import com.lumina.stream.data.LuminaNetwork
import com.lumina.stream.data.MediaItem
import com.lumina.stream.data.NetworkSettings
import com.lumina.stream.data.OfflineDownloadItem
import com.lumina.stream.data.SourceInfo
import com.lumina.stream.data.WatchProgressEntry
import com.lumina.stream.data.formatBytes
import com.lumina.stream.data.formatClock
import com.lumina.stream.data.upNextHeadingForCategory
import com.lumina.stream.ui.player.LuminaVideoPlayer
import com.lumina.stream.ui.theme.LuminaColors
import com.lumina.stream.ui.theme.OutfitFamily
import java.io.File

@Composable
fun WatchScreen(
    item: MediaItem,
    show: CatalogShow?,
    streamUrl: String,
    offlineFile: File?,
    downloadEntry: OfflineDownloadItem?,
    sourceInfo: SourceInfo?,
    recommended: List<CatalogShow>,
    progressEntry: WatchProgressEntry?,
    startPositionMs: Long,
    isSaved: Boolean,
    isFullscreen: Boolean,
    networkSettings: NetworkSettings,
    network: LuminaNetwork,
    prevEpisode: MediaItem?,
    nextEpisode: MediaItem?,
    onFullscreenChange: (Boolean) -> Unit,
    onBack: () -> Unit,
    onPlayItem: (MediaItem, Long) -> Unit,
    onToggleSave: () -> Unit,
    onDownload: () -> Unit,
    onPauseDownload: () -> Unit,
    onResumeDownload: () -> Unit,
    onOpenDownloads: () -> Unit,
    onProgress: (slug: String, currentMs: Long, durationMs: Long) -> Unit,
    nextAutoPlayItem: MediaItem? = nextEpisode ?: recommended.firstOrNull()?.primaryItem,
    resumePlaybackEnabled: Boolean = true,
    modifier: Modifier = Modifier
) {
    var selectedSeason by remember(show?.id) { mutableIntStateOf(item.season.coerceAtLeast(1)) }
    LaunchedEffect(item.slug) {
        selectedSeason = item.season.coerceAtLeast(1)
    }

    val cleanChips = remember(item) {
        listOf(item.badge, item.quality, item.year, item.durationLabel)
            .map { it.trim() }
            .filter { it.isNotBlank() && !it.equals("HD Stream", ignoreCase = true) }
            .distinctBy { it.lowercase() }
    }

    val isHlsItem = item.streamType.equals("hls", ignoreCase = true) ||
        streamUrl.contains("/api/hls/", ignoreCase = true) ||
        streamUrl.endsWith(".m3u8", ignoreCase = true) ||
        item.directUrl.contains(".m3u8", ignoreCase = true)
    val isTv = LocalIsTv.current
    val hPad = if (isTv) 36.dp else 14.dp
    val showDownloadBtn = !isHlsItem &&
        sourceInfo?.downloadable == true &&
        sourceInfo.sourceKind.lowercase() in setOf("r2", "drive")

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(LuminaColors.BgPage)
    ) {
        LuminaVideoPlayer(
            item = item,
            streamUrl = streamUrl,
            offlineFile = offlineFile,
            bufferProfile = networkSettings.bufferProfile,
            autoReconnect = networkSettings.autoReconnect,
            startPositionMs = startPositionMs,
            isFullscreen = isFullscreen,
            onFullscreenChange = onFullscreenChange,
            onBack = onBack,
            network = network,
            hasPrev = prevEpisode != null,
            hasNext = nextAutoPlayItem != null,
            onPrev = { prevEpisode?.let { onPlayItem(it, 0L) } },
            onNext = { nextAutoPlayItem?.let { onPlayItem(it, 0L) } },
            onProgress = onProgress,
            onEnded = {
                if (networkSettings.autoPlayNext && nextAutoPlayItem != null) {
                    onPlayItem(nextAutoPlayItem, 0L)
                }
            },
            modifier = if (isFullscreen) Modifier.fillMaxSize() else Modifier.fillMaxWidth()
        )

        if (!isFullscreen) {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(start = hPad, end = hPad, top = 12.dp, bottom = if (isTv) 40.dp else 86.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                item(key = "info_${item.slug}") {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(
                            text = item.title,
                            fontFamily = OutfitFamily,
                            fontWeight = FontWeight.ExtraBold,
                            fontSize = 22.sp,
                            color = LuminaColors.Ink
                        )

                        if (cleanChips.isNotEmpty()) {
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                cleanChips.forEachIndexed { idx, chip ->
                                    Text(
                                        text = chip,
                                        color = if (idx == 0) LuminaColors.RubySoft else LuminaColors.InkMuted,
                                        fontSize = 11.sp,
                                        fontWeight = if (idx == 0) FontWeight.ExtraBold else FontWeight.SemiBold,
                                        modifier = if (idx == 0) {
                                            Modifier
                                                .clip(RoundedCornerShape(6.dp))
                                                .background(LuminaColors.Ruby.copy(alpha = 0.16f))
                                                .border(1.dp, LuminaColors.Ruby.copy(alpha = 0.36f), RoundedCornerShape(6.dp))
                                                .padding(horizontal = 7.dp, vertical = 3.dp)
                                        } else {
                                            Modifier
                                        }
                                    )
                                }
                            }
                        }

                        if (item.subtitle.isNotBlank()) {
                            Text(item.subtitle, color = LuminaColors.InkMuted, fontSize = 12.sp)
                        }

                        // Action Buttons Row
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Button(
                                onClick = {
                                    val resumePos = if (resumePlaybackEnabled && progressEntry?.isResumable == true) progressEntry.currentTimeMs else 0L
                                    onPlayItem(item, resumePos)
                                },
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = LuminaColors.CtaBg,
                                    contentColor = LuminaColors.CtaInk
                                ),
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier
                                    .weight(1f)
                                    .height(44.dp)
                                    .tvFocusRing(RoundedCornerShape(12.dp), borderWidth = 2.5.dp)
                            ) {
                                Icon(Icons.Rounded.PlayArrow, contentDescription = null, modifier = Modifier.size(18.dp))
                                Spacer(Modifier.width(4.dp))
                                Text(
                                    text = if (resumePlaybackEnabled && progressEntry?.isResumable == true) "Resume ${formatClock(progressEntry.currentTimeMs)}" else "Play",
                                    fontWeight = FontWeight.Bold,
                                    maxLines = 1
                                )
                            }

                            // In-App Private Download (ONLY R2 & Google Drive — hidden for YouTube, Telegram & HLS!)
                            if (showDownloadBtn || downloadEntry != null) {
                                when (downloadEntry?.status) {
                                    DownloadStatus.COMPLETED -> {
                                        IconButton(
                                            onClick = onOpenDownloads,
                                            modifier = Modifier
                                                .tvFocusRing(RoundedCornerShape(12.dp), borderWidth = 2.dp)
                                                .size(44.dp)
                                                .clip(RoundedCornerShape(12.dp))
                                                .background(LuminaColors.Emerald.copy(alpha = 0.16f))
                                                .border(1.dp, LuminaColors.Emerald, RoundedCornerShape(12.dp))
                                        ) {
                                            Icon(Icons.Rounded.CheckCircle, contentDescription = "Saved Offline", tint = LuminaColors.Emerald)
                                        }
                                    }
                                    DownloadStatus.DOWNLOADING -> {
                                        IconButton(
                                            onClick = onPauseDownload,
                                            modifier = Modifier
                                                .tvFocusRing(RoundedCornerShape(12.dp), borderWidth = 2.dp)
                                                .size(44.dp)
                                                .clip(RoundedCornerShape(12.dp))
                                                .background(LuminaColors.Ruby.copy(alpha = 0.18f))
                                                .border(1.dp, LuminaColors.Ruby, RoundedCornerShape(12.dp))
                                        ) {
                                            Icon(Icons.Rounded.Pause, contentDescription = "Pause Download", tint = Color.White)
                                        }
                                    }
                                    DownloadStatus.PAUSED, DownloadStatus.FAILED, DownloadStatus.QUOTA_BLOCKED -> {
                                        if (showDownloadBtn) {
                                            IconButton(
                                                onClick = onResumeDownload,
                                                modifier = Modifier
                                                    .tvFocusRing(RoundedCornerShape(12.dp), borderWidth = 2.dp)
                                                    .size(44.dp)
                                                    .clip(RoundedCornerShape(12.dp))
                                                    .background(LuminaColors.BgSurface)
                                                    .border(1.dp, LuminaColors.RubyLight, RoundedCornerShape(12.dp))
                                            ) {
                                                Icon(Icons.Rounded.PlayArrow, contentDescription = "Resume Download", tint = LuminaColors.RubyLight)
                                            }
                                        }
                                    }
                                    else -> {
                                        if (showDownloadBtn) {
                                            IconButton(
                                                onClick = onDownload,
                                                modifier = Modifier
                                                    .tvFocusRing(RoundedCornerShape(12.dp), borderWidth = 2.dp)
                                                    .size(44.dp)
                                                    .clip(RoundedCornerShape(12.dp))
                                                    .background(LuminaColors.BgSurface)
                                                    .border(1.dp, LuminaColors.BorderStrong, RoundedCornerShape(12.dp))
                                            ) {
                                                Icon(Icons.Rounded.Download, contentDescription = "Download In-App", tint = LuminaColors.Ink)
                                            }
                                        }
                                    }
                                }
                            }

                            IconButton(
                                onClick = onToggleSave,
                                modifier = Modifier
                                    .tvFocusRing(RoundedCornerShape(12.dp), borderWidth = 2.dp)
                                    .size(44.dp)
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(LuminaColors.BgSurface)
                                    .border(
                                        1.dp,
                                        if (isSaved) LuminaColors.Emerald else LuminaColors.BorderStrong,
                                        RoundedCornerShape(12.dp)
                                    )
                            ) {
                                Icon(
                                    imageVector = if (isSaved) Icons.Rounded.Bookmark else Icons.Rounded.BookmarkBorder,
                                    contentDescription = "Save",
                                    tint = if (isSaved) LuminaColors.Emerald else LuminaColors.Ink
                                )
                            }
                        }

                        // Live Download Progress Strip (Pause / Resume state visible right inside Watch!)
                        if (downloadEntry != null && downloadEntry.status != DownloadStatus.COMPLETED) {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(LuminaColors.BgSurface)
                                    .border(1.dp, LuminaColors.Border, RoundedCornerShape(12.dp))
                                    .padding(10.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Text(
                                        text = when (downloadEntry.status) {
                                            DownloadStatus.DOWNLOADING -> "Downloading offline • ${downloadEntry.percent}%"
                                            DownloadStatus.PAUSED -> "Paused • ${downloadEntry.percent}%"
                                            DownloadStatus.QUOTA_BLOCKED -> "Monthly limit reached"
                                            else -> downloadEntry.errorMessage.ifBlank { "Paused — tap resume" }
                                        },
                                        color = LuminaColors.Ink,
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.Bold
                                    )
                                    Text(
                                        text = buildString {
                                            append(formatBytes(downloadEntry.downloadedBytes))
                                            if (downloadEntry.totalBytes > 0L) append(" / ${formatBytes(downloadEntry.totalBytes)}")
                                            if (downloadEntry.speedBytesPerSec > 0L) append(" • ${formatBytes(downloadEntry.speedBytesPerSec)}/s")
                                        },
                                        color = LuminaColors.InkMuted,
                                        fontSize = 10.sp
                                    )
                                }
                                LinearProgressIndicator(
                                    progress = { downloadEntry.percent / 100f },
                                    color = LuminaColors.Ruby,
                                    trackColor = Color.White.copy(alpha = 0.14f),
                                    modifier = Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(4.dp))
                                )
                            }
                        }

                        val cleanDesc = item.description.trim()
                        if (cleanDesc.isNotBlank() && !cleanDesc.equals("${item.title} in lumina cinema.", ignoreCase = true)) {
                            Text(cleanDesc, color = LuminaColors.InkSoft, fontSize = 13.sp, lineHeight = 19.sp)
                        }
                    }
                }

                // Series Episodes Selector
                if (show != null && show.isSeries) {
                    item(key = "episodes_${show.id}") {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(16.dp))
                                .background(LuminaColors.BgSurface)
                                .border(1.dp, LuminaColors.Border, RoundedCornerShape(16.dp))
                                .padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text("Episodes", fontFamily = OutfitFamily, fontWeight = FontWeight.Bold, color = LuminaColors.Ink)
                                Text("${show.episodes.size} Ep", color = LuminaColors.InkMuted, fontSize = 12.sp)
                            }
                            LazyRow(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                                items(show.seasons.keys.toList(), key = { it }) { sNum ->
                                    val active = sNum == selectedSeason
                                    Surface(
                                        onClick = { selectedSeason = sNum },
                                        shape = RoundedCornerShape(50),
                                        color = if (active) LuminaColors.Ruby else LuminaColors.BgElevated,
                                        modifier = Modifier.tvFocusRing(RoundedCornerShape(50), borderWidth = 2.dp)
                                    ) {
                                        Text(
                                            text = "S$sNum",
                                            color = if (active) Color.White else LuminaColors.InkSoft,
                                            fontSize = 12.sp,
                                            fontWeight = FontWeight.Bold,
                                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)
                                        )
                                    }
                                }
                            }
                            val seasonEps = show.seasons[selectedSeason] ?: show.episodes
                            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                items(seasonEps, key = { it.slug }) { ep ->
                                    val isCurr = ep.slug == item.slug
                                    Surface(
                                        onClick = { onPlayItem(ep, 0L) },
                                        shape = RoundedCornerShape(10.dp),
                                        color = if (isCurr) LuminaColors.Ruby else LuminaColors.BgElevated,
                                        border = if (isCurr) null else androidx.compose.foundation.BorderStroke(1.dp, LuminaColors.Border),
                                        modifier = Modifier.tvFocusRing(RoundedCornerShape(10.dp), borderWidth = 2.dp)
                                    ) {
                                        Text(
                                            text = String.format("%02d", ep.episode.coerceAtLeast(1)),
                                            color = if (isCurr) Color.White else LuminaColors.Ink,
                                            fontWeight = FontWeight.ExtraBold,
                                            fontSize = 13.sp,
                                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp)
                                        )
                                    }
                                }
                            }
                        }
                    }
                } else if (item.chapters.isNotEmpty()) {
                    item(key = "scenes_${item.slug}") {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(16.dp))
                                .background(LuminaColors.BgSurface)
                                .border(1.dp, LuminaColors.Border, RoundedCornerShape(16.dp))
                                .padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Text("Scenes", fontFamily = OutfitFamily, fontWeight = FontWeight.Bold, color = LuminaColors.Ink)
                            item.chapters.forEachIndexed { idx, ch ->
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .tvFocusRing(RoundedCornerShape(11.dp), borderWidth = 2.dp)
                                        .clip(RoundedCornerShape(11.dp))
                                        .background(LuminaColors.BgElevated)
                                        .clickable { onPlayItem(item, ch.timeSeconds * 1000L) }
                                        .padding(10.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                                ) {
                                    Box(
                                        modifier = Modifier
                                            .size(26.dp)
                                            .clip(CircleShape)
                                            .background(LuminaColors.Ruby),
                                        contentAlignment = Alignment.Center
                                    ) {
                                        Text("${idx + 1}", color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.ExtraBold)
                                    }
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(ch.label, color = LuminaColors.Ink, fontSize = 13.sp, fontWeight = FontWeight.Bold, maxLines = 1)
                                        if (ch.description.isNotBlank()) {
                                            Text(ch.description, color = LuminaColors.InkMuted, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        }
                                    }
                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                                        Icon(Icons.Rounded.Schedule, contentDescription = null, tint = LuminaColors.InkMuted, modifier = Modifier.size(12.dp))
                                        Text(formatClock(ch.timeSeconds * 1000L), color = LuminaColors.InkMuted, fontSize = 11.sp)
                                    }
                                }
                            }
                        }
                    }
                }

                // Up Next Recommendations (strictly same category!)
                if (recommended.isNotEmpty()) {
                    item(key = "upnext_head") {
                        Text(
                            upNextHeadingForCategory(item.category),
                            fontFamily = OutfitFamily,
                            fontWeight = FontWeight.ExtraBold,
                            fontSize = 17.sp,
                            color = LuminaColors.Ink
                        )
                    }
                    items(recommended, key = { "rec_${it.id}" }) { rec ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .tvFocusRing(RoundedCornerShape(14.dp), borderWidth = 2.dp)
                                .clip(RoundedCornerShape(14.dp))
                                .background(LuminaColors.BgSurface)
                                .border(1.dp, LuminaColors.Border, RoundedCornerShape(14.dp))
                                .clickable { onPlayItem(rec.primaryItem, 0L) }
                                .padding(9.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            AsyncImage(
                                model = rec.poster,
                                contentDescription = rec.title,
                                contentScale = ContentScale.Crop,
                                modifier = Modifier
                                    .width(50.dp)
                                    .height(70.dp)
                                    .clip(RoundedCornerShape(9.dp))
                            )
                            Column(modifier = Modifier.weight(1f)) {
                                Text(rec.title, color = LuminaColors.Ink, fontWeight = FontWeight.Bold, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(
                                    "${rec.category} • ${rec.primaryItem.durationLabel.ifBlank { rec.quality }}",
                                    color = LuminaColors.InkMuted,
                                    fontSize = 12.sp
                                )
                            }
                            Icon(Icons.Rounded.PlayArrow, contentDescription = "Play", tint = LuminaColors.RubyLight)
                        }
                    }
                }
            }
        }
    }
}
