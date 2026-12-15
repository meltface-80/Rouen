package app.rouen.android

import android.content.Context
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Rouen's page served from the phone (dev/design/phone-page.md §3.1, 2.0.9-t24): the WebView's requests to the page's
 * own address ([PageRelay.BASE]) for anything not under /api/ are answered from the [PageStore] folder chosen when the
 * page began to load, with no trip to Rouen; under /api/, its images from the [PageImages] cache (§3.3, 2.0.10-t43);
 * everything else under /api/, and any file not in that folder, goes on to Rouen through the relay as before.
 *
 * Rouen's list (`GET /api/page/files`) is asked as the app starts, whenever the way to Rouen changes, when the app comes
 * back on screen, and when the page is loaded; a new version is fetched behind ([PageStore.sync]) and used from the
 * next load. A load uses the phone's copy only when Rouen's answer for that load says it is Rouen's version: not
 * reached, slow (over [ASK_MS] to connect or answer) or not logged in, the page comes from Rouen, as before. A page
 * loaded offline is the APK's own copy ([OfflineSite], §4.19), as before.
 *
 * The phone's copy carries the app's own offline.js first in its <head> (§3.2, S2, 2.0.10-t44), the APK's, never Rouen's
 * (an older Rouen's answers every request from the phone): it answers the page from the phone only while Rouen can't be
 * reached, so a drop and Rouen back again need no load ([ownPage]). Its files keep coming from that copy while offline.
 */
object PageFiles {
    private const val ASK_MS = 1_500   // to connect, and again to answer: 3 s at most
    private const val FILE_MS = 20_000

    @Volatile private var app: Context? = null
    @Volatile private var store: PageStore? = null
    /** Rouen's list as last heard, with its ETag: one value, so a "not changed" can only ever mean this list. */
    private class Heard(val etag: String?, val listing: PageStore.Listing)
    @Volatile private var heard: Heard? = null
    @Volatile private var lastWay: String? = null
    @Volatile private var own = false
    private val worker = Executors.newSingleThreadExecutor { r -> Thread(r, "page-files").apply { isDaemon = true } }
    private val queued = AtomicBoolean(false)

    /** Begun with the app (main thread; again is harmless): the store opened, Rouen asked, and asked again as the way changes. */
    fun start(c: Context) {
        if (app != null) return
        val a = c.applicationContext
        app = a
        store = PageStore(File(a.filesDir, "page"))
        PageImages.start(a)
        Away.listen { w ->
            val way = "${w.server} ${w.base} ${w.reach}"
            if (way != lastWay) { lastWay = way; ask(a) }
        }
        ask(a)
    }

    /** Rouen's list asked, and the store brought to it, on a thread of its own (asked again meanwhile: once more after). */
    fun ask(c: Context) {
        val a = c.applicationContext
        if (queued.compareAndSet(false, true)) worker.execute { queued.set(false); bringUp(a) }
    }

    /**
     * A folder of Rouen's version as last heard is whole on the phone, and the page on show is not served from it: the
     * page is best loaded again (the app back on screen). Never while the page is not at its own address (then nothing
     * here serves it) or offline.
     */
    fun newer(): Boolean {
        val s = store ?: return false
        val v = heard?.listing?.version ?: return false
        return !PageRelay.offline && PageRelay.running() && s.choose(v)?.let { it != s.pinned } == true
    }

    /** The page on show is the phone's copy of Rouen's page, with the app's offline.js in it (§3.2, S2). */
    fun ownPage(): Boolean = own

    /** The WebView's request answered from the phone, or null to let it go on (shouldInterceptRequest, any thread). */
    fun answer(request: WebResourceRequest): WebResourceResponse? {
        val a = app ?: return null
        val s = store ?: return null
        val url = request.url
        if (request.method != "GET" || url.scheme != "http" || "${url.host}:${url.port}" != PageRelay.ADDRESS) return null
        val path = url.path?.ifEmpty { "/" } ?: "/"
        if (path.equals("/api", ignoreCase = true)) return null
        if (path.startsWith("/api/", ignoreCase = true)) return PageImages.answer(a, request, path)   // its images: S3, §3.3
        val offline = PageRelay.offline
        if (request.isForMainFrame) {
            own = false
            // Rouen's version for this load: one short answer with the ETag (offline: the APK's copy, as before).
            val now = if (offline) null else hear(a)
            val v = s.pin(now?.version)
            AppLog.line("PAGE", when {
                v != null -> "the page from the phone's copy of Rouen $v"
                offline -> "the page from the app's own copy, offline"
                now == null -> "the page from Rouen (its version not known now)"
                else -> "the page from Rouen (${now.version}, not yet whole on the phone)"
            })
            worker.execute { s.prune() }
            if (now != null && v == null) ask(a)
        }
        val v = s.pinned ?: return null
        if (path == OfflineSite.SCRIPT_PATH) return ownScript(a)
        val name = s.listing(v)?.fileFor(path) ?: return null
        val f = s.file(v, path) ?: return null
        val read = try { f.readBytes() } catch (e: IOException) { return null }   // gone under it: Rouen answers instead
        val body = if (name != "index.html") read else OfflineSite.inject(read).also { if (request.isForMainFrame) own = true }
        val type = OfflineSite.typeOf(name)
        return WebResourceResponse(type.substringBefore(';'), if (type.contains("charset")) "utf-8" else null, 200, "OK",
            mapOf("Cache-Control" to "no-cache"), ByteArrayInputStream(body))
    }

    /** The APK's offline.js; a 404 should it be missing, never Rouen's (above). */
    private fun ownScript(a: Context): WebResourceResponse {
        val body = try { a.assets.open("page/offline.js").use { it.readBytes() } } catch (e: IOException) { null }
        return if (body != null) WebResourceResponse("text/javascript", "utf-8", 200, "OK", mapOf("Cache-Control" to "no-cache"), ByteArrayInputStream(body))
        else WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
    }

    /** Rouen's list, asked now with the ETag of the last; null when Rouen can't be asked or did not say. */
    private fun hear(a: Context): PageStore.Listing? {
        val w = Away.active(a)?.takeIf { it.reach == Way.Reach.YES } ?: return null
        val sent = heard
        val r = try {
            api(w).get("/api/page/files", ASK_MS, sent?.etag?.let { mapOf("If-None-Match" to it) } ?: emptyMap())
        } catch (e: IOException) {
            return null   // Rouen not reached now: this load comes from Rouen, and the next ask tries again
        }
        return when (r.code) {
            304 -> sent?.listing   // the list that ETag was sent with, whatever another ask heard meanwhile
            200 -> PageStore.Listing.parse(r.text)?.also { heard = Heard(r.etag, it) }
            else -> null
        }
    }

    private fun bringUp(a: Context) {
        val s = store ?: return
        val l = hear(a) ?: return
        if (s.current() == l.version) return
        val w = Away.active(a)?.takeIf { it.reach == Way.Reach.YES } ?: return
        val api = api(w)
        val out = s.sync(l,
            apk = { name -> try { a.assets.open("page/$name").use { it.readBytes() } } catch (e: IOException) { null } },
            fetch = { name -> try { api.bytes("/$name", FILE_MS, "a page file") } catch (e: IOException) { null } })
        AppLog.line("PAGE", when (out) {
            PageStore.Outcome.READY -> "Rouen ${l.version}'s page is whole on the phone: used from the next load"
            PageStore.Outcome.FAILED -> "Rouen ${l.version}'s page not yet whole on the phone: taken up again at the next ask"
            PageStore.Outcome.SAME -> "Rouen ${l.version}'s page already on the phone"
        }, anomaly = out == PageStore.Outcome.FAILED)
    }

    private fun api(w: Away.Active) = Api(w.base, CookieManager.getInstance(), PageRelay.loginBase(w.base))
}
