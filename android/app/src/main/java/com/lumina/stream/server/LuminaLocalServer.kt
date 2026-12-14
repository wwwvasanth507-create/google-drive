package com.lumina.stream.server

import android.content.Context
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.os.Build
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.lumina.stream.data.CatalogDatabase
import com.lumina.stream.data.CatalogRepository
import com.lumina.stream.data.GoogleDriveExtractor
import com.lumina.stream.data.LuminaNetwork
import com.lumina.stream.data.YouTubeBrowseEngine
import com.lumina.stream.data.YouTubeExtractor
import com.lumina.stream.data.YouTubeVideoItem
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

data class ServerLogEntry(
    val id: Long,
    val time: String,
    val method: String,
    val path: String,
    val status: Int,
    val detail: String
)

object LuminaLocalServer {

    private const val DEFAULT_PORT = 8787
    private const val MAX_PORT_TRIES = 12
    private const val MAX_LOGS = 40

    var isRunning by mutableStateOf(false)
        private set
    var lanEnabled by mutableStateOf(false)
        private set
    var port by mutableIntStateOf(DEFAULT_PORT)
        private set
    var localUrl by mutableStateOf("http://127.0.0.1:$DEFAULT_PORT")
        private set
    var lanUrl by mutableStateOf<String?>(null)
        private set
    var startedAtMs by mutableLongStateOf(0L)
        private set
    var totalRequests by mutableLongStateOf(0L)
        private set
    var activeConnections by mutableIntStateOf(0)
        private set
    var bytesServed by mutableLongStateOf(0L)
        private set
    var recentLogs by mutableStateOf<List<ServerLogEntry>>(emptyList())
        private set
    var lastError by mutableStateOf<String?>(null)
        private set

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var serverSocket: ServerSocket? = null
    private var acceptJob: Job? = null
    private var appContext: Context? = null

    @Volatile
    private var catalogSnapshot: CatalogDatabase? = null

    private val reqCounter = AtomicLong(0L)
    private val bytesCounter = AtomicLong(0L)
    private val activeConnCounter = AtomicInteger(0)
    private val logIdGen = AtomicLong(0L)
    private val timeFormat = SimpleDateFormat("HH:mm:ss", Locale.getDefault())

    private data class CachedResolvedUrl(
        val url: String,
        val userAgent: String,
        val mimeType: String,
        val expiresAtMs: Long
    )

    private val resolvedStreamCache = ConcurrentHashMap<String, CachedResolvedUrl>()

    fun updateCatalog(db: CatalogDatabase) {
        catalogSnapshot = db
    }

    @Synchronized
    fun start(context: Context, enableLan: Boolean = lanEnabled) {
        appContext = context.applicationContext
        if (isRunning && lanEnabled == enableLan && serverSocket != null && !serverSocket!!.isClosed) {
            refreshLanAddress()
            return
        }
        stopInternal()
        lanEnabled = enableLan
        lastError = null

        val bindAddr = if (enableLan) {
            InetAddress.getByName("0.0.0.0")
        } else {
            InetAddress.getByName("127.0.0.1")
        }

        var boundSocket: ServerSocket? = null
        var chosenPort = DEFAULT_PORT
        for (offset in 0 until MAX_PORT_TRIES) {
            val candidate = DEFAULT_PORT + offset
            try {
                boundSocket = ServerSocket(candidate, 64, bindAddr).apply {
                    reuseAddress = true
                }
                chosenPort = candidate
                break
            } catch (_: IOException) {
                // Try next port
            }
        }

        if (boundSocket == null) {
            lastError = "Unable to bind local server port"
            isRunning = false
            return
        }

        serverSocket = boundSocket
        port = chosenPort
        localUrl = "http://127.0.0.1:$chosenPort"
        startedAtMs = System.currentTimeMillis()
        isRunning = true
        refreshLanAddress()

        acceptJob = scope.launch {
            while (isActive && !boundSocket.isClosed) {
                try {
                    val client = boundSocket.accept()
                    launch { handleClientSocket(client) }
                } catch (_: IOException) {
                    if (boundSocket.isClosed) break
                }
            }
        }
        appendLog("SYS", "/server/start", 200, if (enableLan) "LAN Mode ($lanUrl)" else "Local 127.0.0.1:$chosenPort")
    }

    fun setLanMode(context: Context, enabled: Boolean) {
        if (enabled == lanEnabled && isRunning) return
        start(context, enableLan = enabled)
    }

