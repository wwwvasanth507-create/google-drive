package com.lumina.stream

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import coil.ImageLoader
import coil.ImageLoaderFactory
import coil.disk.DiskCache
import coil.memory.MemoryCache
import com.lumina.stream.data.CatalogRepository
import com.lumina.stream.data.LuminaNetwork
import com.lumina.stream.data.PreferencesStore
import com.lumina.stream.download.OfflineVaultManager

class LuminaApp : Application(), ImageLoaderFactory {

    lateinit var prefs: PreferencesStore
        private set
    lateinit var network: LuminaNetwork
        private set
    lateinit var catalogRepo: CatalogRepository
        private set
    lateinit var vault: OfflineVaultManager
        private set

    override fun onCreate() {
        super.onCreate()
        instance = this
        createNotificationChannel()
        prefs = PreferencesStore(this)
        network = LuminaNetwork(this, prefs)
        catalogRepo = CatalogRepository(this, network)
        vault = OfflineVaultManager(this, network, prefs)
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                DOWNLOAD_CHANNEL_ID,
                getString(R.string.download_channel_name),
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = getString(R.string.download_channel_desc)
                setShowBadge(false)
            }
            val nm = getSystemService(NotificationManager::class.java)
            nm?.createNotificationChannel(channel)
        }
    }

    override fun newImageLoader(): ImageLoader {
        return ImageLoader.Builder(this)
            .okHttpClient { network.imageClient }
            .memoryCache {
                MemoryCache.Builder(this)
                    .maxSizePercent(0.25)
                    .build()
            }
            .diskCache {
                DiskCache.Builder()
                    .directory(filesDir.resolve("coil_thumb_cache"))
                    .maxSizeBytes(150L * 1024L * 1024L)
                    .build()
            }
            .respectCacheHeaders(false)
            .build()
    }

    companion object {
        const val DOWNLOAD_CHANNEL_ID = "lumina_offline_downloads"
        lateinit var instance: LuminaApp
            private set
    }
}
