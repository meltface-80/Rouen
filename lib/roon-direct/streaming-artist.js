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
 * minute), so an album opened from the page (streaming-album.js) is the very one shown. Read only: Shuffle, Start Radio
 * and every play are the official browse's, by the path and the places this page gave, which are the official ones.
 */
const { memberOf } = require("./objects");
const { loadedOf } = require("./album-page");
const { nodeAt } = require("./streaming-tree");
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

/** A title as the official walk compares it. @param {string} t */
const same = (t) => String(t || "").trim().toLowerCase();

/**
 * The place of the item asked for: at its place when its title is the one asked for, else the first of that title;
 * -1 when none is.
 * @param {any[]} items @param {string} title @param {number} pos
 */
const placeOf = (items, title, pos) => (items[pos] && same(items[pos].title) === same(title) ? pos : items.findIndex((x) => same(x.title) === same(title)));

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
 * @param {{ levels: { list: (service: "tidal" | "qobuz", node: any) => Promise<Got | NotSent> }, log?: (line: string) => void }} deps
 *   levels.list says why not when native mode is off or Rouen isn't connected
 */
function createStreamingArtist(deps) {
  const log = deps.log || (() => {});

  /**
   * Whether a path names an artist of a list of artists.
   * @param {"tidal" | "qobuz"} service @param {Array<[string, number]>} path
   */
  const isArtist = (service, path) => {
    const node = path.length ? nodeAt(service, path.slice(0, -1)) : null;
    return !!node && !("kids" in node) && node.kind === "artist";
  };

  /**
   * The artist a path ends on, and its albums as the server sends them, each at its place on the artist's page (after
   * its menu: `base` 1); or why not.
   * @param {"tidal" | "qobuz"} service @param {Array<[string, number]>} path
   * @returns {Promise<(Got & { base: number, self: any }) | NotSent>}
   */
  async function albumsOf(service, path) {
    if (!isArtist(service, path)) return { notSent: "Not an artist of a list: the official way opens it." };
    const node = /** @type {any} */ (nodeAt(service, path.slice(0, -1)));
    const [title, pos] = path[path.length - 1];
    const list = await deps.levels.list(service, node);
    if ("notSent" in list) return list;
    const at = placeOf(list.items, title, pos);
    if (at < 0) return { notSent: `"${title}" isn't on the list your server sent.` };
    const id = performerOf(list.s.graph, list.refs[at]);
    if (id === undefined) return { notSent: "Your server's artist is no longer held by the connection." };
    if (!id) return { notSent: "Your server's artist came without the id its albums are asked for by." };
    const albums = await deps.levels.list(service, { call: "performerAlbums", kind: "album", count: MOST, performer: id });
    if ("notSent" in albums) return albums;
    if (albums.s !== list.s) return { notSent: "The connection to your server changed." };
    // None (a null answer reads as none, too) or more than a page: the official page, which says which.
    if (!albums.items.length) return { notSent: "Your server sent no albums for the artist." };
    if (albums.items.length > MOST) return { notSent: `Your server sent ${albums.items.length} albums for the artist, more than a page shows.` };
    return Object.assign({}, albums, { base: 1, self: shownOf(list.items[at], pos) });
  }

  return {
    isArtist,
    albumsOf,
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

module.exports = { createStreamingArtist, performerOf, placeOf, ACTIONS, MOST };
