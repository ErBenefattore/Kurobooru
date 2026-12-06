package com.kurobooru.app

import java.net.URI

object UrlSafety {
    const val BROWSER_UA =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
    const val DANBOORU_UA = "Kurobooru/1.0 (multi-board browser)"

    val VALID_BOARD_SOURCES = setOf("danbooru", "paheal", "rule34", "gelbooru", "tbib", "allthefallen", "rule34video")

    val REFERER_BY_SOURCE = mapOf(
        "danbooru" to "https://danbooru.donmai.us/",
        "paheal" to "https://rule34.paheal.net/",
        "rule34" to "https://rule34.xxx/",
        "gelbooru" to "https://gelbooru.com/",
        "tbib" to "https://tbib.org/",
        "allthefallen" to "https://booru.allthefallen.moe/",
        "rule34video" to "https://rule34video.com/",
    )

    private val ALLOWED_SUFFIXES_BY_SOURCE = mapOf(
        "danbooru" to listOf("donmai.us"),
        "paheal" to listOf("paheal.net", "paheal-cdn.net"),
        "rule34" to listOf("rule34.xxx"),
        "gelbooru" to listOf("gelbooru.com"),
        "tbib" to listOf("tbib.org"),
        "allthefallen" to listOf("allthefallen.moe"),
        "rule34video" to listOf("rule34video.com", "boomio-cdn.com"),
    )

    private val ALL_ALLOWED_SUFFIXES = listOf(
        "donmai.us",
        "paheal.net",
        "paheal-cdn.net",
        "rule34.xxx",
        "gelbooru.com",
        "tbib.org",
        "allthefallen.moe",
        "rule34video.com",
        "boomio-cdn.com",
    )

    private val IP_LITERAL_RE = Regex("""^(?:\d{1,3}(?:\.\d{1,3}){3}|\[?[0-9a-fA-F:]+\]?)$""")
    private val THUMB_RE = Regex(
        """^(https://[^/]+)/thumbnails/([^/]+)/([^/]+)/thumbnail_([a-f0-9]+)\.[a-z0-9]+$""",
        RegexOption.IGNORE_CASE
    )
    private val VIDEO_EXT_RE = Regex("""\.(?:mp4|webm|m4v)(?:[?#]|/|$)""", RegexOption.IGNORE_CASE)
    private val R34V_MP4_RE = Regex(
        """(video_(?:alt_)?url\d*)\s*:\s*['"](https://rule34video\.com/get_file/[^'"]+)['"]""",
        RegexOption.IGNORE_CASE
    )
    private val R34V_TEXT_RE = Regex(
        """(video_(?:alt_)?url\d*)_text\s*:\s*['"]([^'"]+)['"]""",
        RegexOption.IGNORE_CASE
    )
    private val DEC_ENTITY_RE = Regex("""&#(\d+);""")

    data class VideoQualityVariant(val id: String, val label: String, val height: Int, val url: String)

    fun isAllowedMediaUrl(rawUrl: String?, source: String? = null): Boolean {
        if (rawUrl.isNullOrBlank() || rawUrl.length > 2048) return false
        val parsed = try {
            URI(rawUrl)
        } catch (_: Exception) {
            return false
        }
        if (!"https".equals(parsed.scheme, ignoreCase = true)) return false
        if (!parsed.userInfo.isNullOrEmpty()) return false
        if (parsed.port != -1 && parsed.port != 443) return false

        val host = parsed.host?.lowercase() ?: return false
        if (host.isEmpty() || host == "localhost" || host.endsWith(".local") || IP_LITERAL_RE.matches(host)) {
            return false
        }

        val suffixes = if (source != null) {
            ALLOWED_SUFFIXES_BY_SOURCE[source] ?: return false
        } else {
            ALL_ALLOWED_SUFFIXES
        }

        return suffixes.any { suffix -> host == suffix || host.endsWith(".$suffix") }
    }

    fun userAgentFor(source: String): String =
        if (source == "danbooru") DANBOORU_UA else BROWSER_UA

    fun refererFor(source: String): String =
        REFERER_BY_SOURCE[source] ?: "https://danbooru.donmai.us/"

