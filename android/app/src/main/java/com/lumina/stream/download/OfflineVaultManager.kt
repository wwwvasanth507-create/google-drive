package com.lumina.stream.download

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.StatFs
import com.lumina.stream.data.DownloadStatus
import com.lumina.stream.data.LuminaNetwork
import com.lumina.stream.data.MediaItem
import com.lumina.stream.data.OfflineDownloadItem
import com.lumina.stream.data.PreferencesStore
import com.lumina.stream.data.R2QuotaStatus
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.util.ArrayDeque
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

class OfflineVaultManager(
    private val context: Context,
    private val network: LuminaNetwork,
    private val prefs: PreferencesStore
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    // Strictly app-private internal storage — completely invisible to File Manager & Gallery!
    private val vaultDir = File(context.filesDir, "offline_vault")
    private val mediaDir = File(vaultDir, "payload")
    private val thumbDir = File(vaultDir, "thumbs")
    private val manifestFile = File(vaultDir, "offline_library.json")

    private val activeJobs = ConcurrentHashMap<String, Job>()
    private val activeCalls = ConcurrentHashMap<String, MutableSet<Call>>()
    private val activeTokens = ConcurrentHashMap<String, Long>()
    private val tokenGen = AtomicLong(0L)
    private val manifestLock = Any()

    private fun registerCall(slug: String, call: Call) {
        val set = activeCalls.getOrPut(slug) { ConcurrentHashMap.newKeySet() }
        set.add(call)
    }

    private fun unregisterCall(slug: String, call: Call) {
        activeCalls[slug]?.remove(call)
    }

    private fun cancelAllCalls(slug: String) {
        val set = activeCalls.remove(slug) ?: return
        set.forEach { runCatching { it.cancel() } }
    }

    private fun isRunValid(slug: String, token: Long): Boolean = activeTokens[slug] == token

    private val _items = MutableStateFlow<List<OfflineDownloadItem>>(emptyList())
    val items: StateFlow<List<OfflineDownloadItem>> = _items.asStateFlow()

    private val _quotaAlert = MutableStateFlow<R2QuotaStatus?>(null)
    val quotaAlert: StateFlow<R2QuotaStatus?> = _quotaAlert.asStateFlow()

    private val _lastMessage = MutableStateFlow<String?>(null)
    val lastMessage: StateFlow<String?> = _lastMessage.asStateFlow()

    init {
        ensurePrivateDirs()
        val loaded = loadManifest().map { item ->
            // Anything left mid-flight when process closed becomes PAUSED with bytes intact
            if (item.status == DownloadStatus.DOWNLOADING || item.status == DownloadStatus.QUEUED) {
                val diskBytes = File(item.localMediaPath).takeIf { it.exists() }?.length() ?: item.downloadedBytes
                item.copy(status = DownloadStatus.PAUSED, downloadedBytes = diskBytes, speedBytesPerSec = 0L)
            } else {
                item
            }
        }
        _items.value = loaded
        persistManifest(loaded)
        observeNetworkForAutoResume()
    }

    private fun ensurePrivateDirs() {
        vaultDir.mkdirs()
        mediaDir.mkdirs()
        thumbDir.mkdirs()
        runCatching {
            File(vaultDir, ".nomedia").createNewFile()
            File(thumbDir, ".nomedia").createNewFile()
            File(mediaDir, ".nomedia").createNewFile()
        }
    }

    private fun observeNetworkForAutoResume() {
        scope.launch {
            network.status.collect { st ->
                val settings = prefs.networkSettings.value
                if (!st.isOnline || (settings.wifiOnlyDownloads && !st.isWifi)) {
                    val activeSlugs = activeJobs.keys.toList()
                    if (activeSlugs.isNotEmpty()) {
                        val reason = if (!st.isOnline) "Network lost — paused safely" else "Waiting for Wi-Fi"
                        activeSlugs.forEach { pauseDownload(it, reason) }
                    }
                }
            }
        }
    }

    fun clearMessage() {
        _lastMessage.value = null
    }

    fun clearQuotaAlert() {
        _quotaAlert.value = null
    }

    fun getItem(slug: String): OfflineDownloadItem? = _items.value.firstOrNull { it.slug == slug }

    fun getCompletedMediaFile(slug: String): File? {
        val entry = _items.value.firstOrNull { it.slug == slug && it.status == DownloadStatus.COMPLETED }
            ?: return null
        val file = File(entry.localMediaPath)
        return if (file.exists() && file.length() > 0L) file else null
    }

    fun totalUsedBytes(): Long = _items.value.sumOf { item ->
        val m = File(item.localMediaPath).takeIf { it.exists() }?.length() ?: 0L
        val t = File(item.localThumbPath).takeIf { it.exists() }?.length() ?: 0L
        m + t
    }

    fun freeDeviceBytes(): Long = runCatching {
        val stat = StatFs(vaultDir.absolutePath)
        stat.availableBlocksLong * stat.blockSizeLong
    }.getOrDefault(0L)

    fun startOrResume(
        mediaItem: MediaItem,
        sourceKind: String,
        catalogStreamBase: String
    ) {
        val kind = sourceKind.trim().lowercase()
        val isHls = mediaItem.streamType.equals("hls", ignoreCase = true) ||
            mediaItem.directUrl.contains(".m3u8", ignoreCase = true)
        if (isHls || kind !in setOf("r2", "drive")) {
            _lastMessage.value = "Downloads are only available for R2 and Google Drive videos."
            return
        }
        val (allowed, reason) = network.canDownloadNow()
        val existing = getItem(mediaItem.slug)
        if (existing != null && existing.status == DownloadStatus.COMPLETED && File(existing.localMediaPath).exists()) {
            _lastMessage.value = "\"${mediaItem.title}\" is already saved offline."
            return
        }
        if (activeTokens.containsKey(mediaItem.slug)) return

        ensurePrivateDirs()
        val idHash = existing?.idHash ?: sha256Short(mediaItem.slug)
        val mediaFile = File(mediaDir, "$idHash.lum")
        val thumbFile = File(thumbDir, "$idHash.img")
        val diskBytes = mediaFile.takeIf { it.exists() }?.length() ?: 0L

        val entry = OfflineDownloadItem(
            slug = mediaItem.slug,
            idHash = idHash,
            title = mediaItem.title,
            subtitle = mediaItem.subtitle,
            category = mediaItem.category,
            durationLabel = mediaItem.durationLabel,
            quality = mediaItem.quality,
            mimeType = existing?.mimeType ?: "video/mp4",
            sourceKind = kind,
            posterUrl = mediaItem.poster,
            localThumbPath = thumbFile.absolutePath,
            localMediaPath = mediaFile.absolutePath,
            downloadedBytes = diskBytes,
            totalBytes = existing?.totalBytes ?: 0L,
            speedBytesPerSec = 0L,
            status = if (allowed) DownloadStatus.DOWNLOADING else DownloadStatus.PAUSED,
            errorMessage = if (allowed) "" else reason,
            createdAt = existing?.createdAt ?: System.currentTimeMillis(),
            updatedAt = System.currentTimeMillis()
        )
        upsertItem(entry)

        if (!allowed) {
            _lastMessage.value = reason
            return
        }

        launchWorker(entry, catalogStreamBase)
    }

    fun resumeBySlug(slug: String, catalogStreamBase: String) {
        val existing = getItem(slug) ?: return
        if (existing.status == DownloadStatus.COMPLETED) return
        if (existing.sourceKind.trim().lowercase() !in setOf("r2", "drive")) {
            val msg = "Downloads are disabled for Telegram, HLS, and YouTube videos."
            upsertItem(existing.copy(status = DownloadStatus.FAILED, errorMessage = msg, speedBytesPerSec = 0L))
            _lastMessage.value = msg
            return
        }
        if (activeTokens.containsKey(slug)) return
        val (allowed, reason) = network.canDownloadNow()
        if (!allowed) {
            upsertItem(existing.copy(status = DownloadStatus.PAUSED, errorMessage = reason, speedBytesPerSec = 0L))
            _lastMessage.value = reason
            return
        }
        val updated = existing.copy(
            status = DownloadStatus.DOWNLOADING,
            errorMessage = "",
            updatedAt = System.currentTimeMillis()
        )
        upsertItem(updated)
        launchWorker(updated, catalogStreamBase)
    }

    fun pauseDownload(slug: String, reason: String = "") {
        // Invalidate token FIRST so any blocked reader immediately stops touching state/disk
        activeTokens.remove(slug)
        cancelAllCalls(slug)
        activeJobs.remove(slug)?.cancel()

        synchronized(manifestLock) {
            val existing = getItem(slug) ?: run {
                if (activeTokens.isEmpty()) stopService()
                return
            }
            if (existing.status == DownloadStatus.COMPLETED) return
            val diskBytes = File(existing.localMediaPath).takeIf { it.exists() }?.length() ?: existing.downloadedBytes
            upsertItemLocked(
                existing.copy(
                    downloadedBytes = diskBytes,
                    speedBytesPerSec = 0L,
                    status = DownloadStatus.PAUSED,
                    errorMessage = reason,
                    updatedAt = System.currentTimeMillis()
                )
            )
        }
        if (activeTokens.isEmpty()) stopService()
    }

    fun pauseAll() {
        val slugs = (activeTokens.keys + activeJobs.keys).toSet()
        slugs.forEach { pauseDownload(it, "Paused") }
        stopService()
    }

    fun deleteDownload(slug: String) {
        // Invalidate token FIRST & abort active OkHttp socket immediately
        activeTokens.remove(slug)
        cancelAllCalls(slug)
        activeJobs.remove(slug)?.cancel()

        var mediaPath: String? = null
        var thumbPath: String? = null
        synchronized(manifestLock) {
            val existing = getItem(slug)
            mediaPath = existing?.localMediaPath
            thumbPath = existing?.localThumbPath
            val next = _items.value.filterNot { it.slug == slug }
            _items.value = next
            persistManifest(next)
        }
        if (!mediaPath.isNullOrBlank()) {
            runCatching { File(mediaPath!!).delete() }
        }
        if (!thumbPath.isNullOrBlank()) {
            runCatching { File(thumbPath!!).delete() }
            runCatching { File("$thumbPath.tmp").delete() }
        }
        // Second sweep after socket unwinds so zero stray bytes remain
        scope.launch {
            delay(350L)
            if (!activeTokens.containsKey(slug)) {
                if (!mediaPath.isNullOrBlank()) runCatching { File(mediaPath!!).delete() }
                if (!thumbPath.isNullOrBlank()) runCatching { File(thumbPath!!).delete() }
            }
        }
        _lastMessage.value = "Removed from offline vault"
        if (activeTokens.isEmpty()) stopService()
    }

    fun clearIncomplete() {
        val incomplete = _items.value.filter { it.status != DownloadStatus.COMPLETED }
        incomplete.forEach { deleteDownload(it.slug) }
    }

    private sealed class ChunkResult {
        data class Ok(
            val bytes: ByteArray,
            val totalBytes: Long,
            val mimeType: String,
            val statusCode: Int
        ) : ChunkResult()
        data class QuotaBlocked(val status: R2QuotaStatus?) : ChunkResult()
        data class Forbidden(val message: String) : ChunkResult()
        data class Fatal(val message: String) : ChunkResult()
        data object Aborted : ChunkResult()
    }

    private suspend fun fetchChunkWithRetry(
        slug: String,
        token: Long,
        endpoint: String,
        start: Long,
        end: Long,
        receivedBytesCounter: AtomicLong,
        onRetryMessage: (String) -> Unit
    ): ChunkResult {
        val buf = ByteArray(128 * 1024)
        var lastError = "Network error"

        for (attempt in 1..MAX_CHUNK_RETRIES) {
            if (!isRunValid(slug, token)) return ChunkResult.Aborted
            val (canContinue, netReason) = network.canDownloadNow()
            if (!canContinue) return ChunkResult.Fatal(netReason)

            val req = Request.Builder()
                .url(endpoint)
                .header("Range", "bytes=$start-$end")
                .header("Cache-Control", "no-store")
                .get()
                .build()

            val call = network.downloadClient.newCall(req)
            registerCall(slug, call)
            if (!isRunValid(slug, token)) {
                unregisterCall(slug, call)
                call.cancel()
                return ChunkResult.Aborted
            }

            var retryWaitMs = 0L
            val result: ChunkResult? = try {
                call.execute().use { res ->
                    if (!isRunValid(slug, token)) return@use ChunkResult.Aborted

                    if (res.code == 429) {
                        val raw = res.body?.string().orEmpty()
                        val parsed = runCatching { network.parseQuotaJson(JSONObject(raw)) }.getOrNull()
                        return@use ChunkResult.QuotaBlocked(parsed)
                    }

                    if (res.code == 403) {
                        return@use ChunkResult.Forbidden("Only R2, Drive and Telegram videos can be downloaded.")
                    }

                    if (res.code == 502 || res.code == 503 || res.code == 504) {
                        lastError = "Server busy (HTTP ${res.code})"
                        retryWaitMs = minOf(8000L, attempt * 1000L)
                        return@use null
                    }

                    if (!res.isSuccessful && res.code != 206) {
                        return@use ChunkResult.Fatal("Server returned HTTP ${res.code}")
                    }

                    var mimeType = "video/mp4"
                    val ct = res.header("Content-Type")
                    if (!ct.isNullOrBlank() && !ct.contains("json", ignoreCase = true)) {
                        mimeType = ct.substringBefore(';').trim().ifBlank { mimeType }
                    }

                    val cr = res.header("Content-Range").orEmpty()
                    val crTotal = Regex("/(\\d+)").find(cr)?.groupValues?.getOrNull(1)?.toLongOrNull() ?: 0L

                    val bodyStream = res.body?.byteStream() ?: run {
                        lastError = "Empty stream"
                        retryWaitMs = minOf(6000L, attempt * 900L)
                        return@use null
                    }

                    val out = ByteArrayOutputStream(minOf(BLOCK_SIZE.toInt(), (end - start + 1L).toInt()).coerceAtLeast(1024))
                    var chunkCount = 0L
                    while (isRunValid(slug, token)) {
                        val read = bodyStream.read(buf)
                        if (read == -1) break
                        out.write(buf, 0, read)
                        chunkCount += read
                        receivedBytesCounter.addAndGet(read.toLong())
                    }

                    if (!isRunValid(slug, token)) return@use ChunkResult.Aborted
                    if (chunkCount == 0L && crTotal > start) {
                        lastError = "Empty chunk at ${start / (1024 * 1024)} MB"
                        retryWaitMs = minOf(6000L, attempt * 1000L)
                        return@use null
                    }
                    ChunkResult.Ok(
                        bytes = out.toByteArray(),
                        totalBytes = if (crTotal > 0L) crTotal else if (res.code == 200) chunkCount else 0L,
                        mimeType = mimeType,
                        statusCode = res.code
                    )
                }
            } catch (e: Exception) {
                if (!isRunValid(slug, token)) return ChunkResult.Aborted
                lastError = e.message ?: "Connection interrupted"
                retryWaitMs = minOf(8000L, attempt * 1000L)
                null
            } finally {
                unregisterCall(slug, call)
            }

            if (result != null) return result
            if (attempt < MAX_CHUNK_RETRIES && isRunValid(slug, token)) {
                onRetryMessage("Reconnecting ($attempt/$MAX_CHUNK_RETRIES)...")
                delay(retryWaitMs)
            }
        }
        return ChunkResult.Fatal(lastError)
    }

    private fun launchWorker(initial: OfflineDownloadItem, catalogStreamBase: String) {
        val token = tokenGen.incrementAndGet()
        activeTokens[initial.slug] = token
        startService(initial.title, initial.percent, initial.slug)

        val job = scope.launch {
            val receivedBytes = AtomicLong(0L)
            val writtenBytesRef = AtomicLong(0L)
            val knownTotalRef = AtomicLong(initial.totalBytes)
            val currentMimeRef = AtomicReference(initial.mimeType)
            val retryNoteRef = AtomicReference("")
            val smoothSpeedRef = AtomicLong(0L)

            // Smooth EMA speed reporter — NEVER flashes 0 MB/s between chunks!
            val meterJob = launch {
                var lastSampleBytes = 0L
                var lastSampleAt = System.currentTimeMillis()
                var lastNotifAt = 0L
                var lastNotifPct = -1
                var ema = 0.0
                var idleTicks = 0

                while (isRunValid(initial.slug, token)) {
                    delay(750L)
                    if (!isRunValid(initial.slug, token)) break
                    val now = System.currentTimeMillis()
                    val elapsed = (now - lastSampleAt).coerceAtLeast(1L)
                    val curReceived = receivedBytes.get()
                    val delta = (curReceived - lastSampleBytes).coerceAtLeast(0L)
                    lastSampleBytes = curReceived
                    lastSampleAt = now

                    if (delta > 0L) {
                        idleTicks = 0
                        val instant = (delta.toDouble() * 1000.0) / elapsed.toDouble()
                        ema = if (ema <= 0.0) instant else (ema * 0.68 + instant * 0.32)
                    } else {
                        idleTicks += 1
                        // Hold smooth speed briefly during chunk handoff; only decay after 4+ quiet ticks (~3s)
                        ema = if (idleTicks >= 5) ema * 0.5 else ema * 0.88
                        if (ema < 8_192.0 && idleTicks >= 6) ema = 0.0
                    }
                    val smoothBps = ema.toLong().coerceAtLeast(0L)
                    smoothSpeedRef.set(smoothBps)

                    val updated = initial.copy(
                        downloadedBytes = writtenBytesRef.get(),
                        totalBytes = knownTotalRef.get(),
                        mimeType = currentMimeRef.get(),
                        speedBytesPerSec = smoothBps,
                        status = DownloadStatus.DOWNLOADING,
                        errorMessage = retryNoteRef.get(),
                        updatedAt = now
                    )
                    if (upsertItemIfValid(initial.slug, token, updated, persistNow = false)) {
                        if (updated.percent != lastNotifPct || now - lastNotifAt >= 1800L) {
                            lastNotifPct = updated.percent
                            lastNotifAt = now
                            startService(updated.title, updated.percent, updated.slug)
                        }
                    }
                }
            }

            try {
                if (!isRunValid(initial.slug, token)) return@launch
                downloadThumbnailIfNeeded(initial.posterUrl, File(initial.localThumbPath))
                if (!isRunValid(initial.slug, token)) return@launch

                val endpoint = network.buildDownloadUrl(initial.slug, catalogStreamBase)
                val targetFile = File(initial.localMediaPath)
                var offset = if (targetFile.exists()) targetFile.length() else 0L
                writtenBytesRef.set(offset)

                val firstEnd = offset + BLOCK_SIZE - 1L
                val first = fetchChunkWithRetry(
                    slug = initial.slug,
                    token = token,
                    endpoint = endpoint,
                    start = offset,
                    end = firstEnd,
                    receivedBytesCounter = receivedBytes,
                    onRetryMessage = { retryNoteRef.set(it) }
                )

                when (first) {
                    is ChunkResult.Aborted -> return@launch
                    is ChunkResult.QuotaBlocked -> {
                        if (first.status != null && isRunValid(initial.slug, token)) _quotaAlert.value = first.status
                        upsertItemIfValid(
                            initial.slug,
                            token,
                            initial.copy(
                                downloadedBytes = offset,
                                totalBytes = knownTotalRef.get(),
                                speedBytesPerSec = 0L,
                                status = DownloadStatus.QUOTA_BLOCKED,
                                errorMessage = first.status?.message?.ifBlank { "Monthly limit reached" }
                                    ?: "Monthly request limit reached",
                                updatedAt = System.currentTimeMillis()
                            )
                        )
                        if (isRunValid(initial.slug, token)) {
                            _lastMessage.value = "Monthly request limit reached — download paused."
                        }
                        return@launch
                    }
                    is ChunkResult.Forbidden -> {
                        upsertItemIfValid(
                            initial.slug,
                            token,
                            initial.copy(
                                downloadedBytes = offset,
                                totalBytes = knownTotalRef.get(),
                                speedBytesPerSec = 0L,
                                status = DownloadStatus.FAILED,
                                errorMessage = first.message,
                                updatedAt = System.currentTimeMillis()
                            )
                        )
                        return@launch
                    }
                    is ChunkResult.Fatal -> throw IllegalStateException(first.message)
                    is ChunkResult.Ok -> {
                        retryNoteRef.set("")
                        currentMimeRef.set(first.mimeType)
                        if (first.totalBytes > 0L) knownTotalRef.set(first.totalBytes)
                        val resetToZero = first.statusCode == 200 && offset > 0L
                        if (resetToZero) offset = 0L

                        RandomAccessFile(targetFile, "rw").use { raf ->
                            if (resetToZero) raf.setLength(0L)
                            raf.seek(offset)
                            raf.write(first.bytes)
                        }
                        offset += first.bytes.size.toLong()
                        writtenBytesRef.set(offset)

                        val kt = knownTotalRef.get()
                        if (first.statusCode == 200 || (kt > 0L && offset >= kt)) {
                            val completed = initial.copy(
                                downloadedBytes = offset,
                                totalBytes = if (kt > 0L) kt else offset,
                                mimeType = currentMimeRef.get(),
                                speedBytesPerSec = 0L,
                                status = DownloadStatus.COMPLETED,
                                errorMessage = "",
                                updatedAt = System.currentTimeMillis()
                            )
                            if (upsertItemIfValid(initial.slug, token, completed)) {
                                prefs.saveInternalAutoBackup(
                                    _items.value.filter { it.status == DownloadStatus.COMPLETED }.map { it.slug }
                                )
                                _lastMessage.value = "Saved \"${completed.title}\" offline inside LUMINA!"
                            }
                            return@launch
                        }
                    }
                }

                // 3-chunk sliding window parallel prefetch keeps pipe 100% full (no 0 MB/s gaps!)
                var nextStart = offset
                var lastPersistAt = System.currentTimeMillis()
                val queue = ArrayDeque<Pair<Long, Deferred<ChunkResult>>>()

                fun enqueueUpToLimit() {
                    while (isRunValid(initial.slug, token) && queue.size < PREFETCH_COUNT) {
                        val kt = knownTotalRef.get()
                        if (kt > 0L && nextStart >= kt) break
                        val chunkStart = nextStart
                        val chunkEnd = if (kt > 0L) {
                            minOf(chunkStart + BLOCK_SIZE - 1L, kt - 1L)
                        } else {
                            chunkStart + BLOCK_SIZE - 1L
                        }
                        nextStart = chunkEnd + 1L
                        val d = scope.async {
                            fetchChunkWithRetry(
                                slug = initial.slug,
                                token = token,
                                endpoint = endpoint,
                                start = chunkStart,
                                end = chunkEnd,
                                receivedBytesCounter = receivedBytes,
                                onRetryMessage = { retryNoteRef.set(it) }
                            )
                        }
                        queue.addLast(chunkStart to d)
                    }
                }

                enqueueUpToLimit()

                while (isRunValid(initial.slug, token) && queue.isNotEmpty()) {
                    val (chunkStart, deferred) = queue.removeFirst()
                    val res = deferred.await()
                    if (!isRunValid(initial.slug, token)) break

                    when (res) {
                        is ChunkResult.Aborted -> return@launch
                        is ChunkResult.QuotaBlocked -> {
                            queue.forEach { it.second.cancel() }
                            cancelAllCalls(initial.slug)
                            if (res.status != null && isRunValid(initial.slug, token)) _quotaAlert.value = res.status
                            upsertItemIfValid(
                                initial.slug,
                                token,
                                initial.copy(
                                    downloadedBytes = offset,
                                    totalBytes = knownTotalRef.get(),
                                    speedBytesPerSec = 0L,
                                    status = DownloadStatus.QUOTA_BLOCKED,
                                    errorMessage = res.status?.message?.ifBlank { "Monthly limit reached" }
                                        ?: "Monthly request limit reached",
                                    updatedAt = System.currentTimeMillis()
                                )
                            )
                            return@launch
                        }
                        is ChunkResult.Forbidden -> {
                            queue.forEach { it.second.cancel() }
                            cancelAllCalls(initial.slug)
                            upsertItemIfValid(
                                initial.slug,
                                token,
                                initial.copy(
                                    downloadedBytes = offset,
                                    totalBytes = knownTotalRef.get(),
                                    speedBytesPerSec = 0L,
                                    status = DownloadStatus.FAILED,
                                    errorMessage = res.message,
                                    updatedAt = System.currentTimeMillis()
                                )
                            )
                            return@launch
                        }
                        is ChunkResult.Fatal -> {
                            queue.forEach { it.second.cancel() }
                            cancelAllCalls(initial.slug)
                            throw IllegalStateException(res.message)
                        }
                        is ChunkResult.Ok -> {
                            retryNoteRef.set("")
                            if (res.totalBytes > 0L) knownTotalRef.set(res.totalBytes)
                            currentMimeRef.set(res.mimeType)

                            RandomAccessFile(targetFile, "rw").use { raf ->
                                raf.seek(chunkStart)
                                raf.write(res.bytes)
                            }
                            offset = chunkStart + res.bytes.size.toLong()
                            writtenBytesRef.set(offset)

                            val kt = knownTotalRef.get()
                            val now = System.currentTimeMillis()
                            if (now - lastPersistAt >= 4000L || (kt > 0L && offset >= kt)) {
                                lastPersistAt = now
                                upsertItemIfValid(
                                    initial.slug,
                                    token,
                                    initial.copy(
                                        downloadedBytes = offset,
                                        totalBytes = kt,
                                        mimeType = currentMimeRef.get(),
                                        speedBytesPerSec = smoothSpeedRef.get(),
                                        status = DownloadStatus.DOWNLOADING,
                                        errorMessage = "",
                                        updatedAt = now
                                    ),
                                    persistNow = true
                                )
                            }

                            if (kt > 0L && offset >= kt) {
                                queue.forEach { it.second.cancel() }
                                val completed = initial.copy(
                                    downloadedBytes = offset,
                                    totalBytes = kt,
                                    mimeType = currentMimeRef.get(),
                                    speedBytesPerSec = 0L,
                                    status = DownloadStatus.COMPLETED,
                                    errorMessage = "",
                                    updatedAt = System.currentTimeMillis()
                                )
                                if (upsertItemIfValid(initial.slug, token, completed)) {
                                    prefs.saveInternalAutoBackup(
                                        _items.value.filter { it.status == DownloadStatus.COMPLETED }.map { it.slug }
                                    )
                                    _lastMessage.value = "Saved \"${completed.title}\" offline inside LUMINA!"
                                }
                                return@launch
                            }

                            enqueueUpToLimit()
                        }
                    }
                }
            } catch (_: CancellationException) {
                // Pause/Delete handled cleanly
            } catch (e: Exception) {
                if (!isRunValid(initial.slug, token)) return@launch
                val diskBytes = File(initial.localMediaPath).takeIf { it.exists() }?.length() ?: initial.downloadedBytes
                upsertItemIfValid(
                    initial.slug,
                    token,
                    initial.copy(
                        downloadedBytes = diskBytes,
                        totalBytes = knownTotalRef.get(),
                        speedBytesPerSec = 0L,
                        status = DownloadStatus.FAILED,
                        errorMessage = e.message ?: "Download interrupted — tap Resume to continue",
                        updatedAt = System.currentTimeMillis()
                    )
                )
            } finally {
                meterJob.cancel()
                if (activeTokens[initial.slug] == token) {
                    activeTokens.remove(initial.slug)
                    cancelAllCalls(initial.slug)
                    activeJobs.remove(initial.slug)
                }
                if (activeTokens.isEmpty()) stopService()
            }
        }
        activeJobs[initial.slug] = job
    }

    private suspend fun downloadThumbnailIfNeeded(url: String, dest: File) {
        if (url.isBlank() || (dest.exists() && dest.length() > 1024L)) return
        withContext(Dispatchers.IO) {
            runCatching {
                val req = Request.Builder().url(url).get().build()
                network.imageClient.newCall(req).execute().use { res ->
                    if (!res.isSuccessful) return@use
                    val tmp = File(dest.parentFile, "${dest.name}.tmp")
                    res.body?.byteStream()?.use { input ->
                        tmp.outputStream().use { output -> input.copyTo(output) }
                    }
                    if (tmp.exists() && tmp.length() > 0L) {
                        tmp.renameTo(dest)
                    }
                }
            }
        }
    }

    private fun startService(title: String, percent: Int, slug: String) {
        if (activeTokens.isEmpty()) return
        runCatching {
            val intent = Intent(context, OfflineDownloadService::class.java).apply {
                action = OfflineDownloadService.ACTION_PROGRESS
                putExtra(OfflineDownloadService.EXTRA_TITLE, title)
                putExtra(OfflineDownloadService.EXTRA_PERCENT, percent)
                putExtra(OfflineDownloadService.EXTRA_SLUG, slug)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }
    }

    private fun stopService() {
        runCatching {
            val intent = Intent(context, OfflineDownloadService::class.java).apply {
                action = OfflineDownloadService.ACTION_STOP
            }
            context.startService(intent)
        }
    }

    private fun upsertItem(item: OfflineDownloadItem) {
        synchronized(manifestLock) {
            upsertItemLocked(item)
        }
    }

    private fun upsertItemIfValid(
        slug: String,
        token: Long,
        item: OfflineDownloadItem,
        persistNow: Boolean = true
    ): Boolean {
        synchronized(manifestLock) {
            if (!isRunValid(slug, token)) return false
            upsertItemLocked(item, persistNow)
            return true
        }
    }

    private fun upsertItemLocked(item: OfflineDownloadItem, persistNow: Boolean = true) {
        val current = _items.value.toMutableList()
        val idx = current.indexOfFirst { it.slug == item.slug }
        if (idx >= 0) current[idx] = item else current.add(0, item)
        _items.value = current.sortedByDescending { it.updatedAt }
        if (persistNow) persistManifest(_items.value)
    }

    private fun persistManifest(list: List<OfflineDownloadItem>) {
        runCatching {
            ensurePrivateDirs()
            val arr = JSONArray()
            list.forEach { it ->
                arr.put(
                    JSONObject()
                        .put("slug", it.slug)
                        .put("idHash", it.idHash)
                        .put("title", it.title)
                        .put("subtitle", it.subtitle)
                        .put("category", it.category)
                        .put("durationLabel", it.durationLabel)
                        .put("quality", it.quality)
                        .put("mimeType", it.mimeType)
                        .put("sourceKind", it.sourceKind)
                        .put("posterUrl", it.posterUrl)
                        .put("localThumbPath", it.localThumbPath)
                        .put("localMediaPath", it.localMediaPath)
                        .put("downloadedBytes", it.downloadedBytes)
                        .put("totalBytes", it.totalBytes)
                        .put("status", it.status.name)
                        .put("errorMessage", it.errorMessage)
                        .put("createdAt", it.createdAt)
                        .put("updatedAt", it.updatedAt)
                )
            }
            val tmp = File(vaultDir, "offline_library.json.tmp")
            tmp.writeText(arr.toString())
            tmp.renameTo(manifestFile)
        }
    }

    private fun loadManifest(): List<OfflineDownloadItem> {
        if (!manifestFile.exists()) return emptyList()
        return runCatching {
            val arr = JSONArray(manifestFile.readText())
            buildList {
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    val statusName = o.optString("status", DownloadStatus.PAUSED.name)
                    val status = DownloadStatus.entries.firstOrNull { it.name == statusName }
                        ?: DownloadStatus.PAUSED
                    add(
                        OfflineDownloadItem(
                            slug = o.optString("slug"),
                            idHash = o.optString("idHash"),
                            title = o.optString("title"),
                            subtitle = o.optString("subtitle"),
                            category = o.optString("category"),
                            durationLabel = o.optString("durationLabel"),
                            quality = o.optString("quality"),
                            mimeType = o.optString("mimeType", "video/mp4"),
                            sourceKind = o.optString("sourceKind", "r2"),
                            posterUrl = o.optString("posterUrl"),
                            localThumbPath = o.optString("localThumbPath"),
                            localMediaPath = o.optString("localMediaPath"),
                            downloadedBytes = o.optLong("downloadedBytes", 0L),
                            totalBytes = o.optLong("totalBytes", 0L),
                            status = status,
                            errorMessage = o.optString("errorMessage"),
                            createdAt = o.optLong("createdAt", 0L),
                            updatedAt = o.optLong("updatedAt", 0L)
                        )
                    )
                }
            }
        }.getOrDefault(emptyList())
    }

    private fun sha256Short(input: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(input.toByteArray())
        return digest.take(12).joinToString("") { "%02x".format(it) }
    }

    companion object {
        private const val BLOCK_SIZE = 4L * 1024L * 1024L // 4 MB chunks matching Worker
        private const val PREFETCH_COUNT = 5 // 5 concurrent chunks saturate mobile broadband cleanly across all sources
        private const val MAX_CHUNK_RETRIES = 12
    }
}
