// @ts-check
"use strict";
/*
 * search-artist.js — an artist's page opened from Roon's search on the streaming screen, from your server itself
 * (dev/design/native-remote.md §19.22, 2.0.10-t23), as its own browse makes it (Universe.cs LoadArtist):
 *
 *   "Play Artist"   its menu: Shuffle, Start Radio (PlayArtist's), sent on the search's artist itself (performerAt,
 *                   play.js artist: §19.23, 2.0.10-t24)
 *   an album        each of a library AlbumQuery of RequireMainPerformers [the performer], in Roon's Title order,
 *                   made as MakeAlbumItem makes it (its title, its artist, its picture), named from the library read
 *
 * The albums are read as appears-on.js reads a credit kind (kindOids: pages retained and released, the query disposed,
 * a Count as large as the library taken as misread, more than a page not paged), in the connection's turn when it is
 * free within a play's wait, and kept a minute per search and artist, so an album opened from the page is the very one
 * shown; a refusal is remembered a minute, a read already going shared. A play takes only what is kept, whatever its age.
 * An album the library read doesn't hold: the official page, whose places the page's would no longer match.
 */
const { isRef } = require("./objects");
const { profileFor } = require("./session");
const { noRoom } = require("./find");
const { kindOids } = require("./appears-on");
const { ACTIONS } = require("./streaming-artist");
const { shownOf } = require("./streaming-levels");
const { placeOf } = require("./streaming-tree");
const { TURN_WAIT_MS } = require("./play");

