package app.rouen.android

/**
 * The app's log without personal data (dev/design/android-app.md §4.13, v1.9.72-t11): Mandarin's LogRedact
 * (meltface-80/Mandarin: android/core/.../LogRedact.kt, its bug list item 121), rule for rule, with Rouen's own
 * requests' values. Each line goes through [line] before it is written, and Rouen's side again as it is saved. What goes:
 *
 * - every address: a web address's host (scheme://[address]), IP addresses, home, Tailscale or the internet's, v4 or v6
 *   ([ip]), a device's hardware address ([mac]), a host's name on a home network or a tailnet ([host]), an email
 *   ([email]);
 * - devices: a phone's id (32 hex characters, [id] or […]), any UUID ([id]);
 * - what is listened to and searched for: a request's values ("?title=[…]"), all but numbers and the few words that only
 *   say how something is asked for; anything quoted (an apostrophe inside a word is no quote mark, 2.1.1-t10);
 * - files and folders ([path]); keys, tokens, cookies and passwords ([…]).
 *
 * What a log is for is kept: the app's own words, times, Rouen's routes (/api/…), numbers, and since 2.1.1-t10 Rouen's
 * own log's words and a crash's place in Rouen's code (/app/…, inside its image).
 */
object LogRedact {
    const val HIDDEN = "[…]"

    /** A request's values kept as they are: numbers for these, and a word for these. */
    private val NUMBERS = setOf("count", "offset", "seed", "wait", "wait_for", "timeout", "size", "after", "page", "limit",
        "track", "index", "start", "session", "seq", "n")
    private val WORDS = setOf("sort", "dir", "kind", "type", "order", "quality", "op", "state")

    private val URL = Regex("""\b([A-Za-z][A-Za-z0-9+.-]*)://[^\s/?#'"]+""")
    private val EMAIL = Regex("""[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}""")
    private val SECRET = Regex("""(?i)\b(token|password|passwd|secret|api[_-]?key|authorization|cookie|rouen_session|auth_?key)(\s*[=:]\s*)[^\s&,;]+|\b(Bearer|Basic)\s+[^\s&,;]+""")
    private val QUERY = Regex("""([?&])([A-Za-z_][\w.-]*)=([^&\s#'"]*)""")
    /**
     * Quoted text. A single quote opens only where no letter is before it and closes only where none is after it (2.1.1-t10):
     * an apostrophe inside a word ("couldn't", "the album's") is not a quote mark, and Rouen's own lines are full of them.
     * Inside the quotes one may stand before a letter ('Don't Stop', 'Rock'n'Roll').
     */
    private val QUOTED = Regex("""(?<![\p{L}\d])'(?:[^'\n]|'(?=[\p{L}\d])){1,200}'(?![\p{L}\d])|"[^"\n]{1,200}"|‘[^’\n]{1,200}’|“[^”\n]{1,200}”""")
    /** A file or folder; not Rouen's routes, nor /app/, Rouen's own code in its image (a crash's place, 2.1.1-t10). */
    private val PATH = Regex("""(?<![\w.:/])/(?!api/|stream/|icons/|app/)[^\s'"/:]+/.*?(?=: |'|"| \(| →|$)""")
    private val UUID = Regex("""\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b""")
    private val MAC = Regex("""\b[0-9A-Fa-f]{2}(?:[:-][0-9A-Fa-f]{2}){5}\b""")
    private val IPV4 = Regex("""(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?:/\d{1,2})?(?![\w.])""")
    private val IPV6 = Regex("""(?<![\w:])(?:(?:[0-9A-Fa-f]{1,4}:){7}[0-9A-Fa-f]{1,4}|(?:[0-9A-Fa-f]{1,4}(?::[0-9A-Fa-f]{1,4}){0,6})?::(?:[0-9A-Fa-f]{1,4}(?::[0-9A-Fa-f]{1,4}){0,6})?)(?:%[\w.-]+)?(?![\w:])""")
    private val HOST = Regex("""\b[\w-]+(?:\.[\w-]+)*\.(?:ts\.net|local|lan|home\.arpa|internal|localdomain)\b""")
    private val LONG = Regex("""\b[A-Za-z0-9_-]{32,}\b""")
    /** A constant's name (ERROR_CODE_IO_NETWORK_CONNECTION_FAILED): as long as a key, but what the log is for. */
    private val CONSTANT = Regex("""[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+""")
    private val NUMBER = Regex("""-?\d+(?:\.\d+)?""")
    private val WORD = Regex("""[a-z_-]{1,20}""")

    /** [s] without personal data. */
    fun line(s: String): String {
        var t = URL.replace(s) { it.groupValues[1] + "://[address]" }
        t = EMAIL.replace(t, "[email]")
        t = SECRET.replace(t) { m -> if (m.groupValues[1].isNotEmpty()) m.groupValues[1] + m.groupValues[2] + HIDDEN else m.groupValues[3] + " " + HIDDEN }
        t = QUERY.replace(t) { m ->
            val (sep, key, value) = m.destructured
            val keep = (key in NUMBERS && NUMBER.matches(value)) || (key in WORDS && WORD.matches(value))
            "$sep$key=" + if (keep) value else HIDDEN
        }
        t = QUOTED.replace(t) { m -> m.value.first() + HIDDEN + m.value.last() }
        t = PATH.replace(t, "[path]")
        t = UUID.replace(t, "[id]")
        t = MAC.replace(t, "[mac]")
        t = IPV4.replace(t, "[ip]")
        t = IPV6.replace(t, "[ip]")
        t = HOST.replace(t, "[host]")
        return LONG.replace(t) { if (CONSTANT.matches(it.value)) it.value else HIDDEN }
    }

    /**
     * Keys whose values name a person, a phone or a place on a network, or what is listened to (an album, in the share
     * card's timings, v2.0.3-t5): hidden whatever they hold.
     */
    private val NAMED = setOf("name", "zone", "hostname", "host", "dns_name", "user", "login", "login_name", "tailnet",
        "account", "email", "display_name", "owner", "album", "title", "artist")
    private val JSON_STRING = Regex("""^(\s*)"([^"\\]*)": "(.*)"(,?)$""")
    private val JSON_OTHER = Regex("""^(\s*)"([^"\\]*)": (.*)$""")
    private val JSON_ITEM = Regex("""^(\s*)"(.*)"(,?)$""")

    /**
     * One line of JSON written a value to a line (Rouen's side of the saved log) without personal data. [line] alone takes
     * every key and every string for a quotation and hides it, so the owner's log of 29 October had nothing of Rouen's
     * left. Here the key is kept; a string's text, its slashes unescaped, goes through [line] without its quotes; a
     * [NAMED] key's string is hidden whole; numbers, true, false and null stay. Any other line goes through [line].
     */
    fun jsonLine(s: String): String {
        JSON_STRING.matchEntire(s)?.let { m ->
            val (indent, key, value, comma) = m.destructured
            val text = if (key.lowercase() in NAMED) HIDDEN else line(value.replace("\\/", "/"))
            return "$indent\"$key\": \"$text\"$comma"
        }
        JSON_OTHER.matchEntire(s)?.let { m ->
            val (indent, key, rest) = m.destructured
            return "$indent\"$key\": " + line(rest)
        }
        JSON_ITEM.matchEntire(s)?.let { m ->
            val (indent, value, comma) = m.destructured
            return "$indent\"" + line(value.replace("\\/", "/")) + "\"$comma"
        }
        return line(s)
    }
}
