// @ts-check
"use strict";
/*
 * albums.js — stage 1's read (dev/design/roon-native.md §10.2): every album
 * the Core lists, with what stage 1 needs of each — its title and artist (to
 * find it in Rouen's index), its ContentSource (its source) and its cover key
 * (reported, not matched by).
 *
 *   one connection (session.js), the root service, then one
 *   Library::VirtualAlbumQuery with no criterion — stage 0's control query —
 *   but IncludeHidden (2.0.10-t6, native-remote.md §19.6: hidden albums too,
 *   as Roon's "Show hidden" lists them), paged through its whole Count (paging.js): each page retained, its rows'
 *   Data read once their fields have arrived, released; the query disposed;
 *   the connection closed.
 *
 * Only methods stage 0 already ran on the owner's Core are called (§4). Each
 * page's albums and rows are read into plain records and dropped from this
 * side's copy of the graph (objects.js forget), so a library of 13,000 albums
 * never holds more than a page of them there (their covers, which albums may
 * share, are kept).
 *
 * A read is whole only when every album of the Count arrived with its fields.
 * Anything less — a page refused or short, a call timed out, a decode error,
 * the graph's cap reached — is a failure with a reason, and nothing of it is
 * returned: a partial read must never pass for the library (§10.4).
 */
const { formatOf, ownRefs, genresOf, tagsOf } = require("./album-facts");
const { field, plain, isRef } = require("./objects");
const { brokerIdCandidates } = require("./brokerid");
const { SIG, guarded, openAlbumQuery } = require("./methods");
const { pageThrough } = require("./paging");
const { readCount, imageKeyOf } = require("./locations");
const { connectFirst, readRoot, profileFor } = require("./session");
const { profileBool, profileBools } = require("./profile-data");
const { addedOf, nullDateText, releasedOf } = require("./album-dates");
const { visibleFirst } = require("./hidden");

/** A page's row for an album: its Data is the album (as locations.js reads it). */
const ALBUM_ROW = /(?:^|\.)VirtualQueryElement<(?:Sooloos\.Broker\.Api\.)?AlbumLite>$/;

/**
 * An album sent in full: its Title, or — for an album whose title is empty, and so left out — its
 * ContentSource. Anything less is a push of one field (a favourite), not the album (find.js too).
 * @param {any} a
 */
const sentWhole = (a) => field(a, "Title") !== undefined || field(a, "ContentSource") !== undefined;

/**
 * An album's ImportDate as the server sent it (recently-added.md §3.1, 2.0.6-t7), kept raw until its form is proven: a
 * long or an integer as its decimal digits (a long may not fit a Number), bytes as "hex:" and their hex, anything else
 * as JSON (bytes inside it as Buffer's own JSON, the review); null when it didn't come.
 * @param {any} a
 * @returns {string | null}
 */
function importOf(a) {
  const v = field(a, "ImportDate");
  if (v === undefined || v === null) return null;
  if (typeof v === "bigint" || typeof v === "number") return String(v);
  if (Buffer.isBuffer(v)) return "hex:" + v.toString("hex");
  return JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? String(x) : Buffer.isBuffer(x) ? "hex:" + x.toString("hex") : x));
}

/**
 * An album's release dates (2.0.6-t15, album-dates.js): each of Roon's two as sent, or, for one an update didn't send,
 * as known; and the date they make. @param {any} a @param {any} known  the album as known on this connection, or null
 */
function datesOf(a, known) {
  const one = (/** @type {string} */ m, /** @type {string} */ k) =>
    (field(a, m) !== undefined ? nullDateText(field(a, m)) : (known && known[k]) || null);
  const originalRelease = one("OriginalReleaseDate", "originalRelease"), releaseDate = one("ReleaseDate", "releaseDate");
  return { originalRelease, releaseDate, released: releasedOf(originalRelease, releaseDate) };
}

