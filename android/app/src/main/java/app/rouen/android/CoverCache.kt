package app.rouen.android

import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicLong

/**
 * Images from Rouen kept on the phone (dev/design/phone-page.md §3.3, S3; device-cache.md §3.3; 2.0.10-t43): each
 * kept as Rouen's answer says it may be ([keepFor]), a cover ("immutable") until room is needed, an image with a time to
 * live (an artist's photo, "a day") that long, anything else not at all. One file per image under [dir], named by a
 * hash of its address, its first line saying until when it may be used and its type, then the image.
 *
 * Room: within [limit] bytes, the image shown longest ago goes first ([trim]): a file's time is when it was kept or
 * last shown (touched at most every [TOUCH_MS], so showing a cover is not a write each time). Over the limit, images
 * go until the cache is at [TRIM_TO] of it, so the next few kept do not each start a trim. [dir] is the app's cache
 * folder, which Android may empty itself; nothing is lost but the time to fetch again.
 *
 * Free of Android, so it is tested on the JVM (src/test). Safe from the WebView's threads at once: a file is written
 * beside its place and renamed into it, so a reader sees the old image or the new, never half of one.
 */
class CoverCache(private val dir: File, private val limit: () -> Long, private val now: () -> Long = System::currentTimeMillis) {
    class Hit(val type: String, val body: ByteArray)

    /** What the files in [dir] hold, as last counted ([count]) and kept up since; -1 until first counted. */
    private val held = AtomicLong(-1)
    private val trimming = Any()

    /** The image kept for [address], or null: never kept, its time out (then dropped), or unreadable (dropped). */
    fun get(address: String): Hit? {
        val f = File(dir, name(address))
        val bytes = try { f.readBytes() } catch (e: IOException) { return null }   // not kept, or gone under us
        val nl = bytes.indexOf('\n'.code.toByte())
        val head = if (nl > 0) String(bytes, 0, nl, Charsets.UTF_8).split(' ') else emptyList()
        val until = head.getOrNull(0)?.toLongOrNull()
        val type = head.getOrNull(1)
        val t = now()
        if (until == null || type == null || !type.startsWith("image/") || (until != 0L && t >= until)) {
            drop(f)
            return null
        }
        if (t - f.lastModified() > TOUCH_MS) f.setLastModified(t)
        return Hit(type, bytes.copyOfRange(nl + 1, bytes.size))
    }

    /**
     * [body], Rouen's answer for [address] with its [type] and [cacheControl], kept when it may be: an image, kept as
     * [keepFor] says, and no bigger than a tenth of the room. True when kept.
     */
    fun put(address: String, type: String?, cacheControl: String?, body: ByteArray): Boolean {
        val keep = keepFor(cacheControl) ?: return false
        val kind = type?.substringBefore(';')?.trim()?.lowercase() ?: return false
        if (!kind.startsWith("image/") || kind.contains(' ') || body.isEmpty() || body.size > limit() / 10) return false
        val t = now()
        val head = "${if (keep == 0L) 0L else t + keep} $kind\n".toByteArray(Charsets.UTF_8)
        val f = File(dir, name(address))
        val part = File(dir, f.name + ".part-" + Thread.currentThread().id)
        try {
            dir.mkdirs()
            part.outputStream().use { it.write(head); it.write(body) }
            val was = f.length()
            if (!part.renameTo(f)) { part.delete(); return false }
            f.setLastModified(t)
            if (held.get() >= 0) held.addAndGet(f.length() - was)
        } catch (e: IOException) {
            part.delete()
            return false   // the phone's storage full or the folder gone: shown from Rouen as before
        }
        if (held() > limit()) trim()
        return true
    }

    /** What the cache holds now, in bytes. */
    fun held(): Long {
        val h = held.get()
        return if (h >= 0) h else synchronized(trimming) { count().sumOf { it.length() }.also { held.set(it) } }
    }

    /** Within the room: the images shown longest ago dropped until the cache is at [TRIM_TO] of [limit]. */
    fun trim() {
        synchronized(trimming) {
            val files = count()
            var total = files.sumOf { it.length() }
            val room = limit()
            if (total > room) {
                val to = (room * TRIM_TO).toLong()
                for (f in files.sortedBy { it.lastModified() }) {
                    if (total <= to) break
                    val n = f.length()
                    if (f.delete()) total -= n
                }
            }
            held.set(total)
        }
    }

    /** Everything dropped (Settings → Downloads & Offline → Cover cache → Clear). */
    fun clear() {
        synchronized(trimming) {
            dir.listFiles()?.forEach { it.delete() }
            held.set(0)
        }
    }

    /** The kept images (not a file still being written). */
    private fun count(): List<File> = dir.listFiles()?.filter { it.isFile && !it.name.contains(".part-") } ?: emptyList()

    private fun drop(f: File) {
        val n = f.length()
        if (f.delete() && held.get() >= 0) held.addAndGet(-n)
    }

    companion object {
        const val TOUCH_MS = 10 * 60 * 1000L
        const val TRIM_TO = 0.9

        /**
         * How long Rouen's Cache-Control lets an image be kept, in ms: 0 for "immutable" (until room is needed), its
         * max-age otherwise; null when it may not be kept (no-store, no-cache, private, no max-age, or max-age 0).
         */
        fun keepFor(cacheControl: String?): Long? {
            val parts = cacheControl?.split(',')?.map { it.trim().lowercase() } ?: return null
            if (parts.any { it == "no-store" || it == "no-cache" || it == "private" }) return null
            val age = parts.firstOrNull { it.startsWith("max-age=") }?.removePrefix("max-age=")?.toLongOrNull() ?: return null
            if (age <= 0) return null
            return if ("immutable" in parts) 0L else age * 1000
        }

        /** The file an address is kept in: a hash of it, so any address is a safe name. */
        fun name(address: String): String =
            MessageDigest.getInstance("SHA-256").digest(address.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    }
}
