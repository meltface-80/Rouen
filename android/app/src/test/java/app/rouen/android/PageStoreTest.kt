package app.rouen.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

/** Rouen's page kept on the phone (dev/design/phone-page.md §3.1, §5; 2.0.9-t24). */
class PageStoreTest {
    @get:Rule val tmp = TemporaryFolder()

    private fun listing(version: String, files: Map<String, String>, pages: Map<String, String> = mapOf("/" to "index.html")): PageStore.Listing {
        val arr = JSONArray()
        for ((p, body) in files) arr.put(JSONObject().put("path", p).put("bytes", body.length).put("sha256", PageStore.sha(body.toByteArray())))
        val json = JSONObject().put("version", version).put("files", arr).put("pages", JSONObject(pages)).toString()
        return PageStore.Listing.parse(json)!!
    }

    private val v1 = mapOf("index.html" to "<html>1</html>", "app.js" to "app1", "icons/a.png" to "png")
    private val v2 = mapOf("index.html" to "<html>2</html>", "app.js" to "app1", "icons/a.png" to "png", "new.css" to "css2")

    /** Rouen, answering [files] and counting what it is asked. */
    private class Rouen(var files: Map<String, String>) {
        val asked = mutableListOf<String>()
        fun fetch(p: String): ByteArray? { asked += p; return files[p]?.toByteArray() }
    }

    private val none: (String) -> ByteArray? = { null }

    @Test fun THE_ONE_aNewVersionIsFetchedBesideTheOldAndUsedOnlyWhenWhole() {
        val store = PageStore(tmp.root)
        val rouen = Rouen(v1)
        assertEquals(PageStore.Outcome.READY, store.sync(listing("1", v1), none, rouen::fetch))
        assertEquals("1", store.current())
        assertEquals("<html>1</html>", store.file("1", "/")!!.readText())

        // Rouen updated: only what changed is fetched; while a file can't be had, version 1 stays in use, whole.
        rouen.files = v2 - "new.css"
        rouen.asked.clear()
        assertEquals(PageStore.Outcome.FAILED, store.sync(listing("2", v2), none, rouen::fetch))
        assertEquals("1", store.current())
        assertEquals("<html>1</html>", store.file("1", "/")!!.readText())
        assertEquals("app1", store.file("1", "/app.js")!!.readText())
        assertNull("a version not whole serves nothing", store.file("2", "/"))
        assertEquals(setOf("index.html", "new.css"), rouen.asked.toSet())

        // Taken up where it was left: what was fetched is not asked again.
        rouen.files = v2
        rouen.asked.clear()
        assertEquals(PageStore.Outcome.READY, store.sync(listing("2", v2), none, rouen::fetch))
        assertEquals(listOf("new.css"), rouen.asked)
        assertEquals("2", store.current())
        assertEquals("<html>2</html>", store.file("2", "/")!!.readText())
        assertEquals("css2", store.file("2", "/new.css")!!.readText())
        assertFalse("the old folder is removed", File(tmp.root, "1").exists())
        assertFalse(File(tmp.root, "2.part").exists())
    }

    @Test fun theSameVersionIsNothingToDo() {
        val store = PageStore(tmp.root)
        val rouen = Rouen(v1)
        store.sync(listing("1", v1), none, rouen::fetch)
        rouen.asked.clear()
        assertEquals(PageStore.Outcome.SAME, store.sync(listing("1", v1), none, rouen::fetch))
        assertEquals(emptyList<String>(), rouen.asked)
    }

    @Test fun theApksCopySeedsTheStoreSoTheFirstStartFetchesNothing() {
        val store = PageStore(tmp.root)
        val rouen = Rouen(v2)
        val apk: (String) -> ByteArray? = { v2[it]?.toByteArray() }
        assertEquals(PageStore.Outcome.READY, store.sync(listing("2", v2), apk, rouen::fetch))
        assertEquals(emptyList<String>(), rouen.asked)
        // The APK of an older version: only what differs comes from Rouen.
        val older = PageStore(tmp.newFolder("b"))
        assertEquals(PageStore.Outcome.READY, older.sync(listing("2", v2), { v1[it]?.toByteArray() }, rouen::fetch))
        assertEquals(setOf("index.html", "new.css"), rouen.asked.toSet())
    }

    @Test fun aFileWithTheWrongHashIsNeverKept() {
        val store = PageStore(tmp.root)
        val bad: (String) -> ByteArray? = { p -> if (p == "app.js") "tampered".toByteArray() else v1[p]?.toByteArray() }
        assertEquals(PageStore.Outcome.FAILED, store.sync(listing("1", v1), none, bad))
        assertNull(store.current())
        assertNull(store.choose("1"))
        assertNull("Rouen's version not known for this load: Rouen's own", store.pin(null))
    }