    fun stop() {
        stopInternal()
        appendLog("SYS", "/server/stop", 200, "Stopped")
    }

    @Synchronized
    private fun stopInternal() {
        acceptJob?.cancel()
        acceptJob = null
        runCatching { serverSocket?.close() }
        serverSocket = null
        isRunning = false
        activeConnCounter.set(0)
        activeConnections = 0
    }

    fun refreshLanAddress() {
        val ctx = appContext
        val ip = if (ctx != null) findLocalIpv4(ctx) else findInterfaceIpv4()
        lanUrl = if (lanEnabled && ip != null) "http://$ip:$port" else null
    }

    fun buildMediaProxyUrl(slug: String): String {
        val encoded = URLEncoder.encode(slug, "UTF-8").replace("+", "%20")
        return "$localUrl/stream/media/$encoded"
    }

    fun buildYouTubeProxyUrl(videoId: String): String {
        val encoded = URLEncoder.encode(videoId, "UTF-8")
        return "$localUrl/stream/yt/$encoded"
    }

    fun buildDriveProxyUrl(fileId: String): String {
        val encoded = URLEncoder.encode(fileId, "UTF-8")
        return "$localUrl/stream/drive/$encoded"
    }

    private suspend fun handleClientSocket(socket: Socket) {
        val curr = activeConnCounter.incrementAndGet()
        activeConnections = curr
        try {
            socket.soTimeout = 30_000
            socket.tcpNoDelay = true
            val input = BufferedInputStream(socket.getInputStream(), 16 * 1024)
            val output = BufferedOutputStream(socket.getOutputStream(), 32 * 1024)

            val reqLine = readLineAscii(input) ?: return
            val parts = reqLine.split(" ")
            if (parts.size < 2) return
            val method = parts[0].uppercase(Locale.US)
            val rawTarget = parts[1]

            val headers = mutableMapOf<String, String>()
            while (true) {
                val line = readLineAscii(input) ?: break
                if (line.isEmpty()) break
                val colon = line.indexOf(':')
                if (colon > 0) {
                    val k = line.substring(0, colon).trim().lowercase(Locale.US)
                    val v = line.substring(colon + 1).trim()
                    headers[k] = v
                }
            }

            totalRequests = reqCounter.incrementAndGet()
            dispatchRequest(method, rawTarget, headers, output)
            output.flush()
        } catch (_: Throwable) {
            // Client disconnected or network closed cleanly
        } finally {
            activeConnections = activeConnCounter.decrementAndGet().coerceAtLeast(0)
            runCatching { socket.close() }
        }
    }

