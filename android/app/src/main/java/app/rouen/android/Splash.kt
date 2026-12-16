package app.rouen.android

import android.app.Activity
import android.graphics.Outline
import android.os.SystemClock
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.ViewOutlineProvider
import android.widget.FrameLayout
import android.widget.ImageView

/**
 * Rouen's logo, centred on Rouen's background ([color]), over everything the app shows beneath it in [root], while the
 * app isn't connected yet, for [SplashTime.MAX_MS] at most (dev/design/android-app.md §4.15, 2.1.1-t21, #687). The
 * owner, 2026-12-16: "Show Rouen logo for longer until connection established", choosing "Not connected, 10 s max".
 *
 * [onScreen] each time the app comes on screen: opened, restored by Android, or brought back from the background. Until
 * 2.1.1-t21 the logo stood 3 s, on an opening only (v1.9.72-t58): a restore, Android having closed the app in the
 * background, had none, so its first look at the way, which tells "can't reach" at once, showed. [follow] each time
 * what the app knows changes: the logo goes once connected, comes back if the connection is lost within the time, and
 * goes when the time is up whatever is beneath it then. A quick switch away and back, still connected, shows none.
 *
 * Rouen for Android's and Rouen Lite's alike (the same file in each, its package aside).
 */
class Splash(activity: Activity, private val root: FrameLayout, color: Int) {
    private val view: View = FrameLayout(activity).apply {
        setBackgroundColor(color)
        // Takes the taps meant for the screen beneath, which the user can't see yet.
        isClickable = true
        val size = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, LOGO_DP, activity.resources.displayMetrics).toInt()
        addView(ImageView(activity).apply {
            setImageResource(R.mipmap.ic_launcher_foreground)
            contentDescription = "Rouen"
            // The middle two thirds, in a circle: as Android's own launch screen shows the icon (Android 12 on), so the
            // one hands over to the other without a jump, and the image's own square, a shade off Rouen's background,
            // doesn't show.
            outlineProvider = object : ViewOutlineProvider() {
                override fun getOutline(v: View, o: Outline) {
                    val i = v.width / 6
                    o.setOval(i, i, v.width - i, v.height - i)
                }
            }
            clipToOutline = true
        }, FrameLayout.LayoutParams(size, size, Gravity.CENTER))
    }
    private val end = Runnable { done() }
    /** When the app last came on screen (SystemClock.elapsedRealtime), the time counted from; -1 before it has. */
    private var shownAt = -1L

    /** The app on screen from now: the logo up unless [connected]. */
    fun onScreen(connected: Boolean) {
        shownAt = SystemClock.elapsedRealtime()
        follow(connected)
    }

    /** What the app knows now: the logo up while [SplashTime.stands], gone otherwise. */
    fun follow(connected: Boolean) {
        val now = SystemClock.elapsedRealtime()
        if (shownAt < 0 || !SplashTime.stands(connected, shownAt, now)) return done()
        // Over everything already in the root, and over anything put under it later.
        if (view.parent == null) {
            root.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        }
        root.removeCallbacks(end)
        root.postDelayed(end, SplashTime.left(shownAt, now))
    }

    /** Gone: what is beneath is shown. More calls do nothing. */
    fun done() {
        root.removeCallbacks(end)
        (view.parent as? ViewGroup)?.removeView(view)
    }

    companion object {
        /** The launcher image's side, as Android's launch screen draws it; its logo fills the middle two thirds. */
        private const val LOGO_DP = 240f
    }
}
