package com.kurobooru.app

import android.content.Context
import android.util.LruCache
import android.webkit.CookieManager
import fi.iki.elonen.NanoHTTPD
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response as OkResponse
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.FilterInputStream
import java.io.InputStream
import java.io.SequenceInputStream
import java.net.URI
import java.security.MessageDigest
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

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
            maxRequests = 80
            maxRequestsPerHost = 20
        })
        .connectionPool(ConnectionPool(20, 5, TimeUnit.MINUTES))
        .retryOnConnectionFailure(true)
        .followRedirects(false)
        .followSslRedirects(false)
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    private val videoOkHttp = OkHttpClient.Builder()
        .dispatcher(Dispatcher().apply {
            maxRequests = 32
            maxRequestsPerHost = 12
        })
        .connectionPool(ConnectionPool(12, 5, TimeUnit.MINUTES))
        .followRedirects(false)
        .followSslRedirects(false)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(45, TimeUnit.SECONDS)
        .build()

    private val probeExecutor = Executors.newCachedThreadPool()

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

    // 24 MB memory-bounded LRU cache for 768 KB pre-warmed video head chunks
    private val videoHeadCache = object : LruCache<String, CachedVideoHead>(24 * 1024 * 1024) {
        override fun sizeOf(key: String, value: CachedVideoHead): Int = value.bytes.size
    }
    private val headChunkBytes = 768 * 1024

    fun clearCaches() {
        videoHeadCache.evictAll()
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

    override fun serve(session: IHTTPSession): Response {
        val uri = session.uri ?: "/"
        return try {
            when {
                uri == "/__relay" -> handleRelay(session)
                uri == "/api/image" -> handleImage(session)
                uri == "/api/video-warm" -> handleVideoWarm(session)
                uri == "/api/video" -> handleVideo(session)
                else -> handleStaticAsset(uri)
            }
        } catch (t: Throwable) {
            jsonError(502, t.message ?: "Proxy error")
        }
    }

    override fun stop() {
        super.stop()
        probeExecutor.shutdownNow()
        okHttp.dispatcher.executorService.shutdown()
        videoOkHttp.dispatcher.executorService.shutdown()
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
                val okResp = okHttp.newCall(reqBuilder.build()).execute()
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

    fun interceptImageRequest(uri: android.net.Uri): android.webkit.WebResourceResponse? {
        val rawUrl = uri.getQueryParameter("url")?.trim() ?: return null
        val source = uri.getQueryParameter("source")?.trim()?.lowercase() ?: return null
        val rawMode = uri.getQueryParameter("mode")?.trim()?.lowercase()?.ifEmpty { "preview" } ?: "preview"
        val fallback = uri.getQueryParameter("fallback")?.trim()?.ifEmpty { null }

        if (source !in UrlSafety.VALID_BOARD_SOURCES) return null
        val mode = if (rawMode in setOf("preview", "full", "thumb")) rawMode else "preview"
        if (!UrlSafety.isAllowedMediaUrl(rawUrl, source)) return null
        if (fallback != null && !UrlSafety.isAllowedMediaUrl(fallback, source)) return null

        val cacheKey = "$source:$mode:$rawUrl"
        val now = System.currentTimeMillis()
        val cached = imageCache.get(cacheKey)
        if (cached != null && cached.expiresAt > now) {
            return android.webkit.WebResourceResponse(
                cached.contentType,
                null,
                200,
                "OK",
                mapOf("Cache-Control" to "public, max-age=86400, immutable"),
                ByteArrayInputStream(cached.bytes)
            )
        }

        val candidates = mutableListOf<String>()
        val resolvedCached = getResolvedCache(cacheKey)
        if (resolvedCached != null) {
            candidates.add(resolvedCached)
        } else if ((source == "rule34" || source == "gelbooru") && rawUrl.contains("/thumbnails/") && mode != "thumb") {
            val derived = UrlSafety.deriveBooruHighResCandidates(rawUrl, mode)
            val highResCandidates = if (derived.size > 1) derived.dropLast(1) else emptyList()
            val winner = probeFirstValid(highResCandidates) { probeImageCandidate(it, source) }
            if (winner != null) candidates.add(winner)
            candidates.add(rawUrl)
        } else {
            candidates.add(rawUrl)
        }
        if (fallback != null && fallback !in candidates) {
            candidates.add(fallback)
        }

        for (candidate in candidates) {
            var currentUrl = candidate
            for (hop in 0 until 3) {
                if (!UrlSafety.isAllowedMediaUrl(currentUrl, source)) break
                val reqBuilder = Request.Builder()
                    .url(currentUrl)
                    .get()
                    .header("User-Agent", effectiveUserAgent(source))
                    .header("Referer", UrlSafety.refererFor(source))
                    .header("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8")
                if (source == "allthefallen") {
                    browserCookieFor(currentUrl)?.let { reqBuilder.header("Cookie", it) }
                }
                val okResp = try {
                    okHttp.newCall(reqBuilder.build()).execute()
                } catch (_: Exception) {
                    break
                }
                if (okResp.code in 300..399) {
                    val loc = okResp.header("Location")
                    okResp.close()
                    if (loc.isNullOrBlank()) break
                    currentUrl = resolveRelativeUrl(currentUrl, loc) ?: break
                    continue
                }
                val ct = (okResp.header("Content-Type") ?: "").lowercase()
                if (!okResp.isSuccessful || !ct.startsWith("image/")) {
                    okResp.close()
                    break
                }
                val cl = okResp.header("Content-Length")?.toLongOrNull() ?: -1L
                if (cl > 25L * 1024 * 1024) {
                    okResp.close()
                    break
                }
                val body = okResp.body
                if (body == null) {
                    okResp.close()
                    break
                }
                val mime = okResp.header("Content-Type") ?: "image/jpeg"
                val shouldStream = (mode == "full" && (cl < 0L || cl > 384L * 1024)) || cl > 384L * 1024
                if (shouldStream) {
                    setResolvedCache(cacheKey, candidate)
                    val stream = ClosingInputStream(body.byteStream(), okResp)
                    return android.webkit.WebResourceResponse(
                        mime,
                        null,
                        200,
                        "OK",
                        mapOf("Cache-Control" to "public, max-age=86400, immutable"),
                        stream
                    )
                }
                val bytes = try {
                    okResp.use { it.body?.bytes() }
                } catch (_: Exception) {
                    null
                } ?: break
                if (bytes.isEmpty() || bytes.size > 20 * 1024 * 1024) break

                val etag = "\"${sha1Short("$currentUrl:${bytes.size}")}\""
                val img = CachedImage(
                    bytes = bytes,
                    contentType = mime,
                    etag = etag,
                    expiresAt = System.currentTimeMillis() + 15 * 60 * 1000L
                )
                if (bytes.size <= 2 * 1024 * 1024) {
                    imageCache.put(cacheKey, img)
                }
                setResolvedCache(cacheKey, candidate)
                return android.webkit.WebResourceResponse(
                    mime,
                    null,
                    200,
                    "OK",
                    mapOf("Cache-Control" to "public, max-age=86400, immutable"),
                    ByteArrayInputStream(bytes)
                )
            }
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
            val derived = UrlSafety.deriveBooruHighResCandidates(rawUrl, mode)
            val highResCandidates = if (derived.size > 1) derived.dropLast(1) else emptyList()
            val winner = probeFirstValid(highResCandidates) { probeImageCandidate(it, source) }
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
            val okResp = try {
                okHttp.newCall(reqBuilder.build()).execute()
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

            // Stream full-size or large (>384KB) images directly to WebView for instant progressive paint
            val shouldStream = (mode == "full" && (cl < 0L || cl > 384L * 1024)) || cl > 384L * 1024
            if (shouldStream) {
                val stream = ClosingInputStream(body.byteStream(), okResp)
                val resp = if (cl >= 0L) {
                    newFixedLengthResponse(Response.Status.OK, mime, stream, cl)
                } else {
                    newChunkedResponse(Response.Status.OK, mime, stream)
                }
                resp.addHeader("Cache-Control", "public, max-age=86400, immutable")
                return resp
            }

            // Small preview/thumbnail: buffer and keep in LRU memory cache
            val bytes = try {
                okResp.use { it.body?.bytes() }
            } catch (_: Exception) {
                null
            } ?: return null
            if (bytes.isEmpty() || bytes.size > 20 * 1024 * 1024) return null

            val etag = "\"${sha1Short("$currentUrl:${bytes.size}")}\""
            val img = CachedImage(
                bytes = bytes,
                contentType = mime,
                etag = etag,
                expiresAt = System.currentTimeMillis() + 15 * 60 * 1000L
            )
            if (bytes.size <= 2 * 1024 * 1024) {
                imageCache.put(cacheKey, img)
            }
            if (session.headers["if-none-match"] == etag) {
                val r = newFixedLengthResponse(Response.Status.NOT_MODIFIED, img.contentType, "")
                r.addHeader("ETag", etag)
                r.addHeader("Cache-Control", "public, max-age=86400, immutable")
                return r
            }
            return buildImageResponse(img)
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

    private fun probeImageCandidate(url: String, source: String): Boolean {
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
            val req = reqBuilder.build()
            okHttp.newCall(req).execute().use { res ->
                val ct = (res.header("Content-Type") ?: "").lowercase()
                val len = res.header("Content-Length")?.toLongOrNull() ?: 0L
                res.isSuccessful && ct.startsWith("image/") && len <= 20L * 1024 * 1024
            }
        } catch (_: Exception) {
            false
        }
    }

    // ── /api/video-warm & /api/video: Range-capable streaming proxy with 768 KB head-chunk cache ──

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

    private fun openVideoUpstream(
        resolvedUrl: String,
        source: String,
        rangeHeader: String?,
    ): Pair<OkResponse, String>? {
        fun buildReq(targetUrl: String): Request {
            val reqBuilder = Request.Builder()
                .url(targetUrl)
                .get()
                .header("User-Agent", effectiveUserAgent(source))
                .header("Referer", UrlSafety.refererFor(source))
                .header("Accept", "video/mp4,video/webm,video/*;q=0.9,*/*;q=0.5")
            if (source == "allthefallen") {
                browserCookieFor(targetUrl)?.let { reqBuilder.header("Cookie", it) }
            }
            if (rangeHeader != null) {
                reqBuilder.header("Range", rangeHeader)
            }
            return reqBuilder.build()
        }

        // Fast path: skip 302 redirect chains using cached CDN URL
        val cachedFinal = getRedirectCache(source, resolvedUrl)
        if (cachedFinal != null && cachedFinal != resolvedUrl && UrlSafety.isAllowedMediaUrl(cachedFinal, source)) {
            try {
                val directResp = videoOkHttp.newCall(buildReq(cachedFinal)).execute()
                if (directResp.isSuccessful || directResp.code == 206 || directResp.code == 416) {
                    return Pair(directResp, cachedFinal)
                }
                directResp.close()
                deleteRedirectCache(source, resolvedUrl)
            } catch (_: Exception) {
                deleteRedirectCache(source, resolvedUrl)
            }
        }

        var currentUrl = resolvedUrl
        for (hop in 0 until 4) {
            if (!UrlSafety.isAllowedMediaUrl(currentUrl, source)) return null
            val okResp = try {
                videoOkHttp.newCall(buildReq(currentUrl)).execute()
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
            if ((okResp.isSuccessful || okResp.code == 206) && currentUrl != resolvedUrl) {
                setRedirectCache(source, resolvedUrl, currentUrl)
            }
            return Pair(okResp, currentUrl)
        }
        return null
    }

    private fun warmVideoHead(resolvedUrl: String, source: String): Boolean {
        if (getVideoHeadCache(source, resolvedUrl) != null) return true
        val pair = openVideoUpstream(resolvedUrl, source, "bytes=0-${headChunkBytes - 1}") ?: return false
        val (okResp, finalUrl) = pair
        okResp.use { res ->
            if (!res.isSuccessful && res.code != 206) return false
            val ctRaw = (res.header("Content-Type") ?: "").lowercase()
            if (!ctRaw.startsWith("video/") && ctRaw != "application/octet-stream") return false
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
            val bodyStream = res.body?.byteStream() ?: return false
            val buf = ByteArray(headChunkBytes)
            var offset = 0
            while (offset < headChunkBytes) {
                val n = bodyStream.read(buf, offset, headChunkBytes - offset)
                if (n <= 0) break
                offset += n
            }
            if (offset <= 0) return false
            // If server ignored Range (200 OK) and file is larger than our cap, don't cache partial without totalSize
            val bytes = if (offset == buf.size) buf else buf.copyOf(offset)
            if (res.code == 206 || (totalSize != null && offset.toLong() == totalSize)) {
                videoHeadCache.put(
                    "$source:$resolvedUrl",
                    CachedVideoHead(
                        bytes = bytes,
                        contentType = finalMime,
                        totalSize = totalSize,
                        expiresAt = System.currentTimeMillis() + 8 * 60 * 1000L
                    )
                )
            }
            return true
        }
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
        val json = JSONObject().put("ok", true).put("ready", resolved != null || warmed).toString()
        val resp = newFixedLengthResponse(Response.Status.OK, "application/json", json)
        resp.addHeader("Cache-Control", "private, max-age=300")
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

        val rawRange = session.headers["range"]?.trim()
        val parsedRange = parseByteRange(rawRange)
        val rangeHeader = if (rawRange != null && parsedRange != null) rawRange else null

        // Fast path: serve immediately from 768 KB head-chunk cache, stitching verified 206 tail if needed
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
                resp.addHeader("Cache-Control", "public, max-age=1800")
                return resp
            }

            if (totalSize != null && headLen < totalSize) {
                val effectiveEnd = if (requestedEnd != null) {
                    minOf(requestedEnd, totalSize - 1L)
                } else {
                    totalSize - 1L
                }
                val tailPair = openVideoUpstream(resolvedUrl, source, "bytes=$headLen-$effectiveEnd")
                if (tailPair != null) {
                    val (tailResp, _) = tailPair
                    val tailRange = (tailResp.header("Content-Range") ?: "").lowercase()
                    val tailBody = tailResp.body
                    if (tailResp.code == 206 && tailRange.startsWith("bytes $headLen-") && tailBody != null) {
                        val startIdx = parsedRange.start.toInt()
                        val headSliceLen = (headLen - parsedRange.start).toInt()
                        val totalOutLen = effectiveEnd - parsedRange.start + 1L
                        val stitched = SequenceInputStream(
                            ByteArrayInputStream(cachedHead.bytes, startIdx, headSliceLen),
                            ClosingInputStream(tailBody.byteStream(), tailResp)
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
                        resp.addHeader("Cache-Control", "public, max-age=1800")
                        return resp
                    } else {
                        tailResp.close()
                    }
                }
            }
        }

        val pair = openVideoUpstream(resolvedUrl, source, rangeHeader)
            ?: return jsonError(502, "Video stream error")
        val (okResp, finalUrl) = pair

        val ctRaw = (okResp.header("Content-Type") ?: "").lowercase()
        if (!okResp.isSuccessful && okResp.code != 206) {
            val code = okResp.code
            okResp.close()
            val st = if (code == 416) Response.Status.RANGE_NOT_SATISFIABLE else Response.Status.NOT_FOUND
            return newFixedLengthResponse(st, "text/plain", "")
        }
        if (!ctRaw.startsWith("video/") && ctRaw != "application/octet-stream") {
            okResp.close()
            return newFixedLengthResponse(Response.Status.UNSUPPORTED_MEDIA_TYPE, "text/plain", "")
        }

        val finalMime = when {
            ctRaw.startsWith("video/") -> ctRaw
            finalUrl.lowercase().contains(".webm") -> "video/webm"
            else -> "video/mp4"
        }

        val body = okResp.body
        if (body == null) {
            okResp.close()
            return newFixedLengthResponse(Response.Status.NOT_FOUND, "text/plain", "")
        }

        val wrappedStream = ClosingInputStream(body.byteStream(), okResp)
        val status = if (okResp.code == 206) Response.Status.PARTIAL_CONTENT else Response.Status.OK
        val contentLength = okResp.header("Content-Length")?.toLongOrNull()

        val resp = if (contentLength != null && contentLength >= 0L) {
            newFixedLengthResponse(status, finalMime, wrappedStream, contentLength)
        } else {
            newChunkedResponse(status, finalMime, wrappedStream)
        }

        resp.addHeader("Accept-Ranges", okResp.header("Accept-Ranges") ?: "bytes")
        okResp.header("Content-Range")?.let { resp.addHeader("Content-Range", it) }
        resp.addHeader("Cache-Control", "public, max-age=1800")
        return resp
    }

    private fun resolveVideoMediaUrl(rawUrl: String, source: String, quality: String = "max"): String? {
        if (!UrlSafety.isAllowedMediaUrl(rawUrl, source)) return null
        val normQuality = quality.trim().lowercase().ifEmpty { "max" }

        if (source == "rule34video" && r34vPageRe.containsMatchIn(rawUrl)) {
            val now = System.currentTimeMillis()
            val cachedQualities = videoQualitiesCache[rawUrl]
            val variants = if (cachedQualities != null && cachedQualities.expiresAt > now) {
                cachedQualities.variants
            } else {
                fetchRule34VideoQualities(rawUrl)?.also { list ->
                    if (videoQualitiesCache.size > 600) videoQualitiesCache.clear()
                    videoQualitiesCache[rawUrl] = CachedQualities(list, now + 15 * 60 * 1000L)
                }
            }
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

        val candidates = UrlSafety.deriveBooruVideoCandidates(rawUrl, source)
        if (candidates.size == 1) {
            setResolvedCache(cacheKey, candidates[0])
            return candidates[0]
        }
        if (candidates.size > 1) {
            val winner = probeFirstValid(candidates) { probeVideoCandidate(it, source) }
            if (winner != null) {
                setResolvedCache(cacheKey, winner)
                return winner
            }
        }
        return null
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
            okHttp.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return null
                val html = res.body?.string() ?: return null
                val list = UrlSafety.extractRule34VideoQualities(html)
                if (list.isEmpty()) null else list
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun probeVideoCandidate(url: String, source: String): Boolean {
        if (!UrlSafety.isAllowedMediaUrl(url, source)) return false
        return try {
            val req = Request.Builder()
                .url(url)
                .head()
                .header("User-Agent", UrlSafety.userAgentFor(source))
                .header("Referer", UrlSafety.refererFor(source))
                .header("Accept", "video/mp4,video/webm,video/*")
                .build()
            okHttp.newCall(req).execute().use { res ->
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
        }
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
        val bootScript = "<script>window.__KUROBOORU_ANDROID__=true;$accentSnippet</script>"
        val injected = if (rawHtml.contains("<head>")) {
            rawHtml.replaceFirst("<head>", "<head>\n    $bootScript")
        } else {
            bootScript + rawHtml
        }
        val resp = newFixedLengthResponse(Response.Status.OK, "text/html; charset=utf-8", injected)
        resp.addHeader("Cache-Control", "no-store")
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

    private fun probeFirstValid(candidates: List<String>, check: (String) -> Boolean): String? {
        if (candidates.isEmpty()) return null
        val futures = candidates.map { c -> probeExecutor.submit(Callable { check(c) }) }
        for (i in candidates.indices) {
            val ok = try {
                futures[i].get(5, TimeUnit.SECONDS)
            } catch (_: Exception) {
                false
            }
            if (ok) return candidates[i]
        }
        return null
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
        private val response: OkResponse,
    ) : FilterInputStream(delegate) {
        override fun close() {
            try {
                super.close()
            } finally {
                response.close()
            }
        }
    }
}