    private suspend fun dispatchRequest(
        method: String,
        rawTarget: String,
        headers: Map<String, String>,
        out: BufferedOutputStream
    ) {
        val qIdx = rawTarget.indexOf('?')
        val path = if (qIdx >= 0) rawTarget.substring(0, qIdx) else rawTarget
        val queryString = if (qIdx >= 0) rawTarget.substring(qIdx + 1) else ""
        val query = parseQueryParams(queryString)

        if (method == "OPTIONS") {
            writeHeaders(
                out = out,
                status = 204,
                reason = "No Content",
                contentType = "text/plain",
                contentLength = 0L
            )
            return
        }

        if (method != "GET" && method != "HEAD") {
            sendJsonError(out, 405, "Method not allowed", method, path)
            return
        }

        when {
            path == "/" || path == "/index.html" -> {
                val html = buildPortalHtml().toByteArray(Charsets.UTF_8)
                writeHeaders(out, 200, "OK", "text/html; charset=utf-8", html.size.toLong())
                if (method != "HEAD") {
                    out.write(html)
                    recordBytes(html.size.toLong())
                }
                appendLog(method, path, 200, "Web Portal")
            }

            path == "/api/status" -> {
                val uptimeSec = if (startedAtMs > 0L) (System.currentTimeMillis() - startedAtMs) / 1000L else 0L
                val json = JSONObject()
                    .put("status", if (isRunning) "online" else "stopped")
                    .put("app", "LUMINA Media & YouTube Server")
                    .put("port", port)
                    .put("localUrl", localUrl)
                    .put("lanEnabled", lanEnabled)
                    .put("lanUrl", lanUrl ?: "")
                    .put("uptimeSeconds", uptimeSec)
                    .put("totalRequests", totalRequests)
                    .put("activeConnections", activeConnections)
                    .put("bytesServed", bytesServed)
                    .put("catalogItems", catalogSnapshot?.items?.size ?: 0)
                sendJson(out, method, path, 200, json.toString(), "Status")
            }

            path == "/api/catalog" -> {
                val db = catalogSnapshot
                val arr = JSONArray()
                db?.items?.forEach { item ->
                    arr.put(
                        JSONObject()
                            .put("slug", item.slug)
                            .put("title", item.title)
                            .put("subtitle", item.subtitle)
                            .put("category", item.category)
                            .put("quality", item.quality)
                            .put("durationLabel", item.durationLabel)
                            .put("poster", resolvePortalPosterUrl(item.posterUrl))
                            .put("streamUrl", "/stream/media/${URLEncoder.encode(item.slug, "UTF-8").replace("+", "%20")}")
                    )
                }
                val resp = JSONObject()
                    .put("version", db?.version ?: "1.0")
                    .put("heroTitle", db?.heroTitle ?: "Featured")
                    .put("items", arr)
                sendJson(out, method, path, 200, resp.toString(), "${arr.length()} items")
            }

            path == "/api/yt/search" -> {
                val q = query["q"].orEmpty()
                val items = YouTubeBrowseEngine.searchVideos(q).getOrElse { emptyList() }
                sendJson(out, method, path, 200, ytListToJson(items).toString(), "q=$q (${items.size})")
            }

            path == "/api/yt/feed" -> {
                val cat = query["cat"].orEmpty().ifBlank { "Trending" }
                val items = YouTubeBrowseEngine.fetchFeed(cat).getOrElse { emptyList() }
                sendJson(out, method, path, 200, ytListToJson(items).toString(), "$cat (${items.size})")
            }

            path == "/api/yt/related" -> {
                val id = query["id"].orEmpty()
                val details = YouTubeBrowseEngine.fetchRelatedAndMeta(id).getOrNull()
                val obj = JSONObject()
                    .put("related", ytListToJson(details?.relatedVideos.orEmpty()))
                sendJson(out, method, path, 200, obj.toString(), "id=$id")
            }

            path.startsWith("/stream/media/") -> {
                val slug = urlDecode(path.removePrefix("/stream/media/"))
                handleMediaProxy(method, path, slug, headers["range"], out)
            }

            path.startsWith("/stream/yt/") -> {
                val vid = urlDecode(path.removePrefix("/stream/yt/"))
                handleYouTubeProxy(method, path, vid, headers["range"], out)
            }

            path.startsWith("/stream/drive/") -> {
                val fileId = urlDecode(path.removePrefix("/stream/drive/"))
                handleDriveProxy(method, path, fileId, headers["range"], out)
            }

            path.startsWith("/posters/") -> {
                val fileName = urlDecode(path.removePrefix("/posters/")).substringAfterLast('/')
                handlePosterRequest(method, path, fileName, out)
            }

            else -> {
                sendJsonError(out, 404, "Endpoint not found", method, path)
            }
        }
    }

    private fun handleMediaProxy(
        method: String,
        reqPath: String,
        slug: String,
        rangeHeader: String?,
        out: BufferedOutputStream
    ) {
        val db = catalogSnapshot
        val item = db?.items?.firstOrNull { it.slug == slug }
        val vaultEntry = db?.vault?.get(slug)

        if (item == null && vaultEntry == null) {
            sendJsonError(out, 404, "Media slug not found", method, reqPath)
            return
        }

        val direct = item?.directUrl?.trim().orEmpty()
        if (direct.isNotBlank()) {
            if (YouTubeExtractor.isYouTubeUrl(direct)) {
                val vid = YouTubeExtractor.extractVideoId(direct)
                if (vid != null) {
                    handleYouTubeProxy(method, reqPath, vid, rangeHeader, out)
                    return
                }
            }
            val driveId = GoogleDriveExtractor.extractDriveId(direct)
            if (driveId != null && (direct.contains("drive.google.com", true) || direct.contains("drive.usercontent.google.com", true))) {
                handleDriveProxy(method, reqPath, driveId, rangeHeader, out)
                return
            }
            proxyUpstreamRange(
                method = method,
                reqPath = reqPath,
                upstreamUrl = direct.replace(" ", "%20"),
                userAgent = CatalogRepository.PLAYER_USER_AGENT,
                fallbackMime = "video/mp4",
                rangeHeader = rangeHeader,
                out = out,
                isDrive = false
            )
            return
        }

        val r2 = vaultEntry?.r2Url?.trim().orEmpty().ifBlank {
            vaultEntry?.r2Key?.trim()?.takeIf { it.startsWith("http", true) }.orEmpty()
        }
        if (r2.isNotBlank()) {
            proxyUpstreamRange(
                method = method,
                reqPath = reqPath,
                upstreamUrl = r2.replace(" ", "%20"),
                userAgent = CatalogRepository.PLAYER_USER_AGENT,
                fallbackMime = vaultEntry?.mimeType?.ifBlank { "video/mp4" } ?: "video/mp4",
                rangeHeader = rangeHeader,
                out = out,
                isDrive = false
            )
            return
        }

        val ytId = vaultEntry?.youtubeId?.trim().orEmpty()
        if (ytId.isNotBlank()) {
            handleYouTubeProxy(method, reqPath, ytId, rangeHeader, out)
            return
        }

        val sourceId = vaultEntry?.sourceId?.trim().orEmpty()
        if (sourceId.isNotBlank()) {
            handleDriveProxy(method, reqPath, sourceId, rangeHeader, out)
            return
        }

        sendJsonError(out, 404, "No upstream source configured", method, reqPath)
    }

