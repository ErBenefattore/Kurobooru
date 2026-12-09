package com.kurobooru.app

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.app.DownloadManager
import android.app.KeyguardManager
import android.content.ContentValues
import android.content.Intent
import android.graphics.Color
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.MediaStore
import android.provider.Settings
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.DownloadListener
import android.webkit.JavascriptInterface
import android.webkit.URLUtil
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : AppCompatActivity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private var proxyServer: LocalProxyServer? = null
    private var serverPort: Int = PREFERRED_PORT

    private var customFullscreenView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private var backCallback: OnBackPressedCallback? = null
    private lateinit var deviceAuthLauncher: ActivityResultLauncher<Intent>
    private lateinit var installPermissionLauncher: ActivityResultLauncher<Intent>
    @Volatile
    private var pendingInstallApkFile: File? = null
    private val updateDownloadInProgress = AtomicBoolean(false)

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val prefs = getSharedPreferences("kurobooru_prefs", MODE_PRIVATE)
        if (prefs.getBoolean("privacy_mode", false)) {
            window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }

        deviceAuthLauncher = registerForActivityResult(
            ActivityResultContracts.StartActivityForResult()
        ) { result ->
            val ok = result.resultCode == Activity.RESULT_OK
            webView.evaluateJavascript(
                "window.__kurobooruOnDeviceUnlocked && window.__kurobooruOnDeviceUnlocked($ok);",
                null
            )
        }

        installPermissionLauncher = registerForActivityResult(
            ActivityResultContracts.StartActivityForResult()
        ) {
            val apk = pendingInstallApkFile
            if (apk != null && apk.exists()) {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || packageManager.canRequestPackageInstalls()) {
                    pendingInstallApkFile = null
                    launchApkInstaller(apk)
                } else {
                    emitUpdateProgress(100, "error", "Install permission not granted")
                }
            }
        }

        WindowCompat.setDecorFitsSystemWindows(window, false)
        @Suppress("DEPRECATION")
        window.statusBarColor = Color.parseColor("#0D1510")
        @Suppress("DEPRECATION")
        window.navigationBarColor = Color.parseColor("#0D1510")
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        val accentHex = readAndroidDynamicAccentHex()
        val realWebViewUa = try {
            WebSettings.getDefaultUserAgent(this)
        } catch (_: Exception) {
            null
        }
        startLocalProxy(accentHex, realWebViewUa)

        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#0D1510"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        webView = object : WebView(this) {
            override fun performHapticFeedback(feedbackConstant: Int): Boolean {
                if (
                    feedbackConstant == HapticFeedbackConstants.LONG_PRESS ||
                    feedbackConstant == HapticFeedbackConstants.CONTEXT_CLICK
                ) {
                    return false
                }
                return super.performHapticFeedback(feedbackConstant)
            }

            override fun performHapticFeedback(feedbackConstant: Int, flags: Int): Boolean {
                if (
                    feedbackConstant == HapticFeedbackConstants.LONG_PRESS ||
                    feedbackConstant == HapticFeedbackConstants.CONTEXT_CLICK
                ) {
                    return false
                }
                return super.performHapticFeedback(feedbackConstant, flags)
            }
        }.apply {
            setBackgroundColor(Color.parseColor("#0D1510"))
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            overScrollMode = View.OVER_SCROLL_NEVER
        }

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, insets ->
            val sysBars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            if (customFullscreenView == null) {
                view.setPadding(
                    sysBars.left,
                    sysBars.top,
                    sysBars.right,
                    maxOf(sysBars.bottom, ime.bottom)
                )
            } else {
                view.setPadding(0, 0, 0, 0)
            }
            WindowInsetsCompat.CONSUMED
        }

        configureWebView(webView)
        rootContainer.addView(webView)
        setContentView(rootContainer)

        setupBackNavigation()

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
        } else {
            webView.loadUrl("http://127.0.0.1:$serverPort/")
        }
    }

    private fun startLocalProxy(accentHex: String?, webViewUserAgent: String?) {
        for (candidatePort in PREFERRED_PORT..(PREFERRED_PORT + 10)) {
            val candidate = LocalProxyServer(applicationContext, candidatePort, accentHex, webViewUserAgent)
            try {
                candidate.start(LocalProxyServer.SOCKET_IDLE_TIMEOUT_MS, false)
                candidate.startWorkers()
                proxyServer = candidate
                serverPort = candidatePort
                return
            } catch (_: Exception) {
                try {
                    candidate.stop()
                } catch (_: Exception) {
                }
            }
        }
        val fallback = LocalProxyServer(applicationContext, 0, accentHex, webViewUserAgent)
        fallback.start(LocalProxyServer.SOCKET_IDLE_TIMEOUT_MS, false)
        fallback.startWorkers()
        proxyServer = fallback
        serverPort = fallback.listeningPort
    }

    private fun readAndroidDynamicAccentHex(): String? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return null
        return try {
            val colorInt = ContextCompat.getColor(this, android.R.color.system_accent1_500)
            String.format("#%06X", 0xFFFFFF and colorInt)
        } catch (_: Exception) {
            null
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView(view: WebView) {
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            useWideViewPort = true
            loadWithOverviewMode = true
            builtInZoomControls = false
            displayZoomControls = false
            setSupportZoom(false)
            cacheMode = WebSettings.LOAD_DEFAULT
        }

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, true)
        view.addJavascriptInterface(NativeBridge(), "KurobooruNative")

        view.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                wv: WebView?,
                request: WebResourceRequest?
            ): android.webkit.WebResourceResponse? {
                val uri = request?.url
                if (
                    request?.method == "GET" &&
                    uri != null &&
                    uri.host == "127.0.0.1" &&
                    uri.path == "/api/image" &&
                    proxyServer?.ownsPort(uri.port) == true
                ) {
                    proxyServer?.interceptMemoryCachedImage(uri)?.let { return it }
                }
                return super.shouldInterceptRequest(wv, request)
            }

            override fun shouldOverrideUrlLoading(
                wv: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return false
                val host = uri.host ?: return false
                if (host == "127.0.0.1" && proxyServer?.ownsPort(uri.port) == true) {
                    return false
                }
                // Open external board/post links in the user's browser
                if (uri.scheme == "http" || uri.scheme == "https") {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                    } catch (_: Exception) {
                    }
                    return true
                }
                return false
            }
        }

        view.webChromeClient = object : WebChromeClient() {
            override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                if (view == null) return
                if (customFullscreenView != null) {
                    callback?.onCustomViewHidden()
                    return
                }
                customFullscreenView = view
                customViewCallback = callback
                rootContainer.setPadding(0, 0, 0, 0)
                rootContainer.addView(
                    view,
                    FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.MATCH_PARENT
                    )
                )
                webView.visibility = View.GONE
                WindowInsetsControllerCompat(window, window.decorView).apply {
                    hide(WindowInsetsCompat.Type.systemBars())
                    systemBarsBehavior =
                        WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                }
            }

            override fun onHideCustomView() {
                exitCustomFullscreenView()
            }
        }

        view.setDownloadListener(DownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            try {
                val req = DownloadManager.Request(Uri.parse(url))
                req.setMimeType(mimeType)
                req.addRequestHeader("User-Agent", userAgent)
                val filename = URLUtil.guessFileName(url, contentDisposition, mimeType)
                req.setTitle(filename)
                req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, filename)
                val dm = getSystemService(DOWNLOAD_SERVICE) as DownloadManager
                dm.enqueue(req)
                Toast.makeText(this, "Downloading $filename", Toast.LENGTH_SHORT).show()
            } catch (_: Exception) {
                Toast.makeText(this, "Unable to start download", Toast.LENGTH_SHORT).show()
            }
        })
    }

    private fun exitCustomFullscreenView() {
        val fsView = customFullscreenView ?: return
        rootContainer.removeView(fsView)
        customFullscreenView = null
        customViewCallback?.onCustomViewHidden()
        customViewCallback = null
        webView.visibility = View.VISIBLE
        WindowInsetsControllerCompat(window, window.decorView)
            .show(WindowInsetsCompat.Type.systemBars())
        ViewCompat.requestApplyInsets(rootContainer)
    }

    override fun onResume() {
        super.onResume()
        // Ensure back gesture callback stays active after returning from background
        backCallback?.isEnabled = true
    }

    private fun setupBackNavigation() {
        val cb = object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (customFullscreenView != null) {
                    exitCustomFullscreenView()
                    return
                }
                val js = """
                    (function(){
                        try {
                            if (typeof window.__kurobooruHandleBack === 'function' && window.__kurobooruHandleBack()) {
                                return 'true';
                            }
                            if (document.querySelector('[role="dialog"], [aria-modal="true"]')) {
                                window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
                                return 'true';
                            }
                        } catch (e) {}
                        return 'false';
                    })()
                """.trimIndent()
                webView.evaluateJavascript(js) { rawResult ->
                    val handled = rawResult?.trim()?.trim('"') == "true"
                    if (handled) {
                        return@evaluateJavascript
                    }
                    if (webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        // Minimize app cleanly without permanently disabling OnBackPressedCallback
                        moveTaskToBack(true)
                    }
                }
            }
        }
        backCallback = cb
        onBackPressedDispatcher.addCallback(this, cb)
    }

    private inner class NativeBridge {
        @JavascriptInterface
        fun openSiteVerification(url: String, siteId: String) {
            val normSite = siteId.trim().lowercase()
            if (normSite !in UrlSafety.VALID_BOARD_SOURCES) return
            if (!UrlSafety.isAllowedMediaUrl(url, normSite)) return
            runOnUiThread {
                showSiteVerificationDialog(url, normSite)
            }
        }

        @JavascriptInterface
        fun vibrate(durationMs: Int, amplitude: Int) {
            val clampedMs = durationMs.coerceIn(8, 45).toLong()
            val clampedAmp = amplitude.coerceIn(1, 255)
            try {
                val vibrator: Vibrator? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    val vm = getSystemService(VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                    vm?.defaultVibrator
                } else {
                    @Suppress("DEPRECATION")
                    getSystemService(VIBRATOR_SERVICE) as? Vibrator
                }
                if (vibrator != null && vibrator.hasVibrator()) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        val effect: VibrationEffect = if (
                            Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
                            vibrator.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_CLICK)
                        ) {
                            // Crisp Gboard-style hardware click primitive scaled smoothly by intensity
                            val scale = (clampedAmp / 255f).coerceIn(0.18f, 1.0f)
                            VibrationEffect.startComposition()
                                .addPrimitive(VibrationEffect.Composition.PRIMITIVE_CLICK, scale)
                                .compose()
                        } else {
                            val amp = if (vibrator.hasAmplitudeControl()) {
                                clampedAmp
                            } else {
                                VibrationEffect.DEFAULT_AMPLITUDE
                            }
                            VibrationEffect.createOneShot(clampedMs, amp)
                        }

                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            val attrs = VibrationAttributes.Builder()
                                .setUsage(VibrationAttributes.USAGE_TOUCH)
                                .build()
                            vibrator.vibrate(effect, attrs)
                        } else {
                            val audioAttrs = AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                                .build()
                            @Suppress("DEPRECATION")
                            vibrator.vibrate(effect, audioAttrs)
                        }
                    } else {
                        @Suppress("DEPRECATION")
                        vibrator.vibrate(clampedMs)
                    }
                    return
                }
            } catch (_: Exception) {
            }
            // Fallback to system keyboard tap haptic if hardware Vibrator call fails
            runOnUiThread {
                try {
                    @Suppress("DEPRECATION")
                    webView.performHapticFeedback(
                        HapticFeedbackConstants.KEYBOARD_TAP,
                        HapticFeedbackConstants.FLAG_IGNORE_GLOBAL_SETTING
                    )
                } catch (_: Exception) {
                }
            }
        }

        @JavascriptInterface
        fun setScrollbarsVisible(visible: Boolean) {
            runOnUiThread {
                webView.isVerticalScrollBarEnabled = visible
                webView.isHorizontalScrollBarEnabled = visible
            }
        }

        @JavascriptInterface
        fun setPrivacyMode(enabled: Boolean) {
            getSharedPreferences("kurobooru_prefs", MODE_PRIVATE)
                .edit()
                .putBoolean("privacy_mode", enabled)
                .apply()
            runOnUiThread {
                if (enabled) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                } else {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
                }
            }
        }

        @JavascriptInterface
        fun setHideFromGallery(enabled: Boolean) {
            getSharedPreferences("kurobooru_prefs", MODE_PRIVATE)
                .edit()
                .putBoolean("hide_from_gallery", enabled)
                .apply()
            if (enabled) {
                Thread {
                    try {
                        val privateDir = getPrivateDownloadsDir()
                        ensureNoMediaFile(privateDir)
                    } catch (_: Exception) {
                    }
                }.start()
            }
        }

        @JavascriptInterface
        fun saveMediaPrivate(rawUrl: String, filename: String, mimeType: String) {
            saveMediaInternal(rawUrl, filename, mimeType, true)
        }

        @JavascriptInterface
        fun saveMedia(rawUrl: String, filename: String, mimeType: String) {
            val hidePref = getSharedPreferences("kurobooru_prefs", MODE_PRIVATE)
                .getBoolean("hide_from_gallery", false)
            saveMediaInternal(rawUrl, filename, mimeType, hidePref)
        }

        private fun saveMediaInternal(
            rawUrl: String,
            filename: String,
            mimeType: String,
            hideFromGallery: Boolean
        ) {
            val resolved = if (rawUrl.startsWith("/")) {
                "http://127.0.0.1:$serverPort$rawUrl"
            } else {
                rawUrl
            }
            val safeName = filename.replace(Regex("[^a-zA-Z0-9._-]"), "_").ifBlank { "kurobooru_media" }
            Thread {
                try {
                    if (hideFromGallery) {
                        val privateDir = getPrivateDownloadsDir()
                        ensureNoMediaFile(privateDir)
                        val outFile = File(privateDir, safeName)
                        val conn = java.net.URL(resolved).openConnection() as java.net.HttpURLConnection
                        conn.connectTimeout = 15_000
                        conn.readTimeout = 45_000
                        conn.connect()
                        conn.inputStream.use { input ->
                            FileOutputStream(outFile).use { output ->
                                input.copyTo(output)
                            }
                        }
                        conn.disconnect()
                        val savedBytes = outFile.length()
                        getSharedPreferences("kurobooru_downloads", MODE_PRIVATE)
                            .edit()
                            .putString(safeName, "file:${outFile.absolutePath}")
                            .apply()
                        emitDownloadSaved(safeName, savedBytes, true)
                        return@Thread
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        val isVideo = mimeType.startsWith("video/")
                        val collection = if (isVideo) {
                            MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                        } else {
                            MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                        }
                        val relPath = if (isVideo) {
                            "${Environment.DIRECTORY_MOVIES}/Kurobooru"
                        } else {
                            "${Environment.DIRECTORY_PICTURES}/Kurobooru"
                        }
                        val values = ContentValues().apply {
                            put(MediaStore.MediaColumns.DISPLAY_NAME, safeName)
                            put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
                            put(MediaStore.MediaColumns.RELATIVE_PATH, relPath)
                            put(MediaStore.MediaColumns.IS_PENDING, 1)
                        }
                        val resolver = applicationContext.contentResolver
                        val uri = resolver.insert(collection, values)
                        if (uri != null) {
                            val conn = java.net.URL(resolved).openConnection() as java.net.HttpURLConnection
                            conn.connectTimeout = 15_000
                            conn.readTimeout = 45_000
                            conn.connect()
                            var writtenBytes = 0L
                            conn.inputStream.use { input ->
                                resolver.openOutputStream(uri)?.use { output ->
                                    writtenBytes = input.copyTo(output)
                                }
                            }
                            conn.disconnect()
                            values.clear()
                            values.put(MediaStore.MediaColumns.IS_PENDING, 0)
                            resolver.update(uri, values, null, null)
                            getSharedPreferences("kurobooru_downloads", MODE_PRIVATE)
                                .edit()
                                .putString(safeName, uri.toString())
                                .apply()
                            emitDownloadSaved(safeName, writtenBytes, false)
                            return@Thread
                        }
                    }
                    runOnUiThread {
                        val req = DownloadManager.Request(Uri.parse(resolved))
                        req.setMimeType(mimeType)
                        req.setTitle(safeName)
                        req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                        req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, safeName)
                        val dm = getSystemService(DOWNLOAD_SERVICE) as DownloadManager
                        dm.enqueue(req)
                    }
                } catch (_: Exception) {
                }
            }.start()
        }

        @JavascriptInterface
        fun removeMedia(filename: String): Boolean {
            val safeName = filename.replace(Regex("[^a-zA-Z0-9._-]"), "_").ifBlank { return false }
            Thread {
                try {
                    val prefs = getSharedPreferences("kurobooru_downloads", MODE_PRIVATE)
                    val uriStr = prefs.getString(safeName, null)
                    if (!uriStr.isNullOrBlank()) {
                        if (uriStr.startsWith("file:")) {
                            File(uriStr.removePrefix("file:")).delete()
                        } else {
                            contentResolver.delete(Uri.parse(uriStr), null, null)
                        }
                        prefs.edit().remove(safeName).apply()
                    } else {
                        val privateFile = File(getPrivateDownloadsDir(), safeName)
                        if (privateFile.exists()) {
                            privateFile.delete()
                        }
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                            val collections = listOf(
                                MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),
                                MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                            )
                            val sel = "${MediaStore.MediaColumns.DISPLAY_NAME} = ? AND ${MediaStore.MediaColumns.RELATIVE_PATH} LIKE ?"
                            val args = arrayOf(safeName, "%Kurobooru%")
                            for (col in collections) {
                                try {
                                    contentResolver.delete(col, sel, args)
                                } catch (_: Exception) {
                                }
                            }
                        }
                    }
                } catch (_: Exception) {
                }
            }.start()
            return true
        }

        @JavascriptInterface
        fun listDownloadedMediaJson(): String {
            val found = LinkedHashMap<String, JSONObject>()

            fun guessMime(name: String): String {
                val lower = name.lowercase()
                return when {
                    lower.endsWith(".mp4") || lower.endsWith(".m4v") -> "video/mp4"
                    lower.endsWith(".webm") -> "video/webm"
                    lower.endsWith(".mov") -> "video/quicktime"
                    lower.endsWith(".gif") -> "image/gif"
                    lower.endsWith(".png") -> "image/png"
                    lower.endsWith(".webp") -> "image/webp"
                    else -> "image/jpeg"
                }
            }

            // 1. Scan private .nomedia downloads directory
            try {
                val privateDir = getPrivateDownloadsDir()
                privateDir.listFiles()?.forEach { f ->
                    if (f.isFile && f.name != ".nomedia" && f.length() > 0L) {
                        found[f.name] = JSONObject()
                            .put("filename", f.name)
                            .put("mimeType", guessMime(f.name))
                            .put("sizeBytes", f.length())
                            .put("modifiedAt", f.lastModified())
                            .put("isPrivate", true)
                    }
                }
            } catch (_: Exception) {
            }

            // 2. Scan MediaStore Pictures/Kurobooru and Movies/Kurobooru (Android Q+)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val collections = listOf(
                    MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY),
                    MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                )
                val projection = arrayOf(
                    MediaStore.MediaColumns.DISPLAY_NAME,
                    MediaStore.MediaColumns.MIME_TYPE,
                    MediaStore.MediaColumns.SIZE,
                    MediaStore.MediaColumns.DATE_MODIFIED
                )
                val selection = "${MediaStore.MediaColumns.RELATIVE_PATH} LIKE ?"
                val args = arrayOf("%Kurobooru%")
                for (col in collections) {
                    try {
                        contentResolver.query(
                            col,
                            projection,
                            selection,
                            args,
                            "${MediaStore.MediaColumns.DATE_MODIFIED} DESC"
                        )?.use { cursor ->
                            val nameIdx = cursor.getColumnIndex(MediaStore.MediaColumns.DISPLAY_NAME)
                            val mimeIdx = cursor.getColumnIndex(MediaStore.MediaColumns.MIME_TYPE)
                            val sizeIdx = cursor.getColumnIndex(MediaStore.MediaColumns.SIZE)
                            val modIdx = cursor.getColumnIndex(MediaStore.MediaColumns.DATE_MODIFIED)
                            while (cursor.moveToNext()) {
                                val name = if (nameIdx >= 0) cursor.getString(nameIdx) else null
                                if (name.isNullOrBlank() || found.containsKey(name)) continue
                                val size = if (sizeIdx >= 0) cursor.getLong(sizeIdx) else 0L
                                if (size <= 0L) continue
                                val mime = (if (mimeIdx >= 0) cursor.getString(mimeIdx) else null) ?: guessMime(name)
                                val modSec = if (modIdx >= 0) cursor.getLong(modIdx) else 0L
                                found[name] = JSONObject()
                                    .put("filename", name)
                                    .put("mimeType", mime)
                                    .put("sizeBytes", size)
                                    .put("modifiedAt", if (modSec > 0L) modSec * 1000L else System.currentTimeMillis())
                                    .put("isPrivate", false)
                            }
                        }
                    } catch (_: Exception) {
                    }
                }
            }

            // 3. Check SharedPreferences map for any remaining tracked file: entries
            try {
                val prefs = getSharedPreferences("kurobooru_downloads", MODE_PRIVATE)
                for ((name, rawVal) in prefs.all) {
                    if (found.containsKey(name)) continue
                    val uriStr = rawVal as? String ?: continue
                    if (uriStr.startsWith("file:")) {
                        val f = File(uriStr.removePrefix("file:"))
                        if (f.exists() && f.isFile && f.length() > 0L) {
                            found[name] = JSONObject()
                                .put("filename", name)
                                .put("mimeType", guessMime(name))
                                .put("sizeBytes", f.length())
                                .put("modifiedAt", f.lastModified())
                                .put("isPrivate", true)
                        }
                    }
                }
            } catch (_: Exception) {
            }

            val sorted = found.values.sortedByDescending { it.optLong("modifiedAt", 0L) }
            val arr = JSONArray()
            for (item in sorted) arr.put(item)
            return arr.toString()
        }

        @JavascriptInterface
        fun shareLink(title: String, url: String) {
            runOnUiThread {
                try {
                    val intent = Intent(Intent.ACTION_SEND).apply {
                        type = "text/plain"
                        putExtra(Intent.EXTRA_SUBJECT, title)
                        putExtra(Intent.EXTRA_TEXT, url)
                    }
                    startActivity(Intent.createChooser(intent, "Share post"))
                } catch (_: Exception) {
                }
            }
        }

        @JavascriptInterface
        fun requestCacheSize() {
            Thread {
                val bytes = getCacheSizeBytes()
                runOnUiThread {
                    webView.evaluateJavascript(
                        "window.__kurobooruOnCacheSize && window.__kurobooruOnCacheSize($bytes);",
                        null
                    )
                }
            }.start()
        }

        @JavascriptInterface
        fun getCacheSizeBytes(): Long {
            fun dirSize(dir: java.io.File?): Long {
                if (dir == null || !dir.exists()) return 0L
                if (dir.isFile) return dir.length()
                var total = 0L
                dir.listFiles()?.forEach { total += dirSize(it) }
                return total
            }
            return dirSize(cacheDir) + dirSize(codeCacheDir)
        }

        @JavascriptInterface
        fun clearAppCache(): Boolean {
            return try {
                proxyServer?.clearCaches()
                cacheDir.listFiles()?.forEach { it.deleteRecursively() }
                runOnUiThread {
                    webView.clearCache(true)
                }
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun authenticateDevice(): Boolean {
            return try {
                val km = getSystemService(KEYGUARD_SERVICE) as? KeyguardManager ?: return false
                @Suppress("DEPRECATION")
                val intent = km.createConfirmDeviceCredentialIntent(
                    "Unlock Kurobooru",
                    "Verify your identity"
                ) ?: return false
                runOnUiThread {
                    deviceAuthLauncher.launch(intent)
                }
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun downloadAndInstallApk(rawUrl: String, version: String): Boolean {
            if (!isTrustedUpdateUrl(rawUrl)) {
                emitUpdateProgress(0, "error", "Untrusted update URL")
                return false
            }
            if (!updateDownloadInProgress.compareAndSet(false, true)) {
                return true
            }
            val safeVer = version.replace(Regex("[^a-zA-Z0-9._-]"), "_").ifBlank { "latest" }
            emitUpdateProgress(0, "downloading", "Starting download…")
            Thread {
                try {
                    val updatesDir = File(cacheDir, "updates").apply { mkdirs() }
                    updatesDir.listFiles()?.forEach { f ->
                        if (f.name.endsWith(".apk")) f.delete()
                    }
                    val outFile = File(updatesDir, "Kurobooru-$safeVer.apk")

                    val client = OkHttpClient.Builder()
                        .connectTimeout(20, TimeUnit.SECONDS)
                        .readTimeout(90, TimeUnit.SECONDS)
                        .followRedirects(true)
                        .followSslRedirects(true)
                        .build()

                    val req = Request.Builder()
                        .url(rawUrl)
                        .header("User-Agent", "Kurobooru-Updater/1.4")
                        .header("Accept", "application/vnd.android.package-archive,application/octet-stream,*/*")
                        .build()

                    client.newCall(req).execute().use { resp ->
                        if (!resp.isSuccessful) {
                            emitUpdateProgress(0, "error", "Download failed (HTTP ${resp.code})")
                            return@Thread
                        }
                        val finalHost = resp.request.url.host.lowercase()
                        if (
                            finalHost != "github.com" &&
                            !finalHost.endsWith(".githubusercontent.com")
                        ) {
                            emitUpdateProgress(0, "error", "Unexpected download host")
                            return@Thread
                        }
                        val body = resp.body ?: run {
                            emitUpdateProgress(0, "error", "Empty update response")
                            return@Thread
                        }
                        val totalBytes = body.contentLength()
                        var downloaded = 0L
                        var lastReported = -1
                        val buf = ByteArray(16 * 1024)
                        val headerMagic = ByteArray(4)
                        var magicRead = 0

                        body.byteStream().use { input ->
                            FileOutputStream(outFile).use { output ->
                                while (true) {
                                    val n = input.read(buf)
                                    if (n <= 0) break
                                    if (magicRead < 4) {
                                        val take = minOf(4 - magicRead, n)
                                        System.arraycopy(buf, 0, headerMagic, magicRead, take)
                                        magicRead += take
                                    }
                                    output.write(buf, 0, n)
                                    downloaded += n
                                    if (totalBytes > 0) {
                                        val pct = ((downloaded * 100L) / totalBytes).toInt().coerceIn(0, 99)
                                        if (pct != lastReported && (pct - lastReported >= 2 || pct >= 99)) {
                                            lastReported = pct
                                            emitUpdateProgress(pct, "downloading", "Downloading $pct%…")
                                        }
                                    }
                                }
                            }
                        }

                        // Verify valid ZIP/APK magic header (PK\x03\x04) and sane size
                        val validApk = downloaded >= 100_000L &&
                            magicRead == 4 &&
                            headerMagic[0] == 0x50.toByte() &&
                            headerMagic[1] == 0x4B.toByte() &&
                            headerMagic[2] == 0x03.toByte() &&
                            headerMagic[3] == 0x04.toByte()
                        if (!validApk) {
                            outFile.delete()
                            emitUpdateProgress(0, "error", "Downloaded file is not a valid APK")
                            return@Thread
                        }
                    }

                    emitUpdateProgress(100, "installing", "Opening installer…")
                    runOnUiThread {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
                            pendingInstallApkFile = outFile
                            emitUpdateProgress(
                                100,
                                "permission_required",
                                "Allow Kurobooru to install updates, then return"
                            )
                            try {
                                val permIntent = Intent(
                                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                    Uri.parse("package:$packageName")
                                )
                                installPermissionLauncher.launch(permIntent)
                            } catch (_: Exception) {
                                emitUpdateProgress(0, "error", "Enable 'Install unknown apps' for Kurobooru in Settings")
                            }
                        } else {
                            launchApkInstaller(outFile)
                        }
                    }
                } catch (e: Exception) {
                    emitUpdateProgress(0, "error", e.message ?: "Download failed")
                } finally {
                    updateDownloadInProgress.set(false)
                }
            }.start()
            return true
        }
    }

    private fun getPrivateDownloadsDir(): File {
        val base = getExternalFilesDir(Environment.DIRECTORY_PICTURES) ?: filesDir
        return File(base, "KurobooruPrivate").apply { mkdirs() }
    }

    private fun ensureNoMediaFile(dir: File) {
        val noMedia = File(dir, ".nomedia")
        if (!noMedia.exists()) {
            try {
                noMedia.createNewFile()
            } catch (_: Exception) {
            }
        }
    }

    private fun isTrustedUpdateUrl(rawUrl: String): Boolean {
        return try {
            val uri = Uri.parse(rawUrl.trim())
            if (!"https".equals(uri.scheme, ignoreCase = true)) return false
            val host = uri.host?.lowercase() ?: return false
            val path = uri.path ?: ""
            if (host == "github.com") {
                return path.startsWith("/ErBenefattore/Kurobooru/", ignoreCase = true)
            }
            host == "objects.githubusercontent.com" ||
                host == "release-assets.githubusercontent.com" ||
                host == "github-releases.githubusercontent.com"
        } catch (_: Exception) {
            false
        }
    }

    private fun emitDownloadSaved(filename: String, sizeBytes: Long, isPrivate: Boolean) {
        runOnUiThread {
            val js = "window.__kurobooruOnDownloadSaved && window.__kurobooruOnDownloadSaved(${JSONObject.quote(filename)}, $sizeBytes, $isPrivate);"
            webView.evaluateJavascript(js, null)
        }
    }

    private fun emitUpdateProgress(percent: Int, status: String, message: String) {
        runOnUiThread {
            val js = "window.__kurobooruUpdateProgress && window.__kurobooruUpdateProgress($percent, ${JSONObject.quote(status)}, ${JSONObject.quote(message)});"
            webView.evaluateJavascript(js, null)
        }
    }

    private fun launchApkInstaller(apkFile: File) {
        try {
            val uri = FileProvider.getUriForFile(
                this,
                "$packageName.fileprovider",
                apkFile
            )
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
        } catch (e: Exception) {
            emitUpdateProgress(0, "error", e.message ?: "Unable to launch package installer")
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun showSiteVerificationDialog(url: String, siteId: String) {
        val dialog = Dialog(this, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
        val density = resources.displayMetrics.density
        val padH = (16 * density).toInt()
        val padV = (12 * density).toInt()

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#0D1510"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#141F18"))
            setPadding(padH, padV, padH, padV)
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
        }

        val titleView = TextView(this).apply {
            text = "Complete verification, then tap Done"
            setTextColor(Color.parseColor("#E2EDE5"))
            textSize = 14f
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }

        val doneBtn = Button(this).apply {
            text = "Done"
            isAllCaps = false
            setTextColor(Color.parseColor("#0D1510"))
            setBackgroundColor(Color.parseColor("#8BD5A1"))
            setPadding((14 * density).toInt(), (6 * density).toInt(), (14 * density).toInt(), (6 * density).toInt())
            setOnClickListener { dialog.dismiss() }
        }

        header.addView(titleView)
        header.addView(doneBtn)

        val authWebView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#0D1510"))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.useWideViewPort = true
            settings.loadWithOverviewMode = true
            settings.cacheMode = WebSettings.LOAD_DEFAULT
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(authWebView, true)

        authWebView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, loadedUrl: String?) {
                super.onPageFinished(view, loadedUrl)
                CookieManager.getInstance().flush()
                val title = view?.title ?: ""
                if (title.isNotBlank() && !title.contains("Verification", ignoreCase = true)) {
                    titleView.text = "Verified — tap Done to save"
                }
            }
        }

        root.addView(header)
        root.addView(authWebView)
        dialog.setContentView(root)

        dialog.setOnDismissListener {
            try {
                CookieManager.getInstance().flush()
                val cookie = CookieManager.getInstance().getCookie(url)?.trim() ?: ""
                if (cookie.isNotEmpty()) {
                    val js = "window.__kurobooruOnSiteVerified && window.__kurobooruOnSiteVerified(${JSONObject.quote(siteId)}, ${JSONObject.quote(cookie)});"
                    webView.evaluateJavascript(js, null)
                }
            } catch (_: Exception) {
            } finally {
                try {
                    authWebView.destroy()
                } catch (_: Exception) {
                }
            }
        }

        dialog.show()
        authWebView.loadUrl(url)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onDestroy() {
        proxyServer?.stop()
        proxyServer = null
        webView.destroy()
        super.onDestroy()
    }

    companion object {
        private const val PREFERRED_PORT = 18421
    }
}
