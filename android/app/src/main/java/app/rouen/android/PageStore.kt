package app.rouen.android

import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap

/**
 * Rouen's page kept on the phone (dev/design/phone-page.md §3.1, 2.0.9-t24): one folder per Rouen version under
 * [root] (`files/page/<version>/`), with that version's list beside it (`<version>.json`, as `GET /api/page/files`
 * answered it) and a note of the one in use (`current`).
 *
 * A new version is made in `<version>.part/`, beside the one in use, from whichever has each file with its hash: the
 * folder in use, the copy the APK carries, Rouen. Only once every file is there and checked is the folder named and
 * noted in use, so a folder in use is always whole, and a page load served from one folder never mixes versions.
 * Interrupted, the `.part` folder is taken up where it was left the next time.
 *
 * Free of Android, so it is tested on the JVM (src/test).
 */
class PageStore(private val root: File) {
    class Entry(val path: String, val bytes: Long, val sha256: String)

    class Listing(val version: String, val files: List<Entry>, val pages: Map<String, String>, val json: String) {
        private val names = files.mapTo(HashSet()) { it.path }

        /** The file of this version a path of the page's own address is, or null when it is none of its files. */
        fun fileFor(urlPath: String): String? {
            val name = pages[urlPath] ?: urlPath.removePrefix("/")
            return name.takeIf { it in names && OfflineSite.safe(it) }
        }

        companion object {
            /** Rouen's answer, or null when it is not one this store can keep. */
            fun parse(json: String): Listing? = try {
                val o = JSONObject(json)
                val version = o.getString("version")
                val arr = o.getJSONArray("files")
                val files = (0 until arr.length()).map { i ->
                    val f = arr.getJSONObject(i)
                    Entry(f.getString("path"), f.getLong("bytes"), f.getString("sha256").lowercase())
                }
                val p = o.optJSONObject("pages")
                val pages = p?.keys()?.asSequence()?.associateWith { p.getString(it) } ?: emptyMap()
                Listing(version, files, pages, json).takeIf {
                    versionOk(version) && files.isNotEmpty() &&
                        files.all { f -> OfflineSite.safe(f.path) && f.path.split('/').none { it.isEmpty() || it == "." } && f.sha256.matches(HEX) }
                }
            } catch (e: JSONException) {
                null
            }
        }
    }

    enum class Outcome { SAME, READY, FAILED }

    private val listings = ConcurrentHashMap<String, Listing>()
    private val building = Any()

    /** The folder the page on show is served from ([pin]); kept through every [sync] and [prune] until the next pin. */
    @Volatile var pinned: String? = null
        private set

    /** The version in use, whole and checked; null when there is none. Never waits on a [sync] (`current` is swapped by a rename). */
    fun current(): String? {
        val v = try { File(root, CURRENT).takeIf { it.isFile }?.readText()?.trim() } catch (e: IOException) { null }
        return v?.takeIf { versionOk(it) && File(root, it).isDirectory && listing(it) != null }
    }

    /**
     * The folder a page load is served from, given Rouen's version as it answered for this load: the one in use when it
     * is that version. Null: the page comes from Rouen, as before.
     */
    fun choose(rouen: String): String? = current()?.takeIf { it == rouen }

    /**
     * A page load's folder chosen ([choose]; [rouen] null: Rouen's own files) and kept as [pinned], under the store's own
     * lock, so no swap removes it between the two. Never waits on a fetch.
     */
    @Synchronized fun pin(rouen: String?): String? {
        pinned = rouen?.let { choose(it) }
        return pinned
    }

    /** Version [version]'s list, or null when that version is not on the phone. */
    fun listing(version: String): Listing? {
        if (!versionOk(version)) return null
        listings[version]?.let { return it }
        val f = File(root, "$version.json")
        val l = try { if (f.isFile) Listing.parse(f.readText()) else null } catch (e: IOException) { null }
        return l?.takeIf { it.version == version }?.also { listings[version] = it }
    }

    /** What a request for [urlPath] (a path at the page's own address) is answered with from [version]: a file, or null. */
    fun file(version: String, urlPath: String): File? {
        val name = listing(version)?.fileFor(urlPath) ?: return null
        val dir = File(root, version)
        return File(dir, name).takeIf { it.isFile && inside(dir, it) }
    }

