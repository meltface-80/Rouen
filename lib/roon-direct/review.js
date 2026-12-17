// @ts-check
"use strict";
/*
 * review.js — an album's review as Roon itself shows it (dev/design/native-remote.md §16.8, 2.0.9), read over native
 * mode's connection when the album view asks. Read only: nothing is written to Roon.
 *
 * Roon's own album page asks for it this way (Roon Server 2.75 build 1727, Roon.Broker.Mobile AlbumPage.cs):
 *
 *   Library::GetAlbum(AlbumBase) for the album (proven, versions.js): an Album whose ExternalAlbumId (Sooid?) names the
 *     album to Roon's metadata service, and whose AlbumId (long) is its own id here
 *   Library::GetLocalizedEntityText(Sooid? ExternalAlbumId, long AlbumId, "review", IList<string> sources): the review's
 *     texts, from Roon's metadata service, as a LocalizedDescriptionContainer (a value) whose Blobs (a DataList, by
 *     reference) holds a LocalizedDescriptionText { Source, Language, Text, Author, SourceUrl } for each source found
 *
 * The sources, in order, are each "source:language" (Roon Server's contentsources.json): TiVo's album reviews (Roon's
 * "Rovi-albums"), then the English Wikipedia's article. The first one found is the review, as Roon's page puts the
 * first source found first. The legacy Album.Review { Text, Author }, which Roon's page also shows when the server sends
 * one, is the review when the service has none. The server answers NotFound when no source has a text: no review.
 *
 * The server's text marks a link Roon can open as [[id|words]] (TiVo) or [words](id) (Wikipedia, whose pictures are
 * ![words](https://…)); Rouen opens none of them, so the words are kept and the marks and pictures left out.
 *
 * An album is read once a connection; what it found (a review or none) is kept per connection. GetAlbum is sent and
 * answered in the connection's turn (the server answers it from its own library); the review is sent in the turn and
 * its answer waited for outside it, for up to REVIEW_MS, as a quiet call (methods.js QUIET): the server answers only
 * once Roon's cloud metadata service has (LibraryApi.GetLocalizedEntityText), so a slow cloud holds no other read up and
 * never resets the connection. The pushes the answers name are waited for outside the turn too. The DataList the answer
 * named is released once waited for, come or not (roon-native.md §12): no call names it again. An answer of
 * { read: false, wait: true } is for now only (not connected, the library not yet read on the connection); one of
 * { read: false, missing: true } says the library has no such album (a disc's review then asks Roon's search,
 * disc-review.js), and readObject reads an album object found so, the same way, keeping nothing, but for its GetAlbum:
 * an album of Roon's search is a streaming service's, which the server may have to ask for, so it is sent as a search's
 * album page sends it (streaming-album.js, native-remote.md §19.13): in the turn, answered outside it within FOUND_MS,
 * and not late (methods.js PLAIN), since its answer names an Album the server then holds.
 */
const { BinaryReader, BinaryWriter } = require("./wire");
const { SIG } = require("./methods");
const { P, field, isRef, memberOf, waitFor } = require("./objects");
const { noRoom } = require("./find");
const { albumIndex } = require("./albums");

/** The sources asked, in Roon's order of preference (contentsources.json: source, then the language's tag). */
const SOURCES = Object.freeze(["Rovi-albums:en", "Wikipedia:en"]);
/** Whose words they are, as Roon's settings name each source (contentsources.json's "display"). */
const NAMES = Object.freeze(/** @type {Record<string, string>} */ ({ "rovi-albums": "TiVo", wikipedia: "Wikipedia" }));
const ALBUM_MS = 15000, REVIEW_MS = 30000, ANSWER_MS = 20000, FOUND_MS = 20000, KEEP = 300;

/**
 * GetLocalizedEntityText's arguments, as Roon's own client writes them (Roon_Broker_Api_Library_Proxy): the optional
 * Sooid (its length and bytes; -1 for none), the id as a long, the blob type as a string, then the sources as a
 * length-prefixed list (its byte length, then the count and each string).
 * @param {Buffer | null} externalId @param {bigint} albumId @param {string} blobType @param {readonly string[]} sources
 */
