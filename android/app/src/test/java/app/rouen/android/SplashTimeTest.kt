package app.rouen.android

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * How long Rouen's logo stands (SplashTime.kt, dev/design/android-app.md §4.15, #687). The owner, 2026-12-16: "Show
 * Rouen logo for longer until connection established", choosing "Not connected, 10 s max": on opening and on return
 * from the background, only while not yet connected; after 10 s the usual screen. Until then it stood 3 s, and only on
 * an opening that wasn't a restore.
 */
class SplashTimeTest {
    @Test fun `THE one - not connected, the logo stands for ten seconds from coming on screen, and no longer`() {
        val at = 50_000L
        assertTrue(SplashTime.stands(connected = false, shownAt = at, now = at))
        assertTrue(SplashTime.stands(connected = false, shownAt = at, now = at + 3_000))
        assertTrue(SplashTime.stands(connected = false, shownAt = at, now = at + 9_999))
        assertFalse(SplashTime.stands(connected = false, shownAt = at, now = at + 10_000))
        assertFalse(SplashTime.stands(connected = false, shownAt = at, now = at + 60_000))
    }

    @Test fun `connected, no logo at any time - a quick switch back, Rouen still reached, shows none`() {
        val at = 50_000L
        for (t in listOf(0L, 1L, 9_999L, 10_000L)) assertFalse("at +$t", SplashTime.stands(connected = true, shownAt = at, now = at + t))
    }

    @Test fun `the time left counts down from ten seconds to nothing, never below or past it`() {
        val at = 50_000L
        assertEquals(10_000L, SplashTime.left(shownAt = at, now = at))
        assertEquals(6_500L, SplashTime.left(shownAt = at, now = at + 3_500))
        assertEquals(0L, SplashTime.left(shownAt = at, now = at + 10_000))
        assertEquals(0L, SplashTime.left(shownAt = at, now = at + 25_000))
        assertEquals(10_000L, SplashTime.left(shownAt = at, now = at - 1))
    }

    @Test fun `ten seconds at most, the owner's choice`() {
        assertEquals(10_000L, SplashTime.MAX_MS)
    }
}
