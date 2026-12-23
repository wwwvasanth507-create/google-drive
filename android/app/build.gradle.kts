import com.android.build.gradle.internal.api.BaseVariantOutputImpl
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

val keystorePropsFile = rootProject.file("keystore.properties")
val keystoreProps = Properties().apply {
    if (keystorePropsFile.exists()) {
        keystorePropsFile.inputStream().use { load(it) }
    }
}

val propsStorePath = keystoreProps.getProperty("storeFile")?.trim().orEmpty()
val envKeystorePath = System.getenv("LUMINA_KEYSTORE_PATH")?.trim().orEmpty()
val releaseStoreFile = when {
    propsStorePath.isNotEmpty() && rootProject.file(propsStorePath).exists() ->
        rootProject.file(propsStorePath)
    envKeystorePath.isNotEmpty() && rootProject.file(envKeystorePath).exists() ->
        rootProject.file(envKeystorePath)
    else -> null
}

android {
    namespace = "com.lumina.stream"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.lumina.stream"
        minSdk = 24
        targetSdk = 35
        versionCode = 2
        versionName = "2.0.0"

        buildConfigField("String", "SITE_BASE_URL", "\"https://vk.720725115113.workers.dev\"")

        vectorDrawables {
            useSupportLibrary = true
        }
    }

    signingConfigs {
        if (releaseStoreFile != null) {
            create("release") {
                if (propsStorePath.isNotEmpty()) {
                    storeFile = releaseStoreFile
                    storePassword = keystoreProps.getProperty("storePassword")
                    keyAlias = keystoreProps.getProperty("keyAlias")
                    keyPassword = keystoreProps.getProperty("keyPassword")
                } else {
                    storeFile = releaseStoreFile
                    storePassword = System.getenv("LUMINA_KEYSTORE_PASSWORD")
                    keyAlias = System.getenv("LUMINA_KEY_ALIAS")
                    keyPassword = System.getenv("LUMINA_KEY_PASSWORD")
                }
                enableV1Signing = true
                enableV2Signing = true
                enableV3Signing = true
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            isDebuggable = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
        debug {
            applicationIdSuffix = ".debug"
            isDebuggable = true
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }

    applicationVariants.all {
        val variantName = buildType.name
        val appVersion = defaultConfig.versionName ?: "2.0.0"
        outputs.all {
            (this as? BaseVariantOutputImpl)?.outputFileName =
                "LUMINA-v$appVersion-$variantName.apk"
        }
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2025.02.00")
    implementation(composeBom)

    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-compose:1.10.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")

    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")

    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    // Media3 ExoPlayer + Adaptive HLS/DASH + OkHttp DataSource + MediaSession
    implementation("androidx.media3:media3-exoplayer:1.5.1")
    implementation("androidx.media3:media3-exoplayer-hls:1.5.1")
    implementation("androidx.media3:media3-exoplayer-dash:1.5.1")
    implementation("androidx.media3:media3-ui:1.5.1")
    implementation("androidx.media3:media3-common:1.5.1")
    implementation("androidx.media3:media3-datasource-okhttp:1.5.1")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")

    // Coil fast image loader with disk + memory caching
    implementation("io.coil-kt:coil-compose:2.7.0")
}