function reviewArgs(externalId, albumId, blobType, sources) {
  const list = new BinaryWriter().integer(sources.length);
  for (const s of sources) list.string(s);
  const body = list.toBuffer();
  const w = new BinaryWriter();
  if (externalId) w.sooid(externalId); else w.integer(-1);
  return w.long(albumId).string(blobType).flexInt(body.length).bytes(body).toBuffer();
}

/** A link's address in a mark, brackets inside it allowed one deep: "Kind_of_Blue_(album)", "File:X_(1959).jpg". */
const ADDR = String.raw`\((?:[^()\s]|\([^()\s]*\))*\)`;
const PICTURE = new RegExp(String.raw`!\[[^\[\]]*\]` + ADDR, "g");
const LINK = new RegExp(String.raw`\[([^\[\]]+)\]` + ADDR, "g");

/**
 * A review's text as words alone: Roon's link marks kept as their words ([[id|words]], [[id]] dropped, [words](id)),
 * pictures left out, an opening bracket Roon left unclosed (an address it couldn't resolve, LibraryUtils
 * TransformMarkdownLinks gives "[words") dropped, the spaces a dropped mark leaves and blank runs closed up.
 * @param {string} t
 */
function plainText(t) {
  return t
    .replace(PICTURE, "")
    .replace(/\[\[[^|\[\]]*\|([^\]]*)\]\]/g, "$1")
    .replace(/\[\[[^|\[\]]*\]\]/g, "")
    .replace(LINK, "$1")
    .replace(/\[(?![^\[\]]*\])/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A string, trimmed, or null. @param {any} v */
const str = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);

/**
 * The review from the service's texts: the first source asked that has one, in the order asked (pure).
 * @param {any[]} blobs  the LocalizedDescriptionText values @param {readonly string[]} [sources]
 * @returns {{ text: string, source: string, author: string | null } | null}
 */
function pickReview(blobs, sources = SOURCES) {
  for (const want of sources) {
    const at = want.indexOf(":"), src = want.slice(0, at).toLowerCase(), lang = want.slice(at + 1).toLowerCase();
    const b = blobs.find((x) => x && typeof x === "object" && String(memberOf(x, "Source") || "").toLowerCase() === src &&
      String(memberOf(x, "Language") || "").toLowerCase() === lang);
    const text = b ? str(memberOf(b, "Text")) : null;
    if (b && text && plainText(text)) {
      return { text: plainText(text), source: NAMES[src] || /** @type {string} */ (str(memberOf(b, "Source"))), author: str(memberOf(b, "Author")) };
    }
  }
  return null;
}

/**
 * The legacy Album.Review { Text, Author }, when the server sent one, by reference or inline (pure).
 * @param {any} graph @param {any} album  the Album object
 * @returns {{ text: string, source: null, author: string | null } | null}
 */
function legacyReview(graph, album) {
  const v = field(album, "Review");
  const o = isRef(v) ? graph.get(BigInt(v.$ref)) : null;
  const r = o ? (o.loaded ? o.fields : null) : v && typeof v === "object" && !Buffer.isBuffer(v) ? v : null;
  const text = r ? str(memberOf(r, "Text")) : null;
  return text && plainText(text) ? { text: plainText(text), source: null, author: str(memberOf(r, "Author")) } : null;
}

/**
 * @param {{ link: { session(): any } | null, inTurn: <T>(fn: () => Promise<T>) => Promise<T>,
 *           known: (session: any) => Map<string, any> | null, off: () => string | null, on: () => boolean,
 *           keyOf: (title: string, artist: string) => string | null, log?: (line: string) => void,
 *           albumMs?: number, reviewMs?: number, answerMs?: number, foundMs?: number }} deps
 */
