// @ts-check
"use strict";
/*
 * find.js — N2b-1 (dev/design/native-remote.md §9.1, v1.9.32): the server's own search, asked
 * whether it can find the TIDAL and Qobuz albums Rouen would add to the library. Read only:
 * nothing is written, and nothing runs unless Settings → Native mode's check is pressed.
 *
 *   Library::UnifiedSearch("title artist") on the link's session → a UnifiedSearchResults object
 *   the server pushes → its albums (top results, top album, top library album, the album list),
 *   each in the library or not → UnifiedSearchResults::Dispose(), sent once, without waiting.
 *
 * Sent once a connection (§4): an album the library read was sent comes back as a bare reference,
 * or as a later push of one field (a favourite); it is taken from what the connection has been
 * sent (`known`), which is also how it is known to be in the library. Everything else the search
 * sends stays in the graph, the result object alone let go: an album let go and later added to the
 * library would come short to the next read (its row alone), and an album's versions named again
 * by a later search would never arrive.
 *
 * A check runs on its own (v1.9.33, the review): started by one request, followed by others, so
 * nothing waits on one request for twenty searches.
 */
const { field, plain, isRef, waitFor } = require("./objects");
const { SIG, searchArgs } = require("./methods");
const { readFlexLong } = require("./wire");
const { profileFor } = require("./session");
const { sentWhole } = require("./albums");
const { withoutEdition } = require("../album-edition");

/** MediaSource (the catalogue's enum), as the owner's server gave it (source.js). */
const SOURCE_CODE = Object.freeze({ tidal: 128, qobuz: 256 });
const NAME_OF = Object.freeze({ 1: "your own files", 128: "TIDAL", 256: "Qobuz" });
/** Each service a check asks about, by name: what the route takes and the page shows (one source). */
const SERVICES = Object.freeze(Object.fromEntries(Object.entries(SOURCE_CODE).map(([k, c]) => [k, NAME_OF[c]])));
const MAX_ITEMS = 20;

/**
 * A credit as a person reads it: the owner's server sends a catalogue album's PerformedBy with each
 * artist as a link, "[[4707962|June McDoom]]" or "[[8043642|Bibio]] & [[12822906|Dorian Concept]]"
 * (v1.9.36's probes, 2026-10-21); the library's come plain. Matched and shown by the names alone.
 * @param {string} s
 */
const plainCredit = (s) => s.replace(/\[\[\d+\|([^\]]*)\]\]/g, "$1");

/** A source's name, as a page shows it. @param {number | null} cs */
const sourceName = (cs) => (cs === null ? "unknown" : (/** @type {any} */ (NAME_OF))[cs] || `source ${cs}`);

/**
 * An album as the graph has it, laid over what the library read had of it (`base`), as albums.js
 * lays a later push over a known album: a field the graph holds is the server's later word. Shared
 * with listen-later.js (v1.9.36).
 * @param {any} a  the graph's object, or undefined (let go) @param {boolean} inLibrary @param {import("./albums").RoonAlbum} [base]
 * @returns {{ title: string, artist: string, contentSource: number | null, albumId: string | null, inLibrary: boolean }}
 */
function albumHit(a, inLibrary, base) {
  const t = field(a, "Title"), by = field(a, "PerformedBy"), cs = plain(field(a, "ContentSource")), aid = field(a, "AlbumId");
  return { title: typeof t === "string" ? t : base ? base.title : "", artist: typeof by === "string" ? plainCredit(by) : base ? base.artist : "",
    contentSource: typeof cs === "number" ? cs : base ? base.contentSource : null,
    albumId: typeof aid === "bigint" || typeof aid === "number" ? String(aid) : base ? base.albumId : null, inLibrary };
}

/**
 * Which copy an add names, of the search's albums of the title and artist asked for (none in the library):
 * on the service asked, the first with an AlbumId (the search's top results first, as Roon's own app shows
 * them); **no copy there at all**, the other service's, by the same rule — the owner, 2026-10-21, after an
 * album on a TIDAL page was refused as "found, but not on TIDAL". A copy on the service asked without an
 * AlbumId is not passed over for the other's: that case stays as it was (§9.2). One rule, for the add
 * (adder.js) and the check (judge).
 * @param {Hit[]} same @param {"tidal" | "qobuz"} service
 * @returns {{ hit: Hit, from: "tidal" | "qobuz" } | null}
 */
