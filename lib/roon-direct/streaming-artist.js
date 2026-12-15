// @ts-check
"use strict";
/*
 * streaming-artist.js — a TIDAL or Qobuz artist's page from your server itself (dev/design/native-remote.md §19.14,
 * 2.0.10-t15), opened from a list of artists the server sent (streaming-levels.js), as its own browse makes it
 * (Universe.cs LoadTidalArtist, LoadQobuzArtist):
 *
 *   "Play Artist"   its menu: Shuffle, Start Radio (PlayArtist's, in that order)
 *   an album        each of the service's GetPerformerMainAlbumLites(PerformerId), made as MakeAlbumItem makes it
 *
 * The artist is the list's item at the place asked for when its name is the one asked for, else the first of that
 * name. Its albums are read as a list is (streaming-levels.js: one call, quiet, kept a minute, a refusal remembered a
 * minute), so an album opened from the page (streaming-album.js) is the very one shown. Read only; its Shuffle and Start
 * Radio are sent on the list's artist itself (performerAt, play.js artist: §19.23, 2.0.10-t24), and every other play
 * is the official browse's, by the path and the places this page gave, which are the official ones.
 */
const { memberOf, isRef } = require("./objects");
const { loadedOf } = require("./album-page");
const { placeOf } = require("./streaming-tree");
const { shownOf } = require("./streaming-levels");

/** PlayArtist's menu, as Universe.cs makes it (album-open.js classifyAction's kinds). */
const ACTIONS = Object.freeze([{ kind: "shuffle", title: "Shuffle" }, { kind: "radio", title: "Start Radio" }]);
/** The most albums a page is made of here, as the official page shows (provider streaming.js PAGE_ITEMS); the room
 * checked for before the call, which takes no count. More: the official page, which says "The first 500 of N". */
const MOST = 500;

/**
 * @typedef {{ notSent: string }} NotSent
 * @typedef {{ items: any[], refs: any[], s: any }} Got
 */

/**
 * An artist's PerformerId, as the server's browse asks for its albums by it; null when it has none (0, or not a number).
 * @param {any} graph @param {any} v  the list's artist: a reference, or an inline value
 * @returns {bigint | null | undefined}  undefined while the artist hasn't come
 */
function performerOf(graph, v) {
  const o = loadedOf(graph, v);
  if (o === undefined) return undefined;
  const id = o ? memberOf(o, "PerformerId") : undefined;
  if (typeof id === "bigint") return id > 0n ? id : null;
  return typeof id === "number" && Number.isInteger(id) && id > 0 ? BigInt(id) : null;
}

/**
 * @param {{ levels: { list: (service: "tidal" | "qobuz", node: any, only?: boolean) => Promise<Got | NotSent>,
 *             listAt: (service: "tidal" | "qobuz", path: Array<[string, number]>, only?: boolean) => Promise<Got | NotSent>,
 *             kindOf: (service: "tidal" | "qobuz", path: Array<[string, number]>) => string | null }, log?: (line: string) => void }} deps
 *   levels.list says why not when native mode is off or Rouen isn't connected
 */
function createStreamingArtist(deps) {
  const log = deps.log || (() => {});

  /**
   * Whether a path names an artist of a list of artists.
   * @param {"tidal" | "qobuz"} service @param {Array<[string, number]>} path
   */
  const isArtist = (service, path) => path.length > 0 && deps.levels.kindOf(service, path.slice(0, -1)) === "artist";

  /**
   * The artist a path ends on, and its albums as the server sends them, each at its place on the artist's page (after
   * its menu: `base` 1); or why not. `only`: only lists kept, never read (a play's, streaming-levels.js read).
   * @param {"tidal" | "qobuz"} service @param {Array<[string, number]>} path @param {boolean} [only]
   * @returns {Promise<(Got & { base: number, self: any }) | NotSent>}
   */
  async function albumsOf(service, path, only = false) {
    if (!isArtist(service, path)) return { notSent: "Not an artist of a list: the official way opens it." };
    const [title, pos] = path[path.length - 1];
    const list = await deps.levels.listAt(service, path.slice(0, -1), only);
    if ("notSent" in list) return list;
    const at = placeOf(list.items, title, pos);
    if (at < 0) return { notSent: `"${title}" isn't on the list your server sent.` };
    const id = performerOf(list.s.graph, list.refs[at]);
    if (id === undefined) return { notSent: "Your server's artist is no longer held by the connection." };
    if (!id) return { notSent: "Your server's artist came without the id its albums are asked for by." };
    const albums = await deps.levels.list(service, { call: "performerAlbums", kind: "album", count: MOST, performer: id }, only);
    if ("notSent" in albums) return albums;
    if (albums.s !== list.s) return { notSent: "The connection to your server changed." };
    // None (a null answer reads as none, too) or more than a page: the official page, which says which.
    if (!albums.items.length) return { notSent: "Your server sent no albums for the artist." };
    if (albums.items.length > MOST) return { notSent: `Your server sent ${albums.items.length} albums for the artist, more than a page shows.` };
    return Object.assign({}, albums, { base: 1, self: shownOf(list.items[at], pos) });
  }

  /**
   * The artist a path ends on as the server sent it, for its Play Artist (§19.23): the list's item at its place when its
   * title is the one shown there, from the list as it is kept (nothing read); or why not.
   * @param {"tidal" | "qobuz"} service @param {Array<[string, number]>} path
   * @returns {Promise<{ oid: bigint, title: string, session: any } | NotSent>}
   */
  async function performerAt(service, path) {
    if (!isArtist(service, path)) return { notSent: "Not an artist of a list: the official way plays it." };
    const [title, pos] = path[path.length - 1];
    const list = await deps.levels.listAt(service, path.slice(0, -1), true);
    if ("notSent" in list) return list;
    const it = list.items[pos], ref = list.refs[pos];
    if (!it || it.title !== title) return { notSent: "That artist has moved." };
    if (!isRef(ref)) return { notSent: "Your server's list holds that artist by value." };
    return { oid: BigInt(ref.$ref), title, session: list.s };
  }

  return {
    isArtist,
    albumsOf,
    performerAt,
    /**
     * An artist's page opened from a list of artists, in the official answer's shape; or why not.
     * @param {"tidal" | "qobuz"} service @param {Array<[string, number]>} path
     */
    async page(service, path) {
      const got = await albumsOf(service, path);
      if ("notSent" in got) return got;
      log(`[streaming] artist "${got.self.title}": ${got.items.length} albums from your server`);
      return { title: got.self.title, count: got.items.length + 1, offset: 0,
        items: got.items.map((x, i) => shownOf(x, i + got.base)),
        page: { kind: "other", menu: "Play Artist", self: got.self, actions: ACTIONS.map((a) => Object.assign({}, a)), tracks: [], shown: got.items.length + 1 } };
    },
  };
}

module.exports = { createStreamingArtist, performerOf, ACTIONS, MOST };
