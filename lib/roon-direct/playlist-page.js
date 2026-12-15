// @ts-check
"use strict";
/*
 * playlist-page.js — the playlist list and a playlist's page from your server itself, as its own browse makes them
 * (dev/design/native-remote.md §19.11, 2.0.10-t12; Universe.cs LoadPlaylists, LoadPlaylist, MakePlaylistItemItem).
 *
 *   The list: playlists.js's read of AllPlaylists, in its order, every profile's: each its Name, "N Tracks", no picture;
 *   its offset its place in AllPlaylists, as the official list's is.
 *   A page: the playlist at (offset, title) (playlist-find.js); its Playlist::VirtualItemsQuery a page of 100 at a time
 *   (playlist-items.js, proven §12.2), each page in a turn of its own, each item's row (playlist-rows.js). Read whole or
 *   not at all: a page not come whole within its wait, no count sent, more than 10,000 rows, or under 70,000 objects of
 *   room left on the connection (as playlist-artists.js), and the caller opens it the official way.
 *   Kept: the last page read of each playlist (by its offset and title, the page's own identity), per connection, the
 *   20 latest; what a track of the page is played by (its Track's object id names it on that connection alone).
 *   A TIDAL or Qobuz playlist's rows (rowsOf, §19.15, 2.0.10-t16): read the same way, from the list's own object.
 *
 * Read only. What can't be read says why, for the official way to take over.
 */
const { profileFor } = require("./session");
const { playlistAt } = require("./playlist-find");
const { readItemsPage, PAGE } = require("./playlist-items");
const { rowOf } = require("./playlist-rows");
const { TURN_WAIT_MS } = require("./play");

/** 10,000 rows, the official read's ceiling (playlist-open.js PLAYLIST_ITEMS). */
const MAX_PAGES = 100;
const PAGE_ROOM = 70000, TIMEOUT_MS = 8000, KEEP = 20;

/** Universe.cs NTracks. @param {number | null | undefined} n */
const nTracks = (n) => (n === 1 ? "1 Track" : `${n || 0} Tracks`);

/**
 * @typedef {{ title: string, subtitle: string, image: string | null, track: string }} Row
 * @typedef {{ name: string, subtitle: string, rows: Row[], session: any }} Page
 * @typedef {{ notSent: string, server?: true }} NotSent
 *   server: the server's own answer (it refused, sent too little in time, or too much), not the connection's state now
 */

/**
 * @param {{ link: { session(): any } | null, inTurn: <T>(fn: () => Promise<T>) => Promise<T>, off: () => string | null,
 *           playlists: import("./playlist-find").PlaylistsRead & { read(s: any): Promise<any> }, profile: () => string | null,
 *           known: (s: any) => Map<string, any> | null, log?: (line: string) => void, timeoutMs?: number,
 *           page?: typeof readItemsPage, waitMs?: number }} deps
 *   off: why nothing may be sent (native mode off, a check after an update); page: stands in for readItemsPage in tests;
 *   waitMs: how long a turn is waited for (play.js TURN_WAIT_MS)
 */