function pickCopy(same, service) {
  const on = (/** @type {"tidal" | "qobuz"} */ k) => same.filter((h) => !h.inLibrary && h.contentSource === SOURCE_CODE[k]);
  const order = /** @type {Array<"tidal" | "qobuz">} */ (on(service).length ? [service] : [service, service === "tidal" ? "qobuz" : "tidal"]);
  for (const k of order) {
    const hit = on(k).find((h) => h.albumId !== null);
    if (hit) return { hit, from: k };
  }
  return null;
}

/**
 * An album as written — its title and credit, case, width and spacing aside — for when Rouen's own key (albumKeys:
 * a title's ASCII letters and digits) can't name it: "+", "÷", "Кино" (v1.9.49). Marked so it never meets such a key.
 * @param {string} title @param {string} artist
 */
const asWritten = (title, artist) => {
  const norm = (/** @type {string} */ x) => String(x || "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
  return `=${norm(title)}||${norm(artist)}`;
};

/** Room kept for the library's own reads on a connection: what a search or a list sends goes after it. */
const RESERVE = 25000;

/**
 * Why nothing more may be asked on this connection, or null: what a search or a list sends stays in
 * the graph (§9.1), and a graph at its cap fails the next library read — so none once fewer than
 * RESERVE objects of room are left. (v1.9.33 to v1.9.36 refused past half the cap: the owner's own
 * library of 12,962 albums holds 101,006 straight after its read, so nothing could ever run.)
 * @param {any} s  the session
 */
const noRoom = (s) => (s && s.graph && s.graph.maxObjects - s.graph.objects.size < RESERVE
  ? `Rouen's copy of what your server has sent on this connection has under ${RESERVE.toLocaleString("en")} objects of room left; this waits for the next connection (overnight, or when native mode is turned off and on).` : null);
const ALBUM = /\.Album(Lite)?$/;

/** An album the search gave. @typedef {{ title: string, artist: string, contentSource: number | null, albumId: string | null, inLibrary: boolean }} Hit */
/** One album asked about. @typedef {{ title: string, artist: string, service: "tidal" | "qobuz" }} Wanted */
/**
 * What the search said of it.
 * @typedef {{ title: string, artist: string, service: string,
 *             verdict: "found" | "no-id" | "in-library" | "other-source" | "not-found" | "incomplete" | "error",
 *             why?: string, from?: "tidal" | "qobuz", hits?: Array<{ title: string, artist: string, source: string, inLibrary: boolean }> }} Finding
 *   from (found): the service whose copy an add would name — the one asked for, else the other (pickCopy)
 */
/** The last check begun, as the page follows it (running while `busy`). @typedef {{ total: number, findings: Finding[], error: string | null }} Check */

/**
 * The albums a result holds so far, and whether all of it has arrived; undefined until the
 * result object itself has (a stub carries no members yet; one pushed with none found nothing). Out of createFinder
 * since 2.0.6-t17, unchanged, for suggest-probe.js to read a search as the check does.
 * @param {any} graph @param {bigint} rootId @param {Map<string, any>} known
 * @returns {{ hits: Hit[], whole: boolean } | undefined}
 */
function walk(graph, rootId, known) {
  const root = graph.get(rootId);
  if (!root || !root.loaded) return undefined;
  /** @type {Map<string, Hit>} */
  const hits = new Map();
  const seen = new Set([rootId.toString()]);
  let whole = true;
  /** @param {any} a @param {string} id @param {boolean} inLibrary @param {import("./albums").RoonAlbum} [base] */
  const album = (a, id, inLibrary, base) => {
    const was = hits.get(id);
    if (was) { was.inLibrary = was.inLibrary || inLibrary; return; }
    hits.set(id, albumHit(a, inLibrary, base));
  };
  /** @param {any} v @param {boolean} inLibrary */
  const visit = (v, inLibrary) => {
    if (v === null || v === undefined) return;
    if (isRef(v)) {
      const id = v.$ref.toString();
      const o = graph.get(v.$ref);
      // Sent to the library read on this connection: in the library, as the read had it (§9.1), with
      // whatever the graph holds of it since (nothing, let go; a favourite or a title pushed alone).
      const k = known.get(id);
      if (k) { album(o, id, true, k); return; }
      if (!o) { whole = false; return; }
      if (ALBUM.test(o.typeName)) { if (sentWhole(o)) album(o, id, inLibrary); else whole = false; return; }
      if (seen.has(id)) return;
      seen.add(id);
      if (!o.loaded) { whole = false; return; }
      // Cut short (-1), or a query whose items are still to come.
      if (o.fields.$items) { if (o.fields.$count < 0 || o.fields.$items.length < o.fields.$count) whole = false; for (const x of o.fields.$items) visit(x, inLibrary); return; }
      if (/\.AlbumLiteVersions$/.test(o.typeName)) { visit(field(o, "Albums"), inLibrary); return; }
      return;   // performers, tracks, works: not what is asked
    }
    if (typeof v === "object" && /\.TopSearchResult$/.test(String(v.$type))) {
      // An inline value: its members are on it, by their full names (objects.js readValue).
      const member = (/** @type {string} */ name) => { const k = Object.keys(v).find((x) => x.endsWith("::" + name)); return k ? v[k] : undefined; };
      visit(member("Album"), inLibrary);
      visit(member("LibraryAlbum"), true);
    }
  };
  visit(field(root, "TopSearchResults"), false);
  visit(field(root, "TopAlbum"), false);
  visit(field(root, "TopLibraryAlbum"), true);
  visit(field(root, "Albums"), false);
  return { hits: [...hits.values()], whole };
}

/**
 * @param {{ link: { session(): any } | null, inTurn: <T>(fn: () => Promise<T>) => Promise<T>,
 *           keyOf: (title: string, artist: string) => string | null, profile: () => string | null,
 *           known: (session: any) => Map<string, import("./albums").RoonAlbum> | null,
 *           off: () => string | null, log?: (line: string) => void, settleMs?: number }} deps
 *   known: what the connection has been sent of each library album (stage1.js), by object id, or
 *     null while its library has not been read on it;
 *   off: why no search may run now (native mode off, the library not read), or null
 */
function createFinder(deps) {
  const log = deps.log || (() => {});
  const settleMs = deps.settleMs || 4000;
  let busy = false;
  /** @type {Check} */
  let last = { total: 0, findings: [], error: null };

  /**
   * Why no check may begin now, or null; one place for find() and start(). What a search sends stays
   * in the graph (§9.1), and a graph at its cap fails the next library read: none past half.
   * @returns {{ error: string, status: number } | null}
   */
  function refusal() {
    const why = deps.off();
    if (why) return { error: why, status: 409 };
    if (busy) return { error: "A check is already running.", status: 409 };
    const full = noRoom(deps.link ? deps.link.session() : null);
    return full ? { error: full, status: 409 } : null;
  }


  /** The first few, as the page shows them. @param {Hit[]} list */
  const shown = (list) => list.slice(0, 5).map((h) => ({ title: h.title, artist: h.artist, source: sourceName(h.contentSource), inLibrary: h.inLibrary }));

  /**
   * One album searched for, in the caller's turn; `out`, when given, is handed the albums the search found whole,
   * those of this title and artist, and the copy an add would name. Its title as given; then, no album of that title
   * and artist found, without its edition (2.0.11-t1): Roon's search finds nothing for a title that carries one
   * ("Satyricon (Deluxe) Satyricon") and finds the album for the title without it (lib/album-edition.js, 2.0.8-t11).
   * The album is still matched by its whole title (judge), so an edition is never added for another. The first search
   * stays in the graph (§9.1), so the second is asked only while there is room for it; else why not, not "not found".
   * @param {any} s @param {Wanted} w @param {{ hits?: Hit[], same?: Hit[], pick?: ReturnType<typeof pickCopy> }} [out] @returns {Promise<Finding>}
   */
  async function searchOne(s, w, out) {
    const first = await searchFor(s, w, `${w.title} ${w.artist}`.trim(), out);
    const bare = withoutEdition(w.title);
    if (first.verdict !== "not-found" || !bare || bare === String(w.title || "").trim()) return first;
    const full = noRoom(s);
    if (full) return Object.assign({ title: w.title, artist: w.artist, service: w.service }, { verdict: /** @type {const} */ ("error"), why: full });
    return searchFor(s, w, `${bare} ${w.artist}`.trim(), out);
  }

  /**
   * searchOne's one search, for these terms. @param {any} s @param {Wanted} w @param {string} terms
   * @param {{ hits?: Hit[], same?: Hit[], pick?: ReturnType<typeof pickCopy> }} [out] @returns {Promise<Finding>}
   */
  async function searchFor(s, w, terms, out) {
    const base = { title: w.title, artist: w.artist, service: w.service };
    // A new connection (the nightly one, another profile) before its read: a library album sent in full
    // by the search could not be told from the catalogue's, and would pass for one to add.
    const known = deps.known(s);
    if (!known) return Object.assign(base, { verdict: /** @type {const} */ ("error"), why: "Your library hasn't been read on this connection to your server yet; check again in a minute." });
    const { g, graph, root } = s;
    if (g.uncertain()) return Object.assign(base, { verdict: /** @type {const} */ ("error"), why: "The connection to your server is being checked." });
    const pid = /** @type {Buffer} */ (profileFor(root, deps.profile()));
    const res = await g.call(root.library.oid, SIG.unifiedSearch, searchArgs(g, pid, terms));
    if (!res.success) return Object.assign(base, { verdict: /** @type {const} */ ("error"), why: `Your server refused the search ("${res.status}").` });
    const r = readFlexLong(res.payload, 0);
    if (!r || r[0] < 2n || r[1] !== res.payload.length) return Object.assign(base, { verdict: /** @type {const} */ ("error"), why: "Your server's search came back with no result object." });
    const rid = r[0];
    let got;
    try {
      got = await waitFor(settleMs, () => { const v = walk(graph, rid, known); return v && v.whole ? v : undefined; });
    } finally {
      // Let go on the server, once; and this side's copy of the result object alone (what it named stays, above).
      g.callNoReply(rid, SIG.searchDispose, Buffer.alloc(0));
    }
    const sofar = got || walk(graph, rid, known);
    graph.forget(rid);
    if (!got) {
      return Object.assign(base, { verdict: /** @type {const} */ ("incomplete"), why: `Your server's search result had not all arrived after ${settleMs / 1000} s.`,
        hits: shown(sofar ? sofar.hits : []) });
    }
    if (out) out.hits = got.hits;
    return judge(base, w, got.hits, out);
  }

  /**
   * @param {{ title: string, artist: string, service: string }} base @param {Wanted} w @param {Hit[]} hits
   * @param {{ same?: Hit[], pick?: ReturnType<typeof pickCopy> }} [out]  given the albums of this title and artist, and the copy picked
   * @returns {Finding}
   */
  function judge(base, w, hits, out) {
    // Rouen's key, else the album as written (v1.9.49: Ed Sheeran's "+" has no key, so the search found nothing "the same").
    const key = (/** @type {string} */ t, /** @type {string} */ a) => deps.keyOf(t, a) || asWritten(t, a);
    const want = key(w.title, w.artist);
    const same = hits.filter((h) => key(h.title, h.artist) === want);
    if (out) out.same = same;
    if (same.some((h) => h.inLibrary)) return Object.assign(base, { verdict: /** @type {const} */ ("in-library"), hits: shown(same) });
    const pick = pickCopy(same, w.service);
    if (out) out.pick = pick;
    if (pick) return Object.assign(base, { verdict: /** @type {const} */ ("found"), from: pick.from, hits: shown(same) });
    const onIt = same.filter((h) => h.contentSource === SOURCE_CODE[w.service]);
    // On that service, but with no AlbumId: nothing an add could name it by.
    if (onIt.length) return Object.assign(base, { verdict: /** @type {const} */ ("no-id"), hits: shown(same) });
    if (same.length) return Object.assign(base, { verdict: /** @type {const} */ ("other-source"), hits: shown(same) });
    return Object.assign(base, { verdict: /** @type {const} */ ("not-found"), hits: shown(hits) });
  }

  /**
   * Each album asked about in turn, a search each, taking turns with reads and hearts.
   * @param {Wanted[]} wanted
   * @param {(f: Finding) => void} [each] told of each finding as it comes
   * @returns {Promise<{ findings: Finding[] } | { error: string, status: number }>}
   */
  async function find(wanted, each) {
    const no = refusal();
    if (no) return no;
    busy = true;
    try {
      /** @type {Finding[]} */
      const findings = [];
      for (const w of wanted.slice(0, MAX_ITEMS)) {
        const f = await deps.inTurn(async () => {
          const s = deps.link ? deps.link.session() : null;
          if (!s) return Object.assign({ title: w.title, artist: w.artist, service: w.service },
            { verdict: /** @type {const} */ ("error"), why: "Native mode isn't connected to your server right now." });
          // Unanswered, or the connection gone: that album's answer, and the next is asked.
          try { return await searchOne(s, w); }
          catch (e) { return Object.assign({ title: w.title, artist: w.artist, service: w.service },
            { verdict: /** @type {const} */ ("error"), why: "That didn't reach your server: " + (e && /** @type {any} */ (e).message) }); }
        });
        findings.push(f);
        if (each) each(f);
      }
      // What the search sent stays in the graph (above): its size, to read against the cap if a check is run often.
      const s = deps.link ? deps.link.session() : null;
      log(`searched for ${findings.length} album(s): ` + ["found", "no-id", "in-library", "other-source", "not-found", "incomplete", "error"]
        .map((v) => `${findings.filter((f) => f.verdict === v).length} ${v}`).join(", ")
        + (s && s.graph ? `; the connection now holds ${s.graph.objects.size} objects` : ""));
      return { findings };
    } finally {
      busy = false;
    }
  }

  return {
    find,
    /** Room left in Rouen's copy of what the server has sent on this connection, in objects; null with no connection
     * (the Home search asks before it searches, search-streaming.js). @returns {number | null} */
    room() {
      const s = deps.link ? deps.link.session() : null;
      return s && s.graph ? s.graph.maxObjects - s.graph.objects.size : null;
    },
    /**
     * One album searched for by a caller already in its turn (adder.js, N2b-2), with the albums found: why it
     * can't be now (as a check's refusal says, a check running aside — the turn orders them), or the finding.
     * @param {any} s  the session @param {Wanted} w
     * @returns {Promise<{ error: string } | { finding: Finding, hits: Hit[], same: Hit[], pick: ReturnType<typeof pickCopy> }>}
     */
    async searchIn(s, w) {
      const why = deps.off() || noRoom(s);
      if (why) return { error: why };
      /** @type {{ hits?: Hit[], same?: Hit[], pick?: ReturnType<typeof pickCopy> }} */
      const out = {};
      const finding = await searchOne(s, w, out);
      return { finding, hits: out.hits || [], same: out.same || [], pick: out.pick || null };
    },
    /**
     * An artist's albums as your server's search finds them for the name alone (Smart Picks, smart-picks.md §11), in
     * a turn of its own: the albums the search gave whole, in Roon's order, or why it couldn't answer.
     * @param {string} name @returns {Promise<{ hits: Hit[] } | { error: string }>}
     */
    albumsBy(name) {
      return deps.inTurn(async () => {
        const off = deps.off();
        if (off) return { error: off };
        const s = deps.link ? deps.link.session() : null;
        if (!s) return { error: "Native mode isn't connected to your server right now." };
        const full = noRoom(s);
        if (full) return { error: full };
        /** @type {{ hits?: Hit[] }} */
        const out = {};
        /** @type {Finding} */
        let f;
        try { f = await searchOne(s, { title: "", artist: name, service: "qobuz" }, out); }
        catch (e) { return { error: "Your server's search didn't answer: " + (e && /** @type {any} */ (e).message) }; }
        if (f.verdict === "incomplete" || f.verdict === "error") return { error: f.why || "Your server's search didn't answer." };
        return { hits: out.hits || [] };
      });
    },
    /**
     * A check begun, to follow with progress(); refused as find() would be.
     * @param {Wanted[]} wanted
     * @returns {{ running: true, total: number } | { error: string, status: number }}
     */
    start(wanted) {
      const no = refusal();
      if (no) return no;
      const list = wanted.slice(0, MAX_ITEMS);
      /** @type {Check} */
      const now = { total: list.length, findings: [], error: null };
      last = now;
      // find() takes `busy` before its first await: refused by nothing, as refusal() has just said.
      find(list, (f) => { now.findings.push(f); })
        .then((out) => { if ("error" in out) now.error = out.error; },
          (e) => { now.error = "The check stopped: " + (e && /** @type {any} */ (e).message); log("check stopped: " + (e && /** @type {any} */ (e).message)); });
      return { running: true, total: list.length };
    },
    /** The last check begun, as far as it has got; and what a check takes. */
    progress() {
      return { running: busy, total: last.total, findings: last.findings.slice(), error: last.error, max: MAX_ITEMS, services: SERVICES };
    },
  };
}

module.exports = { createFinder, walk, pickCopy, MAX_ITEMS, SERVICES, SOURCE_CODE, sourceName, albumHit, noRoom, plainCredit, asWritten };