/**
 * @typedef {{ oid: string, title: string, artist: string, contentSource: number | null, imageKey: string | null,
 *             albumId: string | null, favorite: boolean | null, favBy?: Record<string, boolean> | null, format?: import("./album-facts").AlbumFormat | null,
 *             genres?: string[] | null, tags?: string[] | null, importDate?: string | null, added?: number | null, released?: string | null,
 *             originalRelease?: string | null, releaseDate?: string | null, hidden?: boolean }} RoonAlbum
 *   albumId: the album's stable id (its AlbumId), which a heart names it by (native-remote.md §8.2);
 *   favorite: its IsFavorite for Rouen's profile, null when that did not come or could not be read; favBy: every Roon
 *   profile's, by profile id (hex), from the same read (profiles.md §5, 2.0.7-t4), null when it could not be read; format, genres: its
 *   AlbumFormat and genres as the page sent them (v1.9.70-t5, shelf-focus.md §2), and its tags' names (native-remote.md §19.9,
 *   2.0.10-t10), each null when they didn't come;
 *   added: when it was added to Roon's library (Unix ms), released: its release date as Roon has it (2.0.6-t15,
 *   album-dates.js, recently-added.md §4–5), null when Roon gave none; originalRelease, releaseDate: Roon's two dates as
 *   it sent them, kept so an update that sends one of them is read with the other (the review); hidden: hidden in Roon (a
 *   duplicate, or hidden by hand), true only when its IsHidden came true (native-remote.md §19.6, 2.0.10-t6)
 * @typedef {{ ok: true, albums: RoonAlbum[], count: number, pages: number, ms: number, lifetime: any,
 *             changed?: { from: number, to: number | null, read: number, repeats: number } }} ReadOk
 *   changed (2.0.10-t30, roon-native.md §10.2): the library changed while it was read — counted again, it held `to`
 *   (null: the count didn't come), or a page repeated `repeats` albums of the one before; every page came whole, and
 *   `read` albums are the list as it was read, to be read again once the library settles
 * @typedef {{ ok: false, why: string, ms: number, lifetime: any, seen?: RoonAlbum[], changing?: { from: number, to: number | null } }} ReadFailed
 *   seen: the albums a read on a held session (readAlbumsOn) did read before it failed — let go from
 *   the graph and not sent again on that connection, so the next read there is given them (v1.9.28);
 *   changing (2.0.10-t30): a page came short as the library changed under it — not the path failing
 */

/**
 * @param {object} o
 * @param {string} o.host
 * @param {string} o.coreId          from the public API's pairing
 * @param {number} [o.port]
 * @param {number} [o.timeoutMs]     one call, the handshake, or one page's wait
 * @param {number} [o.settleMs]
 * @param {number} [o.pageSize]
 * @param {number} [o.countGraceMs]
 * @param {number} [o.maxObjects]    the graph's cap (tests lower it)
 * @returns {Promise<ReadOk | ReadFailed>}
 */
async function readAlbums(o) {
  const started = Date.now();
  const lifetime = { pagesRetained: 0, pagesReleased: 0, queriesOpened: 0, queriesDisposed: 0, unsent: 0 };
  /** @param {string} why @returns {ReadFailed} */
  const fail = (why) => ({ ok: false, why, ms: Date.now() - started, lifetime });
  const timeoutMs = o.timeoutMs || 10000;

  const candidates = brokerIdCandidates({ coreId: o.coreId });
  if (!candidates.length) return fail("Rouen has no core id from its pairing to connect with.");
  const first = await connectFirst({ host: o.host, port: o.port || 9332, timeoutMs, candidates, maxObjects: o.maxObjects });
  if (!first.session) return fail(`The Core refused the connection (${first.tried.map((t) => t.error).filter(Boolean).join("; ") || "no reason given"}).`);
  const session = first.session;
  const g = guarded(session.remoting);
  try {
    const root = await readRoot(g, session.graph, o.settleMs || 6000);
    const r = await readAlbumsOn({ g, graph: session.graph, root }, o);
    return Object.assign(r, { ms: Date.now() - started });
  } catch (e) {
    return fail(String(e && e.message || e));
  } finally {
    session.graph.onObject = () => {};
    session.close();
  }
}

/**
 * The library counted again (2.0.10-t30, roon-native.md §10.2): an album query of its own, as the read's, its Count read
 * and the query disposed. Null when it couldn't be counted: no change is said on a count that didn't come.
 * @param {ReturnType<typeof guarded>} g @param {import("./objects").ObjectGraph} graph @param {bigint} library
 * @param {Buffer} profileId @param {number} pageSize @param {number} timeoutMs @param {number | undefined} graceMs @param {any} lifetime
 * @returns {Promise<number | null>}
 */
async function recount(g, graph, library, profileId, pageSize, timeoutMs, graceMs, lifetime) {
  /** @type {bigint | null} */
  let q = null;
  try {
    q = await openAlbumQuery(g, library, profileId, null, pageSize, true);
    lifetime.queriesOpened++;
    const c = await readCount(graph, q, timeoutMs, graceMs);
    return "error" in c || c.inferred ? null : c.count;
  } catch (e) {
    return null;   // a count that didn't come says nothing of a change: the read is judged as it always was
  } finally {
    if (q !== null) {
      if (g.callNoReply(q, SIG.albumDispose, Buffer.alloc(0))) lifetime.queriesDisposed++;
      else lifetime.unsent++;
      graph.forget(q);   // its object goes with it: nothing of a count stays on the connection
    }
  }
}