    /**
     * The store brought to [l], Rouen's answer: [Outcome.SAME] when it is the version in use; [Outcome.READY] when a
     * new folder is whole, checked and now in use; [Outcome.FAILED] when a file could not be had (what was made stays
     * for the next time). Each file is taken from the folder in use, then [apk] (the APK's copy), then [fetch]
     * (Rouen), whichever first has it with its hash. Folders but the new one and [pinned] (read at the swap) are removed.
     *
     * The fetching is done holding only [building] (one sync at a time); the store's own lock (this object's, which
     * [prune] and [pin] take) is held only for the swap, so a page load never waits on Rouen.
     */
    fun sync(l: Listing, apk: (String) -> ByteArray?, fetch: (String) -> ByteArray?): Outcome =
        synchronized(building) { build(l, apk, fetch) }

    private fun build(l: Listing, apk: (String) -> ByteArray?, fetch: (String) -> ByteArray?): Outcome {
        val cur = current()
        if (cur == l.version) return Outcome.SAME
        val old = cur?.let { listing(it) }
        val part = File(root, l.version + PART)
        val dest = File(root, l.version)
        try {
            if (dest.exists()) dest.deleteRecursively()   // made once but never noted in use: made again
            root.listFiles()?.filter { it.name.endsWith(PART) && it != part }?.forEach { it.deleteRecursively() }   // another version's, given up
            part.mkdirs()
            for (e in l.files) {
                val out = File(part, e.path)
                if (!inside(part, out)) return Outcome.FAILED
                if (out.isFile && sha(out.readBytes()) == e.sha256) continue
                val sources = sequenceOf(
                    { if (old != null && old.files.any { it.path == e.path && it.sha256 == e.sha256 }) File(File(root, cur), e.path).readBytesOrNull() else null },
                    { apk(e.path) },
                    { fetch(e.path) })
                val bytes = sources.map { it() }.firstOrNull { it != null && sha(it) == e.sha256 } ?: return Outcome.FAILED
                out.parentFile?.mkdirs()
                out.writeBytes(bytes)
            }
            if (l.files.any { e -> File(part, e.path).readBytesOrNull()?.let(::sha) != e.sha256 }) return Outcome.FAILED
            File(root, "${l.version}.json").writeText(l.json)
            return if (swap(l, part, dest)) Outcome.READY else Outcome.FAILED
        } catch (e: IOException) {
            return Outcome.FAILED
        }
    }

    /** The whole folder named and noted in use, and the others removed, under the store's own lock. */
    @Synchronized private fun swap(l: Listing, part: File, dest: File): Boolean {
        if (!part.renameTo(dest)) return false
        val tmp = File(root, "$CURRENT.tmp")
        tmp.writeText(l.version)
        if (!tmp.renameTo(File(root, CURRENT))) return false
        listings[l.version] = l
        prune()
        return true
    }

    /** Every version's folder and list removed but the one in use's and [pinned]'s (a part-made folder is [sync]'s). */
    @Synchronized fun prune() {
        val kept = setOfNotNull(current(), pinned)
        for (f in root.listFiles() ?: return) {
            if (f.name == CURRENT || f.name == "$CURRENT.tmp" || f.name.endsWith(PART)) continue
            val v = f.name.removeSuffix(".json")
            if (v in kept) continue
            f.deleteRecursively()
            listings.remove(v)
        }
    }

    private fun File.readBytesOrNull(): ByteArray? = try { if (isFile) readBytes() else null } catch (e: IOException) { null }

    companion object {
        private const val CURRENT = "current"
        private const val PART = ".part"
        private val HEX = Regex("[0-9a-f]{64}")
        private val VERSION = Regex("[A-Za-z0-9][A-Za-z0-9._+-]{0,63}")

        /** A version that can name a folder: no way out of [root], and never taken for a list or a part-made folder. */
        fun versionOk(v: String): Boolean =
            VERSION.matches(v) && !v.contains("..") && !v.endsWith(PART) && !v.endsWith(".json") && !v.startsWith(CURRENT)

        fun sha(b: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(b).joinToString("") { "%02x".format(it) }

        private fun inside(dir: File, f: File): Boolean = f.canonicalPath.startsWith(dir.canonicalPath + File.separator)
    }
}
