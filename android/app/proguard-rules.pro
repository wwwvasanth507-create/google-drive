# Production R8 rules for LUMINA Native App
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Media3 ExoPlayer + OkHttp DataSource
-keep class androidx.media3.** { *; }
-dontwarn androidx.media3.**
-dontwarn okhttp3.**
-dontwarn okio.**

# Coil image loader
-keep class coil.** { *; }
-dontwarn coil.**

# Coroutines & Android org.json
-keep class kotlinx.coroutines.** { *; }
-dontwarn kotlinx.coroutines.**
-keep class android.media.audiofx.LoudnessEnhancer { *; }
-keep class org.json.** { *; }

# App Entry & Foreground Download Service
-keep class com.lumina.stream.MainActivity { *; }
-keep class com.lumina.stream.download.OfflineDownloadService { *; }
