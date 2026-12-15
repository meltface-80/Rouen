package app.rouen.android

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/** Images from Rouen kept on the phone (dev/design/phone-page.md §3.3, §5; device-cache.md §3.3; 2.0.10-t43). */
class CoverCacheTest {
    @get:Rule val tmp = TemporaryFolder()

    private val cover = "public, max-age=604800, immutable"   // lib/covers.js
    private val photo = "public, max-age=86400"               // lib/routes/display-photo.js
    private var clock = 1_000_000_000L
    private var room = 10_000L

    private fun cache(dir: File = File(tmp.root, "covers")) = CoverCache(dir, { room }, { clock })
    private fun img(n: Int, fill: Int = n) = ByteArray(n) { fill.toByte() }

    @Test fun THE_ONE_aCoverIsKeptAndAnsweredFromThePhone() {
        val c = cache()
        assertNull(c.get("/api/image/k1?size=500"))
        assertTrue(c.put("/api/image/k1?size=500", "image/jpeg", cover, img(100)))
        val hit = c.get("/api/image/k1?size=500")
        assertNotNull("a kept cover not answered from the phone", hit)
        assertEquals("image/jpeg", hit!!.type)
        assertArrayEquals(img(100), hit.body)
        assertNull("another size is another image", c.get("/api/image/k1?size=800"))
        clock += 365L * 24 * 3600 * 1000
        assertNotNull("an immutable cover dropped with time: it is kept until room is needed", c.get("/api/image/k1?size=500"))
        assertNotNull("kept across the app's restarts", cache().get("/api/image/k1?size=500"))
    }

    @Test fun anImageWithATimeToLiveIsKeptThatLong() {
        val c = cache()
        assertTrue(c.put("/api/display/photo?u=a", "image/png", photo, img(50)))
        clock += 86_399_000
        assertNotNull(c.get("/api/display/photo?u=a"))
        clock += 1_000
        assertNull("kept past its day", c.get("/api/display/photo?u=a"))
        assertEquals("its file not dropped", 0L, c.held())
        assertEquals(0, File(tmp.root, "covers").listFiles()!!.size)
    }

    @Test fun keptOnlyAsRouenSaysItMayBe() {
        assertEquals(0L, CoverCache.keepFor(cover))
        assertEquals(86_400_000L, CoverCache.keepFor(photo))
        assertEquals(60_000L, CoverCache.keepFor("Max-Age=60"))
        assertNull(CoverCache.keepFor(null))
        assertNull(CoverCache.keepFor("public"))
        assertNull(CoverCache.keepFor("public, immutable"))
        assertNull(CoverCache.keepFor("max-age=0"))
        assertNull(CoverCache.keepFor("max-age=abc"))
        assertNull(CoverCache.keepFor("no-store, max-age=600"))
        assertNull(CoverCache.keepFor("no-cache, max-age=600"))
        assertNull(CoverCache.keepFor("private, max-age=600"))
        val c = cache()
        assertFalse(c.put("/a", "image/jpeg", null, img(10)))
        assertFalse(c.put("/b", "image/jpeg", "no-store", img(10)))
        assertFalse("not an image", c.put("/c", "application/json", cover, img(10)))
        assertFalse(c.put("/d", null, cover, img(10)))
        assertFalse("empty", c.put("/e", "image/jpeg", cover, ByteArray(0)))
        assertFalse("more than a tenth of the room", c.put("/f", "image/jpeg", cover, img(1_001)))
        assertTrue(c.put("/g", "image/jpeg; charset=binary", cover, img(1_000)))
        assertEquals("image/jpeg", c.get("/g")!!.type)
        for (a in listOf("/a", "/b", "/c", "/d", "/e", "/f")) assertNull(a, c.get(a))
    }