function createPlaylistPage(deps) {
  const log = deps.log || (() => {});
  const readPage = deps.page || readItemsPage;
  const timeoutMs = deps.timeoutMs || TIMEOUT_MS;
  /** Per connection, per "offset\0title", the latest last. @type {WeakMap<object, Map<string, Page>>} */
  const kept = new WeakMap();
  const keyOf = (/** @type {number} */ offset, /** @type {string} */ title) => offset + "\u0000" + title;

  /**
   * fn in the connection's turn, or why not when the turn isn't free within the wait (a library read holds it): the
   * official way answers then, as album-page.js's read does. A turn given up on does nothing when it comes.
   * @template T @param {() => Promise<T>} fn @returns {Promise<T | NotSent>}
   */
  function turn(fn) {
    let gaveUp = false;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null;
    /** @type {Promise<NotSent>} */
    const late = new Promise((resolve) => {
      timer = setTimeout(() => { gaveUp = true; resolve({ notSent: "Your server was busy (a library read) for longer than a page waits." }); },
        deps.waitMs ?? TURN_WAIT_MS);
    });
    return Promise.race([late, deps.inTurn(() => {
      if (timer) clearTimeout(timer);
      return gaveUp ? Promise.resolve(/** @type {T | NotSent} */ ({ notSent: "given up on" })) : /** @type {Promise<T | NotSent>} */ (fn());
    })]);
  }

  /** The connection, or why not. @returns {{ s: any } | NotSent} */
  function sessionNow() {
    const why = deps.off();
    if (why) return { notSent: why };
    const s = deps.link ? deps.link.session() : null;
    if (!s) return { notSent: "Rouen isn't connected to your server." };
    if (s.g.uncertain()) return { notSent: "The connection to your server is being checked." };
    return { s };
  }

  /**
   * Every page of the playlist's items, each in a turn of its own, read whole; or why not.
   * @param {any} s @param {Buffer} pid @param {bigint} oid
   * @returns {Promise<Row[] | NotSent>}
   */
  async function readWhole(s, pid, oid) {
    /** @type {Row[]} */
    const rows = [];
    for (let p = 0; p < MAX_PAGES; p++) {
      const before = s.graph.objects.size;
      const got = await turn(async () => {
        const at = sessionNow();
        if ("notSent" in at) return at;
        if (at.s !== s) return { notSent: "The connection to your server changed during the read." };
        if (s.graph.maxObjects - s.graph.objects.size < PAGE_ROOM) return { notSent: "The connection to your server has too little room left for this playlist's page." };
        return readPage(s, { pid, known: deps.known(s), timeoutMs, page: p, want: PAGE, rowOf }, oid);
      });
      if ("notSent" in got) return got;
      if ("error" in got) return { notSent: got.error, server: true };
      if (got.count === null) return { notSent: "Your server didn't say how many tracks the playlist has.", server: true };
      const page = got.rows || [];
      if (!got.complete || page.length < got.items.length || page.some((r) => r === null)) {
        return { notSent: "Your server's tracks for the playlist didn't all come within the wait.", server: true };
      }
      for (const r of /** @type {import("./playlist-rows").Row[]} */ (page)) rows.push({ title: r.title, subtitle: r.subtitle, image: r.image, track: r.track });
      if (rows.length >= got.count || got.items.length < PAGE) return rows;
      // Known after the first page: one too long, or one whose pages left (at this page's objects each) would leave
      // the connection short of room, is refused now, not after the room it took (the review).
      if (got.count > MAX_PAGES * PAGE) break;
      const left = Math.ceil((got.count - rows.length) / PAGE) * Math.max(0, s.graph.objects.size - before);
      if (s.graph.maxObjects - s.graph.objects.size - left < PAGE_ROOM) return { notSent: "The connection to your server has too little room left for this playlist's page." };
    }
    return { notSent: `The playlist is longer than the ${MAX_PAGES * PAGE} tracks Rouen reads.`, server: true };
  }

  return {
    /**
     * The playlist list, as the official one lists it; or why not.
     * @returns {Promise<{ playlists: Array<{ offset: number, title: string, subtitle: string, image_key: null }>, total: number } | NotSent>}
     */
    list() {
      const now = sessionNow();
      if ("notSent" in now) return Promise.resolve(now);
      return turn(async () => {
        const at = sessionNow();
        if ("notSent" in at) return at;
        const r = await deps.playlists.read(at.s);
        if ("notSent" in r) return { notSent: r.notSent || "Your server didn't send its playlists." };
        // One with no id is left out of the read: its places would no longer be the official list's.
        if (r.total !== r.list.length) return { notSent: "One of your server's playlists came without its id." };
        const out = r.list.slice().sort((/** @type {any} */ a, /** @type {any} */ b) => a.at - b.at)
          .map((/** @type {any} */ x) => ({ offset: x.at, title: x.name, subtitle: nTracks(x.tracks), image_key: null }));
        return { playlists: out, total: out.length };
      });
    },

    /**
     * A playlist's page, read whole from the server; or why not.
     * @param {number} offset @param {string} title
     * @returns {Promise<Page | NotSent>}
     */
    async page(offset, title) {
      /** Not read again: the page kept from before is no longer the one shown (the review). @param {NotSent} why */
      const forget = (why) => { const k = deps.link && kept.get(deps.link.session()); if (k) k.delete(keyOf(offset, title)); return why; };
      const now = sessionNow();
      if ("notSent" in now) return forget(now);
      /** @type {{ s: any, pid: Buffer, pl: import("./playlist-find").Found } | NotSent} */
      const found = await turn(async () => {
        const at = sessionNow();
        if ("notSent" in at) return at;
        const pid = profileFor(at.s.root, deps.profile());
        if (!Buffer.isBuffer(pid)) return { notSent: "Your server named no profile to read as." };
        const pl = await playlistAt(at.s, deps.playlists, deps.profile(), offset, title);
        return "notSent" in pl ? pl : { s: at.s, pid, pl };
      });
      if ("notSent" in found) return forget(found);
      const { s, pid, pl } = found;
      const rows = await readWhole(s, pid, pl.oid);
      if ("notSent" in rows) return forget(rows);
      /** @type {Page} */
      const page = { name: pl.name, subtitle: nTracks(pl.tracks), rows, session: s };
      let k = kept.get(s);
      if (!k) kept.set(s, (k = new Map()));
      k.delete(keyOf(offset, title));
      k.set(keyOf(offset, title), page);
      while (k.size > KEEP) k.delete(/** @type {string} */ (k.keys().next().value));
      log(`[playlist page] "${pl.name}": ${rows.length} tracks from your server`);
      return page;
    },

    /**
     * A playlist object's rows, read whole, on the connection it is on: a TIDAL or Qobuz playlist from one of their
     * lists (streaming-playlist.js, §19.15), which the server's browse opens as it opens one of the library; or why not.
     * @param {any} s @param {bigint} oid
     * @returns {Promise<Row[] | NotSent>}
     */
    async rowsOf(s, oid) {
      const at = sessionNow();
      if ("notSent" in at) return at;
      if (at.s !== s) return { notSent: "The connection to your server changed." };
      const pid = profileFor(s.root, deps.profile());
      if (!Buffer.isBuffer(pid)) return { notSent: "Your server named no profile to read as." };
      return readWhole(s, pid, oid);
    },

    /**
     * The page last read of the playlist at (offset, title) on the connection up now, or null.
     * @param {number} offset @param {string} title
     * @returns {Page | null}
     */
    kept(offset, title) {
      const s = deps.link ? deps.link.session() : null;
      const k = s ? kept.get(s) : undefined;
      return (k && k.get(keyOf(offset, title))) || null;
    },
  };
}

module.exports = { createPlaylistPage, nTracks, MAX_PAGES, PAGE_ROOM };
