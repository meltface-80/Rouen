// @ts-check
"use strict";
/*
 * album-facts.js — what an album's AlbumLite says of its format, its genres and its tags, as the library read is sent it
 * (dev/design/shelf-focus.md §2, v1.9.70-t5): no call, nothing new on the wire — members of the objects the
 * VirtualAlbumQuery's pages already push. Pure: the graph and the object in, plain values out.
 *
 *   AlbumFormat   an AlbumFormat (by reference, or inline): Format (the catalogue's FileFormat), SampleRate,
 *                 BitsPerSample, Channels, MQASampleRate, LossyBitRate, IsStreaming, IsMixed, FormatString
 *   GenreObjects  the album's genres as GenreLite objects, each by reference with its Name: in a DataList of the
 *                 album's own, by reference — the form the owner's server sends (the reads probe of v1.9.70-t4; read
 *                 since v1.9.70-t7: until then only a list inline was read, and every album came with no genres) — or
 *                 a list inline; else Genres, their names
 *   Tags          its tags as TagLite objects, each by reference with its Name, in a DataList of the album's own (2.0.10-t10,
 *                 native-remote.md §19.9)
 *
 * Any may not come (a member at its default is left out, or the server sends neither in a library page): then
 * null, and the Shelf says so rather than guessing (shelf-focus.md §2).
 */
const { field, isRef, memberOf, inlineList, fullNameOf } = require("./objects");
const { readList } = require("./focus");
const { sameHearts } = require("./profile-data");
/** A list object by its type's name ("Sooloos.Broker.Api.DataList<…>"). */
const DATALIST = /(?:^|\.)DataList</;

/**
 * @typedef {{ file: number | null, rate: number | null, bits: number | null, channels: number | null, mqa: number | null,
 *             lossy: number | null, streaming: boolean, mixed: boolean, text: string | null }} AlbumFormat
 */

/** A number as sent (an int, a long), or null. @param {any} v */
const num = (v) => (typeof v === "number" ? v : typeof v === "bigint" ? Number(v) : null);

/** The members of a value that is an object by reference (the graph's), or inline (a struct); else null. @param {any} graph @param {any} v */
function membersOf(graph, v) {
  if (isRef(v)) { const o = graph.get(BigInt(v.$ref)); return o && o.loaded ? o.fields : null; }
  return v && typeof v === "object" && !Buffer.isBuffer(v) && "$type" in v ? v : null;
}

/**
 * The formats read by reference, per graph (one a connection), by object id. An AlbumFormat is let go once read
 * (albums.js), and the server sends an object once a connection: one it shares between albums, or names again in an
 * album's update, is read from here. @type {WeakMap<object, Map<string, AlbumFormat>>}
 */
const readFormats = new WeakMap();

/**
 * An album's format, from its AlbumFormat; null when none came.
 * @param {any} graph @param {any} album  the AlbumLite object @returns {AlbumFormat | null}
 */
function formatOf(graph, album) {
  const v = field(album, "AlbumFormat");
  let held = readFormats.get(graph);
  if (!held) readFormats.set(graph, (held = new Map()));
  const f = membersOf(graph, v);
  if (!f) return (isRef(v) && held.get(String(v.$ref))) || null;
  const out = formatFrom(f);
  if (isRef(v)) held.set(String(v.$ref), out);
  return out;
}

/** An AlbumFormat's members as plain values. @param {any} f @returns {AlbumFormat} */
function formatFrom(f) {
  const m = (/** @type {string} */ k) => memberOf(f, k);
  const text = m("FormatString");
  return { file: num(m("Format")), rate: num(m("SampleRate")), bits: num(m("BitsPerSample")), channels: num(m("Channels")),
    mqa: num(m("MQASampleRate")), lossy: num(m("LossyBitRate")), streaming: m("IsStreaming") === true, mixed: m("IsMixed") === true,
    text: typeof text === "string" && text ? text : null };
}

