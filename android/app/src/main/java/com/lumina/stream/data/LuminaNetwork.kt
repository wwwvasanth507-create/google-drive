package com.lumina.stream.data

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import com.lumina.stream.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import okhttp3.Cache
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

data class NetworkStatus(
    val isOnline: Boolean = true,
    val isWifi: Boolean = false,
    val isMetered: Boolean = false
)

class LuminaNetwork(
    context: Context,
    private val prefs: PreferencesStore
) {
    val baseUrl: String = BuildConfig.SITE_BASE_URL.trimEnd('/')

    private val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
    private val _status = MutableStateFlow(readCurrentStatus())
    val status: StateFlow<NetworkStatus> = _status.asStateFlow()

    val apiClient: OkHttpClient = OkHttpClient.Builder()
        .connectionPool(ConnectionPool(8, 2, TimeUnit.MINUTES))
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .cache(Cache(context.filesDir.resolve("http_api_cache"), 16L * 1024L * 1024L))
        .build()

    val imageClient: OkHttpClient = OkHttpClient.Builder()
        .connectionPool(ConnectionPool(10, 3, TimeUnit.MINUTES))
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()

    val streamClient: OkHttpClient = OkHttpClient.Builder()
        .dispatcher(Dispatcher().apply {
            maxRequests = 32
            maxRequestsPerHost = 12
        })
        .connectionPool(ConnectionPool(10, 5, TimeUnit.MINUTES))
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .retryOnConnectionFailure(true)
        .build()

    val downloadClient: OkHttpClient = OkHttpClient.Builder()
        .dispatcher(Dispatcher().apply {
            maxRequests = 48
            maxRequestsPerHost = 16
        })
        .connectionPool(ConnectionPool(12, 5, TimeUnit.MINUTES))
        .connectTimeout(25, TimeUnit.SECONDS)
        .readTimeout(90, TimeUnit.SECONDS)
        .followRedirects(true)
        .retryOnConnectionFailure(true)
        .build()

    private val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            _status.value = readCurrentStatus()
        }

        override fun onLost(network: Network) {
            _status.value = readCurrentStatus()
        }

        override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
            _status.value = readCurrentStatus()
        }
    }

    init {
        try {
            val req = NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .build()
            cm?.registerNetworkCallback(req, callback)
        } catch (_: Exception) {
            // Ignore on restricted devices
        }
    }

    fun readCurrentStatus(): NetworkStatus {
        val manager = cm ?: return NetworkStatus()
        val active = manager.activeNetwork ?: return NetworkStatus(isOnline = false, isWifi = false, isMetered = false)
        val caps = manager.getNetworkCapabilities(active)
            ?: return NetworkStatus(isOnline = false, isWifi = false, isMetered = false)
        val online = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        val wifi = caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
        val metered = !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
        return NetworkStatus(isOnline = online, isWifi = wifi, isMetered = metered)
    }

    fun canDownloadNow(): Pair<Boolean, String> {
        val st = readCurrentStatus()
        if (!st.isOnline) return false to "No internet connection"
        if (prefs.networkSettings.value.wifiOnlyDownloads && !st.isWifi) {
            return false to "Paused — waiting for Wi-Fi (Wi-Fi Only mode is ON)"
        }
        return true to ""
    }

    fun resolveStreamBase(catalogStreamBase: String): String {
        return catalogStreamBase.trim().trimEnd('/').ifBlank { baseUrl }
    }

    fun buildStreamUrl(
        slug: String,
        directUrl: String,
        catalogStreamBase: String,
        streamType: String = "mp4"
    ): String {
        if (directUrl.isNotBlank()) return directUrl.trim()
        val base = resolveStreamBase(catalogStreamBase)
        return if (streamType.equals("hls", ignoreCase = true)) {
            "$base/api/hls/$slug/index.m3u8"
        } else {
            "$base/api/v/$slug"
        }
    }

    fun buildDownloadUrl(slug: String, catalogStreamBase: String): String {
        return "${resolveStreamBase(catalogStreamBase)}/api/download/$slug"
    }

    suspend fun fetchSourceInfo(slug: String, catalogStreamBase: String): SourceInfo? =
        withContext(Dispatchers.IO) {
            val url = "${resolveStreamBase(catalogStreamBase)}/api/source-info/$slug"
            val req = Request.Builder().url(url).get().build()
            try {
                apiClient.newCall(req).execute().use { res ->
                    if (!res.isSuccessful) return@withContext null
                    val raw = res.body?.string() ?: return@withContext null
                    val obj = JSONObject(raw)
                    SourceInfo(
                        slug = obj.optString("slug", slug),
                        sourceKind = obj.optString("sourceKind", "r2"),
                        downloadable = obj.optBoolean("downloadable", false),
                        mimeType = obj.optString("mimeType", "video/mp4"),
                        ext = obj.optString("ext", "mp4")
                    )
                }
            } catch (_: Exception) {
                null
            }
        }

    suspend fun fetchQuotaStatus(fresh: Boolean = false, streamBaseUrl: String = ""): R2QuotaStatus? =
        withContext(Dispatchers.IO) {
            val targetBase = streamBaseUrl.trim().trimEnd('/').ifBlank { baseUrl }
            val url = if (fresh) "$targetBase/api/quota?fresh=1" else "$targetBase/api/quota"
            val req = Request.Builder()
                .url(url)
                .header("Cache-Control", "no-cache")
                .get()
                .build()
            try {
                apiClient.newCall(req).execute().use { res ->
                    val raw = res.body?.string() ?: return@withContext null
                    parseQuotaJson(JSONObject(raw))
                }
            } catch (_: Exception) {
                null
            }
        }

    suspend fun checkHealth(streamBaseUrl: String = ""): WorkerHealth = withContext(Dispatchers.IO) {
        val start = System.currentTimeMillis()
        val targetBase = streamBaseUrl.trim().trimEnd('/').ifBlank { baseUrl }
        val req = Request.Builder()
            .url("$targetBase/api/health")
            .header("Cache-Control", "no-cache")
            .get()
            .build()
        try {
            apiClient.newCall(req).execute().use { res ->
                val latency = (System.currentTimeMillis() - start).coerceAtLeast(1L)
                val raw = res.body?.string().orEmpty()
                if (!res.isSuccessful) {
                    return@withContext WorkerHealth(
                        ok = false,
                        latencyMs = latency,
                        error = "HTTP ${res.code}"
                    )
                }
                val obj = JSONObject(raw)
                val quotaObj = obj.optJSONObject("r2Quota")
                WorkerHealth(
                    ok = obj.optBoolean("ok", true),
                    latencyMs = latency,
                    service = obj.optString("service", "lumina-stream"),
                    quota = quotaObj?.let { parseQuotaJson(it) }
                )
            }
        } catch (e: IOException) {
            WorkerHealth(
                ok = false,
                latencyMs = System.currentTimeMillis() - start,
                error = e.message ?: "Network unreachable"
            )
        } catch (e: Exception) {
            WorkerHealth(
                ok = false,
                latencyMs = System.currentTimeMillis() - start,
                error = e.message ?: "Health check failed"
            )
        }
    }

    fun parseQuotaJson(obj: JSONObject): R2QuotaStatus {
        return R2QuotaStatus(
            ok = obj.optBoolean("ok", true),
            enabled = obj.optBoolean("enabled", true),
            blocked = obj.optBoolean("blocked", false),
            used = obj.optLong("used", 0L),
            limit = obj.optLong("limit", 1_000_000L),
            remaining = obj.optLong("remaining", 1_000_000L),
            percentUsed = obj.optDouble("percentUsed", 0.0),
            month = obj.optString("month", ""),
            resetAt = obj.optString("resetAt", ""),
            retryAfterSeconds = obj.optLong("retryAfterSeconds", 0L),
            message = obj.optString("message", "")
        )
    }
}
