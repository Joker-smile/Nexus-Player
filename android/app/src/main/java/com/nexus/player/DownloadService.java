package com.nexus.player;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

/**
 * 视频缓存前台服务：
 * - 应用退到后台 / 锁屏后继续下载（dataSync 前台服务）；
 * - HLS（m3u8 + ts 分片）按分片并发下载到应用私有目录，MP4 单文件下载；
 * - 进度写入注册表 JSON 并通过 CachePlugin 推送给 WebView；
 * - 配套 CacheServer（应用进程内）把缓存文件以 http://127.0.0.1:port 提供播放。
 */
public class DownloadService extends Service {

    private static final String TAG = "NexusCache";
    private static final String CHANNEL_ID = "nexus_downloads";
    private static final int NOTIFICATION_ID = 26535;
    private static final String REGISTRY_FILE = "cache_registry.json";
    public static final String CACHE_DIR_NAME = "cache_dl";
    private static final int SEGMENT_CONCURRENCY = 4;

    // 注册表：任务列表（内存态 + 磁盘持久化）
    private static final Object REG_LOCK = new Object();
    private static final JSONArray registry = new JSONArray();

    private static final ExecutorService taskExecutor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "CacheTask");
        t.setPriority(Thread.MIN_PRIORITY + 1);
        return t;
    });
    private static volatile boolean running = false;
    private static volatile boolean queueDirty = false;

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        startAsForeground();
        loadRegistry();
        CacheServer.ensureStarted(getApplicationContext());
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        startAsForeground();
        if (intent != null && intent.getBooleanExtra("kick", false)) {
            kickQueue();
        }
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        instance = null;
        super.onDestroy();
    }

    private void startAsForeground() {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID, "视频缓存", NotificationManager.IMPORTANCE_LOW);
            channel.setDescription("后台缓存下载进度");
            channel.setShowBadge(false);
            nm.createNotificationChannel(channel);
        }
        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);
        builder.setSmallIcon(android.R.drawable.stat_sys_download)
                .setContentTitle("Nexus Player 正在缓存视频")
                .setContentText("下载将在后台继续")
                .setOngoing(true)
                .setOnlyAlertOnce(true);
        Notification notification = builder.build();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    /* ---------------- 任务注册表 ---------------- */

    private static File registryFile(Context ctx) {
        return new File(ctx.getFilesDir(), REGISTRY_FILE);
    }

    private static File cacheRoot(Context ctx) {
        return new File(ctx.getFilesDir(), CACHE_DIR_NAME);
    }

    public static String hashKey(String key) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest((key == null ? "" : key).getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < 8; i++) {
                sb.append(String.format(Locale.US, "%02x", digest[i]));
            }
            return sb.toString();
        } catch (Exception e) {
            return String.valueOf((key == null ? "" : key).hashCode());
        }
    }

    private static JSONObject findTask(String key) {
        synchronized (REG_LOCK) {
            for (int i = 0; i < registry.length(); i++) {
                JSONObject t = registry.optJSONObject(i);
                if (t != null && key.equals(t.optString("key"))) return t;
            }
        }
        return null;
    }

    private static volatile boolean registryLoaded = false;

    /**
     * 懒加载注册表：服务未运行时（例如刚启动 App 打开缓存列表），
     * 静态 registry 是空的，必须先读磁盘，否则已缓存列表会「消失」。
     * 调用方需持有 REG_LOCK。
     */
    private static void ensureLoadedLocked(Context ctx) {
        if (registryLoaded) return;
        registryLoaded = true;
        try {
            File f = registryFile(ctx);
            if (!f.exists()) return;
            StringBuilder sb = new StringBuilder();
            try (FileInputStream fis = new FileInputStream(f)) {
                byte[] buf = new byte[8192];
                int n;
                while ((n = fis.read(buf)) > 0) sb.append(new String(buf, 0, n, StandardCharsets.UTF_8));
            }
            JSONArray arr = new JSONArray(sb.toString());
            for (int i = 0; i < arr.length(); i++) {
                JSONObject t = arr.optJSONObject(i);
                if (t == null) continue;
                // 上次中断的 downloading 改为「等待中」，服务启动后自动续传
                // （不能改成 paused：服务每次被 enqueue 拉起都会走 onCreate，
                //  刚入队的 downloading 会被误判为「上次中断」而立刻暂停）
                if ("downloading".equals(t.optString("status"))) {
                    t.put("status", "queued");
                }
                // 旧版本 HLS 任务没有记录字节数，升级后按缓存目录实际大小补齐
                if (t.optLong("downloadedBytes", 0L) <= 0L) {
                    long size = dirSize(new File(cacheRoot(ctx), hashKey(t.optString("key"))));
                    if (size > 0L) t.put("downloadedBytes", size);
                }
                registry.put(t);
            }
        } catch (Exception e) {
            android.util.Log.w(TAG, "loadRegistry failed", e);
        }
    }

    /** 供插件在服务未启动时读取注册表（缓存列表/本地播放地址） */
    public static void ensureLoaded(Context ctx) {
        synchronized (REG_LOCK) {
            ensureLoadedLocked(ctx);
        }
    }

    private void loadRegistry() {
        synchronized (REG_LOCK) {
            ensureLoadedLocked(this);
            saveRegistryLocked(this);
            CachePlugin.emitProgressSnapshot();
        }
    }

    private static void saveRegistryLocked(Context ctx) {
        try {
            File f = registryFile(ctx);
            File tmp = new File(ctx.getFilesDir(), REGISTRY_FILE + ".tmp");
            try (FileOutputStream fos = new FileOutputStream(tmp)) {
                fos.write(registry.toString().getBytes(StandardCharsets.UTF_8));
                fos.getFD().sync();
            }
            if (!tmp.renameTo(f)) {
                try (FileOutputStream fos = new FileOutputStream(f)) {
                    fos.write(registry.toString().getBytes(StandardCharsets.UTF_8));
                }
            }
        } catch (Exception e) {
            android.util.Log.w(TAG, "saveRegistry failed", e);
        }
    }

    /** 追加或更新任务并触发下载线程 */
    public static void enqueue(Context ctx, JSONObject task) {
        try {
            synchronized (REG_LOCK) {
                ensureLoadedLocked(ctx);
                String key = task.optString("key");
                JSONObject existing = findTask(key);
                if (existing != null) {
                    String status = existing.optString("status");
                    if ("done".equals(status) || "downloading".equals(status)) {
                        kickService(ctx);
                        return;
                    }
                    existing.put("status", hasActiveTaskLocked() ? "queued" : "downloading");
                    existing.put("error", "");
                } else {
                    // 队列语义：已有任务在跑时新任务排队等待
                    boolean busy = hasActiveTaskLocked();
                    task.put("status", busy ? "queued" : "downloading");
                    task.put("progress", 0d);
                    task.put("downloadedBytes", 0L);
                    task.put("segmentCount", 0);
                    task.put("downloadedSegments", 0);
                    task.put("error", "");
                    registry.put(task);
                }
                saveRegistryLocked(ctx);
            }
            kickService(ctx);
            CachePlugin.emitProgressSnapshot();
        } catch (Exception e) {
            android.util.Log.w(TAG, "enqueue failed", e);
        }
    }

    private static void kickService(Context ctx) {
        Intent intent = new Intent(ctx, DownloadService.class);
        intent.putExtra("kick", true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ctx.startForegroundService(intent);
        } else {
            ctx.startService(intent);
        }
    }

    public static void cancel(Context ctx, String key) {
        try {
            synchronized (REG_LOCK) {
                ensureLoadedLocked(ctx);
                JSONObject t = findTask(key);
                if (t != null) {
                    String s = t.optString("status");
                    if ("downloading".equals(s) || "queued".equals(s)) {
                        t.put("status", "paused");
                        saveRegistryLocked(ctx);
                    }
                }
            }
            CachePlugin.emitProgressSnapshot();
        } catch (Exception e) {
            android.util.Log.w(TAG, "cancel failed", e);
        }
    }

    public static void remove(Context ctx, String key) {
        synchronized (REG_LOCK) {
            ensureLoadedLocked(ctx);
            for (int i = 0; i < registry.length(); i++) {
                JSONObject t = registry.optJSONObject(i);
                if (t != null && key.equals(t.optString("key"))) {
                    registry.remove(i);
                    break;
                }
            }
            saveRegistryLocked(ctx);
        }
        deleteDir(new File(cacheRoot(ctx), hashKey(key)));
        CachePlugin.emitProgressSnapshot();
    }

    public static void clearAll(Context ctx) {
        synchronized (REG_LOCK) {
            ensureLoadedLocked(ctx);
            while (registry.length() > 0) registry.remove(0);
            saveRegistryLocked(ctx);
        }
        deleteDir(cacheRoot(ctx));
        CachePlugin.emitProgressSnapshot();
    }

    public static JSONArray snapshot() {
        synchronized (REG_LOCK) {
            JSONArray arr = new JSONArray();
            for (int i = 0; i < registry.length(); i++) {
                JSONObject t = registry.optJSONObject(i);
                if (t != null) arr.put(t);
            }
            return arr;
        }
    }

    private static void deleteDir(File dir) {
        if (dir == null || !dir.exists()) return;
        File[] files = dir.listFiles();
        if (files != null) {
            for (File f : files) {
                if (f.isDirectory()) deleteDir(f);
                else f.delete();
            }
        }
        dir.delete();
    }

    /** 目录内所有文件字节数（用于 HLS 缓存体积统计） */
    private static long dirSize(File dir) {
        if (dir == null || !dir.exists()) return 0L;
        long sum = 0L;
        File[] files = dir.listFiles();
        if (files != null) {
            for (File f : files) {
                if (f.isDirectory()) sum += dirSize(f);
                else if (f.isFile()) sum += f.length();
            }
        }
        return sum;
    }

    /* ---------------- 下载线程 ---------------- */

    private void kickQueue() {
        if (running) return;
        running = true;
        taskExecutor.execute(() -> {
            try {
                processLoop();
            } finally {
                running = false;
                // 队列空了就退出前台服务（通知随之消失）；下次 enqueue 会重新拉起
                boolean busy;
                synchronized (REG_LOCK) {
                    busy = hasActiveTaskLocked();
                }
                if (!busy) {
                    stopForeground(true);
                    stopSelf();
                }
            }
        });
    }

    private static boolean hasActiveTaskLocked() {
        for (int i = 0; i < registry.length(); i++) {
            JSONObject t = registry.optJSONObject(i);
            if (t != null) {
                String s = t.optString("status");
                if ("downloading".equals(s) || "queued".equals(s)) return true;
            }
        }
        return false;
    }

    private void processLoop() {
        while (true) {
            JSONObject task = nextTask();
            if (task == null) return;
            String kind = task.optString("kind", "hls");
            try {
                synchronized (REG_LOCK) {
                    task.put("status", "downloading");
                    saveRegistryLocked(this);
                }
                CachePlugin.emitProgressSnapshot();
                if ("mp4".equals(kind)) {
                    downloadMp4(this, task);
                } else {
                    downloadHls(this, task);
                }
            } catch (Exception e) {
                synchronized (REG_LOCK) {
                    try {
                        task.put("status", "error");
                        task.put("error", String.valueOf(e.getMessage()));
                    } catch (Exception ignore) {}
                    saveRegistryLocked(this);
                }
                CachePlugin.emitProgressSnapshot();
            }
        }
    }

    private JSONObject nextTask() {
        synchronized (REG_LOCK) {
            // 先取排队任务，再兜底 downloading（兼容旧注册表）
            for (int i = 0; i < registry.length(); i++) {
                JSONObject t = registry.optJSONObject(i);
                if (t != null && "queued".equals(t.optString("status"))) {
                    return t;
                }
            }
            for (int i = 0; i < registry.length(); i++) {
                JSONObject t = registry.optJSONObject(i);
                if (t != null && "downloading".equals(t.optString("status"))) {
                    return t;
                }
            }
        }
        return null;
    }

    /* ---------------- HLS ---------------- */

    private static void downloadHls(Context ctx, JSONObject task) throws Exception {
        String url = task.optString("url");
        String key = task.optString("key");
        File dir = new File(cacheRoot(ctx), hashKey(key));
        dir.mkdirs();

        String masterText = httpGetText(url, null);
        String variantUrl = url;
        String variantText = masterText;

        if (masterText.contains("#EXT-X-STREAM-INF")) {
            // 选最高码率变体
            String best = null;
            long bestBw = -1;
            String[] lines = masterText.split("\n");
            for (int i = 0; i < lines.length; i++) {
                String line = lines[i].trim();
                if (line.startsWith("#EXT-X-STREAM-INF")) {
                    java.util.regex.Matcher m = java.util.regex.Pattern
                            .compile("BANDWIDTH=(\\d+)").matcher(line);
                    long bw = m.find() ? Long.parseLong(m.group(1)) : 0L;
                    String next = (i + 1 < lines.length) ? lines[i + 1].trim() : "";
                    if (!next.isEmpty() && !next.startsWith("#") && bw >= bestBw) {
                        bestBw = bw;
                        best = next;
                    }
                }
            }
            if (best == null) throw new Exception("master 清单无可用码率");
            variantUrl = new URL(new URL(url), best).toString();
            variantText = httpGetText(variantUrl, null);
        }

        // 解析媒体清单：分片 / 密钥 / 初始化段
        List<String> segments = new ArrayList<>();
        List<String> keyUris = new ArrayList<>();
        List<String> mapUris = new ArrayList<>();
        String[] lines = variantText.split("\n");
        for (String rawLine : lines) {
            String line = rawLine.trim();
            if (line.isEmpty()) continue;
            if (line.startsWith("#EXT-X-KEY")) {
                if (!line.toUpperCase(Locale.US).contains("METHOD=NONE")) {
                    String uri = extractUriAttr(line);
                    if (uri != null) keyUris.add(new URL(new URL(variantUrl), uri).toString());
                }
            } else if (line.startsWith("#EXT-X-MAP")) {
                String uri = extractUriAttr(line);
                if (uri != null) mapUris.add(new URL(new URL(variantUrl), uri).toString());
            } else if (line.startsWith("#EXT-X-BYTERANGE")) {
                throw new Exception("该源使用字节范围分片，暂不支持缓存");
            } else if (!line.startsWith("#")) {
                segments.add(new URL(new URL(variantUrl), line).toString());
            }
        }
        if (segments.isEmpty() && mapUris.isEmpty()) {
            throw new Exception("清单中没有可用分片");
        }

        int done0 = 0;
        // 密钥与初始化段
        List<String> preFiles = new ArrayList<>();
        for (String ku : keyUris) {
            File f = new File(dir, "key.bin");
            if (!f.exists() || f.length() == 0) httpGetToFile(ku, f, null);
            preFiles.add(f.getName());
        }
        for (String mu : mapUris) {
            File f = new File(dir, "init.bin");
            if (!f.exists() || f.length() == 0) httpGetToFile(mu, f, null);
            preFiles.add(f.getName());
        }

        // 分片并发下载（文件存在且非空即视为完成，支持断点续传）
        AtomicInteger cursor = new AtomicInteger(0);
        AtomicInteger doneCount = new AtomicInteger(done0);
        AtomicBoolean aborted = new AtomicBoolean(false);
        int total = segments.size();
        // HLS 没有天然的字节总数：用目录已有大小 + 每个新分片文件大小累计
        long baseBytes = dirSize(dir);
        AtomicLong bytesDone = new AtomicLong(baseBytes);
        synchronized (REG_LOCK) {
            task.put("segmentCount", total);
            task.put("downloadedSegments", doneCount.get());
            task.put("downloadedBytes", baseBytes);
            saveRegistryLocked(ctx);
        }

        final String fVariantUrl = variantUrl;
        int workers = Math.min(SEGMENT_CONCURRENCY, Math.max(1, total));
        Thread[] pool = new Thread[workers];
        final Exception[] failure = new Exception[1];
        for (int w = 0; w < workers; w++) {
            pool[w] = new Thread(() -> {
                while (true) {
                    if (aborted.get()) return;
                    int idx = cursor.getAndIncrement();
                    if (idx >= total) return;
                    try {
                        File f = new File(dir, String.format(Locale.US, "seg_%05d.ts", idx));
                        if (f.exists() && f.length() > 0) {
                            doneCount.incrementAndGet();
                            continue;
                        }
                        File tmp = new File(dir, f.getName() + ".part");
                        httpGetToFile(segments.get(idx), tmp, aborted);
                        if (!tmp.renameTo(f)) {
                            throw new Exception("rename failed");
                        }
                        int now = doneCount.incrementAndGet();
                        bytesDone.addAndGet(f.length());
                        if (now % 3 == 0 || now == total) {
                            synchronized (REG_LOCK) {
                                task.put("downloadedSegments", now);
                                task.put("downloadedBytes", bytesDone.get());
                                task.put("progress", total > 0 ? Math.min(1d, (double) now / total) : 1d);
                                saveRegistryLocked(ctx);
                            }
                            CachePlugin.emitProgressSnapshot();
                        }
                    } catch (Exception e) {
                        if (aborted.get()) return;
                        // 单分片重试一次
                        try {
                            File f = new File(dir, String.format(Locale.US, "seg_%05d.ts", idx));
                            File tmp = new File(dir, f.getName() + ".part");
                            httpGetToFile(segments.get(idx), tmp, aborted);
                            if (!tmp.renameTo(f)) throw new Exception("rename failed");
                            int now = doneCount.incrementAndGet();
                            bytesDone.addAndGet(f.length());
                            synchronized (REG_LOCK) {
                                task.put("downloadedSegments", now);
                                task.put("downloadedBytes", bytesDone.get());
                            }
                        } catch (Exception e2) {
                            failure[0] = new Exception("分片下载失败: " + segments.get(idx));
                            aborted.set(true);
                        }
                    }
                }
            }, "CacheSeg-" + w);
            pool[w].setPriority(Thread.MIN_PRIORITY + 1);
            pool[w].start();
        }
        for (Thread t : pool) t.join();
        if (failure[0] != null) throw failure[0];

        // 生成回放清单 index.m3u8：分片重写为本目录相对文件名
        StringBuilder sb = new StringBuilder();
        for (String rawLine : variantText.split("\n")) {
            String line = rawLine.trim();
            if (line.isEmpty()) continue;
            if (line.startsWith("#EXT-X-KEY")) {
                String uri = extractUriAttr(line);
                if (uri != null) {
                    line = line.replaceFirst("URI=\"[^\"]*\"", "URI=\"key.bin\"");
                }
                sb.append(line).append('\n');
            } else if (line.startsWith("#EXT-X-MAP")) {
                sb.append(line.replaceFirst("URI=\"[^\"]*\"", "URI=\"init.bin\"")).append('\n');
            } else if (line.startsWith("#")) {
                sb.append(line).append('\n');
            } else {
                // 分片行：按原顺序对应 seg_00000.ts
                int idx = indexOfSegmentLine(segments, new URL(new URL(fVariantUrl), line).toString());
                sb.append(String.format(Locale.US, "seg_%05d.ts", idx < 0 ? 0 : idx)).append('\n');
            }
        }
        try (FileOutputStream fos = new FileOutputStream(new File(dir, "index.m3u8"))) {
            fos.write(sb.toString().getBytes(StandardCharsets.UTF_8));
        }

        synchronized (REG_LOCK) {
            task.put("downloadedSegments", total);
            task.put("downloadedBytes", dirSize(dir));
            task.put("progress", 1d);
            task.put("status", "done");
            saveRegistryLocked(ctx);
        }
        CachePlugin.emitProgressSnapshot();
        updateNotification();
    }

    private static int indexOfSegmentLine(List<String> segments, String absolute) {
        for (int i = 0; i < segments.size(); i++) {
            if (absolute.equals(segments.get(i))) return i;
        }
        return -1;
    }

    private static String extractUriAttr(String line) {
        java.util.regex.Matcher m = java.util.regex.Pattern
                .compile("URI=\"([^\"]+)\"", java.util.regex.Pattern.CASE_INSENSITIVE).matcher(line);
        return m.find() ? m.group(1) : null;
    }

    /* ---------------- MP4 ---------------- */

    private static void downloadMp4(Context ctx, JSONObject task) throws Exception {
        String url = task.optString("url");
        String key = task.optString("key");
        File dir = new File(cacheRoot(ctx), hashKey(key));
        dir.mkdirs();
        File f = new File(dir, "video.mp4");
        long already = f.exists() ? f.length() : 0L;
        long total = httpContentLength(url);
        if (f.exists() && total > 0 && already >= total) {
            synchronized (REG_LOCK) {
                task.put("downloadedBytes", already);
                task.put("progress", 1d);
                task.put("status", "done");
                saveRegistryLocked(ctx);
            }
            return;
        }
        AtomicBoolean aborted = new AtomicBoolean(false);
        httpGetToFile(url, f, aborted, already, (read, totalBytes) -> {
            try {
                synchronized (REG_LOCK) {
                    task.put("downloadedBytes", read);
                    task.put("progress", totalBytes > 0 ? Math.min(1d, (double) read / totalBytes) : 0d);
                }
            } catch (Exception ignore) {}
            updateNotification();
        });
        synchronized (REG_LOCK) {
            task.put("downloadedBytes", f.length());
            task.put("progress", 1d);
            task.put("status", "done");
            saveRegistryLocked(ctx);
        }
        CachePlugin.emitProgressSnapshot();
    }

    private interface ProgressCb {
        void onProgress(long read, long total);
    }

    /* ---------------- HTTP 工具 ---------------- */

    private static String userAgent() {
        return "Mozilla/5.0 (Linux; Android) AppleWebKit/537.36 NexusPlayer";
    }

    private static HttpURLConnection open(String url, String rangeHeader) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(20000);
        conn.setInstanceFollowRedirects(true);
        conn.setRequestProperty("User-Agent", userAgent());
        if (rangeHeader != null) conn.setRequestProperty("Range", rangeHeader);
        return conn;
    }

    private static String httpGetText(String url, AtomicBoolean aborted) throws Exception {
        HttpURLConnection conn = open(url, null);
        try {
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) throw new Exception("HTTP " + code);
            InputStream in = conn.getInputStream();
            StringBuilder sb = new StringBuilder();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) {
                if (aborted != null && aborted.get()) { in.close(); throw new Exception("已暂停"); }
                sb.append(new String(buf, 0, n, StandardCharsets.UTF_8));
            }
            in.close();
            return sb.toString();
        } finally {
            conn.disconnect();
        }
    }

    private static long httpContentLength(String url) {
        try {
            HttpURLConnection conn = open(url, null);
            conn.setRequestMethod("HEAD");
            long len = conn.getContentLengthLong();
            conn.disconnect();
            return len;
        } catch (Exception e) {
            return -1;
        }
    }

    private static void httpGetToFile(String url, File target, AtomicBoolean aborted) throws Exception {
        httpGetToFile(url, target, aborted, 0L, null);
    }

    private static void httpGetToFile(String url, File target, AtomicBoolean aborted,
                                      long resumeFrom, ProgressCb cb) throws Exception {
        String range = resumeFrom > 0 ? ("bytes=" + resumeFrom + "-") : null;
        HttpURLConnection conn = open(url, range);
        try {
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) throw new Exception("HTTP " + code);
            boolean appending = resumeFrom > 0 && code == 206;
            long total = conn.getContentLengthLong();
            if (appending) total += resumeFrom;
            InputStream in = conn.getInputStream();
            FileOutputStream fos = new FileOutputStream(target, appending);
            byte[] buf = new byte[32 * 1024];
            long read = appending ? resumeFrom : 0L;
            long lastNotify = 0L;
            int n;
            while ((n = in.read(buf)) > 0) {
                if (aborted != null && aborted.get()) {
                    fos.close();
                    in.close();
                    throw new Exception("已暂停");
                }
                fos.write(buf, 0, n);
                read += n;
                long now = System.currentTimeMillis();
                if (cb != null && now - lastNotify > 900) {
                    lastNotify = now;
                    cb.onProgress(read, total);
                }
            }
            fos.close();
            in.close();
            if (cb != null) cb.onProgress(read, total);
        } finally {
            conn.disconnect();
        }
    }

    /* ---------------- 通知 ---------------- */

    private static void updateNotification() {
        // 进度刷新由前台服务实例处理；无实例时忽略
        DownloadService svc = instance;
        if (svc != null) svc.refreshNotification();
    }

    private static DownloadService instance;

    private void refreshNotification() {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            long bytes = 0;
            int active = 0;
            synchronized (REG_LOCK) {
                for (int i = 0; i < registry.length(); i++) {
                    JSONObject t = registry.optJSONObject(i);
                    if (t == null) continue;
                    bytes += t.optLong("downloadedBytes", 0L);
                    if ("downloading".equals(t.optString("status"))) active++;
                }
            }
            Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Notification.Builder(this, CHANNEL_ID)
                    : new Notification.Builder(this);
            builder.setSmallIcon(android.R.drawable.stat_sys_download)
                    .setContentTitle("Nexus Player 正在缓存视频")
                    .setContentText(active > 0
                            ? (active + " 个任务进行中 · 已下载 " + formatMb(bytes))
                            : "缓存任务已完成")
                    .setOngoing(true)
                    .setOnlyAlertOnce(true)
                    .setProgress(0, 0, true);
            nm.notify(NOTIFICATION_ID, builder.build());
        } catch (Exception e) {
            // 通知失败不影响下载
        }
    }

    private static String formatMb(long bytes) {
        double mb = bytes / 1048576.0;
        if (mb >= 1024) return String.format(Locale.US, "%.2f GB", mb / 1024);
        return String.format(Locale.US, "%.1f MB", mb);
    }
}