    fun deriveBooruHighResCandidates(thumbUrl: String, mode: String): List<String> {
        if (mode == "thumb") return listOf(thumbUrl)
        val match = THUMB_RE.matchEntire(thumbUrl) ?: return listOf(thumbUrl)
        val origin = match.groupValues[1]
        val dir1 = match.groupValues[2]
        val dir2 = match.groupValues[3]
        val hash = match.groupValues[4]

        val sampleJpg = "$origin/samples/$dir1/$dir2/sample_$hash.jpg"
        val imgJpg = "$origin/images/$dir1/$dir2/$hash.jpg"
        val imgPng = "$origin/images/$dir1/$dir2/$hash.png"
        val imgJpeg = "$origin/images/$dir1/$dir2/$hash.jpeg"
        val imgWebp = "$origin/images/$dir1/$dir2/$hash.webp"

        return if (mode == "full") {
            listOf(imgJpg, imgPng, imgJpeg, imgWebp, sampleJpg, thumbUrl)
        } else {
            listOf(sampleJpg, imgJpg, imgPng, imgJpeg, imgWebp, thumbUrl)
        }
    }

    fun deriveBooruVideoCandidates(rawUrl: String, source: String): List<String> {
        if (VIDEO_EXT_RE.containsMatchIn(rawUrl)) return listOf(rawUrl)
        if (source == "paheal" && isAllowedMediaUrl(rawUrl, "paheal")) return listOf(rawUrl)

        val match = THUMB_RE.matchEntire(rawUrl) ?: return emptyList()
        val origin = match.groupValues[1]
        val dir1 = match.groupValues[2]
        val dir2 = match.groupValues[3]
        val hash = match.groupValues[4]

        return when (source) {
            "rule34" -> listOf(
                "https://api-cdn-mp4.rule34.xxx/images/$dir1/$dir2/$hash.mp4",
                "https://api-cdn-mp4.rule34.xxx/images/$dir1/$dir2/$hash.webm",
                "$origin/images/$dir1/$dir2/$hash.mp4",
                "$origin/images/$dir1/$dir2/$hash.webm",
            )
            "gelbooru" -> listOf(
                "https://video-cdn3.gelbooru.com/images/$dir1/$dir2/$hash.mp4",
                "https://video-cdn3.gelbooru.com/images/$dir1/$dir2/$hash.webm",
                "$origin/images/$dir1/$dir2/$hash.mp4",
                "$origin/images/$dir1/$dir2/$hash.webm",
            )
            else -> emptyList()
        }
    }

    fun decodeHtmlEntities(input: String): String {
        val basic = input
            .replace("&amp;", "&")
            .replace("&quot;", "\"")
            .replace("&#039;", "'")
            .replace("&#39;", "'")
            .replace("&apos;", "'")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
        return DEC_ENTITY_RE.replace(basic) { mr ->
            val code = mr.groupValues[1].toIntOrNull()
            if (code != null && Character.isValidCodePoint(code)) {
                String(Character.toChars(code))
            } else {
                mr.value
            }
        }
    }

    private fun inferVideoHeight(url: String, hint: String?): Int {
        val combined = "${hint ?: ""} $url".lowercase()
        return when {
            Regex("""(?:2160p?|4k|uhd)""").containsMatchIn(combined) -> 2160
            Regex("""(?:1440p?|2k)""").containsMatchIn(combined) -> 1440
            Regex("""1080p?""").containsMatchIn(combined) -> 1080
            Regex("""720p?""").containsMatchIn(combined) -> 720
            Regex("""480p?""").containsMatchIn(combined) -> 480
            Regex("""360p?""").containsMatchIn(combined) -> 360
            Regex("""240p?""").containsMatchIn(combined) -> 240
            else -> {
                val generic = Regex("""(?:_|/|\b)(\d{3,4})p(?:\b|_|\.)""").find(combined)
                val h = generic?.groupValues?.get(1)?.toIntOrNull()
                if (h != null && h in 144..4320) h else 0
            }
        }
    }

    private fun formatQualityLabel(height: Int, fallbackLabel: String?): Pair<String, String> = when {
        height >= 2160 -> "2160p" to "2160p 4K"
        height >= 1440 -> "1440p" to "1440p"
        height >= 1080 -> "1080p" to "1080p"
        height >= 720 -> "720p" to "720p"
        height >= 480 -> "480p" to "480p"
        height >= 360 -> "360p" to "360p"
        height > 0 -> "${height}p" to "${height}p"
        else -> "original" to (fallbackLabel?.trim()?.ifEmpty { null } ?: "Original")
    }

