package com.lumina.stream.data

import android.content.Context
import coil.ImageLoader
import coil.disk.DiskCache
import coil.memory.MemoryCache
import okhttp3.ConnectionPool
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Protocol
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

object LuminaNetwork {

    @Volatile
    private var sharedClient: OkHttpClient? = null

    @Volatile
    private var sharedImageLoader: ImageLoader? = null

    private val sessionCookies = ConcurrentHashMap<String, List<Cookie>>()

    private val memoryCookieJar = object : CookieJar {
        override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
            if (cookies.isEmpty()) return
            val key = url.topPrivateDomain() ?: url.host
            val merged = (sessionCookies[key].orEmpty() + cookies)
                .associateBy { "${it.domain}|${it.path}|${it.name}" }
                .values
                .filter { it.expiresAt > System.currentTimeMillis() }
            sessionCookies[key] = merged
        }

        override fun loadForRequest(url: HttpUrl): List<Cookie> {
            val key = url.topPrivateDomain() ?: url.host
            val now = System.currentTimeMillis()
            return sessionCookies[key].orEmpty().filter { it.expiresAt > now && it.matches(url) }
        }
    }

    /**
     * Shared HTTP/2 + Keep-Alive pooled OkHttpClient with session cookies
     * and extended timeouts for resilient large-video streaming on slow networks.
     */
    fun getClient(): OkHttpClient {
        sharedClient?.let { return it }
        synchronized(this) {
            sharedClient?.let { return it }

            val cdnFallbackInterceptor = Interceptor { chain ->
                val req = chain.request()
                val host = req.url.host
                val path = req.url.encodedPath
                val rawPrefix = "/wwwvasanth507-create/google-drive/main/"
                val cdnPrefix = "/gh/wwwvasanth507-create/google-drive@main/"

                val res = try {
                    chain.proceed(req)
                } catch (ioe: java.io.IOException) {
                    if (host == "raw.githubusercontent.com" && path.startsWith(rawPrefix)) {
                        val rel = path.removePrefix(rawPrefix)
                        val fallbackUrl = "https://cdn.jsdelivr.net$cdnPrefix$rel"
                        return@Interceptor chain.proceed(req.newBuilder().url(fallbackUrl).build())
                    }
                    if (host == "cdn.jsdelivr.net" && path.startsWith(cdnPrefix)) {
                        val rel = path.removePrefix(cdnPrefix)
                        val fallbackUrl = "https://raw.githubusercontent.com$rawPrefix$rel"
                        return@Interceptor chain.proceed(req.newBuilder().url(fallbackUrl).build())
                    }
                    throw ioe
                }

                if (!res.isSuccessful && host == "cdn.jsdelivr.net" && path.startsWith(cdnPrefix)) {
                    res.close()
                    val rel = path.removePrefix(cdnPrefix)
                    val fallbackUrl = "https://raw.githubusercontent.com$rawPrefix$rel"
                    return@Interceptor chain.proceed(req.newBuilder().url(fallbackUrl).build())
                }
                if (!res.isSuccessful && host == "raw.githubusercontent.com" && path.startsWith(rawPrefix)) {
                    res.close()
                    val rel = path.removePrefix(rawPrefix)
                    val fallbackUrl = "https://cdn.jsdelivr.net$cdnPrefix$rel"
                    return@Interceptor chain.proceed(req.newBuilder().url(fallbackUrl).build())
                }
                res
            }

            return OkHttpClient.Builder()
                .cookieJar(memoryCookieJar)
                .connectionPool(ConnectionPool(12, 5, TimeUnit.MINUTES))
                .protocols(listOf(Protocol.HTTP_2, Protocol.HTTP_1_1))
                .retryOnConnectionFailure(true)
                .followRedirects(true)
                .followSslRedirects(true)
                .connectTimeout(20, TimeUnit.SECONDS)
                .readTimeout(45, TimeUnit.SECONDS)
                .writeTimeout(20, TimeUnit.SECONDS)
                .pingInterval(20, TimeUnit.SECONDS)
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