/**
 * The objects of an album's own to let go once read (the library read keeps nothing per album): its AlbumFormat, and
 * every list it names by reference — its GenreObjects and, 2.0.9 (native-remote.md §4), whatever other DataLists it
 * names (on the owner's server its Discs and PerformerLites, one of each per album, and its TagLites: 58,847 lists
 * held in all, read by nothing). What the lists hold (GenreLites, PerformerLites: shared between albums) and its Image (shared, and
 * read again by Listen Later, the search and playlists) are kept.
 * @param {any} graph @param {any} album @returns {bigint[]}
 */
function ownRefs(graph, album) {
  const out = [field(album, "AlbumFormat")].filter(isRef).map((v) => BigInt(v.$ref));
  // An album not sent again (a second read of the connection, rows alone: albums.js) has nothing held to let go.
  for (const v of Object.values(album && album.fields ? album.fields : {})) {
    if (!isRef(v)) continue;
    const o = graph.get(BigInt(v.$ref));
    if (o && DATALIST.test(o.typeName)) out.push(BigInt(v.$ref));
  }
  return out;
}

/**
 * The items of a list member: a DataList by reference (its object's items, once pushed), or a list inline (its bytes,
 * read by focus.js's readList as every list member is; or a DataList value, as an AlbumLite's Genres comes, 2.0.10-t34),
 * or an array; else null.
 * @param {any} graph @param {any} album @param {string} name @param {any} v
 */
function itemsOf(graph, album, name, v) {
  if (isRef(v)) { const o = graph.get(BigInt(v.$ref)); return o && o.loaded && Array.isArray(o.fields.$items) ? o.fields.$items : null; }
  if (Buffer.isBuffer(v)) return (readList(graph, fullNameOf(album.fields, name), v) || { items: null }).items;
  // One cut short is not the album's genres: none rather than some (zone-feed.js would take what is kept as whole).
  const list = inlineList(v);
  if (list) return list.whole ? list.items : null;
  return Array.isArray(v) ? v : null;
}

/**
 * The genres read from a list by reference, per graph, by the list's object id: as readFormats, for a list the server
 * shares between albums, or names again in an album sent again whole, after the read let it go (v1.9.70-t7, the
 * review). @type {WeakMap<object, Map<string, string[]>>}
 */
const readGenres = new WeakMap();

/**
 * Each genre's parent, as Roon has its genres in a tree (a GenreLite's Parent, a GenreLite by reference, null for one at
 * the top; dev/design/time-machine.md §6, 2.0.9): by the genre's name lowercased, the parent's name, or null for a genre
 * at the top. Read from the GenreLites the library read is already sent, no call; kept for the process, as Roon's genre
 * tree is the same on every connection. A genre whose parent's object hasn't come yet is not known here.
 * @type {Map<string, string | null>}
 */
const parents = new Map();
/**
 * The GenreLites whose parent's object hadn't come when they were read, by name lowercased: read again when the name is
 * asked for, as the list itself is let go once read (albums.js) and a later read takes its names from readGenres. The
 * graph held weakly: a connection gone takes its objects with it. @type {Map<string, { g: WeakRef<object>, m: any, name: string }>}
 */
const unresolved = new Map();

/**
 * A GenreLite's parent noted, and the parent's own, up the tree (bounded: Roon's tree is a few levels deep).
 * @param {any} graph @param {any} m  the GenreLite's members @param {string} name  its Name
 */
function noteParent(graph, m, name) {
  for (let depth = 0; m && depth < 8; depth++) {
    const k = name.toLowerCase();
    // The first parent noted is kept: two of Roon's genres may share a name under different parents, and the page
    // would otherwise move it from one to the other as albums are read.
    if (typeof parents.get(k) === "string") return;
    const p = memberOf(m, "Parent");
    // Parent at its default (null) is left out: a genre at the top.
    if (p === undefined || p === null) { if (!parents.has(k)) parents.set(k, null); unresolved.delete(k); return; }
    const pm = membersOf(graph, p);
    const pn = memberOf(pm, "Name");
    if (typeof pn !== "string" || !pn.trim()) { unresolved.set(k, { g: new WeakRef(graph), m, name }); return; }
    if (pn.trim().toLowerCase() === k) return;
    parents.set(k, pn.trim());
    unresolved.delete(k);
    m = pm;
    name = pn.trim();
  }
}

