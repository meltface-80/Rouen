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
 * An album is read once a connection; what it found (a review or none) is kept per connection. GetAlbum and the review
 * are each sent in the connection's turn, and their answers waited for outside it, so a slow answer holds nothing else
 * up. The DataList the answer named is released once read (roon-native.md §12): no call names it again. An answer of
 * { read: false, wait: true } is for now only (not connected, the library not yet read on the connection).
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
const ALBUM_MS = 15000, ID_MS = 8000, ANSWER_MS = 20000, KEEP = 300;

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

/**
 * A review's text as words alone: Roon's link marks kept as their words, pictures left out, blank runs closed up.
 * @param {string} t
 */
function plainText(t) {
  return t
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[\[[^|\]]*\|([^\]]*)\]\]/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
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
 *           albumMs?: number, idMs?: number, answerMs?: number }} deps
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
   * @param {any} s @param {string} sig @param {Buffer} args
   * @returns {Promise<{ success: boolean, status?: string, payload: Buffer } | { read: false, why: string, wait?: boolean }>}
   */
  const send = (s, sig, args) => deps.inTurn(async () => {
    const r = ready();
    if (!("s" in r)) return r;
    if (r.s !== s) return { read: false, wait: true, why: "The connection to your server changed." };
    try { return await s.g.call(s.root.library.oid, sig, args); }
    catch (e) { return { read: false, why: "Your server didn't answer (" + String(e && /** @type {any} */ (e).message) + ")." }; }
  });

  /** An object once it has come, or undefined when it hasn't in ms. @param {any} s @param {bigint} ref @param {number} ms */
  const arrived = (s, ref, ms) => waitFor(ms, () => { const o = s.graph.get(ref); return o && o.loaded ? o : undefined; });

  /**
   * One album's review read: its Album, then the service's texts.
   * @param {any} s @param {string} oid  the library album's object id
   * @returns {Promise<{ read: true, review: { text: string, source: string | null, author: string | null } | null }
   *   | { read: false, why: string, wait?: boolean }>}
   */
  async function readAlbum(s, oid) {
    const asked = await send(s, SIG.getAlbum, new BinaryWriter().long(BigInt(oid)).toBuffer());
    if ("read" in asked) return asked;
    if (!asked.success) return { read: false, why: "Your server refused the album's read: " + String(asked.status) };
    const v = s.graph.readValue(new BinaryReader(asked.payload), P.Object);
    if (!isRef(v)) return { read: false, why: "Your server's answer named no album." };
    const album = await arrived(s, BigInt(v.$ref), deps.albumMs ?? ALBUM_MS);
    if (!album) return { read: false, wait: true, why: "Your server's album hadn't arrived." };
    // The service's id can come in a later push of the Album, while it loads; an album Roon hasn't identified has none.
    const extId = await waitFor(deps.idMs ?? ID_MS, () => { const x = field(album, "ExternalAlbumId"); return Buffer.isBuffer(x) && x.length ? x : undefined; });
    const legacy = legacyReview(s.graph, album);
    if (!extId) return { read: true, review: legacy };
    const own = field(album, "AlbumId");
    const selfId = typeof own === "bigint" ? own : typeof own === "number" ? BigInt(own) : -1n;   // -1: the server derives it (LibraryApi)
    const res = await send(s, SIG.localizedEntityText, reviewArgs(extId, selfId, "review", SOURCES));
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
    if (!list) return { read: false, wait: true, why: "Your server's review hadn't arrived." };
    const items = Array.isArray(list.fields.$items) ? list.fields.$items : [];
    s.graph.release(BigInt(blobs.$ref));
    return { read: true, review: pickReview(items) || legacy };
  }

  return {
    /**
     * The album's review as Roon shows it, or null when Roon has none.
     * @param {string} title @param {string} artist
     * @returns {Promise<{ read: true, review: { text: string, source: string | null, author: string | null } | null }
     *   | { read: false, why: string, wait?: boolean }>}
     */
    async read(title, artist) {
      const why = deps.off();
      if (why) return deps.on() ? { read: false, wait: true, why } : { read: false, why };
      const r = ready();
      if (!("s" in r)) return r;
      const { s, known } = r;
      const want = deps.keyOf(title, artist);
      const album = want ? albumIndex(known, deps.keyOf).get(want) || null : null;
      if (!album) return { read: false, why: "Your server's library has no album of that title and artist on this connection." };
      const oid = String(album.oid), k = keptFor(s);
      if (k.has(oid)) return { read: true, review: k.get(oid) };
      let runs = running.get(s);
      if (!runs) { runs = new Map(); running.set(s, runs); }
      let p = runs.get(oid);
      if (!p) {
        p = readAlbum(s, oid).finally(() => { /** @type {Map<string, Promise<any>>} */ (runs).delete(oid); });
        runs.set(oid, p);
      }
      const got = await p;
      if (got.read) {
        k.set(oid, got.review);
        while (k.size > KEEP) k.delete(/** @type {string} */ (k.keys().next().value));
      }
      return got;
    },
  };
}

module.exports = { createReview, reviewArgs, pickReview, legacyReview, plainText, SOURCES };