    private fun handleYouTubeProxy(
        method: String,
        reqPath: String,
        rawId: String,
        rangeHeader: String?,
        out: BufferedOutputStream
    ) {
        val vid = YouTubeExtractor.extractVideoId(rawId) ?: rawId.trim()
        val cacheKey = "yt:$vid"
        val cached = resolvedStreamCache[cacheKey]?.takeIf { System.currentTimeMillis() < it.expiresAtMs }
        val resolved = cached ?: runCatching {
            val yt = YouTubeExtractor.resolveDirectStreams(vid, preferDataSaver = false)
            val url = yt.muxedFallbackUrl?.takeIf { it.isNotBlank() } ?: yt.videoUrl
            if (url.isBlank()) throw IllegalStateException("No progressive YouTube URL")
            CachedResolvedUrl(
                url = url,
                userAgent = yt.userAgent,
                mimeType = yt.mimeType ?: if (url.contains(".m3u8", ignoreCase = true)) "application/vnd.apple.mpegurl" else "video/mp4",
                expiresAtMs = System.currentTimeMillis() + 18 * 60 * 1000L
            ).also { resolvedStreamCache[cacheKey] = it }
        }.getOrElse {
            sendJsonError(out, 502, "YouTube stream unavailable", method, reqPath)
            return
        }

        proxyUpstreamRange(
            method = method,
            reqPath = reqPath,
            upstreamUrl = resolved.url,
            userAgent = resolved.userAgent,
            fallbackMime = resolved.mimeType,
            rangeHeader = rangeHeader,
            out = out,
            isDrive = false
        )
    }

    private fun handleDriveProxy(
        method: String,
        reqPath: String,
        fileId: String,
        rangeHeader: String?,
        out: BufferedOutputStream
    ) {
        val cacheKey = "drv:$fileId"
        val cached = resolvedStreamCache[cacheKey]?.takeIf { System.currentTimeMillis() < it.expiresAtMs }
        val resolved = cached ?: runCatching {
            val drv = GoogleDriveExtractor.resolveDriveStream(fileId, preferDataSaver = false)
            val chosenUrl = if (drv.primaryUrl.contains(".m3u8", true) && drv.fallbackUrl.isNotBlank()) {
                drv.fallbackUrl
            } else {
                drv.primaryUrl
            }
            CachedResolvedUrl(
                url = chosenUrl,
                userAgent = CatalogRepository.PLAYER_USER_AGENT,
                mimeType = drv.fallbackMimeType ?: drv.primaryMimeType ?: "video/mp4",
                expiresAtMs = System.currentTimeMillis() + 20 * 60 * 1000L
            ).also { resolvedStreamCache[cacheKey] = it }
        }.getOrElse {
            CachedResolvedUrl(
                url = "https://drive.google.com/uc?export=download&id=${URLEncoder.encode(fileId, "UTF-8")}",
                userAgent = CatalogRepository.PLAYER_USER_AGENT,
                mimeType = "video/mp4",
                expiresAtMs = System.currentTimeMillis() + 5 * 60 * 1000L
            )
        }

        proxyUpstreamRange(
            method = method,
            reqPath = reqPath,
            upstreamUrl = resolved.url,
            userAgent = resolved.userAgent,
            fallbackMime = resolved.mimeType,
            rangeHeader = rangeHeader,
            out = out,
            isDrive = true
        )
    }

