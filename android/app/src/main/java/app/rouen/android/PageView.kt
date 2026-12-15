package app.rouen.android

import android.annotation.SuppressLint
import android.net.Uri
import android.view.View
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebView

/** The page's WebView set up: its settings, and the page's own errors in the app's log (moved out of MainActivity, 2.0.9-t24). */
object PageView {
    @SuppressLint("SetJavaScriptEnabled") // Rouen is a JavaScript app; the WebView shows only the user's own Rouen
    fun configure(web: WebView) {
        CookieManager.getInstance().setAcceptCookie(true)
        web.setBackgroundColor(Bars.COLOR)
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        // The phone's system font-size setting must NOT scale the app's text: Rouen is a web app with its own text-size
        // control (Settings → UI Settings → text size, the page's --ui-chrome), and that is the one thing that enlarges
        // it. Left at the WebView default the system setting scaled the page too, and enlarged far enough it broke the
        // search field — the first letters typed stayed hidden, and the text came out scrambled (a user on an Android
        // phone with the system font enlarged, 2026-11-06). Pinned to 100, the phone's font setting has no effect here.
        web.settings.textZoom = 100
        // No bounce and no stretch at a screen's top or bottom (the owner, 2026-12-14; android-app.md §4.26): the
        // WebView's own edge effect is Android's, which the page's CSS (no-overscroll.css) cannot reach.
        web.overScrollMode = View.OVER_SCROLL_NEVER
        // No pinch-zoom gesture either, so Rouen's own UI Settings (Album & artist text, Grid screen title, Menu &
        // Home Screen text) are the ONLY way to change text size in the app. The WebView already blocks pinch-zoom
        // while built-in zoom controls are off; set both explicitly so no OEM default can re-enable it.
        web.settings.setSupportZoom(false)
        web.settings.builtInZoomControls = false
        // Lets Rouen's page know it runs in the app.
        web.settings.userAgentString = web.settings.userAgentString + " RouenAndroid/" + BuildConfig.VERSION_NAME
        web.webChromeClient = object : WebChromeClient() {
            // The page's own errors and warnings, in the app's log while it is on (PAGE, §4.13).
            override fun onConsoleMessage(m: ConsoleMessage): Boolean {
                if (m.messageLevel() == ConsoleMessage.MessageLevel.ERROR || m.messageLevel() == ConsoleMessage.MessageLevel.WARNING) {
                    AppLog.line("PAGE", "console ${m.messageLevel().name.lowercase()}: ${m.message()} (${Uri.parse(m.sourceId()).path ?: "?"}:${m.lineNumber()})",
                        anomaly = m.messageLevel() == ConsoleMessage.MessageLevel.ERROR)
                }
                return super.onConsoleMessage(m)
            }
        }
    }
}
