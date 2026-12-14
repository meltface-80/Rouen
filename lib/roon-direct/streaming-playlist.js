// @ts-check
"use strict";
/*
 * streaming-playlist.js — a TIDAL or Qobuz playlist's page from your server itself (dev/design/native-remote.md §19.15,
 * 2.0.10-t16), opened from a list of playlists the server sent (streaming-levels.js). The server's browse opens one as
 * it opens a playlist of the library (Universe.cs MakePlaylistItem → LoadPlaylist), so its page is §19.11's:
 *
 *   "Play Playlist"   its menu: Play Now, Shuffle, Add Next, Queue, Start Radio (PlayPlaylist's, in that order)
 *   a track           each of the playlist's items as MakePlaylistItemItem makes it (MakeTrackItem with the album
 *                     artist): playlist-page.js's rows, read whole by Playlist::VirtualItemsQuery (proven, §12.2)
 *
 * The playlist is the list's item at the place asked for when its name is the one asked for, else the first of that
 * name (streaming-tree.js placeOf); the list one of streaming-levels.js's, a mood's own too (§19.16). Its rows are kept a minute per connection (the 20 latest used), a playlist asked
 * for again while it is read is the same read, and one the server didn't send whole is the official page's for a minute
 * (one not read for the connection's state now, a busy turn or too little room, is asked for again next time). Read only:
 * every play, a track's too, is the official browse's, by the path and the places this page gave (the official ones).
 */
const { isRef } = require("./objects");
const { placeOf } = require("./streaming-tree");
const { shownOf } = require("./streaming-levels");

/** PlayPlaylist's menu, as Universe.cs makes it (album-open.js classifyAction's kinds). */
const ACTIONS = Object.freeze([{ kind: "play_now", title: "Play Now" }, { kind: "shuffle", title: "Shuffle" },
  { kind: "play_next", title: "Add Next" }, { kind: "queue", title: "Queue" }, { kind: "radio", title: "Start Radio" }]);
const KEEP_MS = 60000, KEEP = 20;

/**
 * @typedef {{ notSent: string, server?: true }} NotSent
 * @typedef {{ title: string, subtitle: string }} Row
 */

/**
 * @param {{ levels: { listAt: (service: "tidal" | "qobuz", path: Array<[string, number]>) => Promise<{ items: any[], refs: any[], s: any } | NotSent>,
 *             kindOf: (service: "tidal" | "qobuz", path: Array<[string, number]>) => string | null },
 *           rows: (s: any, oid: bigint) => Promise<Row[] | NotSent>, log?: (line: string) => void, now?: () => number }} deps
 *   rows: a playlist object's rows read whole (playlist-page.js rowsOf), or why not
 */
function createStreamingPlaylist(deps) {
  const log = deps.log || (() => {});
  const now = deps.now || Date.now;
  /** Per connection, by playlist object: its rows or why not, with when; and a read under way. */
  /** @type {WeakMap<object, Map<string, { at: number, got: Row[] | NotSent }>>} */
  const kept = new WeakMap();
  /** @type {WeakMap<object, Map<string, Promise<Row[] | NotSent>>>} */
  const reading = new WeakMap();
  /** @template V @param {WeakMap<object, Map<string, V>>} wm @param {object} s */
  const mapOf = (wm, s) => { let m = wm.get(s); if (!m) wm.set(s, (m = new Map())); return m; };
  /** @param {Map<string, any>} m @param {string} key @param {any} v  the latest KEEP kept */
  const keep = (m, key, v) => { m.delete(key); m.set(key, v); while (m.size > KEEP) m.delete(/** @type {string} */ (m.keys().next().value)); };

  /**
   * A playlist's rows: kept within the minute (the server's own refusal too: the official page at once), the read under
   * way, or read. @param {any} s @param {bigint} oid
   */
  function rowsFor(s, oid) {
    const key = String(oid);
    const held = mapOf(kept, s);
    const had = held.get(key);
    if (had && now() - had.at < KEEP_MS) {
      keep(held, key, had);   // the latest used, kept the longest
      return Promise.resolve("notSent" in had.got ? { notSent: had.got.notSent + " (a minute ago)" } : had.got);
    }
    const under = mapOf(reading, s);
    const going = under.get(key);
    if (going) return going;
    const p = deps.rows(s, oid).then((got) => {
      if (!("notSent" in got) || got.server) keep(held, key, { at: now(), got });
      return got;
    }).finally(() => { under.delete(key); });
    under.set(key, p);
    return p;
  }

  /**
   * Whether a path names a playlist of a list of playlists.
   * @param {"tidal" | "qobuz"} service @param {Array<[string, number]>} path
   */
  const isPlaylist = (service, path) => path.length > 0 && deps.levels.kindOf(service, path.slice(0, -1)) === "playlist";

  return {
    isPlaylist,
    /**
     * A playlist's page opened from a list of playlists, in the official answer's shape; or why not.
     * @param {"tidal" | "qobuz"} service @param {Array<[string, number]>} path
     */
    async page(service, path) {
      if (!isPlaylist(service, path)) return { notSent: "Not a playlist of a list: the official way opens it." };
      const [title, pos] = path[path.length - 1];
      const list = await deps.levels.listAt(service, path.slice(0, -1));
      if ("notSent" in list) return list;
      const at = placeOf(list.items, title, pos);
      if (at < 0) return { notSent: `"${title}" isn't on the list your server sent.` };
      const ref = list.refs[at];
      if (!isRef(ref)) return { notSent: "Your server's list holds that playlist by value." };
      const rows = await rowsFor(list.s, BigInt(ref.$ref));
      if ("notSent" in rows) return rows;
      const self = shownOf(list.items[at], pos);   // at the place asked for, as the official page's self is
      log(`[streaming] playlist "${self.title}": ${rows.length} tracks from your server`);
      return { title: self.title, count: rows.length + 1, offset: 0, items: [],
        page: { kind: "playlist", menu: "Play Playlist", self, actions: ACTIONS.map((a) => Object.assign({}, a)),
          tracks: rows.map((r, i) => ({ title: r.title, subtitle: r.subtitle, pos: i + 1 })), shown: rows.length + 1 } };
    },
  };
}

module.exports = { createStreamingPlaylist, ACTIONS };
