package com.lumina.stream.download

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import com.lumina.stream.LuminaApp
import com.lumina.stream.MainActivity

class OfflineDownloadService : Service() {

    private var wakeLock: PowerManager.WakeLock? = null

    private fun acquireWakeLock() {
        runCatching {
            if (wakeLock == null) {
                val pm = getSystemService(PowerManager::class.java)
                wakeLock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "LUMINA:OfflineDownload")
                    ?.apply { setReferenceCounted(false) }
            }
            if (wakeLock?.isHeld != true) {
                wakeLock?.acquire(45 * 60 * 1000L) // Safety cap 45 min per active download session
            }
        }
    }

    private fun releaseWakeLock() {
        runCatching {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        releaseWakeLock()
        super.onDestroy()
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        LuminaApp.instance.vault.pauseAll()
        releaseWakeLock()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action ?: ACTION_PROGRESS
        when (action) {
            ACTION_STOP -> {
                releaseWakeLock()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_PAUSE -> {
                val slug = intent?.getStringExtra(EXTRA_SLUG).orEmpty()
                if (slug.isNotBlank()) LuminaApp.instance.vault.pauseDownload(slug, "Paused from notification")
                else LuminaApp.instance.vault.pauseAll()
                releaseWakeLock()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_PROGRESS -> {
                acquireWakeLock()
                val title = intent?.getStringExtra(EXTRA_TITLE) ?: "Offline video"
                val percent = intent?.getIntExtra(EXTRA_PERCENT, 0) ?: 0
                val slug = intent?.getStringExtra(EXTRA_SLUG).orEmpty()
                val notification = buildNotification(title, percent, slug)
                runCatching {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        startForeground(
                            NOTIFICATION_ID,
                            notification,
                            ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                        )
                    } else {
                        startForeground(NOTIFICATION_ID, notification)
                    }
                    val nm = getSystemService(NotificationManager::class.java)
                    nm?.notify(NOTIFICATION_ID, notification)
                }
            }
        }
        return START_NOT_STICKY
    }

    private fun buildNotification(title: String, percent: Int, slug: String): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val openPi = PendingIntent.getActivity(this, 0, openIntent, piFlags)

        val pauseIntent = Intent(this, OfflineDownloadService::class.java).apply {
            action = ACTION_PAUSE
            putExtra(EXTRA_SLUG, slug)
        }
        val pauseReqCode = if (slug.isNotBlank()) slug.hashCode() else 1
        val pausePi = PendingIntent.getService(this, pauseReqCode, pauseIntent, piFlags)

        return NotificationCompat.Builder(this, LuminaApp.DOWNLOAD_CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle("Saving offline: $title")
            .setContentText("Private in-app vault • $percent%")
            .setProgress(100, percent.coerceIn(0, 100), percent <= 0)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openPi)
            .addAction(android.R.drawable.ic_media_pause, "Pause", pausePi)
            .build()
    }

    companion object {
        const val ACTION_PROGRESS = "com.lumina.stream.dl.PROGRESS"
        const val ACTION_PAUSE = "com.lumina.stream.dl.PAUSE"
        const val ACTION_STOP = "com.lumina.stream.dl.STOP"
        const val EXTRA_TITLE = "title"
        const val EXTRA_PERCENT = "percent"
        const val EXTRA_SLUG = "slug"
        private const val NOTIFICATION_ID = 4107
    }
}