/** AlbumOrdering Title, as DefaultAlbumQuery orders an artist's albums (Universe.cs). */
const TITLE = 4;
/** An album asked for on a path that ends on the artist: its own page. */
const OWN_PAGE = "The artist's own page.";
/** A path that names no artist of the search (streaming-search.js artistAt's): another way opens it. */
const NOT_ARTIST = /^(?:Not an artist of the search|The search's top hit, not an artist)/;
/** What a path past the artist (an album opened from its page) is, to the artist's own page and its Play Artist. */
const NOT_PAGE = "Not an artist's page.";
const KEEP_MS = 60000, KEEP = 5;
/** A page's wait, a tap's (appears-on.js waits 8 s for a background read): the turn is held no longer than it needs. */
const PAGE_MS = 4000;

/**
 * @typedef {{ notSent: string }} NotSent
 * @typedef {import("./streaming-levels").Item} Item
 * @typedef {{ items: Item[], oids: bigint[], self: Item & { pos: number }, at: number }} Page  an artist's page: its albums,
 *   each one's AlbumLite, and the artist as the search showed it
 */

/**
 * The albums of `oids` named from the library read, in their order: each as MakeAlbumItem makes it; how many it doesn't
 * hold (left out). Pure.
 * @param {string[]} oids @param {Map<string, import("./albums").RoonAlbum>} known
 * @returns {{ items: Item[], oids: bigint[], unnamed: number }}
 */
function namedAlbums(oids, known) {
  /** @type {Map<string, import("./albums").RoonAlbum>} */
  const byOid = new Map();
  for (const a of known.values()) byOid.set(String(a.oid), a);
  /** @type {Item[]} */
  const items = [];
  /** @type {bigint[]} */
  const out = [];
  let unnamed = 0;
  for (const id of oids) {
    const a = byOid.get(id);
    if (!a) { unnamed++; continue; }
    items.push({ title: a.title, subtitle: a.artist || null, hint: "list", image_key: a.imageKey || null });
    out.push(BigInt(id));
  }
  return { items, oids: out, unnamed };
}

/**
 * @param {{ search: { artistAt: (terms: string, path: Array<[string, number]>, only?: boolean) => Promise<{ s: any, performer: any, item: Item, rest: Array<[string, number]> } | NotSent> },
 *           link: { session(): any } | null, inTurn: <T>(fn: () => Promise<T>) => Promise<T>, off: () => string | null,
 *           known: (session: any) => Map<string, import("./albums").RoonAlbum> | null, profile: () => string | null,
 *           log?: (line: string) => void, now?: () => number, waitMs?: number,
 *           read?: (s: any, pid: bigint, librarySize: number) => Promise<{ oids: string[], capped: boolean, misread?: number }> }} deps
 *   off: why not (native mode off, or the library not read); read: stands in for the query in tests; waitMs: for the turn
 */
function createSearchArtist(deps) {
  const log = deps.log || (() => {});
  const now = deps.now || Date.now;
  const read = deps.read || ((s, pid, size) => kindOids(s, s.root.library.oid, /** @type {Buffer} */ (profileFor(s.root, deps.profile())), "mainPerformers", [pid], size,
    { ordering: TITLE, timeoutMs: PAGE_MS, capFirst: true }));
  /** Per connection, per profile, search and artist: the page; a refusal, a minute; a read going. @type {WeakMap<object, Map<string, Page>>} */
  const kept = new WeakMap();
  /** @type {WeakMap<object, Map<string, { at: number, why: string }>>} */
  const failed = new WeakMap();
  /** @type {WeakMap<object, Map<string, Promise<{ items: Item[], oids: bigint[] } | NotSent>>>} */
  const asking = new WeakMap();

  /** @template V @param {WeakMap<object, Map<string, V>>} w @param {any} s @returns {Map<string, V>} */
  const mapOf = (w, s) => { let m = w.get(s); if (!m) w.set(s, (m = new Map())); return m; };
  /** @param {string} terms @param {Array<[string, number]>} step  the artist's steps @param {bigint} pid */
  const keyOf = (terms, step, pid) => [String(deps.profile() || ""), terms, JSON.stringify(step), String(pid)].join("\u0000");

  /**
   * The query read in the connection's turn, and its albums named; or why not.
   * @param {any} s0 @param {bigint} pid
   * @returns {Promise<{ items: Item[], oids: bigint[] } | NotSent>}
   */
  function albumsOf(s0, pid) {
    return turn(async () => {
      const why = deps.off();
      if (why) return { notSent: why };
      const s = deps.link ? deps.link.session() : null;
      if (s !== s0) return { notSent: "The connection to your server changed." };
      if (s.g.uncertain()) return { notSent: "The connection to your server is being checked." };
      const full = noRoom(s);
      if (full) return { notSent: full };
      const known = deps.known(s);
      if (!known) return { notSent: "Your library hasn't been read on this connection yet." };
      /** @type {{ oids: string[], capped: boolean, misread?: number }} */
      let got;
      try { got = await read(s, pid, known.size); }
      catch (e) { return { notSent: `Your server didn't read the artist's albums (${String(e && /** @type {any} */ (e).message)}).` }; }
      if (got.misread !== undefined) return { notSent: `Your server counted ${got.misread} albums of ${known.size} for the artist: taken as misread.` };
      if (got.capped) return { notSent: "The artist has more albums than a page here shows." };
      const named = namedAlbums(got.oids, known);
      if (named.unnamed) return { notSent: `${named.unnamed} of the artist's albums aren't in Rouen's read of your library yet.` };
      return named;
    });
  }

  /** fn in the connection's turn, or why not when it isn't free within a play's wait (streaming-search.js turn). @template T @param {() => Promise<T>} fn */
  function turn(fn) {
    let gaveUp = false;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null;
    /** @type {Promise<NotSent>} */
    const late = new Promise((resolve) => {
      timer = setTimeout(() => { gaveUp = true; resolve({ notSent: "Your server was busy (a library read) for longer than an artist's page waits." }); },
        deps.waitMs ?? TURN_WAIT_MS);
    });
    return Promise.race([late, deps.inTurn(() => {
      if (timer) clearTimeout(timer);
      return gaveUp ? Promise.resolve(/** @type {T | NotSent} */ ({ notSent: "given up on" })) : /** @type {Promise<T | NotSent>} */ (fn());
    })]);
  }

  /**
   * The artist a path names (its steps up to the artist's), and its page: kept, or read now (not when `only`); or why not.
   * @param {string} terms @param {Array<[string, number]>} path @param {boolean} only
   * @returns {Promise<{ s: any, page: Page, rest: Array<[string, number]> } | NotSent>}
   */
  async function pageAt(terms, path, only) {
    const got = await deps.search.artistAt(terms, path, only);
    if ("notSent" in got) return got;
    if (!isRef(got.performer)) return { notSent: "Your server's search holds that artist by value." };
    const pid = BigInt(got.performer.$ref);
    const step = path.slice(0, path.length - got.rest.length);
    const k = mapOf(kept, got.s), key = keyOf(terms, step, pid), had = k.get(key);
    if (had && (only || now() - had.at < KEEP_MS)) return { s: got.s, page: had, rest: got.rest };
    if (only) return { notSent: "That artist's page isn't kept: the official way plays it." };
    if (had) k.delete(key);   // past its minute: read afresh, never taken for the new one
    const bad = mapOf(failed, got.s).get(key);
    if (bad && now() - bad.at < KEEP_MS) return { notSent: bad.why + " (a minute ago)" };
    const under = mapOf(asking, got.s);
    let going = under.get(key);
    if (!going) {
      going = albumsOf(got.s, pid).finally(() => { under.delete(key); });
      under.set(key, going);
    }
    const albums = await going;
    if ("notSent" in albums) {
      // What the server said, or the library read, remembered a minute; a busy turn or a changed connection is not.
      if (!/busy|changed|being checked|given up/.test(albums.notSent)) mapOf(failed, got.s).set(key, { at: now(), why: albums.notSent });
      return albums;
    }
    if (k.get(key)) return { s: got.s, page: /** @type {Page} */ (k.get(key)), rest: got.rest };   // a read shared: kept once
    const page = { items: albums.items, oids: albums.oids, self: shownOf(got.item, step[step.length - 1][1]), at: now() };
    k.delete(key);
    k.set(key, page);
    while (k.size > KEEP) k.delete(/** @type {string} */ (k.keys().next().value));
    log(`[streaming] artist "${page.self.title}" of the search: ${page.items.length} albums from your server`);
    return { s: got.s, page, rest: got.rest };
  }

  return {
    /**
     * An artist's page, in the official answer's shape (its menu, then its albums); or why not.
     * @param {string} terms @param {Array<[string, number]>} path  ends on the artist
     */
    async page(terms, path) {
      const got = await pageAt(terms, path, false);
      if ("notSent" in got) return got;
      if (got.rest.length) return { notSent: NOT_PAGE };
      const { page } = got;
      return { title: page.self.title, count: page.items.length + 1, offset: 0, items: page.items.map((x, i) => shownOf(x, i + 1)),
        page: { kind: "other", menu: "Play Artist", self: page.self, actions: ACTIONS.map((a) => Object.assign({}, a)), tracks: [], shown: page.items.length + 1 } };
    },
    /**
     * The album a path names on an artist's page (the artist's steps, then the album's, after its menu), its AlbumLite and
     * the item shown; or why not. At its place, else the first of its title; `only` (a play's): kept, at its very place.
     * @param {string} terms @param {Array<[string, number]>} path @param {boolean} [only]
     * @returns {Promise<{ s: any, lite: bigint, item: Item, pos: number, rest: Array<[string, number]> } | NotSent>}
     */
    async albumAt(terms, path, only = false) {
      const got = await pageAt(terms, path, only);
      if ("notSent" in got) return got;
      if (!got.rest.length) return { notSent: OWN_PAGE };
      const [title, pos] = got.rest[0];
      // After its menu: the album at place p is the page's item p - 1.
      const i = only ? pos - 1 : placeOf(got.page.items, title, pos - 1), it = got.page.items[i];
      if (!it || it.title !== title) return { notSent: `"${title}" isn't on the artist's page.` };
      return { s: got.s, lite: got.page.oids[i], item: it, pos, rest: got.rest.slice(1) };
    },
    /**
     * The artist a path ends on, as the search sent it, for its Play Artist (§19.23): from the search as it is kept, at
     * its very place (the page needn't be: a play reads nothing); or why not.
     * @param {string} terms @param {Array<[string, number]>} path
     * @returns {Promise<{ oid: bigint, title: string, session: any } | NotSent>}
     */
    async performerAt(terms, path) {
      const got = await deps.search.artistAt(terms, path, true);
      if ("notSent" in got) return got;
      if (got.rest.length) return { notSent: NOT_PAGE };
      if (!isRef(got.performer)) return { notSent: "Your server's search holds that artist by value." };
      return { oid: BigInt(got.performer.$ref), title: got.item.title, session: got.s };
    },
  };
}

module.exports = { createSearchArtist, namedAlbums, TITLE, OWN_PAGE, NOT_ARTIST, NOT_PAGE };