/**
 * The read itself, on a session already open — readAlbums' own, or the
 * native remote's one connection (link.js, v1.9.21), whose objects it leaves
 * as it found them but for the pages it read, released, and the query it
 * opened, disposed. Each album keeps its object id (`oid`): good for as long
 * as that session is open, and no longer.
 * @param {{ g: ReturnType<typeof guarded>, graph: import("./objects").ObjectGraph, root: { library: any, profileId: Buffer | null, profiles?: any[] } }} s
 * @param {{ timeoutMs?: number, pageSize?: number, countGraceMs?: number, profile?: string | null,
 *           known?: Map<string, RoonAlbum> | null, onRead?: (albums: RoonAlbum[]) => void,
 *           turn?: <T>(fn: () => Promise<T>) => Promise<T> }} o
 *   profile: the id (hex) of the household's Roon profile (profiles.md §13.2), whose hearts are `favorite` (v1.9.27);
 *   known: the albums THIS SESSION has been sent, by object id, as the server last said them — never
 *   with Rouen's own hearts written in (v1.9.28). The server sends an album's details once a
 *   connection (the v1.9.17 probe saw pages come "as rows alone"), and this read lets them go once
 *   read, so a second read on the same connection is given rows only: each such album is the one
 *   known, with whatever the server has sent of it since (an update).
 *   onRead (2.0.10-t33, native-remote.md §19.26): told each whole page's albums as the page lets them go, before the next
 *   page — what plays names an album the read has let go, and can't wait for the read's end to be said.
 *   turn (2.0.10-t37, native-remote.md §19.29): the connection's turns — the query opened and counted in one, each page in
 *   one, a recount in one — so a play, a control or a page waits a page, not the read. Its dispose, a call nothing
 *   answers or watches for, is sent as the read ends, in no turn.
 * @returns {Promise<ReadOk | ReadFailed>}
 */