    private fun proxyUpstreamRange(
        method: String,
        reqPath: String,
        upstreamUrl: String,
        userAgent: String,
        fallbackMime: String,
        rangeHeader: String?,
        out: BufferedOutputStream,
        isDrive: Boolean
    ) {
        var targetUrl = upstreamUrl
        var attempts = 0
        while (attempts < 3) {
            attempts++
            val reqBuilder = Request.Builder()
                .url(targetUrl)
                .header("User-Agent", userAgent)
                .header("Accept", "*/*")
                .header("Accept-Encoding", "identity")

            if (!rangeHeader.isNullOrBlank()) {
                reqBuilder.header("Range", rangeHeader)
            } else if (method == "HEAD") {
                reqBuilder.header("Range", "bytes=0-1")
            }

            val res = try {
                LuminaNetwork.getStreamClient().newCall(reqBuilder.build()).execute()
            } catch (e: IOException) {
                sendJsonError(out, 502, "Upstream unreachable", method, reqPath)
                return
            }

            res.use { response ->
                val ctype = response.header("Content-Type").orEmpty()
                if (isDrive && ctype.contains("text/html", ignoreCase = true)) {
                    val html = response.body?.string().orEmpty()
                    val bypassed = extractDriveConfirmUrl(html, targetUrl)
                    if (bypassed != null && bypassed != targetUrl) {
                        targetUrl = bypassed
                        return@use
                    }
                    sendJsonError(out, 503, "Drive confirmation required / quota busy", method, reqPath)
                    return
                }

                if (!response.isSuccessful && response.code != 206) {
                    sendJsonError(out, response.code, "Upstream HTTP ${response.code}", method, reqPath)
                    return
                }

                val outStatus = if (response.code == 206) 206 else 200
                val outReason = if (outStatus == 206) "Partial Content" else "OK"
                val contentRange = response.header("Content-Range")
                val contentLength = response.header("Content-Length")?.toLongOrNull() ?: -1L
                val outMime = ctype.substringBefore(';').trim().takeIf {
                    it.startsWith("video/") || it.startsWith("audio/") || it == "application/octet-stream"
                } ?: fallbackMime

                val extra = linkedMapOf("Accept-Ranges" to "bytes")
                if (!contentRange.isNullOrBlank()) {
                    extra["Content-Range"] = contentRange
                }

                writeHeaders(
                    out = out,
                    status = outStatus,
                    reason = outReason,
                    contentType = outMime,
                    contentLength = contentLength,
                    extraHeaders = extra
                )

                var streamed = 0L
                if (method != "HEAD") {
                    val bodyStream = response.body?.byteStream()
                    if (bodyStream != null) {
                        val buf = ByteArray(64 * 1024)
                        while (true) {
                            val read = bodyStream.read(buf)
                            if (read <= 0) break
                            out.write(buf, 0, read)
                            streamed += read
                        }
                        recordBytes(streamed)
                    }
                }
                appendLog(method, reqPath, outStatus, formatBytes(streamed))
                return
            }
        }
    }

    private fun extractDriveConfirmUrl(html: String, baseUrl: String): String? {
        val actionMatch = Regex("""action=["']([^"']+)["']""", RegexOption.IGNORE_CASE).find(html)
        if (actionMatch != null) {
            val action = actionMatch.groupValues[1].replace("&amp;", "&")
            val inputs = Regex("""<input\b([^>]+)>""", RegexOption.IGNORE_CASE).findAll(html)
            val params = mutableListOf<String>()
            for (m in inputs) {
                val attrs = m.groupValues[1]
                if (!attrs.contains("hidden", ignoreCase = true)) continue
                val name = Regex("""name=["']([^"']+)["']""", RegexOption.IGNORE_CASE).find(attrs)?.groupValues?.get(1) ?: continue
                val value = Regex("""value=["']([^"']*)["']""", RegexOption.IGNORE_CASE).find(attrs)?.groupValues?.get(1).orEmpty()
                params.add("${URLEncoder.encode(name, "UTF-8")}=${URLEncoder.encode(value, "UTF-8")}")
            }
            if (params.isNotEmpty()) {
                val sep = if (action.contains("?")) "&" else "?"
                return "$action$sep${params.joinToString("&")}"
            }
        }
        val hrefMatch = Regex("""href=["']([^"']*(?:export=download|confirm=)[^"']+)["']""", RegexOption.IGNORE_CASE).find(html)
        if (hrefMatch != null) {
            val rawHref = hrefMatch.groupValues[1].replace("&amp;", "&")
            return if (rawHref.startsWith("http")) rawHref else "https://drive.google.com$rawHref"
        }
        return null
    }

