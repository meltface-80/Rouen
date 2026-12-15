package app.rouen.android

import android.webkit.CookieManager
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

/**
 * Rouen's routes, asked with the WebView's own login (dev/design/android-app.md §4.8):
 * the `rouen_session` cookie from the WebView's cookie store goes with every request, so the
 * player is logged in exactly when the page is. Nothing else signs in.
 *
 * Every call throws [IOException] when Rouen cannot be reached; an HTTP status is an answer.
 */
class Api(val base: String, private val cookies: CookieManager, private val loginAt: String = base) {

    class Reply(val code: Int, val text: String, val etag: String? = null) {
        /** The body as a JSON object, or null when it is not one. */
        fun json(): JSONObject? = try { JSONObject(text) } catch (e: org.json.JSONException) { null }
    }

    /**
     * The WebView's cookies for Rouen, as a Cookie header (null before any login). The page logs in at its own address
     * in the app ([PageRelay.BASE], §4.16) and the login is kept there, so it is read there first, whether or not that
     * address is open now: Android Auto starts the player with the app closed, the page's address shut, and a login
     * read only at the way's own address was never found (v1.9.72-t83). Then at [loginAt] and the way's own address,
     * where a phone that never had the page's address keeps it.
     */
    fun cookie(): String? = listOf(PageRelay.BASE, loginAt, base).distinct()
        .firstNotNullOfOrNull { at -> cookies.getCookie(at)?.takeIf { it.isNotBlank() } }

    fun get(path: String, timeoutMs: Int, headers: Map<String, String> = emptyMap()): Reply =
        logged("GET", path) { call("GET", path, null, timeoutMs, headers) }

    fun post(path: String, body: JSONObject, timeoutMs: Int): Reply = logged("POST", path) { call("POST", path, body, timeoutMs) }

    /**
     * The app's log (§4.13): each request with its status and how long it took; an error, a 4xx/5xx and a slow answer
     * (2 s or more) marked — but never the commands' long poll, which Rouen holds on purpose.
     */
    private fun logged(method: String, path: String, ask: () -> Reply): Reply {
        if (!AppLog.on) return ask()
        val t0 = android.os.SystemClock.elapsedRealtime()
        val held = path.startsWith("/api/phone/commands")
        try {
            val r = ask()
            val ms = android.os.SystemClock.elapsedRealtime() - t0
            AppLog.line("NET", "$method ${path.take(200)} → HTTP ${r.code} in $ms ms", anomaly = r.code >= 400 || (!held && ms >= 2000))
            return r
        } catch (e: IOException) {
            AppLog.line("NET", "$method ${path.take(200)} → ${e.javaClass.simpleName}: ${e.message} after ${android.os.SystemClock.elapsedRealtime() - t0} ms", anomaly = true)
            throw e
        }
    }

    /** Raw bytes (a cover, or [what] else), or null for anything but a 200. */
    fun bytes(path: String, timeoutMs: Int, what: String = "a cover"): ByteArray? {
        if (AppLog.on) AppLog.line("NET", "GET ${path.take(200)} ($what)")
        val conn = open("GET", path, timeoutMs)
        try {
            if (conn.responseCode != 200) return null
            return conn.inputStream.use { it.readBytes() }
        } finally {
            conn.disconnect()
        }
    }

    class Image(val type: String?, val cacheControl: String?, val body: ByteArray)

    /**
     * An image the page shows ([PageImages], phone-page.md §3.3): its type, its Cache-Control and its bytes, or null for
     * anything but a 200. Logged only when it fails: the page shows hundreds.
     */
    fun image(path: String, timeoutMs: Int): Image? {
        try {
            val conn = open("GET", path, timeoutMs)
            try {
                if (conn.responseCode != 200) {
                    if (AppLog.on) AppLog.line("NET", "GET ${path.take(200)} (an image) → HTTP ${conn.responseCode}", anomaly = true)
                    return null
                }
                return Image(conn.contentType, conn.getHeaderField("Cache-Control"), conn.inputStream.use { it.readBytes() })
            } finally {
                conn.disconnect()
            }
        } catch (e: IOException) {
            if (AppLog.on) AppLog.line("NET", "GET ${path.take(200)} (an image) → ${e.javaClass.simpleName}: ${e.message}", anomaly = true)
            throw e
        }
    }

    /**
     * A file Rouen sends ([Downloader], §4.19), asking for [range] when a track resumes: the connection, for the
     * caller to read and disconnect.
     */
    fun download(path: String, range: String?, timeoutMs: Int): HttpURLConnection {
        if (AppLog.on) AppLog.line("NET", "GET ${path.take(200)} (a download${if (range != null) ", $range" else ""})")
        val conn = open("GET", path, timeoutMs)
        if (range != null) conn.setRequestProperty("Range", range)
        return conn
    }

    private fun call(method: String, path: String, body: JSONObject?, timeoutMs: Int, headers: Map<String, String> = emptyMap()): Reply {
        val conn = open(method, path, timeoutMs)
        try {
            conn.setRequestProperty("Accept", "application/json")
            for ((k, v) in headers) conn.setRequestProperty(k, v)
            if (body != null) {
                val bytes = body.toString().toByteArray(Charsets.UTF_8)
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json")
                conn.setFixedLengthStreamingMode(bytes.size)
                conn.outputStream.use { it.write(bytes) }
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() } ?: ""
            return Reply(code, text, conn.getHeaderField("ETag"))
        } finally {
            conn.disconnect()
        }
    }

    private fun open(method: String, path: String, timeoutMs: Int): HttpURLConnection {
        val conn = URL(base + path).openConnection() as HttpURLConnection
        conn.requestMethod = method
        conn.connectTimeout = minOf(timeoutMs, CONNECT_MS)
        conn.readTimeout = timeoutMs
        conn.useCaches = false
        conn.instanceFollowRedirects = false
        cookie()?.let { conn.setRequestProperty("Cookie", it) }
        return conn
    }

    companion object {
        private const val CONNECT_MS = 8_000
    }
}
