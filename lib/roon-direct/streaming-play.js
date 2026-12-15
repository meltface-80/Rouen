// @ts-check
"use strict";
/*
 * streaming-play.js — TIDAL's and Qobuz's plays sent by your server itself (dev/design/native-remote.md §19.17,
 * 2.0.10-t18), by the very objects the pages and lists Rouen read from it hold, as its own browse's menus send them
 * (Universe.cs PlayAlbum, PlayPlaylist, PlayTrack, PlayPlaylistItem):
 *
 *   an album's page     Play Now, Add Next, Queue: Transport::PlayAlbum on GetAlbum's Album (§19.13); Start Radio:
 *                       Transport::PlaySwim on it (SwimAlbum, §19.23, 2.0.10-t24)
 *   a playlist's page   Play Now, Shuffle, Add Next, Queue: Transport::PlayPlaylist on the list's Playlist (§19.15);
 *                       Start Radio: PlaySwim on it (SwimPlaylist)
 *   an artist's page    Play Artist's Shuffle and Start Radio: PlaySwim on the list's artist (SwimArtist, §19.23)
 *   a track             Play Now, Add Next, Queue: Transport::PlayTrack on its Track, from an album's page, a playlist's
 *                       page (as §19.11's), or a list of tracks (§19.12, §19.16)
 *
 * The page or the list is the one shown, as it is kept (whatever its age; nothing is read on a play, so nothing is
 * waited for and plays reach the server's turn in the order asked); the album or playlist is the one at the place
 * asked for, a track the one at the place asked for whose title is the one shown there. Everything else (a track's
 * Start Radio, Play From Here, a search, a page not kept whole, native mode off) is not sent and the official
 * browse plays it; a play sent and not answered is an error, never played again the official way (play.js).
 */
const { isRef } = require("./objects");

/**
 * @typedef {{ notSent: string }} NotSent
 * @typedef {import("./play").Played} Played
 */

/**
 * @param {{ levels: { kindOf: (service: "tidal" | "qobuz", path: Array<[string, number]>) => string | null,
 *             listAt: (service: "tidal" | "qobuz", path: Array<[string, number]>, only?: boolean) => Promise<{ items: any[], refs: any[], s: any } | NotSent> },
 *           album: { held: (service: "tidal" | "qobuz", path: Array<[string, number]>, only?: boolean) => Promise<any> },
 *           playlist: { isPlaylist: (service: "tidal" | "qobuz", path: Array<[string, number]>) => boolean,
 *             held: (service: "tidal" | "qobuz", path: Array<[string, number]>, only?: boolean) => Promise<any> },
 *           artist?: { isArtist: (service: "tidal" | "qobuz", path: Array<[string, number]>) => boolean,
 *             performerAt: (service: "tidal" | "qobuz", path: Array<[string, number]>) => Promise<{ oid: bigint, title: string, session: any } | NotSent> },
 *           play: () => ({ streamed: (it: any, zoneId: string, kind: string) => Promise<Played>,
 *             artist: (it: { oid: bigint, title: string, session: any }, zoneId: string, kind: string) => Promise<Played>,
 *             playlistTrack: (track: any, zoneId: string, kind: string) => Promise<Played> } | null) }} deps
 */
