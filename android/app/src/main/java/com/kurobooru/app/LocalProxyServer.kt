package com.kurobooru.app

import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.LruCache
import android.webkit.CookieManager
import fi.iki.elonen.NanoHTTPD
import okhttp3.Call
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response as OkResponse
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FilterInputStream
import java.io.IOException
import java.io.InputStream
import java.io.SequenceInputStream
import java.net.Socket
import java.net.URI
import java.security.MessageDigest
import java.util.Collections
import java.util.concurrent.Callable
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.ExecutorService
import java.util.concurrent.Future
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.SynchronousQueue
import java.util.concurrent.ThreadFactory
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

class LocalProxyServer(
    private val context: Context,
    port: Int,
    private val androidAccentHex: String?,
    private val webViewUserAgent: String? = null,
) : NanoHTTPD("127.0.0.1", port) {

    private val imageDiskCache = okhttp3.Cache(
        java.io.File(context.cacheDir, "okhttp_cache"),
        96L * 1024L * 1024L
    )

    private val okHttp = OkHttpClient.Builder()
        .cache(imageDiskCache)
        .dispatcher(Dispatcher().apply {
            maxRequests = 96
            maxRequestsPerHost = 24
        })
        .connectionPool(ConnectionPool(32, 5, TimeUnit.MINUTES))
        .retryOnConnectionFailure(true)
        .followRedirects(false)
        .followSslRedirects(false)
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    // Share okHttp's ConnectionPool and HTTP/2 TLS sessions for API relays without touching imageDiskCache
    private val apiOkHttp = okHttp.newBuilder()
        .cache(null)
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .writeTimeout(10, TimeUnit.SECONDS)
        .build()

    // Share okHttp's ConnectionPool and HTTP/2 TLS sessions for instant video handshakes
    private val videoOkHttp = okHttp.newBuilder()
        .cache(null)
        .dispatcher(Dispatcher().apply {
            maxRequests = 48
            maxRequestsPerHost = 16
        })
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .build()

    // Short-lived client for background video pre-warming so dead upstreams never stall slots
    private val warmOkHttp = videoOkHttp.newBuilder()
        .connectTimeout(6, TimeUnit.SECONDS)
        .readTimeout(8, TimeUnit.SECONDS)
        .callTimeout(9, TimeUnit.SECONDS)
        .build()

    // Bounded probe & background-warm executor so bursts cannot spawn unbounded OS threads
    private val probeThreadCounter = AtomicInteger(1)
    private val probeExecutor: ExecutorService = ThreadPoolExecutor(
        4,
        24,
        30L,
        TimeUnit.SECONDS,
        LinkedBlockingQueue(256),
        ThreadFactory { r ->
            Thread(r, "KuroProxy-Probe-${probeThreadCounter.getAndIncrement()}").apply {
                isDaemon = true
            }
        }
    ).apply { allowCoreThreadTimeOut(true) }

    // Pooled AsyncRunner shared across main + worker NanoHTTPD instances (replaces raw Thread-per-socket)
    private val httpThreadCounter = AtomicInteger(1)
    private val httpExecutor: ExecutorService = ThreadPoolExecutor(
        8,
        128,
        15L,
        TimeUnit.SECONDS,
        SynchronousQueue(),
        ThreadFactory { r ->
            Thread(r, "KuroProxy-Http-${httpThreadCounter.getAndIncrement()}").apply {
                isDaemon = true
            }
        }
    ).apply { allowCoreThreadTimeOut(true) }

    private inner class PooledAsyncRunner : AsyncRunner {
        private val running = Collections.synchronizedSet(HashSet<ClientHandler>())

        override fun closeAll() {
            val snapshot = synchronized(running) { running.toList() }
            for (handler in snapshot) {
                try {
                    handler.close()
                } catch (_: Exception) {
                }
            }
        }

        override fun closed(clientHandler: ClientHandler) {
            running.remove(clientHandler)
        }

        override fun exec(code: ClientHandler) {
            running.add(code)
            try {
                httpExecutor.execute {
                    try {
                        code.run()
                    } finally {
                        running.remove(code)
                    }
                }
            } catch (_: Throwable) {
                running.remove(code)
                try {
                    code.close()
                } catch (_: Exception) {
                }
            }
        }
    }

    init {
        setAsyncRunner(PooledAsyncRunner())
    }

    private val workerServers = CopyOnWriteArrayList<NanoHTTPD>()
    @Volatile private var apiWorkerPorts: List<Int> = emptyList()
    @Volatile private var imageWorkerPorts: List<Int> = emptyList()
    @Volatile private var videoWorkerPorts: List<Int> = emptyList()
    @Volatile private var warmWorkerPorts: List<Int> = emptyList()

    private inner class LaneWorkerServer : NanoHTTPD("127.0.0.1", 0) {
        init {
            setAsyncRunner(PooledAsyncRunner())
        }

        override fun createClientHandler(finalSocket: Socket, inputStream: InputStream): ClientHandler {
            try {
                finalSocket.tcpNoDelay = true
                finalSocket.sendBufferSize = 256 * 1024
            } catch (_: Exception) {
            }
            return super.createClientHandler(finalSocket, inputStream)
        }

        override fun serve(session: IHTTPSession): Response = this@LocalProxyServer.serve(session)
    }

    fun startWorkers() {
        if (workerServers.isNotEmpty()) return
        fun spawn(count: Int): List<Int> {
            val ports = mutableListOf<Int>()
            repeat(count) {
                try {
                    val w = LaneWorkerServer()
                    w.start(SOCKET_IDLE_TIMEOUT_MS, false)
                    workerServers.add(w)
                    if (w.listeningPort > 0) ports.add(w.listeningPort)
                } catch (_: Exception) {
                }
            }
            return ports
        }
        apiWorkerPorts = spawn(3)
        imageWorkerPorts = spawn(4)
        videoWorkerPorts = spawn(4)
        warmWorkerPorts = spawn(2)
    }

    fun ownsPort(port: Int): Boolean =
        port == listeningPort ||
            port in apiWorkerPorts ||
            port in imageWorkerPorts ||
            port in videoWorkerPorts ||
            port in warmWorkerPorts

    override fun createClientHandler(finalSocket: Socket, inputStream: InputStream): ClientHandler {
        try {
            finalSocket.tcpNoDelay = true
            finalSocket.sendBufferSize = 256 * 1024
        } catch (_: Exception) {
        }
        return super.createClientHandler(finalSocket, inputStream)
    }

    private data class CachedUrl(val url: String, val expiresAt: Long)
    private val resolvedCache = ConcurrentHashMap<String, CachedUrl>()
    private val redirectCache = ConcurrentHashMap<String, CachedUrl>()

    private data class CachedQualities(
        val variants: List<UrlSafety.VideoQualityVariant>,
        val expiresAt: Long,
    )
    private val videoQualitiesCache = ConcurrentHashMap<String, CachedQualities>()

    private data class CachedVideoHead(
        val bytes: ByteArray,
        val contentType: String,
        val totalSize: Long?,
        val expiresAt: Long,
    )

    // 24 MB memory-bounded LRU cache for 384 KB pre-warmed video head chunks
    private val videoHeadCache = object : LruCache<String, CachedVideoHead>(24 * 1024 * 1024) {
        override fun sizeOf(key: String, value: CachedVideoHead): Int = value.bytes.size
    }
    private val headChunkBytes = 384 * 1024

    private data class CachedVideoTail(
        val tailStart: Long,
        val bytes: ByteArray,
        val contentType: String,
        val totalSize: Long,
        val expiresAt: Long,
    )
    // 12 MB memory-bounded LRU cache for 256 KB moov-at-tail chunks
    private val videoTailCache = object : LruCache<String, CachedVideoTail>(12 * 1024 * 1024) {
        override fun sizeOf(key: String, value: CachedVideoTail): Int = value.bytes.size
    }
    private val tailChunkBytes = 256 * 1024

    private val inFlightImageResolve = ConcurrentHashMap<String, CompletableFuture<String?>>()
    private val inFlightQualities = ConcurrentHashMap<String, CompletableFuture<List<UrlSafety.VideoQualityVariant>?>>()
    private val inFlightVideoResolve = ConcurrentHashMap<String, CompletableFuture<String?>>()
    private val inFlightVideoWarm = ConcurrentHashMap<String, CompletableFuture<Boolean>>()
    private val inFlightVideoTail = ConcurrentHashMap.newKeySet<String>()

    fun clearCaches() {
        videoHeadCache.evictAll()
        videoTailCache.evictAll()
        imageCache.evictAll()
        resolvedCache.clear()
        redirectCache.clear()
        videoQualitiesCache.clear()
        try {
            imageDiskCache.evictAll()
        } catch (_: Exception) {
        }
    }

    private data class CachedImage(
        val bytes: ByteArray,
        val contentType: String,
        val etag: String,
        val expiresAt: Long,
    )

    // 48 MB memory-bounded LRU cache for proxied images
    private val imageCache = object : LruCache<String, CachedImage>(48 * 1024 * 1024) {
        override fun sizeOf(key: String, value: CachedImage): Int = value.bytes.size
    }

    private val rangeRe = Regex("""^bytes=(\d+)-(\d*)$""")
    private val contentRangeTotalRe = Regex("""bytes\s+\d+-\d+/(\d+)""", RegexOption.IGNORE_CASE)
    private val r34vPageRe = Regex("""^https://rule34video\.com/video/\d+/""", RegexOption.IGNORE_CASE)

    private fun addCorsHeaders(resp: Response): Response {
        resp.addHeader("Access-Control-Allow-Origin", "*")
        resp.addHeader("Access-Control-Allow-Methods", "GET, POST, HEAD, OPTIONS")
        resp.addHeader("Access-Control-Allow-Headers", "Range, Content-Type, X-Board-Auth, If-None-Match")
        resp.addHeader(
            "Access-Control-Expose-Headers",
            "Content-Length, Content-Range, Accept-Ranges, ETag, X-Relay-Status, X-Relay-Headers"
        )
        return resp
    }

    override fun serve(session: IHTTPSession): Response {
        if (session.method == Method.OPTIONS) {
            val resp = newFixedLengthResponse(Response.Status.NO_CONTENT, "text/plain", "")
            resp.addHeader("Access-Control-Max-Age", "86400")
            return addCorsHeaders(resp)
        }
        val uri = session.uri ?: "/"
        val resp = try {
            when {
                uri == "/__relay" -> handleRelay(session)
                uri == "/api/image" -> handleImage(session)
                uri == "/api/local-media" -> handleLocalMedia(session)
                uri == "/api/video-warm" -> handleVideoWarm(session)
                uri == "/api/video-qualities" -> handleVideoQualities(session)
                uri == "/api/video" -> handleVideo(session)
                else -> handleStaticAsset(uri)
            }
        } catch (t: Throwable) {
            jsonError(502, t.message ?: "Proxy error")
        }
        return addCorsHeaders(resp)
    }

    override fun stop() {
        for (w in workerServers) {
            try {
                w.stop()
            } catch (_: Exception) {
            }
        }
        workerServers.clear()
        super.stop()
        probeExecutor.shutdownNow()
        httpExecutor.shutdownNow()
        okHttp.dispatcher.executorService.shutdown()
        apiOkHttp.dispatcher.executorService.shutdown()
        videoOkHttp.dispatcher.executorService.shutdown()
        warmOkHttp.dispatcher.executorService.shutdown()
    }

    // ── /__relay: Secure HTTPS relay for in-WebView boardClients.ts ──

    private fun handleRelay(session: IHTTPSession): Response {
        if (session.method != Method.POST) {
            return newFixedLengthResponse(Response.Status.METHOD_NOT_ALLOWED, "text/plain", "Method Not Allowed")
        }

        val contentLength = session.headers["content-length"]?.toIntOrNull() ?: 0
        if (contentLength <= 0 || contentLength > 64 * 1024) {
            return jsonError(400, "Invalid relay payload size")
        }

        val bodyBytes = ByteArray(contentLength)
        var readTotal = 0
        val input = session.inputStream
        while (readTotal < contentLength) {
            val n = input.read(bodyBytes, readTotal, contentLength - readTotal)
            if (n <= 0) break
            readTotal += n
        }

        val payload = try {
            JSONObject(String(bodyBytes, 0, readTotal, Charsets.UTF_8))
        } catch (_: Exception) {
            return jsonError(400, "Invalid JSON payload")
        }

        var currentUrl = payload.optString("url", "").trim()
        val method = payload.optString("method", "GET").uppercase()
        val redirectMode = payload.optString("redirect", "follow").lowercase()
        val headersObj = payload.optJSONObject("headers")

        if (method != "GET" && method != "HEAD") {
            return jsonError(400, "Unsupported relay method")
        }
        if (!UrlSafety.isAllowedMediaUrl(currentUrl)) {
            return jsonError(400, "Disallowed relay URL")
        }

        val maxHops = if (redirectMode == "manual") 1 else 5
        var lastResp: OkResponse? = null

        try {
            for (hop in 0 until maxHops) {
                if (!UrlSafety.isAllowedMediaUrl(currentUrl)) {
                    return jsonError(400, "Disallowed redirect URL")
                }

                val reqBuilder = Request.Builder().url(currentUrl)
                if (method == "HEAD") reqBuilder.head() else reqBuilder.get()

                val isAtf = isAllTheFallenUrl(currentUrl)
                var explicitCookie: String? = null
                if (headersObj != null) {
                    val keys = headersObj.keys()
                    while (keys.hasNext()) {
                        val k = keys.next()
                        val v = headersObj.optString(k, "")
                        if (v.isEmpty() || k.equals("host", ignoreCase = true)) continue
                        if (k.equals("cookie", ignoreCase = true)) {
                            explicitCookie = v
                            continue
                        }
                        if (isAtf && k.equals("user-agent", ignoreCase = true) && !webViewUserAgent.isNullOrBlank()) {
                            reqBuilder.header("User-Agent", webViewUserAgent)
                            continue
                        }
                        reqBuilder.header(k, v)
                    }
                }
                if (isAtf && !webViewUserAgent.isNullOrBlank()) {
                    reqBuilder.header("User-Agent", webViewUserAgent)
                }
                val mergedCookie = if (isAtf) {
                    mergeCookies(explicitCookie, browserCookieFor(currentUrl))
                } else {
                    explicitCookie
                }
                if (!mergedCookie.isNullOrBlank()) {
                    reqBuilder.header("Cookie", mergedCookie)
                }

                lastResp?.close()
                val okResp = apiOkHttp.newCall(reqBuilder.build()).execute()
                lastResp = okResp

                if (redirectMode != "manual" && okResp.code in 300..399) {
                    val location = okResp.header("Location")
                    if (!location.isNullOrBlank()) {
                        currentUrl = resolveRelativeUrl(currentUrl, location) ?: break
                        continue
                    }
                }

                val upstreamBytes = if (method == "HEAD" || okResp.code in 300..399 || okResp.code == 204 || okResp.code == 304) {
                    ByteArray(0)
                } else {
                    okResp.body?.bytes() ?: ByteArray(0)
                }

                val outHeaders = JSONObject()
                val ct = okResp.header("Content-Type") ?: "application/octet-stream"
                outHeaders.put("content-type", ct)
                okResp.header("Location")?.let { outHeaders.put("location", it) }
                okResp.header("Content-Length")?.let { outHeaders.put("content-length", it) }
                okResp.header("ETag")?.let { outHeaders.put("etag", it) }

                val resp = newFixedLengthResponse(
                    Response.Status.OK,
                    ct,
                    ByteArrayInputStream(upstreamBytes),
                    upstreamBytes.size.toLong()
                )
                resp.addHeader("X-Relay-Status", okResp.code.toString())
                resp.addHeader("X-Relay-Headers", outHeaders.toString())
                resp.addHeader("Cache-Control", "no-store")
                okResp.close()
                lastResp = null
                return resp
            }

            return jsonError(502, "Too many redirects")
        } finally {
            lastResp?.close()
        }
    }

    // Strictly memory-only lookup on AwContentsIoThread: never block on network, probing, or disk I/O
    fun interceptMemoryCachedImage(uri: android.net.Uri): android.webkit.WebResourceResponse? {
        val rawUrl = uri.getQueryParameter("url")?.trim() ?: return null
        val source = uri.getQueryParameter("source")?.trim()?.lowercase() ?: return null
        val rawMode = uri.getQueryParameter("mode")?.trim()?.lowercase()?.ifEmpty { "preview" } ?: "preview"

        if (source !in UrlSafety.VALID_BOARD_SOURCES) return null
        val mode = if (rawMode in setOf("preview", "full", "thumb")) rawMode else "preview"
        if (!UrlSafety.isAllowedMediaUrl(rawUrl, source)) return null

        val cacheKey = "$source:$mode:$rawUrl"
        val cached = imageCache.get(cacheKey)
        if (cached != null && cached.expiresAt > System.currentTimeMillis()) {
            return android.webkit.WebResourceResponse(
                cached.contentType,
                null,
                200,
                "OK",
                mapOf(
                    "Cache-Control" to "public, max-age=86400, immutable",
                    "Access-Control-Allow-Origin" to "*"
                ),
                ByteArrayInputStream(cached.bytes)
            )
        }
        return null
    }

    // ── /api/image: Cached native image proxy with high-res candidate probing ──

    private fun handleImage(session: IHTTPSession): Response {
        val rawUrl = param(session, "url")
        val source = param(session, "source").lowercase()
        val rawMode = param(session, "mode").lowercase().ifEmpty { "preview" }
        val fallback = param(session, "fallback").ifEmpty { null }

        if (source !in UrlSafety.VALID_BOARD_SOURCES) {
            return jsonError(400, "Invalid source")
        }
        val mode = if (rawMode in setOf("preview", "full", "thumb")) rawMode else "preview"
        if (!UrlSafety.isAllowedMediaUrl(rawUrl, source)) {
            return jsonError(400, "Disallowed image URL")
        }
        if (fallback != null && !UrlSafety.isAllowedMediaUrl(fallback, source)) {
            return jsonError(400, "Disallowed fallback URL")
        }

        val cacheKey = "$source:$mode:$rawUrl"
        val now = System.currentTimeMillis()
        val cached = imageCache.get(cacheKey)
        if (cached != null && cached.expiresAt > now) {
            if (session.headers["if-none-match"] == cached.etag) {
                val r = newFixedLengthResponse(Response.Status.NOT_MODIFIED, cached.contentType, "")
                r.addHeader("ETag", cached.etag)
                r.addHeader("Cache-Control", "public, max-age=86400, immutable")
                return r
            }
            return buildImageResponse(cached)
        }

        val candidates = mutableListOf<String>()
        val resolvedCached = getResolvedCache(cacheKey)
        if (resolvedCached != null) {
            candidates.add(resolvedCached)
        } else if ((source == "rule34" || source == "gelbooru") && rawUrl.contains("/thumbnails/") && mode != "thumb") {
            val winner = resolveHighResCandidateDedup(cacheKey, rawUrl, source, mode)
            if (winner != null) candidates.add(winner)
            candidates.add(rawUrl)
        } else {
            candidates.add(rawUrl)
        }

        if (fallback != null && fallback !in candidates) {
            candidates.add(fallback)
        }

        for (candidate in candidates) {
            val streamedOrCached = openImageResponse(session, candidate, source, mode, cacheKey)
            if (streamedOrCached != null) {
                setResolvedCache(cacheKey, candidate)
                return streamedOrCached
            }
        }

        return newFixedLengthResponse(Response.Status.NOT_FOUND, "text/plain", "")
    }

    private fun resolveHighResCandidateDedup(
        cacheKey: String,
        rawUrl: String,
        source: String,
        mode: String,
    ): String? {
        val existing = inFlightImageResolve[cacheKey]
        if (existing != null) {
            return try {
                existing.get(6, TimeUnit.SECONDS)
            } catch (_: Exception) {
                null
            }
        }
        val created = CompletableFuture<String?>()
        val raced = inFlightImageResolve.putIfAbsent(cacheKey, created)
        if (raced != null) {
            return try {
                raced.get(6, TimeUnit.SECONDS)
            } catch (_: Exception) {
                null
            }
        }
        return try {
            val derived = UrlSafety.deriveBooruHighResCandidates(rawUrl, mode)
            val highResCandidates = if (derived.size > 1) derived.dropLast(1) else emptyList()
            val winner = probeFirstValid(highResCandidates) { c, ref -> probeImageCandidate(c, source, ref) }
            created.complete(winner)
            winner
        } catch (t: Throwable) {
            created.complete(null)
            null
        } finally {
            inFlightImageResolve.remove(cacheKey, created)
        }
    }

    private fun openImageResponse(
        session: IHTTPSession,
        startUrl: String,
        source: String,
        mode: String,
        cacheKey: String,
    ): Response? {
        var currentUrl = startUrl
        for (hop in 0 until 3) {
            if (!UrlSafety.isAllowedMediaUrl(currentUrl, source)) return null
            val reqBuilder = Request.Builder()
                .url(currentUrl)
                .get()
                .header("User-Agent", effectiveUserAgent(source))
                .header("Referer", UrlSafety.refererFor(source))
                .header("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8")
            if (source == "allthefallen") {
                browserCookieFor(currentUrl)?.let { reqBuilder.header("Cookie", it) }
            }
            val call = okHttp.newCall(reqBuilder.build())
            val okResp = try {
                call.execute()
            } catch (_: Exception) {
                return null
            }

            if (okResp.code in 300..399) {
                val loc = okResp.header("Location")
                okResp.close()
                if (loc.isNullOrBlank()) return null
                currentUrl = resolveRelativeUrl(currentUrl, loc) ?: return null
                continue
            }

            val ct = (okResp.header("Content-Type") ?: "").lowercase()
            if (!okResp.isSuccessful || !ct.startsWith("image/")) {
                okResp.close()
                return null
            }
            val cl = okResp.header("Content-Length")?.toLongOrNull() ?: -1L
            if (cl > 25L * 1024 * 1024) {
                okResp.close()
                return null
            }
            val body = okResp.body
            if (body == null) {
                okResp.close()
                return null
            }
            val mime = okResp.header("Content-Type") ?: "image/jpeg"

            // Stream all images immediately to WebView for 0ms progressive paint while caching <= 1.5 MB on EOF
            val stream = TeeCachingInputStream(
                delegate = body.byteStream(),
                call = call,
                response = okResp,
                maxCacheBytes = 1536 * 1024,
                onComplete = { bytes ->
                    val etag = "\"${sha1Short("$currentUrl:${bytes.size}")}\""
                    val img = CachedImage(
                        bytes = bytes,
                        contentType = mime,
                        etag = etag,
                        expiresAt = System.currentTimeMillis() + 15 * 60 * 1000L
                    )
                    imageCache.put(cacheKey, img)
                }
            )
            val resp = if (cl >= 0L) {
                newFixedLengthResponse(Response.Status.OK, mime, stream, cl)
            } else {
                newChunkedResponse(Response.Status.OK, mime, stream)
            }
            resp.addHeader("Cache-Control", "public, max-age=86400, immutable")
            return resp
        }
        return null
    }

    private fun buildImageResponse(img: CachedImage): Response {
        val resp = newFixedLengthResponse(
            Response.Status.OK,
            img.contentType,
            ByteArrayInputStream(img.bytes),
            img.bytes.size.toLong()
        )
        resp.addHeader("ETag", img.etag)
        resp.addHeader("Cache-Control", "public, max-age=86400, immutable")
        return resp
    }

    private fun probeImageCandidate(url: String, source: String, callRef: AtomicReference<Call?>? = null): Boolean {
        if (!UrlSafety.isAllowedMediaUrl(url, source)) return false
        return try {
            val reqBuilder = Request.Builder()
                .url(url)
                .head()
                .header("User-Agent", effectiveUserAgent(source))
                .header("Referer", UrlSafety.refererFor(source))
                .header("Accept", "image/*")
            if (source == "allthefallen") {
                browserCookieFor(url)?.let { reqBuilder.header("Cookie", it) }
            }
            val call = apiOkHttp.newCall(reqBuilder.build())
            callRef?.set(call)
            call.execute().use { res ->
                val ct = (res.header("Content-Type") ?: "").lowercase()
                val len = res.header("Content-Length")?.toLongOrNull() ?: 0L
                res.isSuccessful && ct.startsWith("image/") && len <= 20L * 1024 * 1024
            }
        } catch (_: Exception) {
            false
        } finally {
            callRef?.set(null)
        }
    }

    // ── /api/video-warm & /api/video: Range-capable streaming proxy with head-chunk cache ──

    private data class ByteRange(val start: Long, val end: Long?)

    private fun parseByteRange(rangeHeader: String?): ByteRange? {
        if (rangeHeader.isNullOrBlank()) return ByteRange(0L, null)
        val match = rangeRe.matchEntire(rangeHeader.trim()) ?: return null
        val start = match.groupValues[1].toLongOrNull() ?: return null
        val endStr = match.groupValues[2]
        val end = if (endStr.isNotEmpty()) endStr.toLongOrNull() ?: return null else null
        if (start < 0L || (end != null && end < start)) return null
        return ByteRange(start, end)
    }

    private fun extractTotalFromContentRange(
        contentRange: String?,
        status: Int,
        contentLength: Long?,
    ): Long? {
        if (!contentRange.isNullOrBlank()) {
            val m = contentRangeTotalRe.find(contentRange)
            val total = m?.groupValues?.get(1)?.toLongOrNull()
            if (total != null && total > 0L) return total
        }
        if (status == 200 && contentLength != null && contentLength > 0L) {
            return contentLength
        }
        return null
    }

    private fun getRedirectCache(source: String, url: String): String? {
        val key = "$source:$url"
        val hit = redirectCache[key] ?: return null
        if (hit.expiresAt <= System.currentTimeMillis()) {
            redirectCache.remove(key)
            return null
        }
        return hit.url
    }

    private fun setRedirectCache(source: String, url: String, finalUrl: String) {
        if (redirectCache.size > 800) redirectCache.clear()
        redirectCache["$source:$url"] = CachedUrl(finalUrl, System.currentTimeMillis() + 5 * 60 * 1000L)
    }

    private fun deleteRedirectCache(source: String, url: String) {
        redirectCache.remove("$source:$url")
    }

    private fun getVideoHeadCache(source: String, url: String): CachedVideoHead? {
        val key = "$source:$url"
        val hit = videoHeadCache.get(key) ?: return null
        if (hit.expiresAt <= System.currentTimeMillis()) {
            videoHeadCache.remove(key)
            return null
        }
        return hit
    }

    private fun getVideoTailCache(source: String, url: String): CachedVideoTail? {
        val key = "$source:$url"
        val hit = videoTailCache.get(key) ?: return null
        if (hit.expiresAt <= System.currentTimeMillis()) {
            videoTailCache.remove(key)
            return null
        }
        return hit
    }

    private data class VideoUpstreamHandle(
        val call: Call,
        val response: OkResponse,
        val finalUrl: String,
    ) {
        fun closeQuietly() {
            try {
                call.cancel()
            } catch (_: Exception) {
            }
            try {
                response.close()
            } catch (_: Exception) {
            }
        }
    }

    private fun openVideoUpstream(
        resolvedUrl: String,
        source: String,
        rangeHeader: String?,
        client: OkHttpClient = videoOkHttp,
        activeCallRef: AtomicReference<Call?>? = null,
        cancelled: AtomicBoolean? = null,
        headOnly: Boolean = false,
    ): VideoUpstreamHandle? {
        fun buildReq(targetUrl: String): Request {
            val reqBuilder = Request.Builder()
                .url(targetUrl)
                .header("User-Agent", effectiveUserAgent(source))
                .header("Referer", UrlSafety.refererFor(source))
                .header("Accept", "video/mp4,video/webm,video/*;q=0.9,*/*;q=0.5")
            if (headOnly) reqBuilder.head() else reqBuilder.get()
            if (source == "allthefallen") {
                browserCookieFor(targetUrl)?.let { reqBuilder.header("Cookie", it) }
            }
            if (rangeHeader != null && !headOnly) {
                reqBuilder.header("Range", rangeHeader)
            }
            return reqBuilder.build()
        }

        if (cancelled?.get() == true) return null

        // Fast path: skip 302 redirect chains using cached CDN URL
        val cachedFinal = getRedirectCache(source, resolvedUrl)
        if (cachedFinal != null && cachedFinal != resolvedUrl && UrlSafety.isAllowedMediaUrl(cachedFinal, source)) {
            val call = client.newCall(buildReq(cachedFinal))
            activeCallRef?.set(call)
            if (cancelled?.get() == true) {
                call.cancel()
                activeCallRef?.compareAndSet(call, null)
                return null
            }
            try {
                val directResp = call.execute()
                if (cancelled?.get() == true) {
                    directResp.close()
                    call.cancel()
                    return null
                }
                if (directResp.isSuccessful || directResp.code == 206 || directResp.code == 416) {
                    return VideoUpstreamHandle(call, directResp, cachedFinal)
                }
                directResp.close()
                deleteRedirectCache(source, resolvedUrl)
            } catch (_: Exception) {
                deleteRedirectCache(source, resolvedUrl)
                if (cancelled?.get() == true) return null
            } finally {
                activeCallRef?.compareAndSet(call, null)
            }
        }

        var currentUrl = resolvedUrl
        for (hop in 0 until 4) {
            if (cancelled?.get() == true) return null
            if (!UrlSafety.isAllowedMediaUrl(currentUrl, source)) return null
            val call = client.newCall(buildReq(currentUrl))
            activeCallRef?.set(call)
            if (cancelled?.get() == true) {
                call.cancel()
                activeCallRef?.compareAndSet(call, null)
                return null
            }
            val okResp = try {
                call.execute()
            } catch (_: Exception) {
                activeCallRef?.compareAndSet(call, null)
                return null
            }
            if (cancelled?.get() == true) {
                okResp.close()
                call.cancel()
                activeCallRef?.compareAndSet(call, null)
                return null
            }
            if (okResp.code in 300..399) {
                val loc = okResp.header("Location")
                okResp.close()
                activeCallRef?.compareAndSet(call, null)
                if (loc.isNullOrBlank()) return null
                currentUrl = resolveRelativeUrl(currentUrl, loc) ?: return null
                continue
            }
            if ((okResp.isSuccessful || okResp.code == 206) && currentUrl != resolvedUrl) {
                setRedirectCache(source, resolvedUrl, currentUrl)
            }
            return VideoUpstreamHandle(call, okResp, currentUrl)
        }
        return null
    }

    private fun warmVideoTail(resolvedUrl: String, source: String, totalSize: Long, contentType: String) {
        val tailKey = "$source:$resolvedUrl"
        if (getVideoTailCache(source, resolvedUrl) != null) return
        if (!inFlightVideoTail.add(tailKey)) return
        try {
            val tailStart = maxOf(headChunkBytes.toLong(), totalSize - tailChunkBytes.toLong())
            if (tailStart >= totalSize) return
            val handle = openVideoUpstream(
                resolvedUrl,
                source,
                "bytes=$tailStart-${totalSize - 1}",
                client = warmOkHttp
            ) ?: return
            handle.response.use { res ->
                if (res.code != 206) return
                val cr = (res.header("Content-Range") ?: "").lowercase()
                if (!cr.startsWith("bytes $tailStart-")) return
                val bytes = try {
                    res.body?.bytes()
                } catch (_: Exception) {
                    null
                } ?: return
                if (bytes.isEmpty() || bytes.size > tailChunkBytes + 4096) return
                videoTailCache.put(
                    tailKey,
                    CachedVideoTail(
                        tailStart = tailStart,
                        bytes = bytes,
                        contentType = contentType,
                        totalSize = totalSize,
                        expiresAt = System.currentTimeMillis() + 8 * 60 * 1000L
                    )
                )
            }
        } finally {
            inFlightVideoTail.remove(tailKey)
        }
    }

    private fun warmVideoHead(resolvedUrl: String, source: String): Boolean {
        if (getVideoHeadCache(source, resolvedUrl) != null) return true
        val warmKey = "$source:$resolvedUrl"
        val existing = inFlightVideoWarm[warmKey]
        if (existing != null) {
            return try {
                existing.get(8, TimeUnit.SECONDS)
            } catch (_: Exception) {
                false
            }
        }
        val created = CompletableFuture<Boolean>()
        val raced = inFlightVideoWarm.putIfAbsent(warmKey, created)
        if (raced != null) {
            return try {
                raced.get(8, TimeUnit.SECONDS)
            } catch (_: Exception) {
                false
            }
        }
        return try {
            val handle = openVideoUpstream(
                resolvedUrl,
                source,
                "bytes=0-${headChunkBytes - 1}",
                client = warmOkHttp
            )
            if (handle == null) {
                created.complete(false)
                return false
            }
            val finalUrl = handle.finalUrl
            val ok = handle.response.use { res ->
                if (!res.isSuccessful && res.code != 206) return@use false
                if (res.code == 206 && !res.header("Content-Range").orEmpty().startsWith("bytes 0-")) {
                    return@use false
                }
                val ctRaw = (res.header("Content-Type") ?: "").lowercase()
                if (!ctRaw.startsWith("video/") && ctRaw != "application/octet-stream") return@use false
                val finalMime = when {
                    ctRaw.startsWith("video/") -> ctRaw
                    finalUrl.lowercase().contains(".webm") -> "video/webm"
                    else -> "video/mp4"
                }
                val totalSize = extractTotalFromContentRange(
                    res.header("Content-Range"),
                    res.code,
                    res.header("Content-Length")?.toLongOrNull()
                )
                val bodyStream = res.body?.byteStream() ?: return@use false
                val buf = ByteArray(headChunkBytes)
                var offset = 0
                while (offset < headChunkBytes) {
                    val n = bodyStream.read(buf, offset, headChunkBytes - offset)
                    if (n <= 0) break
                    offset += n
                }
                // Cancel immediately if upstream sent a full 200 instead of 206 so we don't drain the whole file
                if (res.code != 206) {
                    handle.call.cancel()
                }
                if (offset <= 0) return@use false
                val bytes = if (offset == buf.size) buf else buf.copyOf(offset)
                if (res.code == 206 || (totalSize != null && offset.toLong() == totalSize)) {
                    videoHeadCache.put(
                        warmKey,
                        CachedVideoHead(
                            bytes = bytes,
                            contentType = finalMime,
                            totalSize = totalSize,
                            expiresAt = System.currentTimeMillis() + 8 * 60 * 1000L
                        )
                    )
                    if (finalMime == "video/mp4" && totalSize != null && UrlSafety.mp4NeedsTailMoov(bytes, totalSize)) {
                        try {
                            probeExecutor.submit { warmVideoTail(resolvedUrl, source, totalSize, finalMime) }
                        } catch (_: Exception) {
                        }
                    }
                    return@use true
                }
                false
            }
            created.complete(ok)
            ok
        } catch (_: Throwable) {
            created.complete(false)
            false
        } finally {
            inFlightVideoWarm.remove(warmKey, created)
        }
    }

    private fun handleVideoQualities(session: IHTTPSession): Response {
        val rawUrl = param(session, "url")
        val source = param(session, "source").lowercase()
        if (source !in UrlSafety.VALID_BOARD_SOURCES) return jsonError(400, "Invalid source")
        if (!UrlSafety.isAllowedMediaUrl(rawUrl, source)) return jsonError(400, "Disallowed video URL")

        val jsonObj = JSONObject()
        val arr = JSONArray()
        var defaultQuality: Any = JSONObject.NULL

        if (source == "rule34video" && r34vPageRe.containsMatchIn(rawUrl)) {
            val variants = getOrFetchRule34VideoQualities(rawUrl) ?: emptyList()
            for (v in variants) {
                arr.put(
                    JSONObject()
                        .put("id", v.id)
                        .put("label", v.label)
                        .put("height", v.height)
                )
            }
            if (variants.isNotEmpty()) {
                defaultQuality = variants.first().id
            }
        } else {
            arr.put(
                JSONObject()
                    .put("id", "original")
                    .put("label", "Original")
                    .put("height", 0)
            )
            defaultQuality = "original"
        }

        jsonObj.put("qualities", arr)
        jsonObj.put("defaultQuality", defaultQuality)
        val resp = newFixedLengthResponse(Response.Status.OK, "application/json; charset=utf-8", jsonObj.toString())
        resp.addHeader("Cache-Control", "private, max-age=300")
        return resp
    }

    private fun handleVideoWarm(session: IHTTPSession): Response {
        val rawUrl = param(session, "url")
        val source = param(session, "source").lowercase()
        val quality = param(session, "quality").lowercase().ifEmpty { "max" }
        if (source !in UrlSafety.VALID_BOARD_SOURCES) return jsonError(400, "Invalid source")
        if (!UrlSafety.isAllowedMediaUrl(rawUrl, source)) return jsonError(400, "Disallowed video URL")

        val resolved = resolveVideoMediaUrl(rawUrl, source, quality)
        val warmed = if (resolved != null) {
            warmVideoHead(resolved, source)
        } else {
            false
        }
        val json = JSONObject().put("ok", true).put("ready", warmed).toString()
        val resp = newFixedLengthResponse(Response.Status.OK, "application/json", json)
        resp.addHeader("Cache-Control", if (warmed) "private, max-age=300" else "no-store")
        return resp
    }

    private fun handleVideo(session: IHTTPSession): Response {
        val rawUrl = param(session, "url")
        val source = param(session, "source").lowercase()
        val quality = param(session, "quality").lowercase().ifEmpty { "max" }
        if (source !in UrlSafety.VALID_BOARD_SOURCES) return jsonError(400, "Invalid source")
        if (!UrlSafety.isAllowedMediaUrl(rawUrl, source)) return jsonError(400, "Disallowed video URL")

        val resolvedUrl = resolveVideoMediaUrl(rawUrl, source, quality)
        if (resolvedUrl == null || !UrlSafety.isAllowedMediaUrl(resolvedUrl, source)) {
            return newFixedLengthResponse(Response.Status.NOT_FOUND, "text/plain", "")
        }

        val isHeadMethod = session.method == Method.HEAD
        val rawRange = session.headers["range"]?.trim()
        val parsedRange = parseByteRange(rawRange)
        val rangeHeader = if (rawRange != null && parsedRange != null) rawRange else null

        if (isHeadMethod) {
            val cachedHead = getVideoHeadCache(source, resolvedUrl)
            if (cachedHead != null && cachedHead.totalSize != null) {
                val resp = newFixedLengthResponse(Response.Status.OK, cachedHead.contentType, ByteArrayInputStream(ByteArray(0)), 0L)
                resp.addHeader("Content-Length", cachedHead.totalSize.toString())
                resp.addHeader("Accept-Ranges", "bytes")
                resp.addHeader("Cache-Control", "no-store")
                return resp
            }
            val headHandle = openVideoUpstream(resolvedUrl, source, null, headOnly = true)
                ?: return jsonError(502, "Video stream error")
            return headHandle.response.use { okResp ->
                if (!okResp.isSuccessful) {
                    return@use newFixedLengthResponse(Response.Status.NOT_FOUND, "text/plain", "")
                }
                val mime = okResp.header("Content-Type") ?: "video/mp4"
                val resp = newFixedLengthResponse(Response.Status.OK, mime, ByteArrayInputStream(ByteArray(0)), 0L)
                okResp.header("Content-Length")?.let { resp.addHeader("Content-Length", it) }
                resp.addHeader("Accept-Ranges", okResp.header("Accept-Ranges") ?: "bytes")
                resp.addHeader("Cache-Control", "no-store")
                resp
            }
        }

        // Serve immediately from the head-chunk cache, stitching a verified 206 continuation if needed.
        val cachedHead = getVideoHeadCache(source, resolvedUrl)
        if (cachedHead != null && parsedRange != null && parsedRange.start < cachedHead.bytes.size.toLong()) {
            val headLen = cachedHead.bytes.size.toLong()
            val totalSize = cachedHead.totalSize
            val requestedEnd = parsedRange.end
            val isPartial = rangeHeader != null

            val fullyCoveredByHead =
                (requestedEnd != null && requestedEnd < headLen) ||
                    (totalSize != null && totalSize <= headLen)

            if (fullyCoveredByHead) {
                val effectiveEnd = if (requestedEnd != null) {
                    minOf(requestedEnd, headLen - 1L)
                } else {
                    headLen - 1L
                }
                val startIdx = parsedRange.start.toInt()
                val sliceLen = (effectiveEnd - parsedRange.start + 1L).toInt()
                val status = if (isPartial) Response.Status.PARTIAL_CONTENT else Response.Status.OK
                val resp = newFixedLengthResponse(
                    status,
                    cachedHead.contentType,
                    ByteArrayInputStream(cachedHead.bytes, startIdx, sliceLen),
                    sliceLen.toLong()
                )
                resp.addHeader("Accept-Ranges", "bytes")
                if (isPartial) {
                    resp.addHeader("Content-Range", "bytes ${parsedRange.start}-$effectiveEnd/${totalSize ?: headLen}")
                }
                // Never allow WebView HttpCache to disk-cache / lock local proxy video streams
                resp.addHeader("Cache-Control", "no-store")
                return resp
            }

            if (totalSize != null && headLen < totalSize) {
                val effectiveEnd = if (requestedEnd != null) {
                    minOf(requestedEnd, totalSize - 1L)
                } else {
                    totalSize - 1L
                }
                val startIdx = parsedRange.start.toInt()
                val headSliceLen = (headLen - parsedRange.start).toInt()
                val totalOutLen = effectiveEnd - parsedRange.start + 1L
                // If MP4 has moov at the tail, Chromium will read ~64KB and abort bytes=0- to seek to the tail;
                // keep tail opening lazy in that case so we never waste/churn an upstream connection.
                val eagerTail = !(cachedHead.contentType == "video/mp4" &&
                    UrlSafety.mp4NeedsTailMoov(cachedHead.bytes, totalSize))
                val stitched = SequenceInputStream(
                    ByteArrayInputStream(cachedHead.bytes, startIdx, headSliceLen),
                    DeferredTailInputStream(
                        headLen = headLen,
                        effectiveEnd = effectiveEnd,
                        source = source,
                        resolvedUrl = resolvedUrl,
                        eagerStart = eagerTail
                    )
                )
                val status = if (isPartial) Response.Status.PARTIAL_CONTENT else Response.Status.OK
                val resp = newFixedLengthResponse(
                    status,
                    cachedHead.contentType,
                    stitched,
                    totalOutLen
                )
                resp.addHeader("Accept-Ranges", "bytes")
                if (isPartial) {
                    resp.addHeader("Content-Range", "bytes ${parsedRange.start}-$effectiveEnd/$totalSize")
                }
                resp.addHeader("Cache-Control", "no-store")
                return resp
            }
        }

        // Fast path 2: serve moov-at-tail probes immediately from 256 KB tail cache
        if (parsedRange != null && rangeHeader != null) {
            val cachedTail = getVideoTailCache(source, resolvedUrl)
            if (
                cachedTail != null &&
                parsedRange.start >= cachedTail.tailStart &&
                parsedRange.start < cachedTail.totalSize &&
                (parsedRange.end == null || parsedRange.end < cachedTail.totalSize)
            ) {
                val effectiveEnd = parsedRange.end ?: (cachedTail.totalSize - 1L)
                val startIdx = (parsedRange.start - cachedTail.tailStart).toInt()
                val sliceLen = (effectiveEnd - parsedRange.start + 1L).toInt()
                if (startIdx >= 0 && sliceLen > 0 && startIdx + sliceLen <= cachedTail.bytes.size) {
                    val resp = newFixedLengthResponse(
                        Response.Status.PARTIAL_CONTENT,
                        cachedTail.contentType,
                        ByteArrayInputStream(cachedTail.bytes, startIdx, sliceLen),
                        sliceLen.toLong()
                    )
                    resp.addHeader("Accept-Ranges", "bytes")
                    resp.addHeader("Content-Range", "bytes ${parsedRange.start}-$effectiveEnd/${cachedTail.totalSize}")
                    resp.addHeader("Cache-Control", "no-store")
                    return resp
                }
            }
        }

        val handle = openVideoUpstream(resolvedUrl, source, rangeHeader)
            ?: return jsonError(502, "Video stream error")
        val okResp = handle.response
        val finalUrl = handle.finalUrl

        val ctRaw = (okResp.header("Content-Type") ?: "").lowercase()
        if (!okResp.isSuccessful && okResp.code != 206) {
            val code = okResp.code
            handle.closeQuietly()
            if (code == 403 || code == 410) {
                if (source == "rule34video") {
                    videoQualitiesCache.remove(rawUrl)
                }
                deleteRedirectCache(source, resolvedUrl)
                videoHeadCache.remove("$source:$resolvedUrl")
                videoTailCache.remove("$source:$resolvedUrl")
            }
            val st = if (code == 416) Response.Status.RANGE_NOT_SATISFIABLE else Response.Status.NOT_FOUND
            return newFixedLengthResponse(st, "text/plain", "")
        }
        if (!ctRaw.startsWith("video/") && ctRaw != "application/octet-stream") {
            handle.closeQuietly()
            return newFixedLengthResponse(Response.Status.UNSUPPORTED_MEDIA_TYPE, "text/plain", "")
        }

        val finalMime = when {
            ctRaw.startsWith("video/") -> ctRaw
            finalUrl.lowercase().contains(".webm") -> "video/webm"
            else -> "video/mp4"
        }

        val body = okResp.body
        if (body == null) {
            handle.closeQuietly()
            return newFixedLengthResponse(Response.Status.NOT_FOUND, "text/plain", "")
        }

        val status = if (okResp.code == 206) Response.Status.PARTIAL_CONTENT else Response.Status.OK
        val contentLength = okResp.header("Content-Length")?.toLongOrNull()
        val totalSize = extractTotalFromContentRange(
            okResp.header("Content-Range"),
            okResp.code,
            contentLength
        )

        val shouldTeeHead =
            parsedRange?.start == 0L &&
                (parsedRange.end == null || parsedRange.end >= headChunkBytes - 1L) &&
                getVideoHeadCache(source, resolvedUrl) == null

        val wrappedStream: InputStream = if (shouldTeeHead) {
            HeadTeeInputStream(
                delegate = body.byteStream(),
                call = handle.call,
                response = okResp,
                maxHeadBytes = headChunkBytes,
                totalSize = totalSize,
                onHeadCaptured = { headBytes ->
                    videoHeadCache.put(
                        "$source:$resolvedUrl",
                        CachedVideoHead(
                            bytes = headBytes,
                            contentType = finalMime,
                            totalSize = totalSize,
                            expiresAt = System.currentTimeMillis() + 8 * 60 * 1000L
                        )
                    )
                    if (finalMime == "video/mp4" && totalSize != null && UrlSafety.mp4NeedsTailMoov(headBytes, totalSize)) {
                        try {
                            probeExecutor.submit {
                                try {
                                    warmVideoTail(resolvedUrl, source, totalSize, finalMime)
                                } catch (_: Exception) {
                                }
                            }
                        } catch (_: Exception) {
                        }
                    }
                }
            )
        } else {
            ClosingInputStream(body.byteStream(), handle.call, okResp)
        }

        val resp = if (contentLength != null && contentLength >= 0L) {
            newFixedLengthResponse(status, finalMime, wrappedStream, contentLength)
        } else {
            newChunkedResponse(status, finalMime, wrappedStream)
        }

        resp.addHeader("Accept-Ranges", okResp.header("Accept-Ranges") ?: "bytes")
        okResp.header("Content-Range")?.let { resp.addHeader("Content-Range", it) }
        resp.addHeader("Cache-Control", "no-store")
        return resp
    }

    private fun getOrFetchRule34VideoQualities(pageUrl: String): List<UrlSafety.VideoQualityVariant>? {
        val now = System.currentTimeMillis()
        val cachedQualities = videoQualitiesCache[pageUrl]
        if (cachedQualities != null && cachedQualities.expiresAt > now) {
            return cachedQualities.variants
        }
        val existing = inFlightQualities[pageUrl]
        if (existing != null) {
            return try {
                existing.get(10, TimeUnit.SECONDS)
            } catch (_: Exception) {
                null
            }
        }
        val created = CompletableFuture<List<UrlSafety.VideoQualityVariant>?>()
        val raced = inFlightQualities.putIfAbsent(pageUrl, created)
        if (raced != null) {
            return try {
                raced.get(10, TimeUnit.SECONDS)
            } catch (_: Exception) {
                null
            }
        }
        return try {
            val fetched = fetchRule34VideoQualities(pageUrl)?.also { list ->
                if (videoQualitiesCache.size > 600) videoQualitiesCache.clear()
                videoQualitiesCache[pageUrl] = CachedQualities(list, System.currentTimeMillis() + 15 * 60 * 1000L)
            }
            created.complete(fetched)
            fetched
        } catch (_: Throwable) {
            created.complete(null)
            null
        } finally {
            inFlightQualities.remove(pageUrl, created)
        }
    }

    private fun resolveVideoMediaUrl(rawUrl: String, source: String, quality: String = "max"): String? {
        if (!UrlSafety.isAllowedMediaUrl(rawUrl, source)) return null
        val normQuality = quality.trim().lowercase().ifEmpty { "max" }

        if (source == "rule34video" && r34vPageRe.containsMatchIn(rawUrl)) {
            val variants = getOrFetchRule34VideoQualities(rawUrl)
            return variants?.let { UrlSafety.pickRule34VideoQuality(it, normQuality) }
        }

        val cacheKey = if (normQuality == "max") "video:$source:$rawUrl" else "video:$source:$normQuality:$rawUrl"
        val cached = getResolvedCache(cacheKey)
        if (cached != null && UrlSafety.isAllowedMediaUrl(cached, source)) {
            return cached
        }

        if (source == "rule34video" && rawUrl.contains("rule34video.com/get_file/")) {
            return rawUrl
        }

        if (source == "danbooru" || source == "paheal" || source == "tbib" || source == "allthefallen") {
            setResolvedCache(cacheKey, rawUrl)
            return rawUrl
        }

        val existing = inFlightVideoResolve[cacheKey]
        if (existing != null) {
            return try {
                existing.get(8, TimeUnit.SECONDS)
            } catch (_: Exception) {
                null
            }
        }
        val created = CompletableFuture<String?>()
        val raced = inFlightVideoResolve.putIfAbsent(cacheKey, created)
        if (raced != null) {
            return try {
                raced.get(8, TimeUnit.SECONDS)
            } catch (_: Exception) {
                null
            }
        }
        return try {
            val candidates = UrlSafety.deriveBooruVideoCandidates(rawUrl, source)
            val winner = when {
                candidates.size == 1 -> candidates[0]
                candidates.size > 1 -> probeFirstValid(candidates) { c, ref -> probeVideoCandidate(c, source, ref) }
                else -> null
            }
            if (winner != null) {
                setResolvedCache(cacheKey, winner)
            }
            created.complete(winner)
            winner
        } catch (_: Throwable) {
            created.complete(null)
            null
        } finally {
            inFlightVideoResolve.remove(cacheKey, created)
        }
    }

    private fun fetchRule34VideoQualities(pageUrl: String): List<UrlSafety.VideoQualityVariant>? {
        return try {
            val req = Request.Builder()
                .url(pageUrl)
                .get()
                .header("User-Agent", UrlSafety.BROWSER_UA)
                .header("Referer", "https://rule34video.com/")
                .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
                .build()
            apiOkHttp.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return null
                val html = res.body?.string() ?: return null
                val list = UrlSafety.extractRule34VideoQualities(html)
                if (list.isEmpty()) null else list
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun probeVideoCandidate(url: String, source: String, callRef: AtomicReference<Call?>? = null): Boolean {
        if (!UrlSafety.isAllowedMediaUrl(url, source)) return false
        return try {
            val req = Request.Builder()
                .url(url)
                .head()
                .header("User-Agent", UrlSafety.userAgentFor(source))
                .header("Referer", UrlSafety.refererFor(source))
                .header("Accept", "video/mp4,video/webm,video/*")
                .build()
            val call = apiOkHttp.newCall(req)
            callRef?.set(call)
            call.execute().use { res ->
                if (res.code in 300..399) {
                    val loc = res.header("Location")
                    if (!loc.isNullOrBlank()) {
                        val nextUrl = resolveRelativeUrl(url, loc)
                        return nextUrl != null && UrlSafety.isAllowedMediaUrl(nextUrl, source)
                    }
                }
                val ct = (res.header("Content-Type") ?: "").lowercase()
                res.isSuccessful && (ct.startsWith("video/") || ct == "application/octet-stream")
            }
        } catch (_: Exception) {
            false
        } finally {
            callRef?.set(null)
        }
    }

    // ── /api/local-media: 100% Offline Downloads Vault media streamer (with full HTTP Range support) ──

    private fun guessLocalMediaMime(filename: String): String {
        val lower = filename.lowercase()
        return when {
            lower.endsWith(".mp4") || lower.endsWith(".m4v") -> "video/mp4"
            lower.endsWith(".webm") -> "video/webm"
            lower.endsWith(".mov") -> "video/quicktime"
            lower.endsWith(".gif") -> "image/gif"
            lower.endsWith(".png") -> "image/png"
            lower.endsWith(".webp") -> "image/webp"
            lower.endsWith(".avif") -> "image/avif"
            else -> "image/jpeg"
        }
    }

    private fun resolveMediaStoreUriByName(safeName: String): Uri? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return null
        val isVideo = guessLocalMediaMime(safeName).startsWith("video/")
        val collection = if (isVideo) {
            MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        } else {
            MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        }
        val projection = arrayOf(MediaStore.MediaColumns._ID)
        val selection = "${MediaStore.MediaColumns.DISPLAY_NAME} = ? AND ${MediaStore.MediaColumns.RELATIVE_PATH} LIKE ?"
        val selectionArgs = arrayOf(safeName, "%Kurobooru%")
        return try {
            context.contentResolver.query(collection, projection, selection, selectionArgs, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val id = cursor.getLong(0)
                    Uri.withAppendedPath(collection, id.toString())
                } else {
                    null
                }
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun serveLocalStreamWithRange(
        session: IHTTPSession,
        stream: InputStream,
        totalLength: Long,
        mime: String
    ): Response {
        val rangeHeader = session.headers["range"]
        if (!rangeHeader.isNullOrBlank() && rangeHeader.startsWith("bytes=") && totalLength > 0L) {
            val rangeSpec = rangeHeader.removePrefix("bytes=").substringBefore(',').trim()
            val dashIdx = rangeSpec.indexOf('-')
            if (dashIdx >= 0) {
                val startStr = rangeSpec.substring(0, dashIdx).trim()
                val endStr = rangeSpec.substring(dashIdx + 1).trim()
                var start = if (startStr.isEmpty()) {
                    val suffix = endStr.toLongOrNull() ?: 0L
                    (totalLength - suffix).coerceAtLeast(0L)
                } else {
                    startStr.toLongOrNull() ?: 0L
                }
                var end = if (startStr.isEmpty() || endStr.isEmpty()) {
                    totalLength - 1L
                } else {
                    endStr.toLongOrNull() ?: (totalLength - 1L)
                }
                if (start < 0L) start = 0L
                if (end >= totalLength) end = totalLength - 1L
                if (start > end || start >= totalLength) {
                    try {
                        stream.close()
                    } catch (_: Exception) {
                    }
                    val resp = newFixedLengthResponse(Response.Status.RANGE_NOT_SATISFIABLE, "text/plain", "")
                    resp.addHeader("Content-Range", "bytes */$totalLength")
                    return resp
                }

                var remainingSkip = start
                while (remainingSkip > 0L) {
                    val skipped = stream.skip(remainingSkip)
                    if (skipped <= 0L) {
                        if (stream.read() < 0) break
                        remainingSkip--
                    } else {
                        remainingSkip -= skipped
                    }
                }
                val contentLen = end - start + 1L
                val bounded = object : FilterInputStream(stream) {
                    private var left = contentLen
                    override fun read(): Int {
                        if (left <= 0L) return -1
                        val b = super.read()
                        if (b >= 0) left--
                        return b
                    }
                    override fun read(b: ByteArray, off: Int, len: Int): Int {
                        if (left <= 0L) return -1
                        val toRead = minOf(len.toLong(), left).toInt()
                        val n = super.read(b, off, toRead)
                        if (n > 0) left -= n.toLong()
                        return n
                    }
                }
                val resp = newFixedLengthResponse(Response.Status.PARTIAL_CONTENT, mime, bounded, contentLen)
                resp.addHeader("Accept-Ranges", "bytes")
                resp.addHeader("Content-Range", "bytes $start-$end/$totalLength")
                resp.addHeader("Cache-Control", "no-store")
                return resp
            }
        }

        val resp = if (totalLength > 0L) {
            newFixedLengthResponse(Response.Status.OK, mime, stream, totalLength)
        } else {
            newChunkedResponse(Response.Status.OK, mime, stream)
        }
        resp.addHeader("Accept-Ranges", "bytes")
        resp.addHeader("Cache-Control", if (mime.startsWith("video/")) "no-store" else "public, max-age=3600")
        return resp
    }

    private fun handleLocalMedia(session: IHTTPSession): Response {
        val rawFile = session.parameters["file"]?.firstOrNull()?.trim() ?: ""
        if (rawFile.isEmpty() || rawFile.contains('/') || rawFile.contains('\\') || rawFile.contains("..")) {
            return newFixedLengthResponse(Response.Status.BAD_REQUEST, "text/plain", "Invalid file")
        }
        val safeName = rawFile.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        if (safeName.isEmpty() || safeName == ".nomedia") {
            return newFixedLengthResponse(Response.Status.NOT_FOUND, "text/plain", "Not Found")
        }

        val mime = guessLocalMediaMime(safeName)
        val prefs = context.getSharedPreferences("kurobooru_downloads", Context.MODE_PRIVATE)
        val stored = prefs.getString(safeName, null)

        // 1. Check file: entry in SharedPreferences or private .nomedia vault directory
        val candidateFile: File? = when {
            stored != null && stored.startsWith("file:") -> {
                val f = File(stored.removePrefix("file:"))
                if (f.exists() && f.isFile) f else null
            }
            else -> {
                val base = context.getExternalFilesDir(Environment.DIRECTORY_PICTURES) ?: context.filesDir
                val f = File(File(base, "KurobooruPrivate"), safeName)
                if (f.exists() && f.isFile) f else null
            }
        }
        if (candidateFile != null) {
            return try {
                serveLocalStreamWithRange(session, FileInputStream(candidateFile), candidateFile.length(), mime)
            } catch (_: Exception) {
                newFixedLengthResponse(Response.Status.NOT_FOUND, "text/plain", "Unable to read local file")
            }
        }

        // 2. Check MediaStore content:// URI (stored or scanned from Pictures/Movies/Kurobooru)
        val contentUri: Uri? = when {
            stored != null && stored.startsWith("content://") -> Uri.parse(stored)
            else -> resolveMediaStoreUriByName(safeName)
        }
        if (contentUri != null) {
            return try {
                val afd = context.contentResolver.openAssetFileDescriptor(contentUri, "r")
                val length = afd?.length ?: -1L
                val stream: InputStream? = afd?.createInputStream()
                    ?: context.contentResolver.openInputStream(contentUri)
                if (stream == null) {
                    afd?.close()
                    newFixedLengthResponse(Response.Status.NOT_FOUND, "text/plain", "Media unavailable")
                } else {
                    serveLocalStreamWithRange(session, stream, length, mime)
                }
            } catch (_: Exception) {
                newFixedLengthResponse(Response.Status.NOT_FOUND, "text/plain", "Media unavailable")
            }
        }

        return newFixedLengthResponse(Response.Status.NOT_FOUND, "text/plain", "Not Found")
    }

    // ── Static SPA assets from assets/www/ ──

    private fun handleStaticAsset(uri: String): Response {
        val cleanPath = uri.substringBefore('?').replace("..", "").trimStart('/')
        val assetPath = if (cleanPath.isEmpty() || cleanPath == "index.html") {
            "www/index.html"
        } else {
            "www/$cleanPath"
        }

        if (assetPath == "www/index.html") {
            return serveIndexHtml()
        }

        return try {
            val stream = context.assets.open(assetPath)
            val mime = guessMimeType(assetPath)
            val resp = newChunkedResponse(Response.Status.OK, mime, stream)
            if (cleanPath.startsWith("assets/")) {
                resp.addHeader("Cache-Control", "public, max-age=31536000, immutable")
            }
            resp
        } catch (_: Exception) {
            // SPA fallback to index.html for extensionless routes
            if (!cleanPath.contains('.')) {
                serveIndexHtml()
            } else {
                newFixedLengthResponse(Response.Status.NOT_FOUND, "text/plain", "Not Found")
            }
        }
    }

    private fun serveIndexHtml(): Response {
        val rawHtml = context.assets.open("www/index.html").bufferedReader(Charsets.UTF_8).use { it.readText() }
        val accentSnippet = if (!androidAccentHex.isNullOrBlank()) {
            "window.__KUROBOORU_ANDROID_ACCENT__=\"$androidAccentHex\";"
        } else {
            ""
        }
        val portsJson = JSONObject()
            .put("api", JSONArray(apiWorkerPorts))
            .put("image", JSONArray(imageWorkerPorts))
            .put("video", JSONArray(videoWorkerPorts))
            .put("warm", JSONArray(warmWorkerPorts))
            .toString()
        val bootScript = "<script>window.__KUROBOORU_ANDROID__=true;window.__KUROBOORU_PROXY_PORTS__=$portsJson;$accentSnippet</script>"
        val injected = if (rawHtml.contains("<head>")) {
            rawHtml.replaceFirst("<head>", "<head>\n    $bootScript")
        } else {
            bootScript + rawHtml
        }
        val resp = newFixedLengthResponse(Response.Status.OK, "text/html; charset=utf-8", injected)
        resp.addHeader("Cache-Control", "no-store")
        resp.addHeader("Referrer-Policy", "no-referrer")
        return resp
    }

    // ── Helpers ──

    private fun isAllTheFallenUrl(url: String): Boolean {
        val host = try {
            URI(url).host?.lowercase() ?: ""
        } catch (_: Exception) {
            ""
        }
        return host == "allthefallen.moe" || host.endsWith(".allthefallen.moe")
    }

    private fun effectiveUserAgent(source: String): String {
        if (source == "allthefallen" && !webViewUserAgent.isNullOrBlank()) {
            return webViewUserAgent
        }
        return UrlSafety.userAgentFor(source)
    }

    private fun browserCookieFor(url: String): String? {
        return try {
            val raw = CookieManager.getInstance().getCookie(url)?.trim()
            if (raw.isNullOrEmpty()) null else raw
        } catch (_: Exception) {
            null
        }
    }

    private fun mergeCookies(primary: String?, fallback: String?): String? {
        val p = primary?.trim().orEmpty()
        val f = fallback?.trim().orEmpty()
        if (p.isEmpty() && f.isEmpty()) return null
        if (p.isEmpty()) return f
        if (f.isEmpty()) return p
        val map = LinkedHashMap<String, String>()
        for (source in listOf(f, p)) {
            for (part in source.split(";")) {
                val trimmed = part.trim()
                val eq = trimmed.indexOf('=')
                if (eq > 0) {
                    val key = trimmed.substring(0, eq).trim()
                    if (key.isNotEmpty()) map[key] = trimmed
                }
            }
        }
        return if (map.isEmpty()) p else map.values.joinToString("; ")
    }

    private fun param(session: IHTTPSession, key: String): String =
        session.parameters[key]?.firstOrNull() ?: ""

    private fun getResolvedCache(key: String): String? {
        val hit = resolvedCache[key] ?: return null
        if (hit.expiresAt <= System.currentTimeMillis()) {
            resolvedCache.remove(key)
            return null
        }
        return hit.url
    }

    private fun setResolvedCache(key: String, url: String) {
        if (resolvedCache.size > 1200) {
            resolvedCache.clear()
        }
        resolvedCache[key] = CachedUrl(url, System.currentTimeMillis() + 10 * 60 * 1000L)
    }

    private fun probeFirstValid(
        candidates: List<String>,
        check: (String, AtomicReference<Call?>) -> Boolean,
    ): String? {
        if (candidates.isEmpty()) return null
        val callRefs = candidates.map { AtomicReference<Call?>(null) }
        val futures = candidates.mapIndexed { idx, c ->
            probeExecutor.submit(Callable { check(c, callRefs[idx]) })
        }
        try {
            for (i in candidates.indices) {
                val ok = try {
                    futures[i].get(2500, TimeUnit.MILLISECONDS)
                } catch (_: Exception) {
                    false
                }
                if (ok) return candidates[i]
            }
            return null
        } finally {
            for (i in futures.indices) {
                callRefs[i].getAndSet(null)?.cancel()
                futures[i].cancel(true)
            }
        }
    }

    private fun resolveRelativeUrl(base: String, location: String): String? {
        return try {
            URI(base).resolve(location).toString()
        } catch (_: Exception) {
            null
        }
    }

    private fun sha1Short(input: String): String {
        val digest = MessageDigest.getInstance("SHA-1").digest(input.toByteArray(Charsets.UTF_8))
        return digest.take(8).joinToString("") { "%02x".format(it) }
    }

    private fun guessMimeType(path: String): String = when {
        path.endsWith(".html") -> "text/html; charset=utf-8"
        path.endsWith(".js") || path.endsWith(".mjs") -> "application/javascript; charset=utf-8"
        path.endsWith(".css") -> "text/css; charset=utf-8"
        path.endsWith(".json") || path.endsWith(".webmanifest") -> "application/json; charset=utf-8"
        path.endsWith(".svg") -> "image/svg+xml"
        path.endsWith(".png") -> "image/png"
        path.endsWith(".jpg") || path.endsWith(".jpeg") -> "image/jpeg"
        path.endsWith(".webp") -> "image/webp"
        path.endsWith(".ico") -> "image/x-icon"
        path.endsWith(".woff2") -> "font/woff2"
        path.endsWith(".woff") -> "font/woff"
        else -> "application/octet-stream"
    }

    private fun jsonError(code: Int, message: String): Response {
        val statusObj = object : Response.IStatus {
            override fun getRequestStatus(): Int = code
            override fun getDescription(): String = "$code Error"
        }
        val body = JSONObject().put("error", message).toString()
        return newFixedLengthResponse(statusObj, "application/json; charset=utf-8", body)
    }

    private class ClosingInputStream(
        delegate: InputStream,
        private val call: Call,
        private val response: OkResponse,
    ) : FilterInputStream(delegate) {
        private var reachedEof = false
        private val closed = AtomicBoolean(false)

        override fun read(): Int {
            val b = super.read()
            if (b == -1) reachedEof = true
            return b
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            val n = super.read(b, off, len)
            if (n == -1) reachedEof = true
            return n
        }

        override fun close() {
            if (!closed.compareAndSet(false, true)) return
            if (!reachedEof) {
                try {
                    call.cancel()
                } catch (_: Exception) {
                }
            }
            try {
                super.close()
            } catch (_: Exception) {
            } finally {
                try {
                    response.close()
                } catch (_: Exception) {
                }
            }
        }
    }

    private class TeeCachingInputStream(
        delegate: InputStream,
        private val call: Call,
        private val response: OkResponse,
        private val maxCacheBytes: Int,
        private val onComplete: (ByteArray) -> Unit,
    ) : FilterInputStream(delegate) {
        private var buffer: ByteArrayOutputStream? = ByteArrayOutputStream(32 * 1024)
        private var overflowed = false
        private var completed = false
        private var reachedEof = false
        private val closed = AtomicBoolean(false)

        override fun read(): Int {
            val b = super.read()
            if (b == -1) {
                reachedEof = true
                finishEof()
            } else if (!overflowed) {
                val buf = buffer
                if (buf != null) {
                    if (buf.size() + 1 > maxCacheBytes) {
                        overflowed = true
                        buffer = null
                    } else {
                        buf.write(b)
                    }
                }
            }
            return b
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            val n = super.read(b, off, len)
            if (n == -1) {
                reachedEof = true
                finishEof()
            } else if (n > 0 && !overflowed) {
                val buf = buffer
                if (buf != null) {
                    if (buf.size() + n > maxCacheBytes) {
                        overflowed = true
                        buffer = null
                    } else {
                        buf.write(b, off, n)
                    }
                }
            }
            return n
        }

        private fun finishEof() {
            if (completed || overflowed) return
            completed = true
            val buf = buffer
            buffer = null
            if (buf != null && buf.size() > 0) {
                try {
                    onComplete(buf.toByteArray())
                } catch (_: Exception) {
                }
            }
        }

        override fun close() {
            if (!closed.compareAndSet(false, true)) return
            buffer = null
            if (!reachedEof) {
                try {
                    call.cancel()
                } catch (_: Exception) {
                }
            }
            try {
                super.close()
            } catch (_: Exception) {
            } finally {
                try {
                    response.close()
                } catch (_: Exception) {
                }
            }
        }
    }

    private class HeadTeeInputStream(
        delegate: InputStream,
        private val call: Call,
        private val response: OkResponse,
        private val maxHeadBytes: Int,
        private val totalSize: Long?,
        private val onHeadCaptured: (ByteArray) -> Unit,
    ) : FilterInputStream(delegate) {
        private var headBuf: ByteArrayOutputStream? = ByteArrayOutputStream(minOf(maxHeadBytes, 64 * 1024))
        private var captured = false
        private var reachedEof = false
        private val closed = AtomicBoolean(false)

        private fun captureIfReady(eof: Boolean) {
            if (eof) reachedEof = true
            if (captured) return
            val buf = headBuf ?: return
            val fullHead = buf.size() >= maxHeadBytes
            val completeSmall = eof && totalSize != null && buf.size().toLong() == totalSize
            if (fullHead || completeSmall) {
                captured = true
                headBuf = null
                try {
                    onHeadCaptured(buf.toByteArray())
                } catch (_: Exception) {
                }
            } else if (eof) {
                headBuf = null
            }
        }

        override fun read(): Int {
            val b = super.read()
            if (b == -1) {
                captureIfReady(true)
            } else if (!captured) {
                val buf = headBuf
                if (buf != null && buf.size() < maxHeadBytes) {
                    buf.write(b)
                    captureIfReady(false)
                }
            }
            return b
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            val n = super.read(b, off, len)
            if (n == -1) {
                captureIfReady(true)
            } else if (n > 0 && !captured) {
                val buf = headBuf
                if (buf != null) {
                    val remaining = maxHeadBytes - buf.size()
                    if (remaining > 0) {
                        buf.write(b, off, minOf(n, remaining))
                        captureIfReady(false)
                    }
                }
            }
            return n
        }

        override fun close() {
            if (!closed.compareAndSet(false, true)) return
            headBuf = null
            if (!reachedEof) {
                try {
                    call.cancel()
                } catch (_: Exception) {
                }
            }
            try {
                super.close()
            } catch (_: Exception) {
            } finally {
                try {
                    response.close()
                } catch (_: Exception) {
                }
            }
        }
    }

    private inner class DeferredTailInputStream(
        private val headLen: Long,
        private val effectiveEnd: Long,
        private val source: String,
        private val resolvedUrl: String,
        eagerStart: Boolean,
    ) : InputStream() {
        private val cancelled = AtomicBoolean(false)
        private val activeCallRef = AtomicReference<Call?>(null)
        private val handleRef = AtomicReference<VideoUpstreamHandle?>(null)
        private var tailStream: InputStream? = null
        private var initialized = false
        private var reachedEof = false
        private val tailFuture: Future<VideoUpstreamHandle?>? = if (eagerStart) {
            try {
                probeExecutor.submit(Callable {
                    if (cancelled.get()) return@Callable null
                    val h = openVideoUpstream(
                        resolvedUrl,
                        source,
                        "bytes=$headLen-$effectiveEnd",
                        activeCallRef = activeCallRef,
                        cancelled = cancelled
                    ) ?: return@Callable null
                    if (cancelled.get()) {
                        h.closeQuietly()
                        return@Callable null
                    }
                    if (!handleRef.compareAndSet(null, h)) {
                        h.closeQuietly()
                        return@Callable null
                    }
                    if (cancelled.get()) {
                        handleRef.getAndSet(null)?.closeQuietly()
                        return@Callable null
                    }
                    h
                })
            } catch (_: Exception) {
                null
            }
        } else {
            null
        }

        private fun ensureStream(): InputStream {
            if (cancelled.get()) throw IOException("Stream closed")
            tailStream?.let { return it }
            if (initialized) throw IOException("Tail stream unavailable")
            initialized = true

            val handle = if (tailFuture != null) {
                try {
                    tailFuture.get(15, TimeUnit.SECONDS)
                } catch (e: Exception) {
                    throw IOException("Tail upstream failed", e)
                }
            } else {
                val h = openVideoUpstream(
                    resolvedUrl,
                    source,
                    "bytes=$headLen-$effectiveEnd",
                    activeCallRef = activeCallRef,
                    cancelled = cancelled
                )
                if (h != null) {
                    if (cancelled.get() || !handleRef.compareAndSet(null, h)) {
                        h.closeQuietly()
                        throw IOException("Stream closed")
                    }
                    if (cancelled.get()) {
                        handleRef.getAndSet(null)?.closeQuietly()
                        throw IOException("Stream closed")
                    }
                }
                h
            } ?: throw IOException("Tail upstream returned null")

            if (cancelled.get()) {
                handleRef.getAndSet(null)?.closeQuietly()
                throw IOException("Stream closed")
            }

            val resp = handle.response
            val tailRange = (resp.header("Content-Range") ?: "").lowercase()
            val body = resp.body
            if (resp.code != 206 || !tailRange.startsWith("bytes $headLen-") || body == null) {
                handleRef.getAndSet(null)?.closeQuietly()
                videoHeadCache.remove("$source:$resolvedUrl")
                throw IOException("Invalid tail 206 response")
            }
            val s = body.byteStream()
            tailStream = s
            return s
        }

        override fun read(): Int {
            val b = ensureStream().read()
            if (b == -1) reachedEof = true
            return b
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            val n = ensureStream().read(b, off, len)
            if (n == -1) reachedEof = true
            return n
        }

        override fun close() {
            if (!cancelled.compareAndSet(false, true)) return
            if (!reachedEof) {
                activeCallRef.getAndSet(null)?.cancel()
            } else {
                activeCallRef.set(null)
            }
            tailFuture?.cancel(true)
            try {
                tailStream?.close()
            } catch (_: Exception) {
            }
            val handle = handleRef.getAndSet(null)
            if (handle != null) {
                if (reachedEof) {
                    try {
                        handle.response.close()
                    } catch (_: Exception) {
                    }
                } else {
                    handle.closeQuietly()
                }
            }
            // Extra safety: if future already completed before cancel(), ensure its handle is closed
            if (tailFuture != null && tailFuture.isDone && !tailFuture.isCancelled) {
                try {
                    val doneHandle = tailFuture.get()
                    if (doneHandle != null && doneHandle !== handle) {
                        doneHandle.closeQuietly()
                    }
                } catch (_: Exception) {
                }
            }
        }
    }

    companion object {
        const val SOCKET_IDLE_TIMEOUT_MS = 15_000
    }
}
