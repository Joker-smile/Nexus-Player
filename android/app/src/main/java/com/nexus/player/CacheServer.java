package com.nexus.player;

import android.content.Context;

import java.io.File;
import java.io.FileInputStream;
import java.io.OutputStream;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * 缓存回放轻量 HTTP 服务（应用进程内）：
 * - 播放器通过 http://127.0.0.1:<port>/cache/<hash>/index.m3u8 播放已缓存剧集；
 * - /cache/<hash>/seg_00001.ts 等相对请求映射到应用私有目录文件；
 * - 支持 MP4 Range 请求（拖动进度条必需）。
 * 线程随应用进程存活，与前台下载服务（可独立退出）解耦。
 */
public final class CacheServer {

    private static final AtomicInteger PORT = new AtomicInteger(-1);
    private static final AtomicBoolean started = new AtomicBoolean(false);
    private static final Object START_LOCK = new Object();

    private CacheServer() {}

    public static int port() {
        return PORT.get();
    }

    public static void ensureStarted(Context context) {
        if (started.get()) return;
        synchronized (START_LOCK) {
            if (started.get()) return;
            Thread t = new Thread(() -> runServer(context.getApplicationContext()), "CacheServer");
            t.setPriority(Thread.MIN_PRIORITY + 1);
            t.setDaemon(true);
            t.start();
            started.set(true);
        }
    }

    private static File cacheRoot(Context ctx) {
        return new File(ctx.getFilesDir(), DownloadService.CACHE_DIR_NAME);
    }

    private static void runServer(Context ctx) {
        int[] ports = {26535, 26536, 26537, 26538, 26539};
        ServerSocket server = null;
        for (int p : ports) {
            try {
                server = new ServerSocket(p, 32, java.net.InetAddress.getByName("127.0.0.1"));
                PORT.set(p);
                break;
            } catch (Exception e) {
                // 端口被占用，尝试下一个
            }
        }
        if (server == null) return;
        while (true) {
            try {
                Socket socket = server.accept();
                socket.setSoTimeout(10000);
                Thread worker = new Thread(() -> handle(ctx, socket), "CacheSrv-req");
                worker.setPriority(Thread.MIN_PRIORITY + 1);
                worker.start();
            } catch (Exception e) {
                break;
            }
        }
    }

    private static void handle(Context ctx, Socket socket) {
        try {
            java.io.BufferedReader reader = new java.io.BufferedReader(
                    new java.io.InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8));
            String requestLine = reader.readLine();
            if (requestLine == null) return;
            String rangeHeader = null;
            String line;
            int guard = 0;
            while ((line = reader.readLine()) != null && !line.isEmpty() && guard++ < 100) {
                if (line.toLowerCase(java.util.Locale.US).startsWith("range:")) {
                    rangeHeader = line.substring(line.indexOf(':') + 1).trim();
                }
            }
            String path = requestLine.split(" ")[1];
            if (!path.startsWith("/cache/")) {
                respond(socket, 404, "text/plain", "not found".getBytes(StandardCharsets.UTF_8), null);
                return;
            }
            // /cache/<hash>/<file>
            String rest = path.substring("/cache/".length());
            int slash = rest.indexOf('/');
            if (slash <= 0) {
                respond(socket, 404, "text/plain", "not found".getBytes(StandardCharsets.UTF_8), null);
                return;
            }
            String hash = rest.substring(0, slash);
            String fileName = rest.substring(slash + 1);
            if (fileName.contains("..") || fileName.contains("/")) {
                respond(socket, 400, "text/plain", "bad request".getBytes(StandardCharsets.UTF_8), null);
                return;
            }
            File file = new File(new File(cacheRoot(ctx), hash), fileName);
            if (!file.exists() || !file.isFile()) {
                respond(socket, 404, "text/plain", "not found".getBytes(StandardCharsets.UTF_8), null);
                return;
            }
            String contentType = contentTypeFor(fileName);
            long fileLen = file.length();

            long start = 0, end = fileLen - 1;
            boolean isRange = false;
            if (rangeHeader != null && rangeHeader.startsWith("bytes=")) {
                String[] parts = rangeHeader.substring(6).split("-");
                try {
                    start = Long.parseLong(parts[0].trim());
                    if (parts.length > 1 && !parts[1].trim().isEmpty()) {
                        end = Long.parseLong(parts[1].trim());
                    }
                    if (start <= end && start >= 0 && end < fileLen) isRange = true;
                } catch (Exception ignore) {
                    // Range 解析失败按整文件返回
                }
            }

            long length = isRange ? (end - start + 1) : fileLen;
            byte[] header = buildHeader(isRange ? 206 : 200, contentType, length, isRange);
            OutputStream out = socket.getOutputStream();
            out.write(header);

            try (FileInputStream fis = new FileInputStream(file)) {
                if (isRange) fis.skip(start);
                byte[] buf = new byte[32 * 1024];
                long remaining = length;
                int n;
                while (remaining > 0 && (n = fis.read(buf, 0, (int) Math.min(buf.length, remaining))) > 0) {
                    out.write(buf, 0, n);
                    remaining -= n;
                }
            }
            out.flush();
            socket.close();
        } catch (Exception e) {
            try {
                socket.close();
            } catch (Exception ignore) {}
        }
    }

    private static byte[] buildHeader(int code, String contentType, long length, boolean range) {
        StringBuilder sb = new StringBuilder();
        sb.append("HTTP/1.1 ").append(code).append(range ? " Partial Content" : " OK").append("\r\n");
        sb.append("Content-Type: ").append(contentType).append("\r\n");
        sb.append("Content-Length: ").append(length).append("\r\n");
        sb.append("Accept-Ranges: bytes\r\n");
        sb.append("Access-Control-Allow-Origin: *\r\n");
        sb.append("Cache-Control: no-store\r\n");
        sb.append("Connection: close\r\n\r\n");
        return sb.toString().getBytes(StandardCharsets.UTF_8);
    }

    private static void respond(Socket socket, int code, String contentType, byte[] body, String extra) {
        try {
            OutputStream out = socket.getOutputStream();
            StringBuilder sb = new StringBuilder();
            sb.append("HTTP/1.1 ").append(code).append(" X\r\n");
            sb.append("Content-Type: ").append(contentType).append("\r\n");
            sb.append("Content-Length: ").append(body.length).append("\r\n");
            sb.append("Connection: close\r\n\r\n");
            out.write(sb.toString().getBytes(StandardCharsets.UTF_8));
            out.write(body);
            out.flush();
            socket.close();
        } catch (Exception ignore) {}
    }

    private static String contentTypeFor(String name) {
        String lower = name.toLowerCase(java.util.Locale.US);
        if (lower.endsWith(".m3u8")) return "application/vnd.apple.mpegurl";
        if (lower.endsWith(".mp4")) return "video/mp4";
        if (lower.endsWith(".ts")) return "video/mp2t";
        if (lower.endsWith(".bin")) return "application/octet-stream";
        return "application/octet-stream";
    }
}
