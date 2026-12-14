"use strict";
// ---------------------------------------------------------------------------
// The fake server's album facts (v1.9.70-t5, dev/design/shelf-focus.md §2): an album's AlbumFormat and its genres
// (GenreLites, in a DataList by reference, as the owner's server sends them: v1.9.70-t7), each object pushed before
// the album that names it, and once a connection, as the owner's server sends every object: a genre and an album's
// genres' list always (an album sent again, whole, names its list without sending it), a format with the
// sharedFormats fault (albums of one format name one AlbumFormat). With the sharedGenres fault, albums of the same
// genres name one list. With the inlineGenres fault, the list is in the album itself, the form v1.9.70-t5 read (both
// are read). Not evidence of what a real server sends: the owner's sends both, its genres by reference (v1.9.70-t4's
// probe).
// With the ownLists fault (2.0.9, native-remote.md §4), each album also names three lists of its own by reference,
// pushed before it, once a connection: a DataList of Discs, of PerformerLites and of TagLites, as the owner's
// server holds one of each per album (its objects view, 2026-12-12). The member names are the fake's own.
// An album given `hidden: true` is listed only to a query that sends IncludeHidden, and sent with IsHidden true.
// ---------------------------------------------------------------------------

const { BinaryWriter } = require("../../lib/roon-direct/wire");

/** ownLists: [the AlbumLite member's index, the list's type id, its object ids' base] — clear of the fake's others. */
const OWN_LISTS = /** @type {Array<[number, number, bigint]>} */ ([[13, 17, 33000n], [14, 18, 34000n], [15, 19, 35000n]]);
const A = "Sooloos.Broker.Api.";
/** ownLists: the AlbumLite's three members (indexes 13–15 follow the fake's twelve) and their lists' types. */
const OWN_MEMBERS = /** @type {Array<[string, number]>} */ ([[`${A}DataList<${A}Disc> ${A}AlbumLite::Discs`, 23],
  [`${A}DataList<${A}PerformerLite> ${A}AlbumLite::Performers`, 23], [`${A}DataList<${A}TagLite> ${A}AlbumLite::Tags`, 23]]);
const OWN_TYPES = [[17, `${A}DataList<${A}Disc>`, []], [18, `${A}DataList<${A}PerformerLite>`, []], [19, `${A}DataList<${A}TagLite>`, []]];

/**
 * One connection's facts.
 * @param {(oid: bigint, typeId: number, fields: Array<[number, (w: any) => void]>) => void} obj  pushes an object
 * @param {{ Format: number, Genre: number, GenreList: number }} T  the type ids
 * @param {{ sharedFormats?: boolean, sharedGenres?: boolean, inlineGenres?: boolean, ownLists?: boolean }} f  the faults
 * @param {(oid: bigint, typeId: number, body: Buffer) => void} raw  pushes an object whose payload is not members
 */
