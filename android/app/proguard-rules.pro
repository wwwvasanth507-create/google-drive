# Production R8 rules for LUMINA Stream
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

# Android audio effects & JSON
-keep class android.media.audiofx.LoudnessEnhancer { *; }
-keep class org.json.** { *; }

# Keep MainActivity entry point & WebView JS bridge callbacks
-keep class com.lumina.stream.MainActivity { *; }
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
