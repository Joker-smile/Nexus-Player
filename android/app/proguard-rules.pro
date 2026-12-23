# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.

# 保留 WebView JS 桥接方法
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# Capacitor / Cordova 通过反射加载，需整体保留
-keep class com.getcapacitor.** { *; }
-keep class org.apache.cordova.** { *; }
-keep class com.nexus.player.** { *; }

# TVBus P2P 引擎：JNI 回调依赖类名与方法签名
-keep class com.tvbus.engine.** { *; }
