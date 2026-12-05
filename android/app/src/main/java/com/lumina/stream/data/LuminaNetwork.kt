package com.lumina.stream.data

import android.content.Context
import coil.ImageLoader
import coil.disk.DiskCache
import coil.memory.MemoryCache
import okhttp3.ConnectionPool
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Protocol
import java.io.File
import java.util.concurrent.TimeUnit

object LuminaNetwork {

    @Volatile
    private var sharedClient: OkHttpClient? = null

    @Volatile
    private var sharedImageLoader: ImageLoader? = null

    /**
     * Shared HTTP/2 + Keep-Alive pooled OkHttpClient used across ExoPlayer,
     * Coil image loading, and live JSON catalog syncing.
     */
    fun getClient(): OkHttpClient {
        sharedClient?.let { return it }
        synchronized(this) {
            sharedClient?.let { return it }

            val cdnFallbackInterceptor = Interceptor { chain ->
                val req = chain.request()
                val res = chain.proceed(req)
                val host = req.url.host
                if (!res.isSuccessful && host == "cdn.jsdelivr.net") {
                    val path = req.url.encodedPath
                    val prefix = "/gh/wwwvasanth507-create/google-drive@main/"
                    if (path.startsWith(prefix)) {
                        res.close()
                        val rel = path.removePrefix(prefix)
                        val fallbackUrl = "https://raw.githubusercontent.com/wwwvasanth507-create/google-drive/main/$rel"
                        return@Interceptor chain.proceed(req.newBuilder().url(fallbackUrl).build())
                    }
                }
                res
            }

            return OkHttpClient.Builder()
                .connectionPool(ConnectionPool(10, 5, TimeUnit.MINUTES))
                .protocols(listOf(Protocol.HTTP_2, Protocol.HTTP_1_1))
                .retryOnConnectionFailure(true)
                .followRedirects(true)
                .followSslRedirects(true)
                .connectTimeout(12, TimeUnit.SECONDS)
                .readTimeout(25, TimeUnit.SECONDS)
                .addInterceptor(cdnFallbackInterceptor)
                .build()
                .also { sharedClient = it }
        }
    }

    fun getImageLoader(context: Context): ImageLoader {
        sharedImageLoader?.let { return it }
        synchronized(this) {
            sharedImageLoader?.let { return it }
            return ImageLoader.Builder(context.applicationContext)
                .okHttpClient { getClient() }
                .memoryCache {
                    MemoryCache.Builder(context.applicationContext)
                        .maxSizePercent(0.25)
                        .build()
                }
                .diskCache {
                    DiskCache.Builder()
                        .directory(File(context.cacheDir, "lumina_posters"))
                        .maxSizeBytes(60L * 1024L * 1024L)
                        .build()
                }
                .crossfade(120)
                .respectCacheHeaders(false)
                .build()
                .also { sharedImageLoader = it }
        }
    }
}
