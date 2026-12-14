// @ts-check
"use strict";
/*
 * playlist-pages.js — the playlist list, a playlist's page and its tracks played, from your server itself first
 * (dev/design/native-remote.md §19.11, 2.0.10-t12; lib/roon-direct/playlist-page.js and play.js), each answering what
 * the official browse answers (lib/routes/roon-playlist.js), or null for the official way to answer instead.
 *
 * A track is played from the page last read from the server under the same (offset, title) on the connection up now:
 * the row at its index when its title (folded as the official way folds it) is the one sent, else the first row of that
 * title (the page is read whole). A play sent and not answered is an error, never played again the official way.
 */

/**
 * @typedef {import("./roon-direct/playlist-page").Page} Page
 * @typedef {{ ok: true, invoked: string } | { notSent: string } | { error: string }} Played
 * @typedef {object} PlaylistPagesDeps
 * @property {() => (null | { list(): Promise<any>, page(offset: number, title: string): Promise<Page | { notSent: string }>,
 *   kept(offset: number, title: string): Page | null })} native  lib/roon-direct/playlist-page.js, or null
 * @property {() => (null | { playlistTrack(track: { oid: string, title: string, session: any }, zoneId: string, kind: string): Promise<Played> })} play
 *   lib/roon-direct/play.js, or null
 * @property {(title: string) => string} fold  how the official way compares a row's title with the one sent
 * @property {(title: string) => string} [shown]  a row's title as the official page shows it (its track number stripped)
 * @property {(line: string) => void} [log]
 */

const TRACK_KINDS = new Set(["play_now", "play_next", "queue"]);

/** @param {PlaylistPagesDeps} d */
function createPlaylistPages(d) {
  const log = d.log || (() => {});
  const shown = d.shown || ((/** @type {string} */ t) => t);
  /** Why the official way answers, logged unless native mode is simply off (every request would say so). @param {string} what @param {string} why */
  const fellBack = (what, why) => { if (!/^Native mode is off/.test(why)) log(`${what}: ${why}`); return null; };
  /**
   * The server's answer, or why not: a read that throws (the connection closed mid-read) is the official way too.
   * @template T @param {() => Promise<T>} fn @returns {Promise<T | { notSent: string }>}
   */
  const tried = async (fn) => {
    try { return await fn(); } catch (e) { return { notSent: "it failed (" + String(e && /** @type {any} */ (e).message) + ")" }; }
  };

  return {
    /** The playlist list from the server, or null. @returns {Promise<any>} */
    async list() {
      const n = d.native();
      if (!n) return null;
      const r = await tried(() => n.list());
      if ("notSent" in r) return fellBack("[playlists] the official list", r.notSent);
      return Object.assign({}, r, { native: true });
    },

    /**
     * A playlist's page from the server, in the official answer's shape, or null.
     * @param {number} offset @param {string} title
     * @returns {Promise<any>}
     */
    async page(offset, title) {
      const n = d.native();
      if (!n || !title) return null;
      const r = await tried(() => n.page(offset, title));
      if ("notSent" in r) return fellBack(`[playlist] the official page for "${title}"`, r.notSent);
      return {
        title: r.name, subtitle: r.subtitle, image_key: null,
        tracks: r.rows.map((x, i) => ({ index: i, title: shown(x.title), subtitle: x.subtitle, image_key: x.image, track_no: null })),
        // The official count has the page's Play row among the rows (roon-playlist.js): so does this one.
        total: r.rows.length + 1, truncated: false, can_play: true, native: true,
      };
    },

    /**
     * One track of the page played from the server, or null for the official way.
     * @param {number} offset @param {string} title @param {number} index @param {string} trackTitle
     * @param {string} zoneId @param {string} kind
     * @returns {Promise<any>}
     */
    async playTrack(offset, title, index, trackTitle, zoneId, kind) {
      const n = d.native(), play = d.play();
      if (!n || !play || !zoneId || !TRACK_KINDS.has(kind)) return null;
      const page = n.kept(offset, title);
      if (!page) return null;   // the page was opened the official way, or on an earlier connection: its rows are the official list's
      const wanted = d.fold(trackTitle || "");
      let row = page.rows[index];
      if (!row || (wanted && d.fold(row.title) !== wanted)) row = wanted ? page.rows.find((x) => d.fold(x.title) === wanted) : undefined;
      if (!row) { log(`[playlist] the official way for a track of "${title}": no row ${index} titled so on its page`); return null; }
      /** @type {Played} */
      let r;
      try {
        r = await play.playlistTrack({ oid: row.track, title: row.title, session: page.session }, zoneId, kind);
      } catch (e) {
        // play.js answers every outcome of a call it sent; a throw is from before it sent.
        r = { notSent: "it failed before sending (" + String(e && /** @type {any} */ (e).message) + ")" };
      }
      if ("ok" in r) return { invoked: r.invoked, track: row.title, native: true };
      if ("error" in r) throw new Error(r.error);
      log(`[playlist] the official way for "${row.title}" of "${title}": ${r.notSent}`);
      return null;
    },
  };
}

module.exports = { createPlaylistPages, TRACK_KINDS };