function createFacts(obj, T, f, raw) {
  const genreObj = new Map();     // a genre's name -> its GenreLite's object id
  const formatObj = new Map();    // sharedFormats: a format, as JSON -> its AlbumFormat's object id
  const listObj = new Map();      // sharedGenres: the genres, as JSON -> their list's object id
  /** The genres' lists this connection has been sent. @type {Set<bigint>} */
  const listSent = new Set();
  /**
   * Pushes what album i names that this connection hasn't been sent, and says the object id of its format, and how to
   * write its GenreObjects: its DataList's id (47000 + i, or the first album's of those genres with sharedGenres), or
   * the list itself (inlineGenres).
   * @param {any} a @param {number} i
   * @returns {{ format: bigint | null, genres: ((w: any) => void) | null, lists: Array<[number, (w: any) => void]> }}
   */
  return function factsOf(a, i) {
    /** ownLists: the album's own three lists, each pushed once a connection (empty: what they hold is not read). */
    const lists = !f.ownLists ? [] : OWN_LISTS.map(([member, typeId, base]) => {
      const oid = base + BigInt(i);
      if (!listSent.has(oid)) { listSent.add(oid); raw(oid, typeId, new BinaryWriter().integer(0).toBuffer()); }
      return /** @type {[number, (w: any) => void]} */ ([member, (w) => w.long(oid)]);
    });
    // A hidden album (§19.6) says so: its IsHidden true, the member after the fake's others; a visible one leaves it out.
    if (a.hidden) lists.push([f.ownLists ? 16 : 13, (w) => w.boolean(true)]);
    return Object.assign(albumFacts(a, i), { lists });
  };

  /** @param {any} a @param {number} i @returns {{ format: bigint | null, genres: ((w: any) => void) | null }} */
  function albumFacts(a, i) {
    let format = null;
    if (a.format) {
      const key = f.sharedFormats ? JSON.stringify(a.format) : null;
      format = (key && formatObj.get(key)) || 41000n + BigInt(i);
      if (!(key && formatObj.has(key))) {
        const fm = a.format;
        if (key) formatObj.set(key, format);
        obj(format, T.Format, [[1, (w) => w.flexInt(fm.file)], ...(fm.rate ? [[2, (w) => w.integer(fm.rate)]] : []),
          ...(fm.bits ? [[3, (w) => w.integer(fm.bits)]] : []), ...(fm.channels ? [[4, (w) => w.integer(fm.channels)]] : []),
          ...(fm.streaming ? [[5, (w) => w.boolean(true)]] : [])]);
      }
    }
    const genres = (a.genres || []).map((/** @type {string} */ n) => {
      if (!genreObj.has(n)) { genreObj.set(n, 46000n + BigInt(genreObj.size)); obj(genreObj.get(n), T.Genre, [[1, (w) => w.string(n)]]); }
      return genreObj.get(n);
    });
    if (!a.genres) return { format, genres: null };
    if (f.inlineGenres) {
      const l = new BinaryWriter().integer(genres.length);
      for (const g of genres) l.long(g);
      const b = l.toBuffer();
      return { format, genres: (w) => w.integer(b.length).bytes(b) };
    }
    const key = f.sharedGenres ? JSON.stringify(a.genres) : null;
    const genreList = (key && listObj.get(key)) || 47000n + BigInt(i);
    if (key && !listObj.has(key)) listObj.set(key, genreList);
    if (!listSent.has(genreList)) {
      listSent.add(genreList);
      const body = new BinaryWriter().integer(genres.length);
      for (const g of genres) body.long(g);
      raw(genreList, T.GenreList, body.toBuffer());
    }
    return { format, genres: (w) => w.long(genreList) };
  }
}

/**
 * The types as this connection's faults have them: with inlineGenres, AlbumLite's GenreObjects a list inline (24), not
 * a DataList by reference (23); with ownLists, AlbumLite's three lists of its own, and their types.
 * @param {Array<[number, string, Array<[string, number]>]>} types @param {{ inlineGenres?: boolean, ownLists?: boolean }} f
 */
function typesFor(types, f) {
  let out = types;
  if (f.inlineGenres) {
    out = out.map(([id, name, members]) => [id, name, members.map(([m, p]) => (/::GenreObjects$/.test(m)
      ? ["System.Collections.Generic.IList<Sooloos.Broker.Api.GenreLite> Sooloos.Broker.Api.AlbumLite::GenreObjects", 24] : [m, p]))]);
  }
  if (f.ownLists) {
    out = out.map(([id, name, members]) => [id, name, /AlbumLite$/.test(name) ? members.concat(OWN_MEMBERS) : members]);
    out = out.concat(/** @type {any} */ (OWN_TYPES));
  }
  // IsHidden (2.0.10-t6, native-remote.md §19.6), last: 13th, or 16th after the own lists.
  return out.map(([id, name, members]) => [id, name, /AlbumLite$/.test(name) ? members.concat([[`bool ${A}AlbumLite::IsHidden`, 2]]) : members]);
}

/**
 * An album's date as the owner's server sends it (2.0.6-t15, recently-added.md §3.3): a NullDate's integer
 * (native-remote.md §12.12), LengthPrefixed — OriginalReleaseDate and ReleaseDate on the fake's AlbumLite.
 * @param {number} n
 */
const nullDate = (n) => (/** @type {any} */ w) => { const v = new BinaryWriter().integer(n).toBuffer(); w.integer(v.length).bytes(v); };

module.exports = { createFacts, typesFor, nullDate };