    private fun handlePosterRequest(
        method: String,
        reqPath: String,
        fileName: String,
        out: BufferedOutputStream
    ) {
        val safeName = fileName.replace("..", "").trim()
        if (safeName.isBlank()) {
            sendJsonError(out, 400, "Invalid poster", method, reqPath)
            return
        }
        val mime = if (safeName.endsWith(".png", true)) "image/png" else "image/jpeg"
        val assetBytes = runCatching {
            appContext?.assets?.open("posters/$safeName")?.use { it.readBytes() }
        }.getOrNull()

        if (assetBytes != null) {
            writeHeaders(out, 200, "OK", mime, assetBytes.size.toLong())
            if (method != "HEAD") {
                out.write(assetBytes)
                recordBytes(assetBytes.size.toLong())
            }
            return
        }

        val upstreamUrl = "https://raw.githubusercontent.com/wwwvasanth507-create/google-drive/main/public/posters/${URLEncoder.encode(safeName, "UTF-8")}"
        val req = Request.Builder().url(upstreamUrl).build()
        runCatching {
            LuminaNetwork.getClient().newCall(req).execute().use { res ->
                if (!res.isSuccessful) {
                    sendJsonError(out, 404, "Poster not found", method, reqPath)
                    return
                }
                val bytes = res.body?.bytes() ?: ByteArray(0)
                writeHeaders(out, 200, "OK", res.header("Content-Type") ?: mime, bytes.size.toLong())
                if (method != "HEAD") {
                    out.write(bytes)
                    recordBytes(bytes.size.toLong())
                }
            }
        }.onFailure {
            sendJsonError(out, 404, "Poster error", method, reqPath)
        }
    }

    private fun resolvePortalPosterUrl(raw: String): String {
        return when {
            raw.startsWith("file:///android_asset/posters/") -> "/posters/${raw.removePrefix("file:///android_asset/posters/")}"
            raw.contains("/public/posters/") -> "/posters/${raw.substringAfterLast('/')}"
            else -> raw
        }
    }

    private fun ytListToJson(items: List<YouTubeVideoItem>): JSONArray {
        val arr = JSONArray()
        for (it in items) {
            arr.put(
                JSONObject()
                    .put("videoId", it.videoId)
                    .put("title", it.title)
                    .put("channelName", it.channelName)
                    .put("durationText", it.durationText)
                    .put("viewCountText", it.viewCountText)
                    .put("publishedText", it.publishedText)
                    .put("thumbnailUrl", it.thumbnailUrl)
                    .put("isLive", it.isLive)
                    .put("streamUrl", "/stream/yt/${it.videoId}")
            )
        }
        return arr
    }

    private fun sendJson(
        out: BufferedOutputStream,
        method: String,
        path: String,
        status: Int,
        jsonText: String,
        detail: String
    ) {
        val bytes = jsonText.toByteArray(Charsets.UTF_8)
        writeHeaders(out, status, "OK", "application/json; charset=utf-8", bytes.size.toLong())
        if (method != "HEAD") {
            out.write(bytes)
            recordBytes(bytes.size.toLong())
        }
        appendLog(method, path, status, detail)
    }

    private fun sendJsonError(
        out: BufferedOutputStream,
        status: Int,
        msg: String,
        method: String,
        path: String
    ) {
        val bytes = JSONObject().put("error", msg).toString().toByteArray(Charsets.UTF_8)
        writeHeaders(out, status, "Error", "application/json; charset=utf-8", bytes.size.toLong())
        if (method != "HEAD") {
            out.write(bytes)
        }
        appendLog(method, path, status, msg)
    }

    private fun writeHeaders(
        out: BufferedOutputStream,
        status: Int,
        reason: String,
        contentType: String,
        contentLength: Long,
        extraHeaders: Map<String, String> = emptyMap()
    ) {
        val sb = StringBuilder()
        sb.append("HTTP/1.1 ").append(status).append(' ').append(reason).append("\r\n")
        sb.append("Server: LUMINA-Android-MediaServer/2.0\r\n")
        sb.append("Access-Control-Allow-Origin: *\r\n")
        sb.append("Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n")
        sb.append("Access-Control-Allow-Headers: Range, Accept\r\n")
        sb.append("Access-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges\r\n")
        sb.append("Content-Type: ").append(contentType).append("\r\n")
        if (contentLength >= 0L) {
            sb.append("Content-Length: ").append(contentLength).append("\r\n")
        }
        sb.append("Connection: close\r\n")
        for ((k, v) in extraHeaders) {
            sb.append(k).append(": ").append(v).append("\r\n")
        }
        sb.append("\r\n")
        out.write(sb.toString().toByteArray(Charsets.US_ASCII))
    }

