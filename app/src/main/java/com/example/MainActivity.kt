package com.example

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.os.Message
import android.webkit.JavascriptInterface
import android.webkit.MimeTypeMap
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.io.IOException
import java.util.Locale

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private var filePathCallback: ValueCallback<Array<Uri>>? = null

    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.GetContent()) { uri: Uri? ->
            val callback = filePathCallback
            filePathCallback = null
            if (uri != null) {
                callback?.onReceiveValue(arrayOf(uri))
            } else {
                callback?.onReceiveValue(null)
            }
        }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#020617"))
            clearCache(true)
            settings.cacheMode = WebSettings.LOAD_NO_CACHE
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.allowFileAccess = false
            settings.mediaPlaybackRequiresUserGesture = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            settings.setSupportMultipleWindows(true)
            settings.javaScriptCanOpenWindowsAutomatically = true
            addJavascriptInterface(BossSocialNativeBridge(), "BossSocialNative")
        }

        ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                val url = request?.url ?: return null
                if (!LOCAL_HOST.equals(url.host, ignoreCase = true)) {
                    return null
                }
                return serveAssetForPath(url.path)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val url = request?.url ?: return false
                if (shouldOpenExternally(url)) {
                    openExternalUri(url)
                    return true
                }
                return false
            }

            @Deprecated("Legacy WebView fallback")
            override fun shouldOverrideUrlLoading(view: WebView?, url: String?): Boolean {
                val parsed = url?.let { runCatching { Uri.parse(it) }.getOrNull() } ?: return false
                if (shouldOpenExternally(parsed)) {
                    openExternalUri(parsed)
                    return true
                }
                return false
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                this@MainActivity.filePathCallback?.onReceiveValue(null)
                this@MainActivity.filePathCallback = filePathCallback
                val acceptType = fileChooserParams?.acceptTypes
                    ?.firstOrNull { it.isNotBlank() }
                    ?: "image/*"
                return try {
                    fileChooserLauncher.launch(acceptType)
                    true
                } catch (_: Exception) {
                    this@MainActivity.filePathCallback = null
                    false
                }
            }

            override fun onCreateWindow(
                view: WebView?,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message?
            ): Boolean {
                val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false
                val tempWebView = WebView(this@MainActivity).apply {
                    webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(
                            w: WebView?,
                            req: WebResourceRequest?
                        ): Boolean {
                            req?.url?.let { openExternalUri(it) }
                            w?.destroy()
                            return true
                        }
                    }
                }
                transport.webView = tempWebView
                resultMsg.sendToTarget()
                return true
            }
        }

        setContentView(webView)

        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    if (webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            }
        )

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
        } else {
            webView.loadUrl(LOCAL_ENTRY_URL)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onDestroy() {
        filePathCallback?.onReceiveValue(null)
        filePathCallback = null
        webView.destroy()
        super.onDestroy()
    }

    private fun shouldOpenExternally(uri: Uri): Boolean {
        val scheme = uri.scheme?.lowercase(Locale.ROOT).orEmpty()
        if (scheme in EXTERNAL_APP_SCHEMES) return true
        if (scheme == "http" || scheme == "https") {
            val host = uri.host?.lowercase(Locale.ROOT).orEmpty()
            return host.isNotEmpty() && host !in INTERNAL_HOSTS
        }
        return scheme !in setOf("about", "blob", "data", "capacitor")
    }

    private inner class BossSocialNativeBridge {
        @JavascriptInterface
        fun openUrl(rawUrl: String?): Boolean {
            val cleaned = rawUrl?.trim().orEmpty()
            if (cleaned.isEmpty()) return false
            val uri = runCatching { Uri.parse(cleaned) }.getOrNull() ?: return false
            val scheme = uri.scheme?.lowercase(Locale.ROOT).orEmpty()
            if (scheme in setOf("javascript", "file", "data")) return false
            runOnUiThread { openExternalUri(uri) }
            return true
        }
    }

    private fun openExternalUri(uri: Uri) {
        try {
            val scheme = uri.scheme?.lowercase(Locale.ROOT).orEmpty()
            if (scheme == "intent") {
                val parsed = Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    addCategory(Intent.CATEGORY_BROWSABLE)
                }
                try {
                    startActivity(parsed)
                    return
                } catch (_: Exception) {
                    val fallbackUrl = parsed.getStringExtra("browser_fallback_url")
                    if (!fallbackUrl.isNullOrBlank()) {
                        val fallbackIntent = Intent(Intent.ACTION_VIEW, Uri.parse(fallbackUrl)).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                        startActivity(fallbackIntent)
                        return
                    }
                }
            }
            val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                addCategory(Intent.CATEGORY_BROWSABLE)
            }
            startActivity(intent)
        } catch (_: Exception) {
            // Fallback without CATEGORY_BROWSABLE for OEM devices
            try {
                val fallback = Intent(Intent.ACTION_VIEW, uri).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(fallback)
            } catch (_: Exception) {
                // No handler available on device
            }
        }
    }

    private fun serveAssetForPath(rawPath: String?): WebResourceResponse {
        val cleaned = rawPath?.trimStart('/').orEmpty()
        val candidate = if (cleaned.isEmpty()) "index.html" else cleaned
        val assetPath = "www/$candidate"

        val openedStream = try {
            assets.open(assetPath) to candidate
        } catch (_: IOException) {
            // Fallback to index.html for SPA routes without extension
            if (!candidate.contains('.')) {
                try {
                    assets.open("www/index.html") to "index.html"
                } catch (_: IOException) {
                    null
                }
            } else {
                null
            }
        }

        if (openedStream == null) {
            return WebResourceResponse(
                "text/plain",
                "UTF-8",
                404,
                "Not Found",
                mapOf("Access-Control-Allow-Origin" to "*"),
                "".byteInputStream()
            )
        }

        val (stream, resolvedName) = openedStream
        val mimeType = guessMimeType(resolvedName)
        return WebResourceResponse(
            mimeType,
            "UTF-8",
            200,
            "OK",
            mapOf("Access-Control-Allow-Origin" to "*"),
            stream
        )
    }

    private fun guessMimeType(fileName: String): String {
        val lower = fileName.lowercase(Locale.ROOT)
        return when {
            lower.endsWith(".html") || lower.endsWith(".htm") -> "text/html"
            lower.endsWith(".js") || lower.endsWith(".mjs") -> "application/javascript"
            lower.endsWith(".css") -> "text/css"
            lower.endsWith(".json") -> "application/json"
            lower.endsWith(".png") -> "image/png"
            lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg"
            lower.endsWith(".webp") -> "image/webp"
            lower.endsWith(".svg") -> "image/svg+xml"
            lower.endsWith(".woff2") -> "font/woff2"
            lower.endsWith(".woff") -> "font/woff"
            else -> {
                val ext = MimeTypeMap.getFileExtensionFromUrl(lower)
                MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
            }
        }
    }

    companion object {
        private const val LOCAL_HOST = "appassets.androidplatform.net"
        private const val LOCAL_ENTRY_URL = "https://appassets.androidplatform.net/index.html"
        private val INTERNAL_HOSTS = setOf(
            "users-social-monetization-program-ebon.vercel.app",
            "localhost",
            "127.0.0.1",
            "appassets.androidplatform.net"
        )
        private val EXTERNAL_APP_SCHEMES = setOf(
            "intent",
            "tiktok",
            "snssdk1233",
            "snssdk1180",
            "musically",
            "vnd.youtube",
            "youtube",
            "instagram",
            "fb",
            "fbapi",
            "whatsapp",
            "market",
            "mailto",
            "tel"
        )
    }
}