async function readAlbumsOn(s, o) {
  const started = Date.now();
  const lifetime = { pagesRetained: 0, pagesReleased: 0, queriesOpened: 0, queriesDisposed: 0, unsent: 0 };
  /** @param {string} why @returns {ReadFailed} */
  const fail = (why) => ({ ok: false, why, ms: Date.now() - started, lifetime });
  /** @type {RoonAlbum[]} */
  const albums = [];
  /** @param {string} why @returns {ReadFailed} */
  const failSeen = (why) => Object.assign(fail(why), { seen: albums });
  const timeoutMs = o.timeoutMs || 10000;
  const pageSize = o.pageSize || 100;
  const { g, graph, root } = s;
  const turn = o.turn || (/** @type {<T>(fn: () => Promise<T>) => Promise<T>} */ ((fn) => fn()));
  /** @type {bigint | null} */
  let q = null;
  try {
    if (!root.library) return fail("The Core's graph arrived without its Library.");
    if (!root.profileId) return fail("The Core's graph arrived without a profile.");
    const profileId = /** @type {Buffer} */ (profileFor({ profiles: root.profiles || [], profileId: root.profileId }, o.profile));
    // Hidden albums too, as Roon's "Show hidden" (native-remote.md §19.6, 2.0.10-t6).
    const opened = await turn(async () => {
      const id = await openAlbumQuery(g, root.library.oid, profileId, null, pageSize, true);
      q = id;
      lifetime.queriesOpened++;
      return { id, c: await readCount(graph, id, timeoutMs, o.countGraceMs) };
    });
    const qid = opened.id, c = opened.c;
    if ("error" in c) return fail(`The album list's ${c.error}.`);
    // A Count left out reads as 0 (a sparse 0) — believed only of a Library
    // that holds no albums either; otherwise it is a Count that never came.
    const held = Number(plain(field(root.library, "AlbumCount")) || 0);
    if (c.inferred && held > 0) return fail(`The album list's count never arrived, though the Library holds ${held} albums.`);
    const count = c.count;

    /** Albums read (and dropped from the graph), by object id. @type {Set<string>} */
    const read = new Set();
    /** Each album's row, to drop with it. @type {Map<string, bigint>} */
    const rowOf = new Map();
    /** Arrived: sent in full, or known from the last read on this connection (v1.9.28). @param {string} id */
    const loaded = (id) => read.has(id) || sentWhole(graph.get(BigInt(id))) || !!(o.known && o.known.has(id));
    let whole = true;
    const paged = await pageThrough(g, graph, qid, count, {
      pageSize, timeoutMs, lifetime, retain: SIG.albumRetainPage, release: SIG.albumReleasePage,
      stopWhenShort: true, ready: loaded, rows: true, turn,
      // Between its pages another call may have gone unanswered, or filled the graph: no page is asked for after (§19.29).
      cut: () => (g.uncertain() ? `a call went unanswered between its pages (${g.uncertain()})`
        : graph.overflowed ? "what your server sent on this connection filled Rouen's copy of it" : null),
      take: (obj) => {
        if (!ALBUM_ROW.test(obj.typeName)) return null;
        const d = field(obj, "Data");
        if (!isRef(d)) return null;
        rowOf.set(d.$ref.toString(), obj.oid);
        return d.$ref.toString();
      },
      afterPage: (_page, full) => {
        if (!full) { whole = false; return; }
        const from = albums.length;
        for (const [id, row] of rowOf) {
          if (read.has(id)) {
            // Its row again, on a page the library moved (2.0.10-t30): the row, and the album if it was pushed again, go as
            // the first did, or every repeat stays on the connection.
            const again = graph.get(BigInt(id));
            if (again) { for (const r of ownRefs(graph, again)) graph.release(r); graph.forget(BigInt(id)); }
            graph.forget(row);
            continue;
          }
          const a = graph.get(BigInt(id));
          const favField = field(a, "IsFavorite");
          const known = o.known && o.known.get(id);
          const has = (/** @type {string} */ k) => field(a, k) !== undefined;
          if (known && !has("AlbumId")) {
            // Not sent again (v1.9.28): as known on this connection, with the fields of any update sent
            // since. Never whole — an AlbumId never changes, so only the whole album carries it.
            const fav = favField === undefined ? known.favorite : profileBool(favField, profileId);
            const by = favField === undefined ? known.favBy : profileBools(favField);
            const cs = plain(field(a, "ContentSource"));
            albums.push(Object.assign({}, known, { favorite: fav === undefined ? null : fav, favBy: by === undefined ? null : by,
              title: has("Title") ? String(field(a, "Title")) : known.title,
              artist: has("PerformedBy") ? String(field(a, "PerformedBy")) : known.artist,
              contentSource: typeof cs === "number" ? cs : known.contentSource,
              imageKey: has("Image") ? imageKeyOf(graph, a) : known.imageKey,
              format: (has("AlbumFormat") && formatOf(graph, a)) || known.format || null,
              genres: has("GenreObjects") || has("Genres") ? genresOf(graph, a) : known.genres || null, tags: has("Tags") ? tagsOf(graph, a) : known.tags || null,
              // Hidden as known, unless an update named it (§19.6: a change made in Roon meanwhile may wait for the next connection).
              importDate: has("ImportDate") ? importOf(a) : known.importDate || null, hidden: has("IsHidden") ? field(a, "IsHidden") === true : !!known.hidden,
              added: has("ImportDate") ? addedOf(field(a, "ImportDate")) : known.added || null }, datesOf(a, known)));
          } else {
            const cs = plain(field(a, "ContentSource"));
            const aid = field(a, "AlbumId");   // raw: an id may not fit a Number, so never plain()
            // Left out: not a favourite of anyone's — a sparse struct leaves its default out, as a Count of 0 is (v1.9.13).
            const fav = favField === undefined ? false : profileBool(favField, profileId);
            const by = favField === undefined ? {} : profileBools(favField);   // left out: no one's
            albums.push({ oid: id, title: String(field(a, "Title") || ""), artist: String(field(a, "PerformedBy") || ""),
              contentSource: typeof cs === "number" ? cs : null, imageKey: imageKeyOf(graph, a),
              albumId: typeof aid === "bigint" || typeof aid === "number" ? String(aid) : null,
              favorite: fav === undefined ? null : fav, favBy: by === undefined ? null : by, format: formatOf(graph, a), genres: genresOf(graph, a), tags: tagsOf(graph, a), importDate: importOf(a),
              added: addedOf(field(a, "ImportDate")), hidden: field(a, "IsHidden") === true, ...datesOf(a, null) });
          }
          read.add(id);
          // Its Image is kept: one may be shared by several albums; so are its genres (a few hundred GenreLites in all).
          // Its AlbumFormat and every list it names go with it, once read (2.0.9: its discs', performers' and tags' lists
          // too, which filled the connection): an AlbumFormat the server shares is kept by album-facts.js, not by the
          // graph; the GenreLites and PerformerLites, shared, stay.
          // Released, not only forgotten (2.0.9, release.js): the server is told, as Roon's own client tells it.
          for (const r of ownRefs(graph, a)) graph.release(r);
          graph.forget(BigInt(id));
          graph.forget(row);
        }
        rowOf.clear();
        if (o.onRead) o.onRead(albums.slice(from));
      },
    });
    if (graph.decodeErrors) return failSeen(`${graph.decodeErrors} message(s) from the Core could not be read: Roon may have changed its protocol.`);
    if (graph.overflowed) return failSeen("The Core sent more than Rouen keeps in memory for one read.");
    if (paged.cut) return failSeen(`The read stopped: ${paged.cut}. ${read.size} of ${count} albums were read.`);
    const short = !whole || !!paged.short || !!paged.error;   // a page refused: past the end of a list that shrank, perhaps
    // A read that doesn't add up, or whose rows came twice, counts the library again (2.0.10-t30, roon-native.md §10.2):
    // albums added or removed while it ran (an import) move every later row, which is the library changing, not the path
    // failing. Counted on a query of its own, opened and disposed here.
    const now = short || albums.length !== count || paged.repeats
      ? await turn(() => recount(g, graph, root.library.oid, profileId, pageSize, timeoutMs, o.countGraceMs, lifetime)) : count;
    const moved = (now !== null && now !== count) || paged.repeats > 0;   // a count that didn't come says no change
    if (short && moved) {
      return Object.assign(failSeen(`Your library changed while it was read (${count} albums when it began, ${now === null ? "a count that didn't come" : now} now): ` +
        `${read.size} albums arrived before a page came short. It is read again shortly.`), { changing: { from: count, to: now } });
    }
    if (paged.error) return failSeen(paged.error.replace(/^the Core/, "The Core") + ".");
    if (short) return failSeen(`The album list came short: ${read.size} of ${count} albums arrived with their details.`);
    // More than the Count, or fewer, with nothing to say the library changed: not the library.
    if (albums.length !== count && !moved) return failSeen(`The album list did not match its count: ${albums.length} albums for ${count}.`);
    return { ok: true, albums, count, pages: paged.pages, ms: Date.now() - started, lifetime,
      ...(moved ? { changed: { from: count, to: now, read: albums.length, repeats: paged.repeats } } : {}) };
  } catch (e) {
    return failSeen(String(e && e.message || e));
  } finally {
    if (q !== null) {
      if (g.callNoReply(q, SIG.albumDispose, Buffer.alloc(0))) lifetime.queriesDisposed++;
      else lifetime.unsent++;
    }
  }
}

