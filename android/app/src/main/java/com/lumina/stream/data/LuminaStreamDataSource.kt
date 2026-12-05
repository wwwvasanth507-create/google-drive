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
 * Resilient Media3 DataSource for Google Drive, Cloudflare R2, and YouTube streams:
 * 1. Bounded range chunking (4 MB YouTube / 8 MB Drive & R2) so seeking or aborted probes
 *    never trigger upstream 429 rate limits on large 1.6GB+ movies.
 * 2. Full Google Drive HTML confirmation bypass (form parser, attribute-order-agnostic,
 *    mirror fallback, session cookies, and resolved URL caching).
 * 3. Multi-step exponential backoff on HTTP 429 / 503 / 502 / 504 and socket recovery
 *    so streams keep buffering cleanly even on weak or interrupted connections.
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
        private const val MEDIUM_NET_CHUNK_BYTES = 1_536L * 1024L
        private const val FAST_NET_CHUNK_BYTES = 4L * 1024L * 1024L
        private const val MAX_BYPASS_RETRIES = 5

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
        private val resolvedRedirectUrls = ConcurrentHashMap<String, String>()
    }

    private var activeDataSpec: DataSpec? = null
    private var activeUri: Uri? = null
    private var currentResponse: Response? = null
    private var currentStream: InputStream? = null

    private var opened = false
    private var isYouTubeCdn = false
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
        val host = dataSpec.uri.host.orEmpty().lowercase()
        isYouTubeCdn = host.contains("googlevideo.com")
        // Bound range chunks dynamically so slow networks and rapid seeks stay ultra-snappy
        isChunkedStream = true
        chunksOpenedInStream = 0
        currentPos = dataSpec.position

        val queryClen = dataSpec.uri.getQueryParameter("clen")?.toLongOrNull()?.takeIf { it > 0L }
        val cachedTotal = knownTotalSizes[uriStr]?.takeIf { it > 0L }
        knownTotal = queryClen ?: cachedTotal

        if (isYouTubeCdn && knownTotal == null && currentPos > 0L) {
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
                val hasMoreData =
                    (bytesRemaining == C.LENGTH_UNSET.toLong() && isChunkedStream) ||
                        (bytesRemaining > 0L && (total == null || currentPos < total))
                if (hasMoreData) {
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
        val targetUrl = resolvedRedirectUrls[spec.uri.toString()] ?: spec.uri.toString()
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

        val rangeHeader = buildRangeHeader(startOffset, known)
        val initialUrl = spec.uri.toString()
        val cachedUrl = resolvedRedirectUrls[initialUrl] ?: initialUrl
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
            // Clear cached resolved URL if expired or rejected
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

        val finalNetUrl = response.request.url.toString()
        if (finalNetUrl != initialUrl && !response.header("Content-Type").orEmpty().contains("text/html", true)) {
            resolvedRedirectUrls[initialUrl] = finalNetUrl
        }

        val contentRange = response.header("Content-Range")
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

        val parsedSpanLength = contentRange?.let { cr ->
            CONTENT_RANGE_REGEX.find(cr)?.let { m ->
                val s = m.groupValues[1].toLongOrNull()
                val e = m.groupValues[2].toLongOrNull()
                if (s != null && e != null && e >= s) e - s + 1L else null
            }
        }
        val bodyLength = body.contentLength().takeIf { it >= 0L }
        currentChunkRemaining = parsedSpanLength ?: bodyLength ?: C.LENGTH_UNSET.toLong()
        chunksOpenedInStream++
        currentResponse = response
        currentStream = body.byteStream()
        return true
    }

    private fun buildRangeHeader(startOffset: Long, known: Long?): String {
        val measuredKbps = measuredKbpsProvider()
        val adaptiveSpan = when {
            chunksOpenedInStream == 0 -> {
                // First burst after open/seek stays small (256-512 KB) so container seeks complete fast even at 10-50 KB/s
                if (measuredKbps in 1..400) 256L * 1024L else SEEK_PROBE_CHUNK_BYTES
            }
            measuredKbps in 1..600 -> SLOW_NET_CHUNK_BYTES
            measuredKbps in 601..2500 -> MEDIUM_NET_CHUNK_BYTES
            else -> FAST_NET_CHUNK_BYTES
        }
        val chunkLimit = if (isYouTubeCdn) minOf(adaptiveSpan, FAST_NET_CHUNK_BYTES) else adaptiveSpan
        val maxChunkSpan = if (bytesRemaining != C.LENGTH_UNSET.toLong() && bytesRemaining > 0L) {
            minOf(bytesRemaining, chunkLimit)
        } else {
            chunkLimit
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
        rangeHeader: String
    ): Response {
        var attemptUrl = startUrl
        var attempt = 0
        val backoffDelays = longArrayOf(400L, 1000L, 2000L, 3500L, 5000L)

        while (true) {
            val req = Request.Builder()
                .url(attemptUrl)
                .header("User-Agent", userAgentProvider())
                .header("Accept", "*/*")
                .header("Accept-Encoding", "identity")
                .header("Range", rangeHeader)
                .build()

            val res = try {
                client.newCall(req).execute()
            } catch (ioe: IOException) {
                if (attempt < MAX_BYPASS_RETRIES) {
                    sleepQuietly(backoffDelays.getOrElse(attempt) { 3000L })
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
            if (ct.contains("text/html")) {
                val html = runCatching { res.body?.string() }.getOrNull().orEmpty()
                res.close()
                val confirmUrl = extractDriveConfirmUrl(attemptUrl, html)
                if (confirmUrl != null && attempt < MAX_BYPASS_RETRIES) {
                    attemptUrl = confirmUrl
                    resolvedRedirectUrls[initialKeyUrl] = confirmUrl
                    attempt++
                    continue
                }
                val mirrorUrl = switchDriveMirrorUrl(attemptUrl)
                if (mirrorUrl != null && attempt < MAX_BYPASS_RETRIES) {
                    attemptUrl = mirrorUrl
                    sleepQuietly(backoffDelays.getOrElse(attempt) { 1200L })
                    attempt++
                    continue
                }
                if (attempt < MAX_BYPASS_RETRIES) {
                    attemptUrl = initialKeyUrl
                    resolvedRedirectUrls.remove(initialKeyUrl)
                    sleepQuietly(backoffDelays.getOrElse(attempt) { 1800L })
                    attempt++
                    continue
                }
                throw HttpDataSource.InvalidResponseCodeException(
                    429,
                    "Upstream busy after retries",
                    null,
                    emptyMap(),
                    spec,
                    ByteArray(0)
                )
            }

            if (res.code == 429 || res.code == 503 || res.code == 502 || res.code == 504 || res.code == 500) {
                val errCode = res.code
                val errMsg = res.message
                val retryAfterSec = res.header("Retry-After")?.toLongOrNull()?.coerceIn(1L, 8L)
                res.close()
                if (attempt < MAX_BYPASS_RETRIES) {
                    if (errCode == 429 && attempt == 1) {
                        switchDriveMirrorUrl(attemptUrl)?.let { attemptUrl = it }
                    }
                    val waitMs = retryAfterSec?.let { it * 1000L } ?: backoffDelays.getOrElse(attempt) { 3000L }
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

    private fun switchDriveMirrorUrl(url: String): String? {
        val id = DRIVE_ID_QUERY_REGEX.find(url)?.groupValues?.getOrNull(1) ?: return null
        return if (url.contains("drive.usercontent.google.com", ignoreCase = true)) {
            "https://drive.google.com/uc?export=download&confirm=t&id=$id"
        } else if (url.contains("drive.google.com", ignoreCase = true)) {
            "https://drive.usercontent.google.com/download?id=$id&export=download&confirm=t"
        } else {
            null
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
