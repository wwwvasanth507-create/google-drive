package com.lumina.stream.data

import android.net.Uri
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.BaseDataSource
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSourceException
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.HttpDataSource
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.IOException
import java.io.InputStream
import java.util.concurrent.ConcurrentHashMap

/**
 * Resilient Media3 DataSource for Google Drive (HLS / raw UC), Cloudflare R2, and YouTube:
 * - Preserves full un-chopped HTTP streaming for HLS manifests/segments and Cloudflare R2
 *   (`Range: bytes=<pos>-`) to avoid tiny-chunk reconnect stalls and manifest truncation.
 * - Uses adaptive bounded chunking (256 KB - 4 MB) only for progressive YouTube CDN URLs.
 * - Performs full Google Drive virus-scan form + uuid bypass and fails fast on hard quota HTML.
 */
@UnstableApi
class LuminaStreamDataSource(
    private val client: OkHttpClient,
    private val userAgentProvider: () -> String,
    private val measuredKbpsProvider: () -> Int = { 2_000 }
) : BaseDataSource(/* isNetwork = */ true) {

    class Factory(
        private val client: OkHttpClient,
        private val userAgentProvider: () -> String,
        private val measuredKbpsProvider: () -> Int = { 2_000 }
    ) : DataSource.Factory {
        override fun createDataSource(): DataSource {
            return LuminaStreamDataSource(client, userAgentProvider, measuredKbpsProvider)
        }
    }

    companion object {
        private const val SEEK_PROBE_CHUNK_BYTES = 512L * 1024L
        private const val SLOW_NET_CHUNK_BYTES = 512L * 1024L
        private const val MEDIUM_NET_CHUNK_BYTES = 2L * 1024L * 1024L
        private const val FAST_NET_CHUNK_BYTES = 6L * 1024L * 1024L
        private const val MAX_BYPASS_RETRIES = 4
        private const val MAX_EOF_RECONNECTS = 3
        private const val REDIRECT_CACHE_TTL_MS = 12L * 60L * 1000L

        private data class CachedRedirect(val url: String, val expiresAtMs: Long)

        private val CONTENT_RANGE_REGEX = Regex("""bytes\s+(\d+)-(\d+)/(\d+|\*)""", RegexOption.IGNORE_CASE)
        private val CONTENT_RANGE_TOTAL_REGEX = Regex("""bytes\s+(?:\d+-\d+|\*)/(\d+)""", RegexOption.IGNORE_CASE)
        private val FORM_ACTION_REGEX = Regex("""action=["']([^"']+)["']""", RegexOption.IGNORE_CASE)
        private val INPUT_TAG_REGEX = Regex("""<input\b([^>]+)>""", RegexOption.IGNORE_CASE)
        private val ATTR_NAME_REGEX = Regex("""name=["']([^"']+)["']""", RegexOption.IGNORE_CASE)
        private val ATTR_VALUE_REGEX = Regex("""value=["']([^"']*)["']""", RegexOption.IGNORE_CASE)
        private val ATTR_TYPE_HIDDEN_REGEX = Regex("""type=["']hidden["']""", RegexOption.IGNORE_CASE)
        private val CONFIRM_HREF_REGEX = Regex("""href=["']([^"']*(?:export=download|confirm=)[^"']+)["']""", RegexOption.IGNORE_CASE)
        private val DRIVE_ID_QUERY_REGEX = Regex("""[?&]id=([a-zA-Z0-9_-]{10,120})""")

        private val knownTotalSizes = ConcurrentHashMap<String, Long>()
        private val resolvedRedirectUrls = ConcurrentHashMap<String, CachedRedirect>()

        fun clearCachedUrlState() {
            knownTotalSizes.clear()
            resolvedRedirectUrls.clear()
        }

        private fun getValidCachedRedirect(key: String): String? {
            val entry = resolvedRedirectUrls[key] ?: return null
            if (System.currentTimeMillis() > entry.expiresAtMs) {
                resolvedRedirectUrls.remove(key)
                return null
            }
            return entry.url
        }

        private fun putCachedRedirect(key: String, url: String) {
            if (resolvedRedirectUrls.size > 120) {
                val now = System.currentTimeMillis()
                resolvedRedirectUrls.entries.removeIf { it.value.expiresAtMs < now }
                if (resolvedRedirectUrls.size > 120) resolvedRedirectUrls.clear()
            }
            resolvedRedirectUrls[key] = CachedRedirect(url, System.currentTimeMillis() + REDIRECT_CACHE_TTL_MS)
        }
    }

    private var activeDataSpec: DataSpec? = null
    private var activeUri: Uri? = null
    private var currentResponse: Response? = null
    private var currentStream: InputStream? = null

    private var opened = false
    private var isYouTubeProgressive = false
    private var isPlaylistOrSegment = false
    private var isDriveDownload = false
    private var isChunkedStream = false
    private var currentPos = 0L
    private var knownTotal: Long? = null
    private var bytesRemaining = C.LENGTH_UNSET.toLong()
    private var currentChunkRemaining = C.LENGTH_UNSET.toLong()
    private var chunksOpenedInStream = 0

    override fun getUri(): Uri? = activeUri

    override fun open(dataSpec: DataSpec): Long {
        activeDataSpec = dataSpec
        activeUri = dataSpec.uri
        transferInitializing(dataSpec)

        val uriStr = dataSpec.uri.toString()
        val lowerUrl = uriStr.lowercase()
        val host = dataSpec.uri.host.orEmpty().lowercase()

        isPlaylistOrSegment = lowerUrl.contains(".m3u8") ||
            lowerUrl.contains(".mpd") ||
            lowerUrl.contains("hls_variant") ||
            lowerUrl.contains("hls_playlist") ||
            host.contains("manifest.googlevideo.com") ||
            lowerUrl.contains("/seg.ts") ||
            lowerUrl.contains("/sq/") ||
            (lowerUrl.contains("/videoplayback") && lowerUrl.contains("/begin/"))

        isYouTubeProgressive = host.contains("googlevideo.com") && !isPlaylistOrSegment
        isDriveDownload = (host == "drive.google.com" || host == "drive.usercontent.google.com") &&
            !lowerUrl.contains("/videoplayback")

        // Only YouTube progressive streams need bounded chunk splitting; R2/Drive/HLS stream continuously
        isChunkedStream = isYouTubeProgressive && dataSpec.length == C.LENGTH_UNSET.toLong()
        chunksOpenedInStream = 0
        currentPos = dataSpec.position

        val queryClen = dataSpec.uri.getQueryParameter("clen")?.toLongOrNull()?.takeIf { it > 0L }
        val cachedTotal = knownTotalSizes[uriStr]?.takeIf { it > 0L }
        knownTotal = queryClen ?: cachedTotal

        if (isYouTubeProgressive && knownTotal == null && currentPos > 0L) {
            probeTotalSize(dataSpec)
        }

        val totalBeforeOpen = knownTotal
        bytesRemaining = when {
            dataSpec.length != C.LENGTH_UNSET.toLong() -> dataSpec.length
            totalBeforeOpen != null && totalBeforeOpen > 0L -> maxOf(0L, totalBeforeOpen - currentPos)
            else -> C.LENGTH_UNSET.toLong()
        }

        if (bytesRemaining == 0L) {
            opened = true
            transferStarted(dataSpec)
            return 0L
        }

        val chunkOpened = openChunk(dataSpec, currentPos)
        if (!chunkOpened) {
            throw DataSourceException(PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE)
        }

        val totalAfterOpen = knownTotal
        if (dataSpec.length == C.LENGTH_UNSET.toLong() && totalAfterOpen != null && totalAfterOpen > 0L) {
            bytesRemaining = maxOf(0L, totalAfterOpen - currentPos)
        }

        opened = true
        transferStarted(dataSpec)
        return bytesRemaining
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        if (length == 0) return 0
        if (bytesRemaining == 0L) return C.RESULT_END_OF_INPUT

        val spec = activeDataSpec ?: return C.RESULT_END_OF_INPUT
        var reconnectRetries = 0
        var eofReconnects = 0

        while (true) {
            if (currentStream == null || (isChunkedStream && currentChunkRemaining == 0L)) {
                val total = knownTotal
                if (total != null && currentPos >= total) {
                    return C.RESULT_END_OF_INPUT
                }
                closeCurrentConnection()
                if (!openChunk(spec, currentPos)) {
                    return C.RESULT_END_OF_INPUT
                }
            }

            val maxToRead = if (bytesRemaining != C.LENGTH_UNSET.toLong()) {
                minOf(length.toLong(), bytesRemaining).toInt()
            } else {
                length
            }
            if (maxToRead <= 0) return C.RESULT_END_OF_INPUT

            val readCount = try {
                currentStream?.read(buffer, offset, maxToRead) ?: -1
            } catch (ioe: IOException) {
                if (reconnectRetries < 3) {
                    reconnectRetries++
                    closeCurrentConnection()
                    sleepQuietly(reconnectRetries * 450L)
                    if (openChunk(spec, currentPos)) continue
                }
                throw HttpDataSource.HttpDataSourceException.createForIOException(
                    ioe,
                    spec,
                    HttpDataSource.HttpDataSourceException.TYPE_READ
                )
            }

            if (readCount == -1) {
                val total = knownTotal
                val hasMoreData = when {
                    bytesRemaining == 0L -> false
                    isChunkedStream -> total == null || currentPos < total
                    else -> total != null && currentPos < total && eofReconnects < MAX_EOF_RECONNECTS
                }
                if (hasMoreData) {
                    eofReconnects++
                    closeCurrentConnection()
                    if (openChunk(spec, currentPos)) continue
                }
                return C.RESULT_END_OF_INPUT
            }

            currentPos += readCount
            if (bytesRemaining != C.LENGTH_UNSET.toLong()) {
                bytesRemaining = maxOf(0L, bytesRemaining - readCount)
            }
            if (currentChunkRemaining != C.LENGTH_UNSET.toLong()) {
                currentChunkRemaining = maxOf(0L, currentChunkRemaining - readCount)
            }
            bytesTransferred(readCount)
            return readCount
        }
    }

    override fun close() {
        closeCurrentConnection()
        if (opened) {
            opened = false
            transferEnded()
        }
        activeUri = null
        activeDataSpec = null
    }

    private fun probeTotalSize(spec: DataSpec) {
        val targetUrl = getValidCachedRedirect(spec.uri.toString()) ?: spec.uri.toString()
        val req = Request.Builder()
            .url(targetUrl)
            .header("User-Agent", userAgentProvider())
            .header("Accept", "*/*")
            .header("Accept-Encoding", "identity")
            .header("Range", "bytes=0-0")
            .build()

        runCatching {
            client.newCall(req).execute().use { res ->
                if (res.isSuccessful || res.code == 416) {
                    parseAndCacheTotal(spec.uri.toString(), res.header("Content-Range"))
                }
            }
        }
    }

    private fun openChunk(spec: DataSpec, startOffset: Long): Boolean {
        val known = knownTotal
        if (known != null && known > 0L && startOffset >= known) {
            return false
        }

        val rangeHeader = buildRangeHeader(spec, startOffset, known)
        val initialUrl = spec.uri.toString()
        val cachedUrl = getValidCachedRedirect(initialUrl) ?: normalizeInitialDriveUrl(initialUrl)
        val response = executeWithDriveBypass(spec, initialUrl, cachedUrl, rangeHeader)

        if (response.code == 416) {
            parseAndCacheTotal(initialUrl, response.header("Content-Range"))
            response.close()
            return false
        }

        if (!response.isSuccessful) {
            val code = response.code
            val msg = response.message
            val headers = response.headers.toMultimap()
            response.close()
            resolvedRedirectUrls.remove(initialUrl)
            throw HttpDataSource.InvalidResponseCodeException(
                code,
                msg,
                null,
                headers,
                spec,
                ByteArray(0)
            )
        }

        val contentRange = response.header("Content-Range")
        val contentType = response.header("Content-Type").orEmpty()
        val finalNetUrl = response.request.url.toString()
        if (finalNetUrl != initialUrl && !contentType.contains("text/html", true)) {
            putCachedRedirect(initialUrl, finalNetUrl)
        }

        parseAndCacheTotal(initialUrl, contentRange)

        val body = response.body
        if (body == null) {
            response.close()
            throw HttpDataSource.HttpDataSourceException(
                IOException("Empty response body"),
                spec,
                PlaybackException.ERROR_CODE_IO_UNSPECIFIED,
                HttpDataSource.HttpDataSourceException.TYPE_OPEN
            )
        }

        val stream = body.byteStream()

        // Guard against upstream servers ignoring Range and returning 200 OK from byte 0 on a seek
        if (startOffset > 0L && response.code == 200 && contentRange.isNullOrBlank()) {
            if (startOffset <= 256L * 1024L) {
                var remainingSkip = startOffset
                val discard = ByteArray(8192)
                while (remainingSkip > 0L) {
                    val skipped = stream.read(discard, 0, minOf(discard.size.toLong(), remainingSkip).toInt())
                    if (skipped == -1) {
                        response.close()
                        return false
                    }
                    remainingSkip -= skipped
                }
            } else {
                response.close()
                throw DataSourceException(PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE)
            }
        }

        val parsedSpanLength = contentRange?.let { cr ->
            CONTENT_RANGE_REGEX.find(cr)?.let { m ->
                val s = m.groupValues[1].toLongOrNull()
                val e = m.groupValues[2].toLongOrNull()
                if (s != null && e != null && e >= s) e - s + 1L else null
            }
        }
        val bodyLength = body.contentLength().takeIf { it >= 0L }
        val adjustedBodyLength = if (response.code == 200 && contentRange.isNullOrBlank() && bodyLength != null) {
            maxOf(0L, bodyLength - startOffset)
        } else {
            bodyLength
        }
        currentChunkRemaining = parsedSpanLength ?: adjustedBodyLength ?: C.LENGTH_UNSET.toLong()
        chunksOpenedInStream++
        currentResponse = response
        currentStream = stream
        return true
    }

    private fun normalizeInitialDriveUrl(url: String): String {
        if (url.contains("drive.usercontent.google.com/download", ignoreCase = true) &&
            !url.contains("uuid=", ignoreCase = true)
        ) {
            val id = DRIVE_ID_QUERY_REGEX.find(url)?.groupValues?.getOrNull(1)
            if (id != null) {
                return "https://drive.google.com/uc?export=download&id=$id"
            }
        }
        return url
    }

    private fun buildRangeHeader(spec: DataSpec, startOffset: Long, known: Long?): String? {
        if (isPlaylistOrSegment && startOffset == 0L && spec.length == C.LENGTH_UNSET.toLong()) {
            return null
        }
        if (spec.length != C.LENGTH_UNSET.toLong()) {
            var endOffset = startOffset + spec.length - 1L
            if (known != null && known > 0L) {
                endOffset = minOf(endOffset, known - 1L)
            }
            return "bytes=$startOffset-${maxOf(startOffset, endOffset)}"
        }
        if (!isChunkedStream) {
            return "bytes=$startOffset-"
        }
        val measuredKbps = measuredKbpsProvider()
        val adaptiveSpan = when {
            chunksOpenedInStream == 0 -> {
                if (measuredKbps in 1..400) 256L * 1024L else SEEK_PROBE_CHUNK_BYTES
            }
            measuredKbps in 1..600 -> SLOW_NET_CHUNK_BYTES
            measuredKbps in 601..2500 -> MEDIUM_NET_CHUNK_BYTES
            else -> FAST_NET_CHUNK_BYTES
        }
        val maxChunkSpan = if (bytesRemaining != C.LENGTH_UNSET.toLong() && bytesRemaining > 0L) {
            minOf(bytesRemaining, adaptiveSpan)
        } else {
            adaptiveSpan
        }
        var endOffset = startOffset + maxChunkSpan - 1L
        if (known != null && known > 0L) {
            endOffset = minOf(endOffset, known - 1L)
        }
        return "bytes=$startOffset-${maxOf(startOffset, endOffset)}"
    }

    private fun executeWithDriveBypass(
        spec: DataSpec,
        initialKeyUrl: String,
        startUrl: String,
        rangeHeader: String?
    ): Response {
        var attemptUrl = startUrl
        var attempt = 0
        val backoffDelays = longArrayOf(400L, 1000L, 2000L, 3500L)

        while (true) {
            val reqBuilder = Request.Builder()
                .url(attemptUrl)
                .header("User-Agent", userAgentProvider())
                .header("Accept", "*/*")
                .header("Accept-Encoding", "identity")
            for ((k, v) in spec.httpRequestHeaders) {
                if (!k.equals("Range", true) &&
                    !k.equals("User-Agent", true) &&
                    !k.equals("Accept-Encoding", true)
                ) {
                    reqBuilder.header(k, v)
                }
            }
            if (rangeHeader != null) {
                reqBuilder.header("Range", rangeHeader)
            }

            val res = try {
                client.newCall(reqBuilder.build()).execute()
            } catch (ioe: IOException) {
                if (attempt < MAX_BYPASS_RETRIES) {
                    sleepQuietly(backoffDelays.getOrElse(attempt) { 2500L })
                    attempt++
                    continue
                }
                throw HttpDataSource.HttpDataSourceException.createForIOException(
                    ioe,
                    spec,
                    HttpDataSource.HttpDataSourceException.TYPE_OPEN
                )
            }

            val ct = res.header("Content-Type").orEmpty().lowercase()
            if (ct.contains("text/html") && (isDriveDownload || attemptUrl.contains("drive.", true))) {
                val html = runCatching { res.body?.string() }.getOrNull().orEmpty()
                res.close()
                val confirmUrl = extractDriveConfirmUrl(attemptUrl, html)
                if (confirmUrl != null && attempt < MAX_BYPASS_RETRIES) {
                    attemptUrl = confirmUrl
                    putCachedRedirect(initialKeyUrl, confirmUrl)
                    attempt++
                    continue
                }
                val isHardQuota = html.contains("Quota exceeded", ignoreCase = true) ||
                    html.contains("Too many users have viewed or downloaded", ignoreCase = true)
                if (isHardQuota) {
                    resolvedRedirectUrls.remove(initialKeyUrl)
                    throw HttpDataSource.InvalidResponseCodeException(
                        429,
                        "Google Drive download quota exceeded",
                        null,
                        emptyMap(),
                        spec,
                        ByteArray(0)
                    )
                }
                val ucFallback = DRIVE_ID_QUERY_REGEX.find(attemptUrl)?.groupValues?.getOrNull(1)?.let { id ->
                    "https://drive.google.com/uc?export=download&id=$id"
                }
                if (ucFallback != null && attempt < 1) {
                    attemptUrl = ucFallback
                    resolvedRedirectUrls.remove(initialKeyUrl)
                    attempt++
                    continue
                }
                throw HttpDataSource.InvalidResponseCodeException(
                    429,
                    "Google Drive stream unavailable",
                    null,
                    emptyMap(),
                    spec,
                    ByteArray(0)
                )
            }

            if (res.code == 429 || res.code == 503 || res.code == 502 || res.code == 504 || res.code == 500) {
                val errCode = res.code
                val errMsg = res.message
                val retryAfterSec = res.header("Retry-After")?.toLongOrNull()?.coerceIn(1L, 6L)
                res.close()
                if (attempt < MAX_BYPASS_RETRIES) {
                    val waitMs = retryAfterSec?.let { it * 1000L } ?: backoffDelays.getOrElse(attempt) { 2500L }
                    sleepQuietly(waitMs)
                    attempt++
                    continue
                }
                throw HttpDataSource.InvalidResponseCodeException(
                    errCode,
                    errMsg,
                    null,
                    emptyMap(),
                    spec,
                    ByteArray(0)
                )
            }

            return res
        }
    }

    private fun extractDriveConfirmUrl(baseUrl: String, html: String): String? {
        val actionRaw = FORM_ACTION_REGEX.find(html)?.groupValues?.getOrNull(1)
            ?.replace("&amp;", "&")
        if (!actionRaw.isNullOrBlank()) {
            val resolvedAction = if (actionRaw.startsWith("http", ignoreCase = true)) {
                actionRaw
            } else {
                baseUrl.toHttpUrlOrNull()?.resolve(actionRaw)?.toString() ?: actionRaw
            }
            val builder = resolvedAction.toHttpUrlOrNull()?.newBuilder()
            if (builder != null) {
                var addedHidden = false
                for (tagMatch in INPUT_TAG_REGEX.findAll(html)) {
                    val attrs = tagMatch.groupValues[1]
                    if (!ATTR_TYPE_HIDDEN_REGEX.containsMatchIn(attrs)) continue
                    val name = ATTR_NAME_REGEX.find(attrs)?.groupValues?.getOrNull(1) ?: continue
                    val value = ATTR_VALUE_REGEX.find(attrs)?.groupValues?.getOrNull(1) ?: ""
                    builder.setQueryParameter(name, value)
                    addedHidden = true
                }
                if (addedHidden) {
                    return builder.build().toString()
                }
            }
        }

        val hrefRaw = CONFIRM_HREF_REGEX.find(html)?.groupValues?.getOrNull(1)
            ?.replace("&amp;", "&")
            ?: return null
        return baseUrl.toHttpUrlOrNull()?.resolve(hrefRaw)?.toString()
    }

    private fun parseAndCacheTotal(uriStr: String, contentRange: String?) {
        if (contentRange.isNullOrBlank()) return
        val total = CONTENT_RANGE_TOTAL_REGEX.find(contentRange)?.groupValues?.getOrNull(1)?.toLongOrNull()
        if (total != null && total > 0L) {
            knownTotal = total
            knownTotalSizes[uriStr] = total
        }
    }

    private fun sleepQuietly(ms: Long) {
        try {
            Thread.sleep(ms)
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
        }
    }

    private fun closeCurrentConnection() {
        runCatching { currentStream?.close() }
        runCatching { currentResponse?.close() }
        currentStream = null
        currentResponse = null
        currentChunkRemaining = C.LENGTH_UNSET.toLong()
    }
}