/**
 * A genre's parent by its name: the parent's name, null for a genre at the top, undefined when not known (none read
 * yet, its parent's object not come, or the official API's genres, which carry no tree). One whose parent hadn't come
 * is read again here. @param {string} name @returns {string | null | undefined}
 */
function genreParentOf(name) {
  const k = String(name).trim().toLowerCase();
  const late = unresolved.get(k);
  const graph = late && late.g.deref();
  if (late && !graph) unresolved.delete(k);
  if (late && graph) noteParent(graph, late.m, late.name);
  return parents.get(k);
}

/**
 * An album's genres, by name, as the server has them: its GenreObjects (each a GenreLite's Name), else its Genres;
 * null when neither came. Each GenreLite's parent is noted as it is read (genreParentOf).
 * @param {any} graph @param {any} album @returns {string[] | null}
 */
function genresOf(graph, album) {
  let held = readGenres.get(graph);
  if (!held) readGenres.set(graph, (held = new Map()));
  for (const name of ["GenreObjects", "Genres"]) {
    const v = field(album, name);
    if (v === undefined) continue;
    const items = itemsOf(graph, album, name, v);
    const known = isRef(v) ? held.get(String(v.$ref)) : undefined;
    if (!items && known) return known.slice();
    if (!items) continue;
    /** @type {string[]} */
    const out = [];
    for (const x of items) {
      const m = typeof x === "string" ? null : membersOf(graph, x);
      const n = typeof x === "string" ? x : memberOf(m, "Name");
      if (typeof n !== "string" || !n.trim()) continue;
      if (m) noteParent(graph, m, n.trim());
      if (!out.includes(n.trim())) out.push(n.trim());
    }
    if (isRef(v)) held.set(String(v.$ref), out.slice());
    return out;
  }
  return null;
}

/** The tag lists read, per graph, by the list's object id: as readGenres. @type {WeakMap<object, Map<string, string[]>>} */
const readTags = new WeakMap();

/**
 * An album's tags, by name, as the server has them (native-remote.md §19.9, 2.0.10-t10): its Tags, a DataList of
 * TagLites, each by reference with its Name; null when the list didn't come, or it or one of its TagLites hadn't when
 * it was read.
 * @param {any} graph @param {any} album @returns {string[] | null}
 */
function tagsOf(graph, album) {
  let held = readTags.get(graph);
  if (!held) readTags.set(graph, (held = new Map()));
  const v = field(album, "Tags");
  if (v === undefined) return null;
  const items = itemsOf(graph, album, "Tags", v);
  const known = isRef(v) ? held.get(String(v.$ref)) : undefined;
  if (!items) return known ? known.slice() : null;
  /** @type {string[]} */
  const out = [];
  for (const x of items) {
    const m = typeof x === "string" ? null : membersOf(graph, x);
    // A TagLite not come yet: the album's tags are not known, so not read (and not kept), rather than read short.
    if (typeof x !== "string" && !m) return null;
    const n = typeof x === "string" ? x : memberOf(m, "Name");
    if (typeof n === "string" && n.trim() && !out.includes(n.trim())) out.push(n.trim());
  }
  if (isRef(v)) held.set(String(v.$ref), out.slice());
  return out;
}

/**
 * A read that gave the list last read again (stage1.js): what it says of each album is copied onto the objects last
 * read, which the screens' records hold (library.js), so a heart made later reaches the Shelf (shelf-focus.md §2).
 * True when a favourite, a format or a genre moved.
 * @param {Array<import("./albums").RoonAlbum>} held @param {Array<import("./albums").RoonAlbum>} fresh @returns {boolean}
 */
function adopt(held, fresh) {
  let moved = false;
  held.forEach((h, i) => {
    const f = fresh[i];
    // Every Roon profile's heart too (profiles.md §5): a device linked to another profile shows its own.
    if (h.favorite !== f.favorite || !sameHearts(h.favBy, f.favBy) || JSON.stringify([h.format, h.genres, h.tags]) !== JSON.stringify([f.format, f.genres, f.tags])) moved = true;
    Object.assign(h, f);
  });
  return moved;
}

module.exports = { formatOf, ownRefs, genresOf, tagsOf, genreParentOf, adopt };
