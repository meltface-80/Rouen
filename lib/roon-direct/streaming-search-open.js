// @ts-check
"use strict";
/*
 * streaming-search-open.js — what Roon's search on the streaming screen opens and plays, from your server itself
 * (dev/design/native-remote.md §19.19, 2.0.10-t20), as its own browse makes it (Universe.cs):
 *
 *   an album     of the top hit or the Albums list (MakeAlbumVersionsItem): LoadAlbumVersions, its versions each as
 *                MakeAlbumItem; a level holding only the album it was opened from entered at once and the step
 *                said, as streaming.js does the official one's
 *   a version    LoadAlbum: its page as streaming-album.js makes a TIDAL or Qobuz album's (Library::GetAlbum, proven
 *                §16.6), from the version at its place, else the first of its title
 *   their plays  the page's Play Now, Add Next and Queue (PlayAlbum) and its tracks' (PlayTrack), as streaming-play.js
 *                sends a service's (§19.17): only what is kept, at its very place
 *   a track      of the top hit or the Tracks list (MakeTrackVersionsItem shows its versions' first): that one played
 *                by PlayTrack, from the search kept, at its very place
 *   a playlist   of the Playlists list (MakePlaylistItem → LoadPlaylist): its page as streaming-playlist.js makes one
 *                (§19.15: Playlist::VirtualItemsQuery, proven §12.2), and its plays (PlayPlaylist, its items' by
 *                PlayPlaylistItem's track) as §19.17 sends a service playlist's (2.0.10-t21, §19.20)
 *   an artist    of the top hit or the Artists list (MakeArtistItem → LoadArtist): its page as search-artist.js makes it,
 *                and an album opened from it, its page and its plays as a version's (2.0.10-t23, §19.22); its Play
 *                Artist (Shuffle, Start Radio) by PlaySwim on the search's artist (2.0.10-t24, §19.23)
 *   Start Radio  an album's or a playlist's page's, by PlaySwim on the object its other plays go by (§19.23)
 *
 * The search is streaming-search.js's, kept a minute; anything else it shows (Composers, Tags, Works) and
 * every other play, the official browse's, by the path and the places the level gave.
 */
const { isRef, waitFor } = require("./objects");
const { versionsOf, TOP_NOT_PLAYLIST } = require("./streaming-search");
const { pageOf } = require("./streaming-album");
const playlistPage = require("./streaming-playlist").pageOf;
const { shownOf } = require("./streaming-levels");
const { placeOf } = require("./streaming-tree");
const { OWN_PAGE, NOT_ARTIST, NOT_PAGE } = require("./search-artist");

const ANSWER_MS = 8000;
/** A version the server holds by value: no object to ask its album for, or to play (streaming-album.js held's). */
const BY_VALUE = Object.freeze({ notSent: "Your server's versions hold that album by value." });
/** What a page's menu and a track's send here (streaming-play.js's ALBUM, PLAYLIST, ARTIST and TRACK); the rest, the official browse's. */
const KINDS = new Set(["play_now", "play_next", "queue", "radio"]), PLAYLIST = new Set(["play_now", "shuffle", "play_next", "queue", "radio"]);
const ARTIST = new Set(["shuffle", "radio"]), TRACK = new Set(["play_now", "play_next", "queue"]);
/** Whether a path opens an item of the search's Playlists list (§19.20). @param {Array<[string, number]>} path */
const ofPlaylists = (path) => !!path[0] && path[0][0].trim().toLowerCase() === "playlists";

/**
 * @typedef {{ notSent: string }} NotSent
 * @typedef {import("./play").Played} Played
 * @typedef {import("./streaming-levels").Item} Item
 */

