package app.rouen.android

/**
 * How long Rouen's logo stands ([Splash]; dev/design/android-app.md §4.15, 2.1.1-t21, #687). The owner, 2026-12-16:
 * "Show Rouen logo for longer until connection established", choosing "Not connected, 10 s max": on opening, on a
 * restore, and on return from the background, only while the app isn't connected yet; after [MAX_MS] the usual screen
 * shows ("Can't reach Rouen", the offline page, "Starting Rouen Lite…"). Rouen for Android's and Rouen Lite's alike
 * (the same file in each, its package aside).
 */
object SplashTime {
    /** The longest the logo stands, counted from the app coming on screen. */
    const val MAX_MS = 10_000L

    /**
     * The logo stands now: not [connected] (Rouen reached and its page on screen, nothing over it), and less than
     * [MAX_MS] since the app came on screen at [shownAt] ([now] on the same clock).
     */
    fun stands(connected: Boolean, shownAt: Long, now: Long): Boolean = !connected && now - shownAt < MAX_MS

    /** How long from [now] the logo may stand at most, the app having come on screen at [shownAt]. */
    fun left(shownAt: Long, now: Long): Long = (shownAt + MAX_MS - now).coerceIn(0L, MAX_MS)
}