    @Test fun whichFolderAPageLoadIsServedFrom() {
        val store = PageStore(tmp.root)
        assertNull("no store: Rouen's own", store.choose("1"))
        store.sync(listing("1", v1), none, Rouen(v1)::fetch)
        assertEquals("the same version as Rouen answered for this load", "1", store.choose("1"))
        assertNull("Rouen another version: Rouen's own", store.choose("2"))
    }

    @Test fun aPageLoadNeverWaitsOnAFetchAndTheFolderOnShowIsReadAtTheSwap() {
        val store = PageStore(tmp.root)
        store.sync(listing("1", v1), none, Rouen(v1)::fetch)
        val inFetch = java.util.concurrent.CountDownLatch(1)
        val letGo = java.util.concurrent.CountDownLatch(1)
        val slow: (String) -> ByteArray? = { p -> if (p == "new.css") { inFetch.countDown(); letGo.await() }; v2[p]?.toByteArray() }
        val t = Thread { store.sync(listing("2", v2), none, slow) }
        t.start()
        assertTrue(inFetch.await(5, java.util.concurrent.TimeUnit.SECONDS))
        // Rouen slow to send a file: a page load meanwhile is still served at once, from the folder in use, and pinned.
        val asked = java.util.concurrent.Executors.newSingleThreadExecutor().submit<String?> { store.pin("1") }
        assertEquals("1", asked.get(2, java.util.concurrent.TimeUnit.SECONDS))
        letGo.countDown()
        t.join(5000)
        assertEquals("2", store.current())
        assertEquals("the folder chosen during the fetch is kept", "app1", store.file("1", "/app.js")!!.readText())
    }

    @Test fun theFolderAPageOnShowIsServedFromIsKeptUntilThePageMovesOn() {
        val store = PageStore(tmp.root)
        store.sync(listing("1", v1), none, Rouen(v1)::fetch)
        assertEquals("1", store.pin("1"))
        assertEquals(PageStore.Outcome.READY, store.sync(listing("2", v2), none, Rouen(v2)::fetch))
        assertEquals("2", store.current())
        assertEquals("the page on show still has all of its version", "app1", store.file("1", "/app.js")!!.readText())
        assertEquals("the next load moves on", "2", store.pin("2"))
        store.prune()
        assertNull(store.file("1", "/app.js"))
        assertEquals("<html>2</html>", store.file("2", "/")!!.readText())
    }

    @Test fun onlyTheVersionsOwnFilesAndPagesAreAnswered() {
        val store = PageStore(tmp.root)
        store.sync(listing("1", v1 + ("display.html" to "wall"), mapOf("/" to "index.html", "/display" to "display.html")), none, Rouen(v1 + ("display.html" to "wall"))::fetch)
        assertEquals("wall", store.file("1", "/display")!!.readText())
        assertEquals("png", store.file("1", "/icons/a.png")!!.readText())
        assertNull("not one of its files: Rouen's", store.file("1", "/shelf"))
        assertNull(store.file("1", "/api/status"))
        assertNull(store.file("1", "/../current"))
        assertNull(store.file("1", "/%2e%2e/current"))
        File(tmp.root, "1/stray.js").writeText("x")
        assertNull("on disk but not in the list", store.file("1", "/stray.js"))
    }

    @Test fun anAnswerThatCannotNameAFolderOrAFileIsRefused() {
        val ok = "\"files\":[{\"path\":\"a.js\",\"bytes\":1,\"sha256\":\"${PageStore.sha("a".toByteArray())}\"}]"
        assertNotNull(PageStore.Listing.parse("{\"version\":\"2.0.9-t24\",$ok}"))
        for (v in listOf("..", "../x", "a/b", "", "current", "current.tmp", "1.part", "1.json")) {
            assertNull(v, PageStore.Listing.parse("{\"version\":\"$v\",$ok}"))
        }
        assertNull(PageStore.Listing.parse("{\"version\":\"1\",\"files\":[{\"path\":\"../x\",\"bytes\":1,\"sha256\":\"${"0".repeat(64)}\"}]}"))
        for (bad in listOf(".", "a/./b", "a//b")) {
            assertNull(bad, PageStore.Listing.parse("{\"version\":\"1\",\"files\":[{\"path\":\"$bad\",\"bytes\":1,\"sha256\":\"${"0".repeat(64)}\"}]}"))
        }
        assertNull(PageStore.Listing.parse("{\"version\":\"1\",\"files\":[]}"))
        assertNull(PageStore.Listing.parse("not json"))
    }

    @Test fun aStoreReadAfreshFindsWhatWasInUse() {
        PageStore(tmp.root).sync(listing("1", v1), none, Rouen(v1)::fetch)
        val again = PageStore(tmp.root)
        assertEquals("1", again.current())
        assertTrue(again.file("1", "/index.html")!!.isFile)
    }
}
