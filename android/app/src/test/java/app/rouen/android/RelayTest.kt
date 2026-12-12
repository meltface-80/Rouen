package app.rouen.android

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import kotlin.concurrent.thread

/**
 * The page's one address (Relay.kt, dev/design/android-app.md §4.16): with real sockets on 127.0.0.1. The owner,
 * 2026-10-29, Wi-Fi off: the music went on, but the page was covered for seconds and loaded again — "Ideally this
 * transition should be seamless like mandarin".
 */
class RelayTest {
    private val open = mutableListOf<AutoCloseable>()

    @After fun close() { open.reversed().forEach { runCatching { it.close() } } }

    /** A far end that answers each line with its own name and the line, then closes. */
    private fun upstream(name: String): ServerSocket {
        val s = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
        open += s
        thread(isDaemon = true) {
            while (!s.isClosed) {
                val c = runCatching { s.accept() }.getOrNull() ?: break
                thread(isDaemon = true) {
                    c.use {
                        val line = it.getInputStream().bufferedReader().readLine() ?: return@use
                        it.getOutputStream().write("$name:$line\n".toByteArray())
                        it.getOutputStream().flush()
                    }
                }
            }
        }
        return s
    }

    private fun freePort(): Int = ServerSocket(0).use { it.localPort }

    private fun ask(port: Int, line: String): String? = Socket("127.0.0.1", port).use {
        it.soTimeout = 5000
        it.getOutputStream().write("$line\n".toByteArray())
        it.getOutputStream().flush()
        it.getInputStream().bufferedReader().readLine()
    }

    private fun addr(s: ServerSocket) = InetSocketAddress("127.0.0.1", s.localPort)

    @Test fun `a connection is joined to the way in use, and a new one to the way switched to - the page keeps its address`() {
        val home = upstream("home"); val engine = upstream("engine")
        val way = AtomicReference<InetSocketAddress?>(addr(home))
        val port = freePort()
        val relay = Relay(port, { way.get() }).also { open += AutoCloseable { it.stop() } }
        assertTrue(relay.start())
        assertEquals("home:hello", ask(port, "hello"))
        way.set(addr(engine))   // the Wi-Fi gone: the built-in Tailscale
        assertEquals("engine:again", ask(port, "again"))
        way.set(addr(home))
        assertEquals("home:back", ask(port, "back"))
    }

    @Test fun `with no way yet a connection waits for one, rather than failing`() {
        val engine = upstream("engine")
        val way = AtomicReference<InetSocketAddress?>(null)
        val port = freePort()
        val relay = Relay(port, { way.get() }, waitMs = 5000).also { open += AutoCloseable { it.stop() } }
        assertTrue(relay.start())
        thread(isDaemon = true) { Thread.sleep(400); way.set(addr(engine)) }   // the engine up a moment later
        assertEquals("engine:wait", ask(port, "wait"))
    }

    @Test fun `no way within the wait - closed, not left hanging`() {
        val port = freePort()
        val relay = Relay(port, { null }, waitMs = 300).also { open += AutoCloseable { it.stop() } }
        assertTrue(relay.start())
        val t0 = System.nanoTime()
        assertNull(ask(port, "anyone"))
        assertTrue("closed after the wait", (System.nanoTime() - t0) / 1_000_000 in 250..4000)
    }

    @Test fun `a way that doesn't answer - the connection closed, and the way looked at again`() {
        val gone = freePort()   // nothing listens there
        val looked = AtomicInteger()
        val port = freePort()
        val relay = Relay(port, { InetSocketAddress("127.0.0.1", gone) }, connectMs = 1000, unreached = { looked.incrementAndGet() })
            .also { open += AutoCloseable { it.stop() } }
        assertTrue(relay.start())
        assertNull(ask(port, "hello"))
        // The relay closes the page's connection and then tells unreached, so the page can see the close a moment
        // before the count goes up: wait for it, with a limit. Reading it at once failed on dev's runner (2.0.9's
        // release, 2026-12-12: "expected 1 but was 0").
        val until = System.nanoTime() + 3_000_000_000L
        while (looked.get() == 0 && System.nanoTime() < until) Thread.sleep(10)
        assertEquals(1, looked.get())
    }

    @Test fun `the port taken - start says so, so the page loads the old way`() {
        val taken = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1")).also { open += it }
        val relay = Relay(taken.localPort, { null })
        assertEquals(false, relay.start())
        assertEquals(false, relay.running())
    }

    @Test fun `a way's base as an address`() {
        assertEquals(InetSocketAddress("127.0.0.1", 34500), Relay.addressOf("http://127.0.0.1:34500"))
        assertEquals(InetSocketAddress("192.168.1.20", 3399), Relay.addressOf("http://192.168.1.20:3399/"))
        assertNull(Relay.addressOf("http://nohost"))
        assertNull(Relay.addressOf("http://h:99999"))
    }

    @Test fun `offline, with no way to Rouen, the app answers the connection itself - and Rouen's back, the way does`() {
        val home = upstream("home")
        val way = AtomicReference<InetSocketAddress?>(null)
        val offline = java.util.concurrent.atomic.AtomicBoolean(true)
        val port = freePort()
        val relay = Relay(port, { if (offline.get()) null else way.get() }, waitMs = 300, local = { s ->
            if (!offline.get()) false else {
                s.use { val line = it.getInputStream().bufferedReader().readLine(); it.getOutputStream().write("app:$line\n".toByteArray()); it.getOutputStream().flush() }
                true
            }
        }).also { open += AutoCloseable { it.stop() } }
        assertTrue(relay.start())
        assertEquals("app:hello", ask(port, "hello"))
        offline.set(false); way.set(addr(home))
        assertEquals("home:back", ask(port, "back"))
    }

    /**
     * The owner's log, 2026-12-12 17:25 (2.0.9-t24): "crash on relay: java.net.SocketException: Socket is closed, at
     * Relay.join". A connection the page closes at once (a request it gave up) ends its first direction in an instant,
     * and that direction closes both sockets; the join then asked the closed far socket for its stream, on a relay thread
     * with nothing to catch it, and Android ends the app for an exception no thread caught. Many such connections, as a
     * page leaving a screen makes: nothing may escape onto a relay thread, and the relay still answers afterwards.
     */
    @Test fun `connections the page closes at once - nothing escapes onto a relay thread, and the relay goes on`() {
        val home = upstream("home")
        val escaped = java.util.Collections.synchronizedList(mutableListOf<Throwable>())
        val before = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { t, e -> if (t.name == "relay") escaped += e else before?.uncaughtException(t, e) }
        open += AutoCloseable { Thread.setDefaultUncaughtExceptionHandler(before) }
        val way = AtomicReference<InetSocketAddress?>(null)
        val port = freePort()
        val relay = Relay(port, { way.get() }, waitMs = 10_000).also { open += AutoCloseable { it.stop() } }
        assertTrue(relay.start())
        repeat(3) {
            way.set(null)   // the joins held until the way comes, so they all start together on closed connections
            val gone = (1..150).map { Socket("127.0.0.1", port).apply { setSoLinger(true, 0) } }
            Thread.sleep(100)
            gone.forEach { it.close() }
            Thread.sleep(50)
            way.set(addr(home))
            Thread.sleep(400)
        }
        assertEquals("an exception escaped onto a relay thread, which ends the app: " + escaped.firstOrNull(), 0, escaped.size)
        assertEquals("home:still", ask(port, "still"))
    }
}
