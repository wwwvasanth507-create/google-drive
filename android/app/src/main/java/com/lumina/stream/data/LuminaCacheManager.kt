package com.lumina.stream.data

import android.content.Context
import android.webkit.CookieManager
import android.webkit.WebStorage
import android.webkit.WebView
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.TransferListener
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.LeastRecentlyUsedCacheEvictor
import androidx.media3.datasource.cache.SimpleCache
import java.io.File

/**
 * Isolates every app cache into its own bounded directory so WebView cookies/state,
 * Coil posters, catalog metadata HTTP responses, and Media3 buffered video chunks
 * never pollute each other or fill device storage.
 */
@OptIn(UnstableApi::class)
object LuminaCacheManager {

    const val POSTER_CACHE_DIR = "lumina_posters"
    const val HTTP_API_CACHE_DIR = "lumina_catalog_http"
    const val MEDIA_STREAM_CACHE_DIR = "lumina_media_cache"

    private const val MEDIA_CACHE_MAX_BYTES = 220L * 1024L * 1024L // 220 MB LRU
    private const val POSTER_CACHE_MAX_BYTES = 50L * 1024L * 1024L  // 50 MB LRU

    @Volatile
    private var simpleCache: SimpleCache? = null

    @Volatile
    private var dbProvider: StandaloneDatabaseProvider? = null

    fun getMediaSimpleCache(context: Context): SimpleCache {
        simpleCache?.let { return it }
        synchronized(this) {
            simpleCache?.let { return it }
            val appCtx = context.applicationContext
            val dir = File(appCtx.cacheDir, MEDIA_STREAM_CACHE_DIR).apply { mkdirs() }
            val db = dbProvider ?: StandaloneDatabaseProvider(appCtx).also { dbProvider = it }
            return SimpleCache(
                dir,
                LeastRecentlyUsedCacheEvictor(MEDIA_CACHE_MAX_BYTES),
                db
            ).also { simpleCache = it }
        }
    }

    /**
     * Wraps the upstream network DataSource with a bounded 220 MB SimpleCache for R2 and
     * media segments while bypassing disk cache on live manifests (.m3u8/.mpd) and Drive UC links.
     */
    fun createSmartMediaDataSourceFactory(
        context: Context,
        upstreamFactory: DataSource.Factory
    ): DataSource.Factory {
        val appCtx = context.applicationContext
        return DataSource.Factory {
            val cachedFactory = CacheDataSource.Factory()
                .setCache(getMediaSimpleCache(appCtx))
                .setUpstreamDataSourceFactory(upstreamFactory)
                .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)
            SmartBypassCacheDataSource(
                cached = cachedFactory.createDataSource(),
                direct = upstreamFactory.createDataSource()
            )
        }
    }

    fun trimOversizedTempFiles(context: Context) {
        val appCtx = context.applicationContext
        val legacyDirs = listOf("image_manager_disk_cache", "exoplayer_cache")
        for (name in legacyDirs) {
            val f = File(appCtx.cacheDir, name)
            if (f.exists()) runCatching { f.deleteRecursively() }
        }
        val posterDir = File(appCtx.cacheDir, POSTER_CACHE_DIR)
        if (dirSizeBytes(posterDir) > POSTER_CACHE_MAX_BYTES * 2) {
            runCatching { posterDir.deleteRecursively() }
        }
    }

    fun clearWebPlayerCacheOnly(context: Context) {
        runCatching {
            WebView(context.applicationContext).apply {
                clearCache(true)
                clearFormData()
                clearHistory()
                destroy()
            }
        }
        runCatching { WebStorage.getInstance().deleteAllData() }
        runCatching {
            CookieManager.getInstance().removeAllCookies(null)
            CookieManager.getInstance().flush()
        }
    }

    fun clearAllSeparatedCaches(context: Context) {
        val appCtx = context.applicationContext
        synchronized(this) {
            runCatching { simpleCache?.release() }
            simpleCache = null
            runCatching { File(appCtx.cacheDir, MEDIA_STREAM_CACHE_DIR).deleteRecursively() }
        }
        runCatching { File(appCtx.cacheDir, POSTER_CACHE_DIR).deleteRecursively() }
        runCatching { File(appCtx.cacheDir, HTTP_API_CACHE_DIR).deleteRecursively() }
        runCatching { LuminaNetwork.clearAllSessionState(appCtx) }
        LuminaStreamDataSource.clearCachedUrlState()
        clearWebPlayerCacheOnly(appCtx)
    }

    fun getTotalCacheMbLabel(context: Context): String {
        val appCtx = context.applicationContext
        val totalBytes = dirSizeBytes(File(appCtx.cacheDir, MEDIA_STREAM_CACHE_DIR)) +
            dirSizeBytes(File(appCtx.cacheDir, POSTER_CACHE_DIR)) +
            dirSizeBytes(File(appCtx.cacheDir, HTTP_API_CACHE_DIR))
        val mb = totalBytes / (1024.0 * 1024.0)
        return String.format("%.1f MB", mb)
    }

    private fun dirSizeBytes(dir: File): Long {
        if (!dir.exists()) return 0L
        return dir.walkTopDown().filter { it.isFile }.sumOf { it.length() }
    }

    private class SmartBypassCacheDataSource(
        private val cached: DataSource,
        private val direct: DataSource
    ) : DataSource {
        private var active: DataSource = direct

        override fun addTransferListener(transferListener: TransferListener) {
            cached.addTransferListener(transferListener)
            direct.addTransferListener(transferListener)
        }

        override fun open(dataSpec: DataSpec): Long {
            val lower = dataSpec.uri.toString().lowercase()
            val host = dataSpec.uri.host.orEmpty().lowercase()
            val shouldBypassCache = lower.contains(".m3u8") ||
                lower.contains(".mpd") ||
                lower.contains("hls_variant") ||
                lower.contains("hls_playlist") ||
                host.contains("manifest.googlevideo.com") ||
                host == "drive.google.com" ||
                host == "drive.usercontent.google.com"
            active = if (shouldBypassCache) direct else cached
            return active.open(dataSpec)
        }

        override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
            return active.read(buffer, offset, length)
        }

        override fun getUri() = active.uri

        override fun getResponseHeaders() = active.responseHeaders

        override fun close() {
            active.close()
        }
    }
}