function createStreamingPlay(deps) {
  /** What a page's menu sends here, by kind (each page's own; the rest, the official browse's). */
  const ALBUM = new Set(["play_now", "play_next", "queue", "radio"]), PLAYLIST = new Set(["play_now", "shuffle", "play_next", "queue", "radio"]);
  const ARTIST = new Set(["shuffle", "radio"]);
  /** A track's menu (PlayTrack's, PlayPlaylistItem's) as sent here: its Start Radio (SwimTrack) the official browse's. */
  const TRACK = new Set(["play_now", "play_next", "queue"]);
  /** @param {string} service @returns {service is "tidal" | "qobuz"} */
  const ours = (service) => service === "tidal" || service === "qobuz";

  /**
   * What a path ends on: a list (its own path), a playlist's page or an album's page; null for anything else.
   * @param {"tidal" | "qobuz"} service @param {Array<[string, number]>} path
   */
  function pageAt(service, path) {
    if (deps.levels.kindOf(service, path)) return "list";
    if (deps.playlist.isPlaylist(service, path)) return "playlist";
    if (deps.artist && deps.artist.isArtist(service, path)) return "artist";
    return path.length ? "album" : null;
  }

  return {
    /**
     * A page's own play (its menu's), sent by the server; or why not, and the official browse plays it.
     * @param {string} service @param {Array<[string, number]>} path @param {string} kind @param {string} zoneId
     * @returns {Promise<Played>}
     */
    async play(service, path, kind, zoneId) {
      const play = deps.play();
      if (!play) return { notSent: "Rouen can't send plays to your server." };
      if (!ours(service)) return { notSent: "Only TIDAL's and Qobuz's own pages." };
      const at = pageAt(service, path);
      if (at === "playlist") {
        if (!PLAYLIST.has(kind)) return { notSent: `A playlist's "${kind}" is the official browse's.` };
        const pl = await deps.playlist.held(service, path, true);
        if ("notSent" in pl) return pl;
        return play.streamed({ what: "playlist", oid: pl.oid, title: pl.self.title, session: pl.s }, zoneId, kind);
      }
      if (at === "artist" && deps.artist) {
        if (!ARTIST.has(kind)) return { notSent: `An artist's "${kind}" is the official browse's.` };
        const ar = await deps.artist.performerAt(service, path);
        if ("notSent" in ar) return ar;
        return play.artist(ar, zoneId, kind);
      }
      if (at !== "album") return { notSent: "Not an album's or a playlist's page: the official way plays it." };
      if (!ALBUM.has(kind)) return { notSent: `An album's "${kind}" is the official browse's.` };
      const al = await deps.album.held(service, path, true);
      if ("notSent" in al) return al;
      return play.streamed({ what: "album", oid: al.album, title: al.self.title, session: al.s }, zoneId, kind);
    },

    /**
     * A track's play, sent by the server: the track at `pos` on the page or the list the path ends on, `title` the one
     * shown there; or why not, and the official browse plays it.
     * @param {string} service @param {Array<[string, number]>} path @param {number} pos @param {string} title
     * @param {string} kind @param {string} zoneId
     * @returns {Promise<Played>}
     */
    async playTrack(service, path, pos, title, kind, zoneId) {
      const play = deps.play();
      if (!play) return { notSent: "Rouen can't send plays to your server." };
      if (!ours(service)) return { notSent: "Only TIDAL's and Qobuz's own tracks." };
      if (!TRACK.has(kind)) return { notSent: `A track's "${kind}" is the official browse's.` };
      const at = pageAt(service, path);
      /** @type {{ oid: string, title: string, session: any } | NotSent} */
      let track;
      if (at === "list") {
        // A list of tracks, each its own place (no menu before them).
        if (deps.levels.kindOf(service, path) !== "track") return { notSent: "Not a list of tracks." };
        const list = await deps.levels.listAt(service, path, true);
        if ("notSent" in list) return list;
        const it = list.items[pos], ref = list.refs[pos];
        track = it && it.title === title && isRef(ref) ? { oid: String(ref.$ref), title, session: list.s } : { notSent: "That track has moved." };
      } else if (at === "playlist" || at === "album") {
        // A page's tracks after its menu (pos 0).
        const got = at === "playlist" ? await deps.playlist.held(service, path, true) : await deps.album.held(service, path, true);
        if ("notSent" in got) return got;
        const rows = at === "playlist" ? got.rows.map((/** @type {any} */ r) => ({ oid: r.track, title: r.title }))
          : got.tracks.map((/** @type {any} */ t) => ({ oid: String(t.oid), title: t.title }));
        const it = rows[pos - 1];
        track = it && it.title === title ? { oid: it.oid, title, session: got.s } : { notSent: "That track has moved." };
      } else {
        return { notSent: "Not a page or a list of tracks: the official way plays it." };
      }
      if ("notSent" in track) return track;
      return play.playlistTrack(track, zoneId, kind);
    },
  };
}

module.exports = { createStreamingPlay };
