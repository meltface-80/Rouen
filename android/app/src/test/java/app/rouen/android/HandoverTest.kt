package app.rouen.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The queue follows the phone (Handover.kt, dev/design/queue-transfer.md §2.5): the rules HomeAway asks by. */
class HandoverTest {

    @Test fun `home is the page's home network, and only a way that reaches Rouen decides anything`() {
        assertEquals(true, Handover.homeOf(Way.Kind.HOME, Way.Reach.YES, true))
        assertEquals(false, Handover.homeOf(Way.Kind.ENGINE, Way.Reach.YES, null))
        assertEquals(false, Handover.homeOf(Way.Kind.DIRECT, Way.Reach.YES, false))
        assertEquals("home's address through a VPN off the server's subnet is away", false, Handover.homeOf(Way.Kind.HOME, Way.Reach.YES, false))
        assertNull("still connecting", Handover.homeOf(Way.Kind.ENGINE, Way.Reach.CONNECTING, null))
        assertNull("not reaching Rouen", Handover.homeOf(Way.Kind.HOME, Way.Reach.NO, true))
    }

    @Test fun `a crossing is a change from the way last decided, and the first of a run is only noted`() {
        assertEquals(Handover.Crossing.LEAVING, Handover.crossing(true, false))
        assertEquals(Handover.Crossing.ARRIVING, Handover.crossing(false, true))
        assertEquals(Handover.Crossing.NONE, Handover.crossing(true, true))
        assertEquals("opened already away", Handover.Crossing.NONE, Handover.crossing(null, false))
        assertEquals(Handover.Crossing.NONE, Handover.crossing(null, true))
        assertEquals("a way that decides nothing", Handover.Crossing.NONE, Handover.crossing(true, null))
    }

    @Test fun `leaving takes the queue only when the phone was at home in the last 10 minutes`() {
        val now = 50_000_000L
        assertTrue(Handover.leaving(now - 60_000, now))
        assertTrue(Handover.leaving(now - Handover.HOME_WITHIN_MS, now))
        assertFalse("asleep at home overnight", Handover.leaving(now - Handover.HOME_WITHIN_MS - 1, now))
        assertFalse("never at home this run", Handover.leaving(0, now))
        assertFalse("a clock that went back", Handover.leaving(now + 1_000, now))
    }

    @Test fun `an answer - 2xx done, 4xx the answer, none or 5xx asked again, for 2 minutes leaving and 30 s home`() {
        assertEquals(Handover.Next.DONE, Handover.next(200))
        assertEquals(Handover.Next.STOP, Handover.next(409))
        assertEquals(Handover.Next.STOP, Handover.next(400))
        assertEquals("the phone's zone not in Roon yet", Handover.Next.AGAIN, Handover.next(503))
        assertEquals(Handover.Next.AGAIN, Handover.next(null))
        assertEquals(120_000L, Handover.LEAVE_TRIES * Handover.AGAIN_MS)
        assertEquals(30_000L, Handover.ARRIVE_TRIES * Handover.AGAIN_MS)
    }

    @Test fun `what is said - the toast for a home zone playing, and each outcome for the log`() {
        assertEquals("Lounge is playing, so your queue stayed on the phone.", Handover.stayed("Lounge is playing"))
        assertEquals("Lounge is playing, so your queue stayed on the phone.", Handover.stayed("Lounge is playing."))
        assertEquals("The home zone is playing, so your queue stayed on the phone.", Handover.stayed(" "))
        assertEquals("away: Lounge's queue is on this phone, paused", Handover.said(true, true, "Lounge", ""))
        assertEquals("home: this phone's queue is on Kitchen, paused", Handover.said(false, true, "Kitchen", ""))
        assertEquals("away: no zone's queue taken: Transfer Queue is off", Handover.said(true, false, "", "Transfer Queue is off"))
        assertEquals("home: the phone's queue stays on it: the server said nothing to move", Handover.said(false, false, "", ""))
    }
}