    fun extractRule34VideoQualities(html: String): List<VideoQualityVariant> {
        val textLabels = HashMap<String, String>()
        for (m in R34V_TEXT_RE.findAll(html)) {
            textLabels[m.groupValues[1].lowercase()] = decodeHtmlEntities(m.groupValues[2]).trim()
        }

        val variants = mutableListOf<VideoQualityVariant>()
        val seenUrls = mutableSetOf<String>()
        val seenIds = mutableSetOf<String>()
        for (match in R34V_MP4_RE.findAll(html)) {
            val key = match.groupValues[1].lowercase()
            val cleaned = decodeHtmlEntities(match.groupValues[2]).trim()
            if (!isAllowedMediaUrl(cleaned, "rule34video") || !seenUrls.add(cleaned)) continue
            val hint = textLabels[key]
            val height = inferVideoHeight(cleaned, hint)
            val (id, label) = formatQualityLabel(height, hint)
            if (!seenIds.add(id)) continue
            variants.add(VideoQualityVariant(id, label, height, cleaned))
        }
        return variants.sortedByDescending { it.height }
    }

    fun mp4NeedsTailMoov(head: ByteArray, totalSize: Long?): Boolean {
        if (totalSize == null || totalSize <= head.size.toLong() || head.size < 16) return false
        // Check for 'ftyp' box at offset 4..7
        if (head[4] != 'f'.code.toByte() || head[5] != 't'.code.toByte() ||
            head[6] != 'y'.code.toByte() || head[7] != 'p'.code.toByte()
        ) {
            return false
        }
        var offset = 0L
        var sawMdatExtendingPastHead = false
        while (offset + 8L <= head.size.toLong()) {
            val i = offset.toInt()
            val size32 = ((head[i].toLong() and 0xFF) shl 24) or
                ((head[i + 1].toLong() and 0xFF) shl 16) or
                ((head[i + 2].toLong() and 0xFF) shl 8) or
                (head[i + 3].toLong() and 0xFF)
            val isMoov = head[i + 4] == 'm'.code.toByte() && head[i + 5] == 'o'.code.toByte() &&
                head[i + 6] == 'o'.code.toByte() && head[i + 7] == 'v'.code.toByte()
            if (isMoov) return false

            val boxSize: Long = when (size32) {
                0L -> totalSize - offset
                1L -> {
                    if (offset + 16L > head.size.toLong()) break
                    var s = 0L
                    for (b in 8 until 16) {
                        s = (s shl 8) or (head[i + b].toLong() and 0xFF)
                    }
                    s
                }
                else -> size32
            }
            if (boxSize < 8L) break
            val isMdat = head[i + 4] == 'm'.code.toByte() && head[i + 5] == 'd'.code.toByte() &&
                head[i + 6] == 'a'.code.toByte() && head[i + 7] == 't'.code.toByte()
            if (isMdat && offset + boxSize > head.size.toLong()) {
                sawMdatExtendingPastHead = true
            }
            offset += boxSize
        }
        return sawMdatExtendingPastHead
    }

    fun pickRule34VideoQuality(
        qualities: List<VideoQualityVariant>,
        preferredQuality: String = "max",
    ): String? {
        if (qualities.isEmpty()) return null
        val pref = preferredQuality.trim().lowercase()
        if (pref.isEmpty() || pref == "max" || pref == "auto") {
            return qualities.first().url
        }
        qualities.firstOrNull { it.id.equals(pref, ignoreCase = true) }?.let { return it.url }
        val targetHeight = Regex("""^(\d{3,4})p?$""").matchEntire(pref)?.groupValues?.get(1)?.toIntOrNull()
        if (targetHeight != null && targetHeight > 0) {
            return qualities.firstOrNull { it.height == targetHeight }?.url
                ?: qualities.firstOrNull { it.height in 1..targetHeight }?.url
                ?: qualities.last().url
        }
        return qualities.first().url
    }

    fun extractRule34VideoBestMp4(html: String, preferredQuality: String = "max"): String? {
        return pickRule34VideoQuality(extractRule34VideoQualities(html), preferredQuality)
    }
}
