package app.rouen.android

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The back button (BackStep.kt, dev/design/android-app.md §4.25, 2.0.9-t21). The owner, 2026-12-12: "allow the Android
 * app to use the Android back button to go back in the ui. Mandarin can". Until then a press went back through the
 * page's history, which only the Pitchfork reviews keep: everywhere else it left the app.
 */
class BackStepTest {
    @Test fun `THE one - the page closed what was on top - nothing more, whatever its history`() {
        assertEquals(BackStep.Act.DONE, BackStep.decide("\"closed\"", canGoBack = false))
        assertEquals(BackStep.Act.DONE, BackStep.decide("\"closed\"", canGoBack = true))
    }

    @Test fun `nothing to close - the app to the back, not back through the page's history`() {
        assertEquals(BackStep.Act.AWAY, BackStep.decide("\"none\"", canGoBack = true))
        assertEquals(BackStep.Act.AWAY, BackStep.decide("\"none\"", canGoBack = false))
    }

    @Test fun `a page that can't answer - back through its history while it has one, else the app to the back`() {
        for (answer in listOf("\"absent\"", "null", null, "")) {
            assertEquals("answer $answer", BackStep.Act.HISTORY, BackStep.decide(answer, canGoBack = true))
            assertEquals("answer $answer", BackStep.Act.AWAY, BackStep.decide(answer, canGoBack = false))
        }
    }

    @Test fun `the question asks the page's RouenBack and answers absent when there is none`() {
        assert(BackStep.ASK.contains("window.RouenBack.back()"))
        assert(BackStep.ASK.contains("'absent'"))
    }
}