    private fun readLineAscii(input: InputStream): String? {
        val buf = ByteArrayOutputStream(128)
        var b = input.read()
        if (b == -1) return null
        while (b != -1) {
            if (b == '\n'.code) break
            if (b != '\r'.code) buf.write(b)
            if (buf.size() > 8192) break
            b = input.read()
        }
        return buf.toString("ISO-8859-1")
    }

    private fun parseQueryParams(qs: String): Map<String, String> {
        if (qs.isBlank()) return emptyMap()
        val map = mutableMapOf<String, String>()
        for (pair in qs.split('&')) {
            val eq = pair.indexOf('=')
            if (eq > 0) {
                val k = urlDecode(pair.substring(0, eq))
                val v = urlDecode(pair.substring(eq + 1))
                map[k] = v
            }
        }
        return map
    }

    private fun urlDecode(raw: String): String =
        runCatching { URLDecoder.decode(raw, "UTF-8") }.getOrElse { raw }

    private fun recordBytes(delta: Long) {
        if (delta > 0) {
            bytesServed = bytesCounter.addAndGet(delta)
        }
    }

    private fun appendLog(method: String, path: String, status: Int, detail: String) {
        val entry = ServerLogEntry(
            id = logIdGen.incrementAndGet(),
            time = timeFormat.format(Date()),
            method = method,
            path = path,
            status = status,
            detail = detail
        )
        recentLogs = (listOf(entry) + recentLogs).take(MAX_LOGS)
    }

    private fun formatBytes(bytes: Long): String {
        if (bytes <= 0L) return "0 B"
        val kb = bytes / 1024.0
        if (kb < 1024.0) return String.format(Locale.US, "%.0f KB", kb)
        val mb = kb / 1024.0
        if (mb < 1024.0) return String.format(Locale.US, "%.1f MB", mb)
        return String.format(Locale.US, "%.2f GB", mb / 1024.0)
    }

    fun formatBytesPublic(bytes: Long): String = formatBytes(bytes)

