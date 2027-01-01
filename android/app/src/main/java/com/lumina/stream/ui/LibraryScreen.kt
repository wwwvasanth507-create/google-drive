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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.DeleteOutline
import androidx.compose.material.icons.rounded.DownloadDone
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.Pause
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Storage
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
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
import com.lumina.stream.data.HistoryEntry
import com.lumina.stream.data.OfflineDownloadItem
import com.lumina.stream.data.WatchProgressEntry
import com.lumina.stream.data.formatBytes
import com.lumina.stream.ui.theme.LuminaColors
import com.lumina.stream.ui.theme.OutfitFamily
import java.io.File

@Composable
fun LibraryScreen(
    downloads: List<OfflineDownloadItem>,
    usedBytes: Long,
    freeBytes: Long,
    watchlistShows: List<CatalogShow>,
    history: List<HistoryEntry>,
    progressMap: Map<String, WatchProgressEntry>,
    onPlayOffline: (String) -> Unit,
    onPauseDownload: (String) -> Unit,
    onResumeDownload: (String) -> Unit,
    onDeleteDownload: (String) -> Unit,
    onPauseAll: () -> Unit,
    onClearIncomplete: () -> Unit,
    onPlayShow: (CatalogShow) -> Unit,
    onToggleBookmark: (CatalogShow) -> Unit,
    onPlayHistory: (String) -> Unit,
    onClearHistory: () -> Unit,
    modifier: Modifier = Modifier
) {
    val isTv = LocalIsTv.current
    val hPad = if (isTv) 36.dp else 14.dp
    var tab by remember { mutableIntStateOf(0) } // 0 = Downloads, 1 = My List, 2 = History
    val activeCount = downloads.count { it.status == DownloadStatus.DOWNLOADING }
    val incompleteCount = downloads.count { it.status != DownloadStatus.COMPLETED }

    Column(
        modifier = modifier
            .fillMaxSize()
            .background(LuminaColors.BgPage)
    ) {
        Column(modifier = Modifier.padding(horizontal = hPad, vertical = 12.dp)) {
            Text(
                text = "Library",
                fontFamily = OutfitFamily,
                fontWeight = FontWeight.ExtraBold,
                fontSize = 24.sp,
                color = LuminaColors.Ink
            )
            Spacer(Modifier.height(10.dp))
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(LuminaColors.BgSurface)
                    .border(1.dp, LuminaColors.Border, RoundedCornerShape(14.dp))
                    .padding(4.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                listOf(
                    "Downloads (${downloads.size})",
                    "My List (${watchlistShows.size})",
                    "History (${history.size})"
                ).forEachIndexed { idx, label ->
                    val active = tab == idx
                    Surface(
                        onClick = { tab = idx },
                        shape = RoundedCornerShape(10.dp),
                        color = if (active) LuminaColors.Ruby else Color.Transparent,
                        modifier = Modifier
                            .weight(1f)
                            .tvFocusRing(RoundedCornerShape(10.dp), borderWidth = 2.dp)
                    ) {
                        Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(vertical = 9.dp)) {
                            Text(
                                text = label,
                                color = if (active) Color.White else LuminaColors.InkMuted,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1
                            )
                        }
                    }
                }
            }
        }

        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(start = 14.dp, end = 14.dp, bottom = 104.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            when (tab) {
                0 -> {
                    // Private Storage Meter Card
                    item(key = "vault_meter") {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(16.dp))
                                .background(LuminaColors.BgSurface)
                                .border(1.dp, LuminaColors.Border, RoundedCornerShape(16.dp))
                                .padding(14.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Icon(Icons.Rounded.Storage, contentDescription = null, tint = LuminaColors.Emerald, modifier = Modifier.size(18.dp))
                                Column(modifier = Modifier.weight(1f)) {
                                    Text("Private Offline Vault", color = LuminaColors.Ink, fontWeight = FontWeight.Bold, fontSize = 14.sp)
                                    Text(
                                        "${formatBytes(usedBytes)} used • ${formatBytes(freeBytes)} free",
                                        color = LuminaColors.InkMuted,
                                        fontSize = 11.sp
                                    )
                                }
                                Icon(Icons.Rounded.Lock, contentDescription = null, tint = LuminaColors.Emerald, modifier = Modifier.size(16.dp))
                            }
                            Text(
                                "Stored exclusively inside LUMINA. Hidden from File Manager, Gallery & other apps. Includes offline thumbnails.",
                                color = LuminaColors.InkMuted,
                                fontSize = 11.sp,
                                lineHeight = 15.sp
                            )
                            if (activeCount > 0 || incompleteCount > 0) {
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    if (activeCount > 0) {
                                        TextButton(onClick = onPauseAll, contentPadding = PaddingValues(horizontal = 8.dp)) {
                                            Text("Pause All", color = LuminaColors.RubyLight, fontWeight = FontWeight.Bold, fontSize = 12.sp)
                                        }
                                    }
                                    if (incompleteCount > 0) {
                                        TextButton(onClick = onClearIncomplete, contentPadding = PaddingValues(horizontal = 8.dp)) {
                                            Text("Clear Incomplete", color = LuminaColors.InkMuted, fontSize = 12.sp)
                                        }
                                    }
                                }
                            }
                        }
                    }

                    if (downloads.isEmpty()) {
                        item(key = "dl_empty") {
                            EmptyBox(
                                title = "No offline downloads yet",
                                subtitle = "Cloudflare R2 & Google Drive videos can be saved here with pause & resume support."
                            )
                        }
                    } else {
                        items(downloads, key = { it.slug }) { dl ->
                            val localThumb = File(dl.localThumbPath).takeIf { it.exists() && it.length() > 0L }
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(15.dp))
                                    .background(LuminaColors.BgSurface)
                                    .border(1.dp, LuminaColors.Border, RoundedCornerShape(15.dp))
                                    .clickable(enabled = dl.status == DownloadStatus.COMPLETED) {
                                        onPlayOffline(dl.slug)
                                    }
                                    .padding(10.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(11.dp)
                            ) {
                                // Offline thumbnail loads strictly from local private file first!
                                AsyncImage(
                                    model = localThumb ?: dl.posterUrl,
                                    contentDescription = dl.title,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier
                                        .width(56.dp)
                                        .height(78.dp)
                                        .clip(RoundedCornerShape(9.dp))
                                        .background(LuminaColors.BgElevated)
                                )
                                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                    Text(
                                        text = dl.title,
                                        color = LuminaColors.Ink,
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 14.sp,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    val statusText = when (dl.status) {
                                        DownloadStatus.COMPLETED -> "Offline Ready • ${formatBytes(dl.totalBytes)}"
                                        DownloadStatus.DOWNLOADING -> {
                                            val spd = if (dl.speedBytesPerSec > 0L) " • ${formatBytes(dl.speedBytesPerSec)}/s" else ""
                                            "${dl.percent}% • ${formatBytes(dl.downloadedBytes)}$spd"
                                        }
                                        DownloadStatus.PAUSED -> "Paused (${dl.percent}%) • ${formatBytes(dl.downloadedBytes)}"
                                        DownloadStatus.QUOTA_BLOCKED -> "Quota limit reached"
                                        DownloadStatus.FAILED -> dl.errorMessage.ifBlank { "Interrupted — Resume" }
                                        DownloadStatus.QUEUED -> "Queued..."
                                    }
                                    Text(
                                        text = statusText,
                                        color = if (dl.status == DownloadStatus.COMPLETED) LuminaColors.Emerald else LuminaColors.InkMuted,
                                        fontSize = 11.sp,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                    if (dl.status != DownloadStatus.COMPLETED) {
                                        LinearProgressIndicator(
                                            progress = { dl.percent / 100f },
                                            color = LuminaColors.Ruby,
                                            trackColor = Color.White.copy(alpha = 0.14f),
                                            modifier = Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(4.dp))
                                        )
                                    }
                                }

                                // Pause / Resume / Play control
                                when (dl.status) {
                                    DownloadStatus.COMPLETED -> {
                                        IconButton(
                                            onClick = { onPlayOffline(dl.slug) },
                                            modifier = Modifier
                                                .size(36.dp)
                                                .clip(RoundedCornerShape(10.dp))
                                                .background(LuminaColors.CtaBg)
                                        ) {
                                            Icon(Icons.Rounded.PlayArrow, contentDescription = "Play Offline", tint = LuminaColors.CtaInk)
                                        }
                                    }
                                    DownloadStatus.DOWNLOADING -> {
                                        IconButton(
                                            onClick = { onPauseDownload(dl.slug) },
                                            modifier = Modifier
                                                .size(36.dp)
                                                .clip(RoundedCornerShape(10.dp))
                                                .background(LuminaColors.Ruby)
                                        ) {
                                            Icon(Icons.Rounded.Pause, contentDescription = "Pause", tint = Color.White)
                                        }
                                    }
                                    else -> {
                                        IconButton(
                                            onClick = { onResumeDownload(dl.slug) },
                                            modifier = Modifier
                                                .size(36.dp)
                                                .clip(RoundedCornerShape(10.dp))
                                                .background(LuminaColors.BgElevated)
                                                .border(1.dp, LuminaColors.RubyLight, RoundedCornerShape(10.dp))
                                        ) {
                                            Icon(Icons.Rounded.PlayArrow, contentDescription = "Resume", tint = LuminaColors.RubyLight)
                                        }
                                    }
                                }
                                IconButton(
                                    onClick = { onDeleteDownload(dl.slug) },
                                    modifier = Modifier.size(34.dp)
                                ) {
                                    Icon(Icons.Rounded.DeleteOutline, contentDescription = "Delete", tint = LuminaColors.InkMuted, modifier = Modifier.size(18.dp))
                                }
                            }
                        }
                    }
                }

                1 -> {
                    if (watchlistShows.isEmpty()) {
                        item(key = "wl_empty") {
                            EmptyBox("My List is empty", "Save movies or series using the bookmark icon.")
                        }
                    } else {
                        val rows = watchlistShows.chunked(2)
                        items(rows, key = { r -> r.joinToString("_") { it.id } }) { row ->
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                row.forEach { show ->
                                    PosterGridCard(
                                        show = show,
                                        isOfflineReady = false,
                                        isSaved = true,
                                        progress = progressMap[show.primaryItem.slug],
                                        onPlay = { onPlayShow(show) },
                                        onToggleSave = { onToggleBookmark(show) },
                                        modifier = Modifier.weight(1f)
                                    )
                                }
                                if (row.size == 1) Spacer(Modifier.weight(1f))
                            }
                        }
                    }
                }

                else -> {
                    if (history.isNotEmpty()) {
                        item(key = "hist_clear") {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                                Button(
                                    onClick = onClearHistory,
                                    colors = ButtonDefaults.buttonColors(containerColor = LuminaColors.BgSurface, contentColor = LuminaColors.InkSoft),
                                    shape = RoundedCornerShape(10.dp),
                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
                                ) {
                                    Icon(Icons.Rounded.DeleteOutline, contentDescription = null, modifier = Modifier.size(15.dp))
                                    Spacer(Modifier.width(4.dp))
                                    Text("Clear History", fontSize = 12.sp)
                                }
                            }
                        }
                    }
                    if (history.isEmpty()) {
                        item(key = "hist_empty") {
                            EmptyBox("No watch history", "Titles you watch will appear here automatically.")
                        }
                    } else {
                        items(history, key = { "${it.slug}_${it.watchedAt}" }) { h ->
                            val prog = progressMap[h.slug]
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(14.dp))
                                    .background(LuminaColors.BgSurface)
                                    .border(1.dp, LuminaColors.Border, RoundedCornerShape(14.dp))
                                    .clickable { onPlayHistory(h.slug) }
                                    .padding(9.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(12.dp)
                            ) {
                                AsyncImage(
                                    model = h.poster,
                                    contentDescription = h.title,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier.width(48.dp).height(66.dp).clip(RoundedCornerShape(8.dp))
                                )
                                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                    Text(h.title, color = LuminaColors.Ink, fontWeight = FontWeight.Bold, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    Text(h.category, color = LuminaColors.InkMuted, fontSize = 11.sp)
                                    if (prog != null && prog.percent > 0.02f) {
                                        LinearProgressIndicator(
                                            progress = { prog.percent },
                                            color = LuminaColors.Ruby,
                                            trackColor = Color.White.copy(alpha = 0.14f),
                                            modifier = Modifier.fillMaxWidth().height(3.dp)
                                        )
                                    }
                                }
                                Icon(Icons.Rounded.PlayArrow, contentDescription = "Resume", tint = LuminaColors.Ink)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun EmptyBox(title: String, subtitle: String) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(LuminaColors.BgSurface)
            .border(1.dp, LuminaColors.Border, RoundedCornerShape(16.dp))
            .padding(28.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Icon(Icons.Rounded.DownloadDone, contentDescription = null, tint = LuminaColors.InkMuted, modifier = Modifier.size(30.dp))
        Spacer(Modifier.height(8.dp))
        Text(title, color = LuminaColors.Ink, fontWeight = FontWeight.Bold, fontSize = 15.sp)
        Spacer(Modifier.height(4.dp))
        Text(subtitle, color = LuminaColors.InkMuted, fontSize = 12.sp)
    }
}
