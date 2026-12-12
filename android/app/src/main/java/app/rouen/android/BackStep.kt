package app.rouen.android

/**
 * What a press of the back button does (dev/design/android-app.md §4.25, 2.0.9-t21; the owner, 2026-12-12: "allow the
 * Android app to use the Android back button to go back in the ui. Mandarin can"). The page is asked first
 * ([ASK], public/app-back.js): it closes the top thing open and says "closed", or has nothing to close and says "none".
 * A page that can't answer (one from before 2.0.9-t21, or not Rouen's) is gone back through, as before.
 */
object BackStep {
    enum class Act {
        /** The page closed something: nothing more. */
        DONE,
        /** Back through the page's history. */
        HISTORY,
        /** The app to the back, as Mandarin's on its home screen: not closed, so it comes back as it was. */
        AWAY,
    }

    /** Asked of the page; answers "closed", "none" or "absent" (WebView hands it back as a JSON string). */
    const val ASK = "(function(){try{return window.RouenBack?window.RouenBack.back():'absent'}catch(e){return 'absent'}})()"

    /** [answer]: the page's, as evaluateJavascript gives it (JSON: "\"closed\"", or "null" when it gave nothing). */
    fun decide(answer: String?, canGoBack: Boolean): Act = when (answer?.trim()?.removeSurrounding("\"")) {
        "closed" -> Act.DONE
        "none" -> Act.AWAY
        else -> if (canGoBack) Act.HISTORY else Act.AWAY
    }
}
