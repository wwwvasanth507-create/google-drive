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
 * Custom Media3 DataSource that cleanly handles:
 * 1. Bounded 4 MB range chunking for YouTube CDN URLs (prevents HTTP 403 on open-ended ranges).
 * 2. Transparent Google Drive HTML scan-confirmation form bypass if Drive presents a confirm page.
 * 3. Seamless mid-stream socket recovery and rate-limit micro-backoff.
 */
@UnstableApi
class LuminaStreamDataSource(
    private val client: OkHttpClient,
    private val userAgentProvider: () -> String
) : BaseDataSource(/* isNetwork = */ true) {

    class Factory(
        private val client: OkHttpClient,
        private val userAgentProvider: () -> String
    ) : DataSource.Factory {
        override fun createDataSource(): DataSource {
            return LuminaStreamDataSource(client, userAgentProvider)
        }
    }

    companion object {
        private const val YOUTUBE_CHUNK_BYTES = 4L * 1024L * 1024L
        private val CONTENT_RANGE_REGEX = Regex("""bytes\s+(\d+)-(\d+)/(\d+|\*)""", RegexOption.IGNORE_CASE)
        private val CONTENT_RANGE_TOTAL_REGEX = Regex("""bytes\s+(?:\d+-\d+|\*)/(\d+)""", RegexOption.IGNORE_CASE)
        private val FORM_ACTION_REGEX = Regex("""action="([^"]+)"""", RegexOption.IGNORE_CASE)
        private val HIDDEN_INPUT_REGEX = Regex(
            """<input[^>]+type="hidden"[^>]+name="([^"]+)"[^>]+value="([^"]*)"""",
            RegexOption.IGNORE_CASE
        )

        // Cache exact total sizes per stream URL so seek operations clamp cleanly before EOF.
        private val knownTotalSizes = ConcurrentHashMap<String, Long>()
    }

    private var activeDataSpec: DataSpec? = null
    private var activeUri: Uri? = null
    private var currentResponse: Response? = null
    private var currentStream: InputStream? = null

    private var opened = false
    private var isYouTubeCdn = false
    private var currentPos = 0L
    private var knownTotal: Long? = null
    private var bytesRemaining = C.LENGTH_UNSET.toLong()
    private var currentChunkRemaining = C.LENGTH_UNSET.toLong()

    override fun getUri(): Uri? = activeUri

    override fun open(dataSpec: DataSpec): Long {
        activeDataSpec = dataSpec
        activeUri = dataSpec.uri
        transferInitializing(dataSpec)

        val uriStr = dataSpec.uri.toString()
        val host = dataSpec.uri.host.orEmpty().lowercase()
        isYouTubeCdn = host.contains("googlevideo.com")
        currentPos = dataSpec.position

        // Resolve total length upfront from query parameter or cached response metadata.
        val queryClen = dataSpec.uri.getQueryParameter("clen")?.toLongOrNull()?.takeIf { it > 0L }
        val cachedTotal = knownTotalSizes[uriStr]?.takeIf { it > 0L }
        knownTotal = queryClen ?: cachedTotal

        // If seeking into a chunked CDN URL before totalLength is known, probe 1 byte first.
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

        // Refine bytesRemaining if Content-Range just revealed total size on this first chunk.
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
        var retriedAfterDrop = false

        while (true) {
            if (currentStream == null || (isYouTubeCdn && currentChunkRemaining == 0L)) {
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
                if (!retriedAfterDrop) {
                    retriedAfterDrop = true
                    closeCurrentConnection()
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
                    (bytesRemaining == C.LENGTH_UNSET.toLong() && isYouTubeCdn) ||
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
        val req = Request.Builder()
            .url(spec.uri.toString())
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
        val response = executeWithDriveBypass(spec, spec.uri.toString(), rangeHeader)

        if (response.code == 416) {
            parseAndCacheTotal(spec.uri.toString(), response.header("Content-Range"))
            response.close()
            return false
        }

        if (!response.isSuccessful) {
            val code = response.code
            val msg = response.message
            val headers = response.headers.toMultimap()
            response.close()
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
        parseAndCacheTotal(spec.uri.toString(), contentRange)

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
        currentResponse = response
        currentStream = body.byteStream()
        return true
    }

    private fun buildRangeHeader(startOffset: Long, known: Long?): String {
        if (isYouTubeCdn) {
            val maxChunkSpan = if (bytesRemaining != C.LENGTH_UNSET.toLong() && bytesRemaining > 0L) {
                minOf(bytesRemaining, YOUTUBE_CHUNK_BYTES)
            } else {
                YOUTUBE_CHUNK_BYTES
            }
            var endOffset = startOffset + maxChunkSpan - 1L
            if (known != null && known > 0L) {
                endOffset = minOf(endOffset, known - 1L)
            }
            return "bytes=$startOffset-${maxOf(startOffset, endOffset)}"
        }

        return if (bytesRemaining != C.LENGTH_UNSET.toLong() && bytesRemaining > 0L) {
            "bytes=$startOffset-${startOffset + bytesRemaining - 1L}"
        } else {
            "bytes=$startOffset-"
        }
    }

    private fun executeWithDriveBypass(
        spec: DataSpec,
        initialUrl: String,
        rangeHeader: String
    ): Response {
        var attemptUrl = initialUrl
        var attempt = 0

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
                throw HttpDataSource.HttpDataSourceException.createForIOException(
                    ioe,
                    spec,
                    HttpDataSource.HttpDataSourceException.TYPE_OPEN
                )
            }

            val ct = res.header("Content-Type").orEmpty().lowercase()
            if (ct.contains("text/html") && attempt == 0) {
                val html = runCatching { res.body?.string() }.getOrNull().orEmpty()
                res.close()
                val confirmUrl = extractDriveConfirmUrl(html)
                if (confirmUrl != null) {
                    attemptUrl = confirmUrl
                    attempt++
                    continue
                }
                throw HttpDataSource.InvalidResponseCodeException(
                    429,
                    "Upstream confirmation gate",
                    null,
                    emptyMap(),
                    spec,
                    ByteArray(0)
                )
            }

            if ((res.code == 429 || res.code == 503) && attempt == 0) {
                res.close()
                attempt++
                try {
                    Thread.sleep(350)
                } catch (_: InterruptedException) {
                    Thread.currentThread().interrupt()
                }
                continue
            }

            return res
        }
    }

    private fun extractDriveConfirmUrl(html: String): String? {
        val actionRaw = FORM_ACTION_REGEX.find(html)?.groupValues?.getOrNull(1)
            ?.replace("&amp;", "&")
            ?: return null
        val builder = actionRaw.toHttpUrlOrNull()?.newBuilder() ?: return null
        val inputs = HIDDEN_INPUT_REGEX.findAll(html).toList()
        if (inputs.isEmpty()) return null
        for (match in inputs) {
            val name = match.groupValues[1]
            val value = match.groupValues[2]
            builder.setQueryParameter(name, value)
        }
        return builder.build().toString()
    }

    private fun parseAndCacheTotal(uriStr: String, contentRange: String?) {
        if (contentRange.isNullOrBlank()) return
        val total = CONTENT_RANGE_TOTAL_REGEX.find(contentRange)?.groupValues?.getOrNull(1)?.toLongOrNull()
        if (total != null && total > 0L) {
            knownTotal = total
            knownTotalSizes[uriStr] = total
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
