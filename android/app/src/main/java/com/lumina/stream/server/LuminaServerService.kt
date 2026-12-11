package com.lumina.stream.server

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import com.lumina.stream.MainActivity
import com.lumina.stream.R

class LuminaServerService : Service() {

    companion object {
        private const val CHANNEL_ID = "lumina_local_server"
        private const val NOTIFICATION_ID = 8787
        const val ACTION_START_LAN = "com.lumina.stream.action.START_LAN_SERVER"
        const val ACTION_STOP_LAN = "com.lumina.stream.action.STOP_LAN_SERVER"

        fun startLanServer(context: Context) {
            val intent = Intent(context, LuminaServerService::class.java).apply {
                action = ACTION_START_LAN
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun stopLanServer(context: Context) {
            val intent = Intent(context, LuminaServerService::class.java).apply {
                action = ACTION_STOP_LAN
            }
            context.startService(intent)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP_LAN -> {
                LuminaLocalServer.setLanMode(applicationContext, false)
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            else -> {
                createNotificationChannel()
                LuminaLocalServer.setLanMode(applicationContext, true)
                val notification = buildNotification()
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(
                        NOTIFICATION_ID,
                        notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                    )
                } else {
                    startForeground(NOTIFICATION_ID, notification)
                }
                return START_STICKY
            }
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val mgr = getSystemService(NotificationManager::class.java) ?: return
            val existing = mgr.getNotificationChannel(CHANNEL_ID)
            if (existing == null) {
                val ch = NotificationChannel(
                    CHANNEL_ID,
                    "LUMINA Media Server",
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    description = "Runs LUMINA local & LAN Wi-Fi media streaming server"
                }
                mgr.createNotificationChannel(ch)
            }
        }
    }

    private fun buildNotification(): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val openPending = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val stopIntent = Intent(this, LuminaServerService::class.java).apply {
            action = ACTION_STOP_LAN
        }
        val stopPending = PendingIntent.getService(
            this,
            1,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val addr = LuminaLocalServer.lanUrl ?: LuminaLocalServer.localUrl
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("LUMINA Server Active")
            .setContentText("Streaming on $addr")
            .setOngoing(true)
            .setContentIntent(openPending)
            .addAction(0, "Stop LAN", stopPending)
            .build()
    }
}