/** One index a library read (the known map is the read's), shared by the services that find an album in it. */
const indexes = new WeakMap();
/**
 * An album in what the connection was sent, by its title and artist (v1.9.70-t14, out of credits.js so track-times.js
 * finds albums the same way): the first of each key, built once per library read, so a page doesn't scan the library
 * inside the turn — and again when the map has changed (v1.9.71-t1: a read that fails adds what it saw to the same map,
 * or a fresh copy of an album it had, stage1.js keepSent, and an index built before it would never find those). keyOf
 * is index.js's one rule for an album's key.
 * @param {Map<string, RoonAlbum>} known @param {(title: string, artist: string) => string | null} keyOf
 * @returns {Map<string, RoonAlbum>}
 */
function albumIndex(known, keyOf) {
  let held = indexes.get(known);
  if (!held || !same(held.from, known)) {
    const ix = new Map();
    // The visible copy first (native-remote.md §19.6): a hidden one only under a key no visible album has.
    for (const a of visibleFirst([...known.values()], (x) => keyOf(x.title, x.artist))) { const k = keyOf(a.title, a.artist); if (k && !ix.has(k)) ix.set(k, a); }
    held = { from: [...known.values()], ix };
    indexes.set(known, held);
  }
  return held.ix;
}

/**
 * Is the map still what the index was built from: as many albums, each the very same object, in its place? A read that
 * sends an album again puts a new copy under its id (keepSent), its title perhaps changed, the size the same.
 * @param {RoonAlbum[]} from @param {Map<string, RoonAlbum>} known
 */
function same(from, known) {
  if (from.length !== known.size) return false;
  let i = 0;
  for (const a of known.values()) if (from[i++] !== a) return false;
  return true;
}

module.exports = { albumIndex, readAlbums, readAlbumsOn, sentWhole, importOf, datesOf };