function createReview(deps) {
  const log = deps.log || (() => {});
  /** Per connection: each album's review (or null for none), by the album's object id. @type {WeakMap<object, Map<string, any>>} */
  const kept = new WeakMap();
  const keptFor = (/** @type {any} */ s) => { let k = kept.get(s); if (!k) { k = new Map(); kept.set(s, k); } return k; };
  /** The same album asked again while its read runs gets that read. @type {WeakMap<object, Map<string, Promise<any>>>} */
  const running = new WeakMap();

  /** The session ready for a read, or why not. @returns {{ s: any, known: Map<string, any> } | { read: false, why: string, wait?: boolean }} */
  function ready() {
    const s = deps.link ? deps.link.session() : null;
    if (!s) return { read: false, wait: true, why: "Native mode isn't connected to your server right now." };
    const full = noRoom(s);
    if (full) return { read: false, wait: true, why: full };
    const known = deps.known(s);
    if (!known) return { read: false, wait: true, why: "Your library hasn't been read on this connection to your server yet." };
    if (s.g.uncertain()) return { read: false, wait: true, why: "The connection to your server is being checked." };
    return { s, known };
  }

  /**
   * A call sent in the connection's turn, on the session it was asked on; why not, when it wasn't or went unanswered.
   * `outside`: answered once the turn is let go, as the review's text ("quiet") or a found album's GetAlbum ("found").
   * @param {any} s @param {string} sig @param {Buffer} args @param {"" | "quiet" | "found"} [outside]
   * @returns {Promise<{ success: boolean, status?: string, payload: Buffer } | { read: false, why: string, wait?: boolean }>}
   */
  const send = async (s, sig, args, outside = "") => {
    const sent = await deps.inTurn(async () => {
      const r = ready();
      if (!("s" in r)) return { not: r };
      if (r.s !== s) return { not: { read: /** @type {const} */ (false), wait: true, why: "The connection to your server changed." } };
      // Outside: sent now, in the turn, and its answer waited for once the turn is let go (wrapped, so the turn doesn't).
      const p = outside === "quiet" ? s.g.call(s.root.library.oid, sig, args, { timeoutMs: deps.reviewMs ?? REVIEW_MS, quiet: true })
        : outside === "found" ? s.g.call(s.root.library.oid, sig, args, { timeoutMs: deps.foundMs ?? FOUND_MS, late: false })
        : s.g.call(s.root.library.oid, sig, args);
      p.catch(() => {});   // the rejection is taken below, once awaited; this keeps an outside one from going unhandled meanwhile
      return { p: outside ? p : await p.then((v) => ({ v }), (e) => ({ e })) };
    });
    if ("not" in sent) return sent.not;
    const got = sent.p instanceof Promise ? await sent.p.then((v) => ({ v }), (e) => ({ e })) : sent.p;
    if ("e" in got) return { read: false, why: "Your server didn't answer (" + String(got.e && /** @type {any} */ (got.e).message) + ")." };
    return got.v;
  };

  /** An object once it has come, or undefined when it hasn't in ms. @param {any} s @param {bigint} ref @param {number} ms */
  const arrived = (s, ref, ms) => waitFor(ms, () => { const o = s.graph.get(ref); return o && o.loaded ? o : undefined; });

  /**
   * One album's review read: its Album, then the service's texts.
   * @param {any} s @param {string} oid  the album's object id @param {boolean} [found]  one of Roon's search (readObject)
   * @returns {Promise<{ read: true, review: { text: string, source: string | null, author: string | null } | null }
   *   | { read: false, why: string, wait?: boolean }>}
   */
  async function readAlbum(s, oid, found = false) {
    const asked = await send(s, SIG.getAlbum, new BinaryWriter().long(BigInt(oid)).toBuffer(), found ? "found" : "");
    if ("read" in asked) return asked;
    if (!asked.success) return { read: false, why: "Your server refused the album's read: " + String(asked.status) };
    const v = s.graph.readValue(new BinaryReader(asked.payload), P.Object);
    if (!isRef(v)) return { read: false, why: "Your server's answer named no album." };
    const album = await arrived(s, BigInt(v.$ref), deps.albumMs ?? ALBUM_MS);
    if (!album) return { read: false, wait: true, why: "Your server's album hadn't arrived." };
    // The service's id comes with the Album GetAlbum pushes, whole (Album_Adapter writes it whenever it has a value, and
    // the server sends the Album once it is fully loaded): none there, Roon hasn't identified the album.
    const x = field(album, "ExternalAlbumId");
    const extId = Buffer.isBuffer(x) && x.length ? x : null;
    const legacy = legacyReview(s.graph, album);
    if (!extId) return { read: true, review: legacy };
    const own = field(album, "AlbumId");
    const selfId = typeof own === "bigint" ? own : typeof own === "number" ? BigInt(own) : -1n;   // -1: the server derives it (LibraryApi)
    const res = await send(s, SIG.localizedEntityText, reviewArgs(extId, selfId, "review", SOURCES), "quiet");
    if ("read" in res) return res;
    // NotFound: no source has a text for this album; anything else refused is said, and the legacy review stands.
    if (!res.success) {
      if (String(res.status) !== "NotFound") log(`the review of an album wasn't read: ${String(res.status)}`);
      return String(res.status) === "NotFound" ? { read: true, review: legacy } : { read: false, why: "Your server refused the review's read: " + String(res.status) };
    }
    const box = s.graph.readValue(new BinaryReader(res.payload), P.Object);
    const blobs = box && typeof box === "object" && !isRef(box) ? memberOf(box, "Blobs") : undefined;
    if (!isRef(blobs)) return { read: true, review: legacy };
    const list = await arrived(s, BigInt(blobs.$ref), deps.answerMs ?? ANSWER_MS);
    s.graph.release(BigInt(blobs.$ref));
    if (!list) return { read: false, wait: true, why: "Your server's review hadn't arrived." };
    const items = Array.isArray(list.fields.$items) ? list.fields.$items : [];
    return { read: true, review: pickReview(items) || legacy };
  }

  return {
    /**
     * The album's review as Roon shows it, or null when Roon has none.
     * @param {string} title @param {string} artist
     * @returns {Promise<{ read: true, review: { text: string, source: string | null, author: string | null } | null }
     *   | { read: false, why: string, wait?: boolean, missing?: boolean }>}
     */
    async read(title, artist) {
      const why = deps.off();
      if (why) return deps.on() ? { read: false, wait: true, why } : { read: false, why };
      const r = ready();
      if (!("s" in r)) return r;
      const { s, known } = r;
      const want = deps.keyOf(title, artist);
      const album = want ? albumIndex(known, deps.keyOf).get(want) || null : null;
      // missing: no such album here, which a disc's review (disc-review.js) then looks for by Roon's search.
      if (!album) return { read: false, missing: true, why: "Your server's library has no album of that title and artist on this connection." };
      const oid = String(album.oid), k = keptFor(s);
      if (k.has(oid)) return { read: true, review: k.get(oid) };
      let runs = running.get(s);
      if (!runs) { runs = new Map(); running.set(s, runs); }
      let p = runs.get(oid);
      if (!p) {
        // A throw (an answer that doesn't read: wire.js "read past the end") is logged here and is no review for now.
        p = readAlbum(s, oid).catch((e) => {
          log(`the review of an album couldn't be read: ${String(e && /** @type {any} */ (e).message)}`);
          return { read: false, why: "Your server's answer couldn't be read." };
        }).finally(() => { /** @type {Map<string, Promise<any>>} */ (runs).delete(oid); });
        runs.set(oid, p);
      }
      const got = await p;
      if (got.read) {
        k.set(oid, got.review);
        while (k.size > KEEP) k.delete(/** @type {string} */ (k.keys().next().value));
      }
      return got;
    },

    /**
     * The review of an album object read now, on the connection it was found on, as a library album's is: an album
     * Roon's search found (disc-review.js, box-sets.md §4.1), kept there, not here. Never rejects.
     * @param {any} s @param {string} oid  its object id
     * @returns {Promise<{ read: true, review: { text: string, source: string | null, author: string | null } | null }
     *   | { read: false, why: string, wait?: boolean }>}
     */
    readObject(s, oid) {
      return readAlbum(s, oid, true).catch((e) => {
        log(`the review of a found album couldn't be read: ${String(e && /** @type {any} */ (e).message)}`);
        return { read: /** @type {const} */ (false), why: "Your server's answer couldn't be read." };
      });
    },
  };
}

module.exports = { createReview, reviewArgs, pickReview, legacyReview, plainText, SOURCES };