/**
 * @param {{ search: { search: (terms: string, path: Array<[string, number]>, offset: number, count: number) => Promise<any>,
 *             albumAt: (terms: string, path: Array<[string, number]>, only?: boolean) => Promise<{ s: any, versions: any, item: Item, rest: Array<[string, number]> } | NotSent>,
 *             playlistAt: (terms: string, path: Array<[string, number]>, only?: boolean) => Promise<{ s: any, playlist: any, item: Item, rest: Array<[string, number]> } | NotSent>,
 *             trackAt: (terms: string, path: Array<[string, number]>, pos: number, title: string) => { oid: string, title: string, session: any } | NotSent },
 *           artist?: { page: (terms: string, path: Array<[string, number]>) => Promise<any>,
 *             performerAt: (terms: string, path: Array<[string, number]>) => Promise<{ oid: bigint, title: string, session: any } | NotSent>,
 *             albumAt: (terms: string, path: Array<[string, number]>, only?: boolean) => Promise<{ s: any, lite: bigint, item: Item, pos: number, rest: Array<[string, number]> } | NotSent> },
 *           playlist: { rowsFor: (s: any, oid: bigint, only?: boolean) => Promise<Array<{ title: string, subtitle: string, track: string }> | NotSent> },
 *           album: { tracksFor: (s: any, lite: bigint, only?: boolean) => Promise<{ tracks: Array<{ title: string, subtitle: string, oid: bigint }>, album: bigint } | NotSent> },
 *           play: () => ({ streamed: (it: any, zoneId: string, kind: string) => Promise<Played>,
 *             artist: (it: { oid: bigint, title: string, session: any }, zoneId: string, kind: string) => Promise<Played>,
 *             playlistTrack: (track: any, zoneId: string, kind: string) => Promise<Played> } | null),
 *           off: () => string | null, log?: (line: string) => void, answerMs?: number }} deps
 */