    private fun findLocalIpv4(context: Context): String? {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            runCatching {
                val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                val net = cm?.activeNetwork
                val props: LinkProperties? = cm?.getLinkProperties(net)
                val v4 = props?.linkAddresses?.mapNotNull { it.address as? Inet4Address }
                    ?.firstOrNull { !it.isLoopbackAddress && it.isSiteLocalAddress }
                if (v4 != null) return v4.hostAddress
            }
        }
        return findInterfaceIpv4()
    }

    private fun findInterfaceIpv4(): String? {
        return runCatching {
            val interfaces = NetworkInterface.getNetworkInterfaces() ?: return null
            while (interfaces.hasMoreElements()) {
                val ni = interfaces.nextElement()
                if (!ni.isUp || ni.isLoopback) continue
                val addrs = ni.inetAddresses
                while (addrs.hasMoreElements()) {
                    val addr = addrs.nextElement()
                    if (addr is Inet4Address && !addr.isLoopbackAddress && addr.isSiteLocalAddress) {
                        return addr.hostAddress
                    }
                }
            }
            null
        }.getOrNull()
    }

    private fun buildPortalHtml(): String = """
        <!doctype html>
        <html lang="en">
        <head>
          <meta charset="utf-8"/>
          <meta name="viewport" content="width=device-width,initial-scale=1"/>
          <title>LUMINA Phone Server Portal</title>
          <style>
            :root{--bg:#06080f;--card:#101522;--line:#1f2940;--txt:#f8fafc;--sub:#94a3b8;--cyan:#38bdf8;--red:#ff2d55;}
            *{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--txt);font-family:system-ui,-apple-system,sans-serif}
            header{position:sticky;top:0;z-index:10;background:rgba(6,8,15,.9);backdrop-filter:blur(12px);border-bottom:1px solid var(--line);padding:14px 20px;display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between}
            .brand{display:flex;align-items:center;gap:10px;font-weight:800;font-size:18px;letter-spacing:.3px}
            .pill{font-size:11px;padding:3px 9px;border-radius:999px;background:rgba(56,189,248,.14);color:var(--cyan);border:1px solid rgba(56,189,248,.3)}
            .tabs{display:flex;gap:8px}.tab{padding:8px 14px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--txt);cursor:pointer;font-weight:600}
            .tab.active{background:linear-gradient(135deg,#2563eb,#ff2d55);border-color:transparent}
            .wrap{max-width:1200px;margin:0 auto;padding:18px}
            .search-row{display:flex;gap:10px;margin-bottom:18px}
            input{flex:1;padding:12px 15px;border-radius:12px;border:1px solid var(--line);background:var(--card);color:var(--txt);font-size:15px}
            .btn{padding:12px 18px;border-radius:12px;border:0;background:linear-gradient(135deg,#0ea5e9,#6366f1);color:#fff;font-weight:700;cursor:pointer}
            .player-box{background:#000;border-radius:16px;overflow:hidden;border:1px solid var(--line);margin-bottom:20px;display:none}
            video{width:100%;max-height:70vh;display:block;background:#000}
            .now{padding:12px 16px;background:var(--card);display:flex;justify-content:space-between;align-items:center}
            .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:14px}
            .card{background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden;cursor:pointer;transition:transform .15s}
            .card:hover{transform:translateY(-2px);border-color:var(--cyan)}
            .thumb{width:100%;aspect-ratio:16/9;object-fit:cover;background:#0b0f19;display:block}
            .meta{padding:10px 12px}.title{font-weight:700;font-size:14px;line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
            .sub{color:var(--sub);font-size:12px;margin-top:4px}
          </style>
        </head>
        <body>
          <header>
            <div class="brand">LUMINA <span class="pill">PHONE MEDIA SERVER</span></div>
            <div class="tabs">
              <button class="tab active" id="t-yt" onclick="switchMode('yt')">In-App YouTube</button>
              <button class="tab" id="t-cat" onclick="switchMode('cat')">Cinema Library</button>
            </div>
          </header>
          <div class="wrap">
            <div class="search-row">
              <input id="q" placeholder="Search YouTube or paste any YouTube URL..." onkeydown="if(event.key==='Enter')doSearch()"/>
              <button class="btn" onclick="doSearch()">Search</button>
            </div>
            <div class="player-box" id="pbox">
              <video id="vid" controls playsinline autoplay></video>
              <div class="now"><strong id="ptitle">Playing</strong><span class="pill" id="psub">Proxied by Phone Server</span></div>
            </div>
            <div class="grid" id="grid"></div>
          </div>
          <script>
            let mode='yt';
            function switchMode(m){mode=m;document.getElementById('t-yt').classList.toggle('active',m==='yt');document.getElementById('t-cat').classList.toggle('active',m==='cat');loadDefault();}
            function playStream(url,title,sub){const b=document.getElementById('pbox');const v=document.getElementById('vid');b.style.display='block';document.getElementById('ptitle').textContent=title;document.getElementById('psub').textContent=sub||'LUMINA Server';v.src=url;v.play().catch(()=>{});window.scrollTo({top:0,behavior:'smooth'});}
            function renderCards(list,isYt){const g=document.getElementById('grid');g.innerHTML='';list.forEach(it=>{const c=document.createElement('div');c.className='card';const img=isYt?it.thumbnailUrl:it.poster;const sub=isYt?(it.channelName+' • '+(it.durationText||'HD')):(it.category+' • '+(it.quality||'HD'));c.innerHTML='<img class="thumb" loading="lazy" src="'+img+'"/><div class="meta"><div class="title"></div><div class="sub"></div></div>';c.querySelector('.title').textContent=it.title;c.querySelector('.sub').textContent=sub;c.onclick=()=>playStream(it.streamUrl,it.title,sub);g.appendChild(c);});}
            async function doSearch(){const q=document.getElementById('q').value.trim();if(!q)return loadDefault();if(mode==='yt'){const r=await fetch('/api/yt/search?q='+encodeURIComponent(q));renderCards(await r.json(),true);}else{const r=await fetch('/api/catalog');const d=await r.json();renderCards(d.items.filter(x=>x.title.toLowerCase().includes(q.toLowerCase())),false);}}
            async function loadDefault(){if(mode==='yt'){const r=await fetch('/api/yt/feed?cat=Trending');renderCards(await r.json(),true);}else{const r=await fetch('/api/catalog');const d=await r.json();renderCards(d.items,false);}}
            loadDefault();
          </script>
        </body>
        </html>
    """.trimIndent()
}