    @Test fun theRoomTheImageShownLongestAgoGoesFirst() {
        room = 2_000
        val c = cache()
        for (i in 1..9) { assertTrue(c.put("/i$i", "image/jpeg", cover, img(190, i))); clock += 60_000 }
        clock += CoverCache.TOUCH_MS + 1
        assertNotNull(c.get("/i1"))   // shown again: now the newest
        clock += 60_000
        val before = c.held()
        assertTrue("precondition: the tenth image does not take the cache over its room", before + 203 > 2_000)
        assertTrue(c.put("/i10", "image/jpeg", cover, img(190, 10)))
        assertTrue("not trimmed to a tenth under the room: ${c.held()}", c.held() <= 1_800)
        assertNotNull("the one shown again went before older ones", c.get("/i1"))
        assertNull("the one shown longest ago kept", c.get("/i2"))
        assertTrue(c.put("/i11", "image/jpeg", cover, img(190, 11)))
        assertTrue("over the room: ${c.held()}", c.held() <= 2_000)
        assertNotNull(c.get("/i11"))
        assertNotNull(c.get("/i10"))
        assertEquals("held is not what the files hold", File(tmp.root, "covers").listFiles()!!.sumOf { it.length() }, c.held())
    }

    @Test fun showingAnImageIsNotAWriteEachTime() {
        val c = cache()
        c.put("/a", "image/jpeg", cover, img(10))
        val f = File(File(tmp.root, "covers"), CoverCache.name("/a"))
        val kept = f.lastModified()
        clock += CoverCache.TOUCH_MS
        c.get("/a")
        assertEquals("touched within TOUCH_MS", kept, f.lastModified())
        clock += 1_000
        c.get("/a")
        assertEquals(clock / 1000, f.lastModified() / 1000)
    }

    @Test fun aSmallerRoomChosenTrimsAtOnceAndClearEmptiesIt() {
        val c = cache()
        for (i in 1..5) { c.put("/i$i", "image/jpeg", cover, img(900)); clock += 60_000 }
        assertTrue(c.held() >= 4_500)
        room = 2_000
        c.trim()
        assertTrue(c.held() <= 1_800)
        assertNotNull(c.get("/i5"))
        assertNull(c.get("/i1"))
        c.clear()
        assertEquals(0L, c.held())
        assertNull(c.get("/i5"))
        assertEquals(0, File(tmp.root, "covers").listFiles()!!.size)
    }

    @Test fun whatIsHeldIsCountedFromTheFilesOnceThenKeptUp() {
        val dir = File(tmp.root, "covers")
        cache(dir).put("/a", "image/jpeg", cover, img(100))
        val c = cache(dir)
        val one = File(dir, CoverCache.name("/a")).length()
        assertEquals(one, c.held())
        c.put("/a", "image/jpeg", cover, img(300))   // the same address again: replaced, not counted twice
        c.put("/b", "image/jpeg", cover, img(50))
        assertEquals(dir.listFiles()!!.sumOf { it.length() }, c.held())
        assertEquals(300, c.get("/a")!!.body.size)
        File(dir, "x.part-7").writeBytes(img(500))   // a file still being written is not kept
        assertEquals(dir.listFiles()!!.filter { !it.name.contains(".part-") }.sumOf { it.length() }, cache(dir).held())
    }

    @Test fun anUnreadableFileIsDroppedNotShown() {
        val dir = File(tmp.root, "covers")
        val c = cache(dir)
        c.held()
        dir.mkdirs()
        for ((addr, text) in listOf("/a" to "garbage", "/b" to "0 text/html\n<p>", "/c" to "\nimg", "/d" to "x image/jpeg\nimg")) {
            File(dir, CoverCache.name(addr)).writeText(text)
            assertNull(addr, c.get(addr))
            assertFalse("$addr left on the phone", File(dir, CoverCache.name(addr)).exists())
        }
    }

    @Test fun aFolderThatCannotBeWrittenKeepsNothingAndDoesNotThrow() {
        val blocked = File(tmp.root, "blocked").apply { writeText("a file where the folder would be") }
        val c = cache(blocked)
        assertFalse(c.put("/a", "image/jpeg", cover, img(10)))
        assertNull(c.get("/a"))
        assertEquals(0L, c.held())
    }
}
