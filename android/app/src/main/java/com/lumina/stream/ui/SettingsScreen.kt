package com.lumina.stream.ui

import android.text.format.DateFormat
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Backup
import androidx.compose.material.icons.rounded.CloudDone
import androidx.compose.material.icons.rounded.CloudOff
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.Restore
import androidx.compose.material.icons.rounded.Speed
import androidx.compose.material.icons.rounded.Sync
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.lumina.stream.BuildConfig
import com.lumina.stream.data.BufferProfile
import com.lumina.stream.data.DataMode
import com.lumina.stream.data.NetworkSettings
import com.lumina.stream.data.WorkerHealth
import com.lumina.stream.data.formatBytes
import com.lumina.stream.ui.theme.LuminaColors
import com.lumina.stream.ui.theme.OutfitFamily
import java.util.Date

@Composable
fun SettingsScreen(
    workerHealth: WorkerHealth?,
    isCheckingHealth: Boolean,
    networkSettings: NetworkSettings,
    catalogBackupBytes: Long,
    catalogBackupAt: Long,
    lastStateBackupAt: Long,
    hasAutoBackup: Boolean,
    onCheckHealth: () -> Unit,
    onSyncCatalog: () -> Unit,
    onUpdateNetwork: ((NetworkSettings) -> NetworkSettings) -> Unit,
    onExportBackup: () -> Unit,
    onImportBackup: () -> Unit,
    onRestoreAutoBackup: () -> Unit,
    modifier: Modifier = Modifier
) {
    val isTv = LocalIsTv.current
    val hPad = if (isTv) 36.dp else 14.dp
    LazyColumn(
        modifier = modifier
            .fillMaxSize()
            .background(LuminaColors.BgPage),
        contentPadding = PaddingValues(start = hPad, end = hPad, top = 12.dp, bottom = if (isTv) 40.dp else 104.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        item {
            Column {
                Text(
                    text = "Network & Backup",
                    fontFamily = OutfitFamily,
                    fontWeight = FontWeight.ExtraBold,
                    fontSize = 24.sp,
                    color = LuminaColors.Ink
                )
                Text(
                    text = "LUMINA Native v${BuildConfig.VERSION_NAME} • ${BuildConfig.SITE_BASE_URL}",
                    color = LuminaColors.InkMuted,
                    fontSize = 11.sp
                )
            }
        }

        // Live Cloudflare Worker Health & Monthly Quota
        item {
            SectionCard {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(
                        imageVector = if (workerHealth?.ok == true) Icons.Rounded.CloudDone else Icons.Rounded.CloudOff,
                        contentDescription = null,
                        tint = if (workerHealth?.ok == true) LuminaColors.Emerald else LuminaColors.RubyLight
                    )
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Live Server & Quota", color = LuminaColors.Ink, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                        Text(
                            text = when {
                                isCheckingHealth -> "Checking vk.720725115113.workers.dev..."
                                workerHealth?.ok == true -> "Connected • ${workerHealth.latencyMs} ms"
                                workerHealth != null -> "Offline: ${workerHealth.error}"
                                else -> "Tap Check Health to test edge latency"
                            },
                            color = LuminaColors.InkMuted,
                            fontSize = 11.sp
                        )
                    }
                    OutlinedButton(onClick = onCheckHealth, shape = RoundedCornerShape(10.dp), contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)) {
                        Text("Check", color = LuminaColors.Ink, fontSize = 12.sp)
                    }
                }

                workerHealth?.quota?.let { q ->
                    Spacer(Modifier.height(10.dp))
                    val pct = (q.percentUsed / 100.0).toFloat().coerceIn(0f, 1f)
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("Monthly Requests (${q.month})", color = LuminaColors.InkSoft, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
                        Text("${q.used} / ${q.limit}", color = LuminaColors.Ink, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                    }
                    Spacer(Modifier.height(5.dp))
                    LinearProgressIndicator(
                        progress = { pct },
                        color = if (q.blocked) LuminaColors.Ruby else LuminaColors.Emerald,
                        trackColor = Color.White.copy(alpha = 0.12f),
                        modifier = Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(6.dp))
                    )
                }
            }
        }

        // Network Optimization Panel
        item {
            SectionCard {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(Icons.Rounded.Speed, contentDescription = null, tint = LuminaColors.RubyLight)
                    Text("Network Optimization", color = LuminaColors.Ink, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                }
                Spacer(Modifier.height(8.dp))
                Text("Streaming Data Mode", color = LuminaColors.InkMuted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(6.dp))
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(DataMode.entries) { mode ->
                        val active = networkSettings.dataMode == mode
                        Surface(
                            onClick = { onUpdateNetwork { it.copy(dataMode = mode) } },
                            shape = RoundedCornerShape(50),
                            color = if (active) LuminaColors.Ruby else LuminaColors.BgElevated,
                            border = if (active) null else androidx.compose.foundation.BorderStroke(1.dp, LuminaColors.Border)
                        ) {
                            Text(
                                text = mode.label,
                                color = if (active) Color.White else LuminaColors.InkSoft,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Bold,
                                modifier = Modifier.padding(horizontal = 13.dp, vertical = 7.dp)
                            )
                        }
                    }
                }
                Spacer(Modifier.height(10.dp))
                Text("ExoPlayer Buffer Profile", color = LuminaColors.InkMuted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(6.dp))
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(BufferProfile.entries) { prof ->
                        val active = networkSettings.bufferProfile == prof
                        Surface(
                            onClick = { onUpdateNetwork { it.copy(bufferProfile = prof) } },
                            shape = RoundedCornerShape(50),
                            color = if (active) LuminaColors.Ruby else LuminaColors.BgElevated,
                            border = if (active) null else androidx.compose.foundation.BorderStroke(1.dp, LuminaColors.Border)
                        ) {
                            Text(
                                text = prof.label,
                                color = if (active) Color.White else LuminaColors.InkSoft,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Bold,
                                modifier = Modifier.padding(horizontal = 13.dp, vertical = 7.dp)
                            )
                        }
                    }
                }
                Spacer(Modifier.height(8.dp))
                SettingToggleRow(
                    title = "Wi-Fi Only Downloads",
                    subtitle = "Auto-pauses offline downloads on mobile data",
                    checked = networkSettings.wifiOnlyDownloads,
                    onCheckedChange = { v -> onUpdateNetwork { it.copy(wifiOnlyDownloads = v) } }
                )
                SettingToggleRow(
                    title = "Auto-Reconnect Streams",
                    subtitle = "Retries stalled video streams automatically",
                    checked = networkSettings.autoReconnect,
                    onCheckedChange = { v -> onUpdateNetwork { it.copy(autoReconnect = v) } }
                )
                SettingToggleRow(
                    title = "Auto-Play Next Episode",
                    subtitle = "Automatically advances series episodes",
                    checked = networkSettings.autoPlayNext,
                    onCheckedChange = { v -> onUpdateNetwork { it.copy(autoPlayNext = v) } }
                )
            }
        }

        // Offline Backup & Restore
        item {
            SectionCard {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(Icons.Rounded.Backup, contentDescription = null, tint = LuminaColors.Emerald)
                    Column(modifier = Modifier.weight(1f)) {
                        Text("Offline Backup & Restore", color = LuminaColors.Ink, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                        Text(
                            text = if (catalogBackupAt > 0L) {
                                "Catalog cached (${formatBytes(catalogBackupBytes)}) • ${formatTimestamp(catalogBackupAt)}"
                            } else {
                                "Using bundled catalog copy"
                            },
                            color = LuminaColors.InkMuted,
                            fontSize = 11.sp
                        )
                    }
                }
                if (lastStateBackupAt > 0L) {
                    Spacer(Modifier.height(4.dp))
                    Text(
                        "Last auto-backup (My List, Progress & History): ${formatTimestamp(lastStateBackupAt)}",
                        color = LuminaColors.InkMuted,
                        fontSize = 11.sp
                    )
                }
                Spacer(Modifier.height(10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    Button(
                        onClick = onSyncCatalog,
                        colors = ButtonDefaults.buttonColors(containerColor = LuminaColors.CtaBg, contentColor = LuminaColors.CtaInk),
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.weight(1f)
                    ) {
                        Icon(Icons.Rounded.Sync, contentDescription = null, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(5.dp))
                        Text("Sync Catalog", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    }
                    OutlinedButton(
                        onClick = onExportBackup,
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.weight(1f)
                    ) {
                        Icon(Icons.Rounded.Download, contentDescription = null, tint = LuminaColors.Ink, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(5.dp))
                        Text("Export JSON", color = LuminaColors.Ink, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    }
                }
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    OutlinedButton(
                        onClick = onImportBackup,
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier.weight(1f)
                    ) {
                        Icon(Icons.Rounded.Restore, contentDescription = null, tint = LuminaColors.Ink, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(5.dp))
                        Text("Import JSON", color = LuminaColors.Ink, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    }
                    if (hasAutoBackup) {
                        OutlinedButton(
                            onClick = onRestoreAutoBackup,
                            shape = RoundedCornerShape(10.dp),
                            modifier = Modifier.weight(1f)
                        ) {
                            Text("Restore Auto", color = LuminaColors.Emerald, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SectionCard(content: @Composable () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(18.dp))
            .background(LuminaColors.BgSurface)
            .border(1.dp, LuminaColors.Border, RoundedCornerShape(18.dp))
            .padding(14.dp)
    ) {
        content()
    }
}

@Composable
private fun SettingToggleRow(
    title: String,
    subtitle: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, color = LuminaColors.Ink, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            Text(subtitle, color = LuminaColors.InkMuted, fontSize = 11.sp)
        }
        Switch(
            checked = checked,
            onCheckedChange = onCheckedChange,
            colors = SwitchDefaults.colors(
                checkedThumbColor = Color.White,
                checkedTrackColor = LuminaColors.Ruby
            )
        )
    }
}

private fun formatTimestamp(ms: Long): String {
    return runCatching { DateFormat.format("dd MMM, hh:mm a", Date(ms)).toString() }.getOrDefault("")
}
