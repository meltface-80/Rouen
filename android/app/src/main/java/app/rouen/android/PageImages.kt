package app.rouen.android

import android.content.Context
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.util.concurrent.atomic.AtomicInteger

/**
 * The page's images from Rouen answered from the phone (dev/design/phone-page.md §3.3, S3; device-cache.md §3.3;
 * 2.0.10-t43). The page asks for its images as before; an image request (one whose Accept names an image: an <img> or
 * a CSS background) to an /api/ address of the page's own is answered from the [CoverCache] when it holds the image,
 * otherwise fetched from Rouen here, through the way in use and with the login ([Api]), kept when Rouen's answer says it
 * may be, and answered. The same on Wi-Fi and on mobile data: an image is fetched once, whichever.
 *
 * Anything else, and an image Rouen does not answer with a 200 (not reached, not logged in, not there), goes on through
 * the page's address as before ([PageRelay]), so nothing here can show less than the page showed without it. Every
 * other /api/ answer is Rouen's, live, each time (§3.4).
 */
object PageImages {
    private const val FETCH_MS = 15_000
    private const val MB = 1L shl 20

    @Volatile private var cache: CoverCache? = null
    private val fromPhone = AtomicInteger()
    private val fromRouen = AtomicInteger()

    /** Begun with the page's files ([PageFiles.start]); again is harmless. */
    fun start(c: Context) {
        if (cache != null) return
        val a = c.applicationContext
        cache = CoverCache(File(a.cacheDir, "covers"), { (Prefs.choice(a, PhoneChoices.COVER_CACHE_MB) as Int) * MB })
    }

    /** What the cache holds now, in bytes (Settings → Downloads & Offline → Cover cache). */
    fun held(): Long = cache?.held() ?: 0L

    /** A smaller room chosen: kept within it at once. */
    fun trim() { cache?.trim() }

    /** Clear: every image dropped, to be fetched again as it is shown. */
    fun clear() {
        cache?.clear()
        AppLog.line("PAGE", "the cover cache cleared")
    }

    /** The WebView's request for an image under /api/ ([PageFiles.answer] has checked the address), or null to let it go on. */
    fun answer(c: Context, request: WebResourceRequest, path: String): WebResourceResponse? {
        val k = cache ?: return null
        val accept = request.requestHeaders.entries.firstOrNull { it.key.equals("Accept", ignoreCase = true) }?.value ?: return null
        if (!accept.trimStart().startsWith("image/", ignoreCase = true)) return null
        val address = path + (request.url.encodedQuery?.let { "?$it" } ?: "")
        k.get(address)?.let { hit ->
            count(fromPhone)
            return respond(hit.type, hit.body)
        }
        if (PageRelay.offline) return null   // the app's own copy answers offline (OfflineSite), as before
        val w = Away.active(c)?.takeIf { it.reach == Way.Reach.YES } ?: return null
        val got = (try {
            Api(w.base, CookieManager.getInstance(), PageRelay.loginBase(w.base)).image(address, FETCH_MS)
        } catch (e: IOException) {
            null   // Rouen not reached now: the page's address asks, and waits for the way, as before
        }) ?: return null
        val type = got.type ?: return null
        k.put(address, type, got.cacheControl, got.body)
        count(fromRouen)
        return respond(type.substringBefore(';').trim(), got.body)
    }

    private fun respond(type: String, body: ByteArray) =
        WebResourceResponse(type, null, 200, "OK", mapOf("Cache-Control" to "no-cache"), ByteArrayInputStream(body))

    /** The app's log, every 200 images: how many came from the phone, how many from Rouen, and what the cache holds. */
    private fun count(which: AtomicInteger) {
        which.incrementAndGet()
        val phone = fromPhone.get()
        val rouen = fromRouen.get()
        if ((phone + rouen) % 200 == 0) AppLog.line("PAGE", "images: $phone from the phone, $rouen from Rouen; the cover cache holds ${held() / MB} MB")
    }
}