function createSearchOpen(deps) {
  const log = deps.log || (() => {});

  /**
   * The album version a path names (the album, then its version's step), as its page shows it; or why not. `only` (a
   * play's): kept, at its very place, never read.
   * @param {string} terms @param {Array<[string, number]>} path @param {boolean} only
   */
  async function versionAt(terms, path, only) {
    const got = await deps.search.albumAt(terms, path, only);
    if ("notSent" in got) return got;
    const vs = await waitFor(only ? 0 : deps.answerMs ?? ANSWER_MS, () => versionsOf(got.s.graph, got.versions));
    if (!vs) return { notSent: vs === null ? "The album's versions hold one Rouen can't show." : "The album's versions didn't all come within the wait." };
    return { got, vs };
  }

  /**
   * A version's page; or why not.
   * @param {any} s @param {any} ref  its AlbumLite @param {Item} item @param {number} pos  its place on the versions' level
   */
  async function pageAt(s, ref, item, pos) {
    if (!isRef(ref)) return BY_VALUE;
    const t = await deps.album.tracksFor(s, BigInt(ref.$ref));
    if ("notSent" in t) return t;
    log(`[streaming] album "${item.title}" of the search: ${t.tracks.length} tracks from your server`);
    return pageOf(t.tracks, item.title, shownOf(item, pos));
  }

  /**
   * The page a play names (an album's version, at its very place), kept whole; or why not.
   * @param {string} terms @param {Array<[string, number]>} path
   */
  async function heldPage(terms, path) {
    const v = await versionAt(terms, path, true);
    if ("notSent" in v) return v;
    const { got, vs } = v;
    if (got.rest.length !== 1) return { notSent: "Not an album's page of the search: the official way plays it." };
    const [title, pos] = got.rest[0];
    if (!vs.items[pos] || vs.items[pos].title !== title) return { notSent: `"${title}" has moved.` };
    if (!isRef(vs.refs[pos])) return BY_VALUE;
    const t = await deps.album.tracksFor(got.s, BigInt(vs.refs[pos].$ref), true);
    return "notSent" in t ? t : Object.assign({ s: got.s, title }, t);
  }

  /**
   * The playlist a path names on the search's Playlists list, as its page shows it (§19.20); or why not. `only` (a
   * play's): kept, at its very place, never read.
   * @param {string} terms @param {Array<[string, number]>} path @param {boolean} only
   * null: the step is the search's top hit (titled "Playlists"), an album's way opens it.
   * @returns {Promise<{ s: any, oid: bigint, rows: Array<{ title: string, subtitle: string, track: string }>, self: any } | NotSent | null>}
   */
  async function playlistOf(terms, path, only) {
    if (!ofPlaylists(path)) return null;
    const got = await deps.search.playlistAt(terms, path, only);
    if ("notSent" in got) return got.notSent === TOP_NOT_PLAYLIST ? null : got;
    if (got.rest.length) return { notSent: "An item of a playlist's page: the official way opens it." };
    if (!isRef(got.playlist)) return { notSent: "Your server's search holds that playlist by value." };
    const oid = BigInt(got.playlist.$ref);
    const rows = await deps.playlist.rowsFor(got.s, oid, only);
    if ("notSent" in rows) return rows;
    return { s: got.s, oid, rows, self: shownOf(got.item, path[1][1]) };   // at the place asked for, as the official page's self is
  }

  /**
   * An artist's page a path names, or an album opened from it, kept whole when `only` (a play's): `page` when the path
   * ends on the artist, else the album's tracks; or why not. null: the path names no artist of the search.
   * @param {string} terms @param {Array<[string, number]>} path @param {boolean} only
   * @returns {Promise<{ page: any } | { s: any, title: string, item: Item, pos: number, tracks: Array<{ title: string, subtitle: string, oid: bigint }>, album: bigint } | NotSent | null>}
   */
  async function artistOf(terms, path, only) {
    if (!deps.artist) return null;
    const a = await deps.artist.albumAt(terms, path, only);
    if ("notSent" in a) {
      if (NOT_ARTIST.test(a.notSent)) return null;
      if (a.notSent !== OWN_PAGE) return a;
      // A play names no album there (its Play Artist goes by the search's artist, play()): nothing more read for it.
      return only ? { page: null } : { page: await deps.artist.page(terms, path) };
    }
    if (a.rest.length) return { notSent: "An item of an album's page: the official way opens it." };
    const t = await deps.album.tracksFor(a.s, a.lite, only);
    return "notSent" in t ? t : Object.assign({ s: a.s, title: a.item.title, item: a.item, pos: a.pos }, t);
  }

  /**
   * An album opened from an artist's page, kept whole (a play's); or why not. null: the path names no artist of the search.
   * @param {string} terms @param {Array<[string, number]>} path @param {string} kind  the play asked for, said when not sent
   * @returns {Promise<{ s: any, title: string, tracks: Array<{ title: string, subtitle: string, oid: bigint }>, album: bigint } | NotSent | null>}
   */
  async function artistHeld(terms, path, kind) {
    const a = await artistOf(terms, path, true);
    if (!a) return null;
    if ("notSent" in a) return { notSent: a.notSent };
    if ("page" in a) return { notSent: `An artist's page's "${kind}" is the official browse's.` };
    return { s: a.s, title: a.title, tracks: a.tracks, album: a.album };
  }

  return {
    /**
     * A level or a page of Roon's search (streaming-search.js's level and lists, or an album opened from them); or why
     * not, and the official browse reads it.
     * @param {string} terms @param {Array<[string, number]>} path @param {number} offset @param {number} count
     */
    async search(terms, path, offset, count) {
      const own = await deps.search.search(terms, path, offset, count);
      if (!("notSent" in own) || !path.length) return own;
      const why = deps.off();
      if (why) return { notSent: why };
      const pl = await playlistOf(terms, path, false);
      if (pl) {
        // The list itself (no playlist): the level's own reason.
        if ("notSent" in pl) return path.length === 1 && /^Not a playlist of the search/.test(pl.notSent) ? own : pl;
        log(`[streaming] playlist "${pl.self.title}" of the search: ${pl.rows.length} tracks from your server`);
        return playlistPage(pl.rows, pl.self);
      }
      const ar = await artistOf(terms, path, false);
      if (ar) {
        if ("notSent" in ar) return ar;
        if ("page" in ar) return ar.page;
        log(`[streaming] album "${ar.title}" of the search: ${ar.tracks.length} tracks from your server`);
        return pageOf(ar.tracks, ar.title, shownOf(ar.item, ar.pos));
      }
      const v = await versionAt(terms, path, false);
      // A list of the level (no album): the level's own reason.
      if ("notSent" in v) return path.length === 1 && /^Not an album of the search/.test(v.notSent) ? own : v;
      const { got, vs } = v;
      if (!got.rest.length) {
        const one = vs.items[0];
        // A level holding only the album it was opened from (the item is its versions' first): entered at once, the
        // step said, as streaming.js enters the official one.
        if (vs.items.length === 1 && !offset) {
          const p = await pageAt(got.s, vs.refs[0], one, 0);
          return "notSent" in p ? p : Object.assign(p, { entered: [[one.title, 0]] });
        }
        return { title: got.item.title, count: vs.items.length, offset, items: vs.items.slice(offset, offset + count).map((x, i) => shownOf(x, offset + i)), page: null };
      }
      if (got.rest.length > 1) return { notSent: "An item of an album's page: the official way opens it." };
      const [title, pos] = got.rest[0];
      const at = placeOf(vs.items, title, pos);
      if (at < 0) return { notSent: `"${title}" isn't among the album's versions.` };
      return pageAt(got.s, vs.refs[at], vs.items[at], pos);
    },

    /**
     * An album's page's own play (its menu's) opened from the search, sent by the server; or why not.
     * @param {string} terms @param {Array<[string, number]>} path @param {string} kind @param {string} zoneId
     * @returns {Promise<Played>}
     */
    async play(terms, path, kind, zoneId) {
      const play = deps.play();
      if (!play) return { notSent: "Rouen can't send plays to your server." };
      const pl = await playlistOf(terms, path, true);
      if (pl) {
        if ("notSent" in pl) return pl;
        if (!PLAYLIST.has(kind)) return { notSent: `A playlist's "${kind}" is the official browse's.` };
        return play.streamed({ what: "playlist", oid: pl.oid, title: pl.self.title, session: pl.s }, zoneId, kind);
      }
      if (deps.artist && ARTIST.has(kind)) {
        // An artist's own page: its Play Artist, on the search's artist. Past it (an album of its page), the album's.
        const who = await deps.artist.performerAt(terms, path);
        if (!("notSent" in who)) return play.artist(who, zoneId, kind);
        if (who.notSent !== NOT_PAGE && !NOT_ARTIST.test(who.notSent)) return who;
      }
      if (!KINDS.has(kind)) return { notSent: `An album's "${kind}" is the official browse's.` };
      const got = (await artistHeld(terms, path, kind)) || await heldPage(terms, path);
      if ("notSent" in got) return got;
      return play.streamed({ what: "album", oid: got.album, title: got.title, session: got.s }, zoneId, kind);
    },

    /**
     * A track's play opened from the search (the top hit, the Tracks list, or an album's page), sent by the server; or why not.
     * @param {string} terms @param {Array<[string, number]>} path @param {number} pos @param {string} title
     * @param {string} kind @param {string} zoneId
     * @returns {Promise<Played>}
     */
    async playTrack(terms, path, pos, title, kind, zoneId) {
      const play = deps.play();
      if (!play) return { notSent: "Rouen can't send plays to your server." };
      if (!TRACK.has(kind)) return { notSent: `A track's "${kind}" is the official browse's.` };
      /** @type {{ oid: string, title: string, session: any } | NotSent} */
      let track;
      if (path.length <= 1 && (!path.length || path[0][0] === "Tracks")) track = deps.search.trackAt(terms, path, pos, title);
      else {
        // A playlist's items, or a page's tracks, after its menu (pos 0).
        const pl = await playlistOf(terms, path, true);
        if (pl) {
          if ("notSent" in pl) return pl;
          const it = pl.rows[pos - 1];
          track = it && it.title === title ? { oid: it.track, title, session: pl.s } : { notSent: "That track has moved." };
        } else {
          const got = (await artistHeld(terms, path, kind)) || await heldPage(terms, path);
          if ("notSent" in got) return got;
          const it = got.tracks[pos - 1];
          track = it && it.title === title ? { oid: String(it.oid), title, session: got.s } : { notSent: "That track has moved." };
        }
      }
      if ("notSent" in track) return track;
      return play.playlistTrack(track, zoneId, kind);
    },
  };
}

module.exports = { createSearchOpen };
