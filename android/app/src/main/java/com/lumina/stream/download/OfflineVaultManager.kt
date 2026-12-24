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
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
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
import java.io.File
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong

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
    private val activeCalls = ConcurrentHashMap<String, Call>()
    private val activeTokens = ConcurrentHashMap<String, Long>()
    private val tokenGen = AtomicLong(0L)
    private val manifestLock = Any()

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
        if (sourceKind.equals("youtube", ignoreCase = true)) {
            _lastMessage.value = "YouTube videos cannot be downloaded."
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
            sourceKind = sourceKind.lowercase(),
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
        val call = activeCalls.remove(slug)
        runCatching { call?.cancel() }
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
        val call = activeCalls.remove(slug)
        runCatching { call?.cancel() }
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

    private fun launchWorker(initial: OfflineDownloadItem, catalogStreamBase: String) {
        val token = tokenGen.incrementAndGet()
        activeTokens[initial.slug] = token
        startService(initial.title, initial.percent, initial.slug)

        val job = scope.launch {
            try {
                // Save thumbnail privately for 100% offline library display
                if (!isRunValid(initial.slug, token)) return@launch
                downloadThumbnailIfNeeded(initial.posterUrl, File(initial.localThumbPath))
                if (!isRunValid(initial.slug, token)) return@launch

                val endpoint = network.buildDownloadUrl(initial.slug, catalogStreamBase)
                val targetFile = File(initial.localMediaPath)
                var offset = if (targetFile.exists()) targetFile.length() else 0L
                var totalBytes = initial.totalBytes
                var mimeType = initial.mimeType
                val buffer = ByteArray(256 * 1024)
                var lastEmitAt = 0L
                var lastNotifAt = 0L
                var lastNotifPct = -1
                var lastPersistAt = 0L
                var windowBytes = 0L
                var windowStart = System.currentTimeMillis()
                var currentSpeed = 0L

                var consecutiveErrors = 0
                while (isRunValid(initial.slug, token)) {
                    val (canContinue, netReason) = network.canDownloadNow()
                    if (!canContinue) {
                        if (isRunValid(initial.slug, token)) {
                            upsertItemIfValid(
                                initial.slug,
                                token,
                                initial.copy(
                                    downloadedBytes = offset,
                                    totalBytes = totalBytes,
                                    mimeType = mimeType,
                                    speedBytesPerSec = 0L,
                                    status = DownloadStatus.PAUSED,
                                    errorMessage = netReason,
                                    updatedAt = System.currentTimeMillis()
                                )
                            )
                            _lastMessage.value = netReason
                        }
                        return@launch
                    }

                    val chunkEnd = offset + BLOCK_SIZE - 1L
                    val req = Request.Builder()
                        .url(endpoint)
                        .header("Range", "bytes=$offset-$chunkEnd")
                        .header("Cache-Control", "no-store")
                        .get()
                        .build()

                    val call = network.downloadClient.newCall(req)
                    activeCalls[initial.slug] = call
                    if (!isRunValid(initial.slug, token)) {
                        call.cancel()
                        return@launch
                    }

                    val chunkRes = try {
                        call.execute()
                    } catch (netErr: Exception) {
                        if (!isRunValid(initial.slug, token)) return@launch
                        consecutiveErrors += 1
                        if (consecutiveErrors <= MAX_CHUNK_RETRIES) {
                            upsertItemIfValid(
                                initial.slug,
                                token,
                                initial.copy(
                                    downloadedBytes = offset,
                                    totalBytes = totalBytes,
                                    mimeType = mimeType,
                                    speedBytesPerSec = 0L,
                                    status = DownloadStatus.DOWNLOADING,
                                    errorMessage = "Retrying chunk ($consecutiveErrors/$MAX_CHUNK_RETRIES)...",
                                    updatedAt = System.currentTimeMillis()
                                )
                            )
                            delay(consecutiveErrors * 1200L)
                            continue
                        }
                        throw netErr
                    }

                    val shouldRetryChunk = chunkRes.use { res ->
                        if (!isRunValid(initial.slug, token)) return@launch

                        if (res.code == 429) {
                            val raw = res.body?.string().orEmpty()
                            val parsed = runCatching { network.parseQuotaJson(JSONObject(raw)) }.getOrNull()
                            if (parsed != null && isRunValid(initial.slug, token)) _quotaAlert.value = parsed
                            upsertItemIfValid(
                                initial.slug,
                                token,
                                initial.copy(
                                    downloadedBytes = offset,
                                    totalBytes = totalBytes,
                                    mimeType = mimeType,
                                    speedBytesPerSec = 0L,
                                    status = DownloadStatus.QUOTA_BLOCKED,
                                    errorMessage = parsed?.message?.ifBlank { "Monthly limit reached" }
                                        ?: "Monthly request limit reached",
                                    updatedAt = System.currentTimeMillis()
                                )
                            )
                            if (isRunValid(initial.slug, token)) {
                                _lastMessage.value = "Monthly request limit reached — download paused."
                            }
                            return@launch
                        }

                        if (res.code == 403) {
                            upsertItemIfValid(
                                initial.slug,
                                token,
                                initial.copy(
                                    downloadedBytes = offset,
                                    totalBytes = totalBytes,
                                    speedBytesPerSec = 0L,
                                    status = DownloadStatus.FAILED,
                                    errorMessage = "Only R2, Drive and Telegram videos can be downloaded.",
                                    updatedAt = System.currentTimeMillis()
                                )
                            )
                            if (isRunValid(initial.slug, token)) {
                                _lastMessage.value = "YouTube videos cannot be downloaded."
                            }
                            return@launch
                        }

                        if (res.code == 502 || res.code == 503 || res.code == 504) {
                            consecutiveErrors += 1
                            if (consecutiveErrors <= MAX_CHUNK_RETRIES) {
                                upsertItemIfValid(
                                    initial.slug,
                                    token,
                                    initial.copy(
                                        downloadedBytes = offset,
                                        totalBytes = totalBytes,
                                        mimeType = mimeType,
                                        speedBytesPerSec = 0L,
                                        status = DownloadStatus.DOWNLOADING,
                                        errorMessage = "Server busy — retrying ($consecutiveErrors/$MAX_CHUNK_RETRIES)...",
                                        updatedAt = System.currentTimeMillis()
                                    )
                                )
                                return@use true
                            }
                        }

                        if (!res.isSuccessful && res.code != 206) {
                            throw IllegalStateException("Server returned HTTP ${res.code}")
                        }
                        consecutiveErrors = 0

                        val ct = res.header("Content-Type")
                        if (!ct.isNullOrBlank() && !ct.contains("json", ignoreCase = true)) {
                            mimeType = ct.substringBefore(';').trim().ifBlank { mimeType }
                        }

                        val cr = res.header("Content-Range").orEmpty()
                        val crTotal = Regex("/(\\d+)").find(cr)?.groupValues?.getOrNull(1)?.toLongOrNull()
                        if (crTotal != null && crTotal > 0L) {
                            totalBytes = crTotal
                        }

                        // If server returned 200 full body and we had offset > 0, restart safely from 0
                        if (res.code == 200 && offset > 0L) {
                            offset = 0L
                        }

                        val bodyStream = res.body?.byteStream() ?: throw IllegalStateException("Empty stream")
                        var bytesReadThisChunk = 0L
                        if (!isRunValid(initial.slug, token)) return@launch

                        RandomAccessFile(targetFile, "rw").use { raf ->
                            raf.seek(offset)
                            while (isRunValid(initial.slug, token)) {
                                val read = bodyStream.read(buffer)
                                if (read == -1) break
                                if (!isRunValid(initial.slug, token)) return@launch
                                raf.write(buffer, 0, read)
                                offset += read
                                bytesReadThisChunk += read
                                windowBytes += read

                                val now = System.currentTimeMillis()
                                val elapsed = now - windowStart
                                if (elapsed >= 600L) {
                                    currentSpeed = (windowBytes * 1000L) / elapsed.coerceAtLeast(1L)
                                    windowBytes = 0L
                                    windowStart = now
                                }
                                if (now - lastEmitAt >= 500L) {
                                    lastEmitAt = now
                                    val shouldPersist = now - lastPersistAt >= 4000L
                                    if (shouldPersist) lastPersistAt = now
                                    val updated = initial.copy(
                                        downloadedBytes = offset,
                                        totalBytes = totalBytes,
                                        mimeType = mimeType,
                                        speedBytesPerSec = currentSpeed,
                                        status = DownloadStatus.DOWNLOADING,
                                        errorMessage = "",
                                        updatedAt = now
                                    )
                                    if (upsertItemIfValid(initial.slug, token, updated, persistNow = shouldPersist)) {
                                        if (updated.percent != lastNotifPct || now - lastNotifAt >= 1500L) {
                                            lastNotifPct = updated.percent
                                            lastNotifAt = now
                                            startService(updated.title, updated.percent, updated.slug)
                                        }
                                    } else {
                                        return@launch
                                    }
                                }
                            }
                        }

                        if (!isRunValid(initial.slug, token)) return@launch

                        if (res.code == 200 && totalBytes <= 0L) {
                            totalBytes = offset
                        }
                        if ((totalBytes > 0L && offset >= totalBytes) || (res.code == 200 && bytesReadThisChunk > 0L)) {
                            val completed = initial.copy(
                                downloadedBytes = offset,
                                totalBytes = if (totalBytes > 0L) totalBytes else offset,
                                mimeType = mimeType,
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
                        // Never falsely mark a 0-byte stall as COMPLETED — retry this chunk cleanly!
                        if (bytesReadThisChunk == 0L) {
                            consecutiveErrors += 1
                            if (consecutiveErrors <= MAX_CHUNK_RETRIES) {
                                return@use true
                            }
                            throw IllegalStateException("Server sent empty chunk at ${offset / (1024 * 1024)} MB")
                        }
                        // Persist exact checkpoint after every successful 4 MB chunk
                        upsertItemIfValid(
                            initial.slug,
                            token,
                            initial.copy(
                                downloadedBytes = offset,
                                totalBytes = totalBytes,
                                mimeType = mimeType,
                                speedBytesPerSec = currentSpeed,
                                status = DownloadStatus.DOWNLOADING,
                                errorMessage = "",
                                updatedAt = System.currentTimeMillis()
                            ),
                            persistNow = true
                        )
                        lastPersistAt = System.currentTimeMillis()
                        false
                    }
                    if (shouldRetryChunk) {
                        delay(minOf(8000L, consecutiveErrors * 1200L))
                        continue
                    }
                }
            } catch (_: CancellationException) {
                // Pause/Delete handled cleanly
            } catch (e: Exception) {
                // CRITICAL: If paused/deleted, silently exit — NEVER overwrite PAUSED or resurrect DELETED!
                if (!isRunValid(initial.slug, token)) return@launch
                val diskBytes = File(initial.localMediaPath).takeIf { it.exists() }?.length() ?: initial.downloadedBytes
                upsertItemIfValid(
                    initial.slug,
                    token,
                    initial.copy(
                        downloadedBytes = diskBytes,
                        speedBytesPerSec = 0L,
                        status = DownloadStatus.FAILED,
                        errorMessage = e.message ?: "Download interrupted — tap Resume to continue",
                        updatedAt = System.currentTimeMillis()
                    )
                )
            } finally {
                if (activeTokens[initial.slug] == token) {
                    activeTokens.remove(initial.slug)
                    activeCalls.remove(initial.slug)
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
        private const val MAX_CHUNK_RETRIES = 10
    }
}
