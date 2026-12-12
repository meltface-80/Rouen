package app.rouen.android

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.webkit.CookieManager
import android.widget.Toast
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.Executors

/**
 * The queue follows the phone, home and away (dev/design/queue-transfer.md §2.5, 2.0.9-t12; the owner, 2026-12-12:
 * "Yes, build it that way"), after Mandarin's HomeAway.kt (its item 570). The rules are [Handover]'s; this asks.
 *
 * It follows [Away]'s way to Rouen. Leaving home, if the phone was seen at home in the last 10 minutes, Rouen's server is
 * asked to put the last zone's queue on this phone's Roon zone, paused; coming home, to give that queue to the home
 * zone, paused, and a home zone that is playing is said in a toast. The first way decided in a run is only noted, so an
 * app opened already away takes nothing. Started by the player service, so it works with the screen off.
 */
object HomeAway {
    /** How often, while at home, the time last seen at home is noted. */
    private const val TICK_MS = 60_000L
    private const val TIMEOUT_MS = 30_000
    private val main = Handler(Looper.getMainLooper())
    private val work = Executors.newSingleThreadExecutor { r -> Thread(r, "home-away").apply { isDaemon = true } }
    @Volatile private var app: Context? = null
    /** The way last decided: home (true), away (false), none yet this run (null). Main thread. */
    private var last: Boolean? = null
    /** When the phone was last seen at home (0: not this run). */
    @Volatile private var homeAt = 0L
    /** Moves on at each crossing, so asking for one stops when the phone crosses back. */
    @Volatile private var trip = 0

    /** Follow the way from now on (main thread; again is harmless). */
    fun start(c: Context) {
        if (app != null) return
        app = c.applicationContext
        Away.listen { a -> heard(a) }
        Away.active(c)?.let { heard(it) }
        main.postDelayed(tick, TICK_MS)
        // The screen coming on is the phone picked up: still at home then counts, though the minute's tick slept with it.
        val f = IntentFilter(Intent.ACTION_SCREEN_ON)
        val a = c.applicationContext
        if (Build.VERSION.SDK_INT >= 33) a.registerReceiver(screenOn, f, Context.RECEIVER_NOT_EXPORTED) else a.registerReceiver(screenOn, f)
    }

    /**
     * Still at home, noted from a way that has settled ([Away.settled]): a phone left asleep at home overnight and woken
     * away takes nothing, and one woken away still showing home until its new look settles is not counted at home.
     */
    private fun stillHome() {
        val c = app ?: return
        Away.settled(c)?.let { if (Handover.homeOf(it.kind, it.reach, it.onLan) == true) homeAt = System.currentTimeMillis() }
    }

    /** Every minute while the phone is awake. */
    private val tick = object : Runnable {
        override fun run() {
            stillHome()
            main.postDelayed(this, TICK_MS)
        }
    }

    private val screenOn = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = stillHome()
    }

    /** A way decided (main thread). */
    private fun heard(a: Away.Active) {
        val c = app ?: return
        val home = Handover.homeOf(a.kind, a.reach, a.onLan) ?: return
        val now = System.currentTimeMillis()
        val crossing = Handover.crossing(last, home)
        last = home
        when (crossing) {
            Handover.Crossing.LEAVING -> {
                val n = ++trip
                if (Handover.leaving(homeAt, now)) work.execute { ask(c, true, n) }
                else AppLog.line("AWAY", "away, but not just from home: no zone's queue taken")
            }
            Handover.Crossing.ARRIVING -> { val n = ++trip; work.execute { ask(c, false, n) } }
            Handover.Crossing.NONE -> {}
        }
        if (home) homeAt = now
    }

    /** Ask the server, on the way in use at each try, until it answers or the phone crosses back ([work] thread). */
    private fun ask(c: Context, leaving: Boolean, n: Int) {
        val path = if (leaving) Handover.TAKE else Handover.GIVE
        val cat = if (leaving) "AWAY" else "PHONE"
        val tries = if (leaving) Handover.LEAVE_TRIES else Handover.ARRIVE_TRIES
        val body = JSONObject().put("device_id", Prefs.deviceId(c))
        for (i in 0 until tries) {
            if (n != trip) return
            val w = Away.active(c)
            val r = if (w == null || w.reach != Way.Reach.YES) null else try {
                Api(w.base, CookieManager.getInstance(), PageRelay.loginBase(w.base)).post(path, body, TIMEOUT_MS)
            } catch (e: IOException) {
                null   // not reached this time: asked again below, and said if it never is
            }
            when (Handover.next(r?.code)) {
                Handover.Next.DONE -> {
                    val j = r?.json()
                    AppLog.line(cat, Handover.said(leaving, j?.optBoolean("moved") == true, j?.optString("name").orEmpty(), j?.optString("why").orEmpty()))
                    return
                }
                Handover.Next.STOP -> {
                    val err = r?.json()?.optString("error").orEmpty()
                    AppLog.line(cat, (if (leaving) "away: no zone's queue taken: " else "home: the phone's queue stayed on it: ") + err)
                    if (!leaving && r?.code == 409) main.post { Toast.makeText(c, Handover.stayed(err), Toast.LENGTH_LONG).show() }
                    return
                }
                Handover.Next.AGAIN -> if (i < tries - 1) Thread.sleep(Handover.AGAIN_MS)
            }
        }
        AppLog.line(cat, if (leaving) "away: Rouen wasn't reached to take a zone's queue" else "home: Rouen wasn't reached to give it the phone's queue", anomaly = true)
    }
}
