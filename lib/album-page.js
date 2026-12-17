// @ts-check
"use strict";
/*
 * album-page.js — a library album's page, and one of its tracks played, from the server's own album first
 * (dev/design/native-remote.md §19.5, 2.0.10-t5; lib/roon-direct/album-page.js reads it, lib/roon-direct/play.js plays
 * a track), else the official way (index.js's openAlbumByOffset and invokeTrackAction, through the official API's browse).
 *
 * The album is chosen as a play chooses it (lib/album-play.js recordAt): the record at a place in the whole library,
 * the one the caller named, carrying the server's own album. Anything the server's way can't read or send, or the server
 * refuses, goes the official way, and the log says why; a page the official way can't give either is "not yet" in the
 * server's words (#134). A track play sent that went unanswered is an error, never sent again the official way: an Add
 * Next or a Queue sent twice would land twice.
 */

/** The official browse's actions for an album (Universe.cs PlayAlbum(AlbumLite)), as the official open classifies them. */
const { isHidden } = require("./roon-direct/hidden");
const { liveWhy } = require("./album-play");

const ACTIONS = Object.freeze([
  { kind: "play_now", title: "Play Now" }, { kind: "play_next", title: "Add Next" },
  { kind: "queue", title: "Queue" }, { kind: "radio", title: "Start Radio" },
]);

/**
 * @typedef {object} AlbumPageDeps
 * @property {(offset: number, zoneId: string | null, kind: string | null, filter: any, expect: any) => Promise<any>} official
 *   index.js's openAlbumByOffset
 * @property {(offset: number, track: number, title: string, zoneId: string, kind: string, filter: any, expect: any) => Promise<any>} officialTrack
 *   index.js's invokeTrackAction (lib/provider/public/album-open.js)
 * @property {() => (null | { read(album: any): Promise<{ page: { tracks: any[], discs: string[] | null, box?: any } } | { why: string }> })} page
 *   lib/roon-direct/album-page.js, or null
 * @property {() => (null | { track(album: any, track: any, zoneId: string, kind: string): Promise<any> })} play
 *   lib/roon-direct/play.js, or null
 * @property {(offset: number, filter: any, expect: any) => ({ rec: any } | { why: string })} recordAt  lib/album-play.js
 * @property {(offset: number) => boolean} [isLive]  lib/album-play.js: a live offset (native-remote.md §19.30), never the official way's
 * @property {(s: string) => string} normalize  index.js's, as the official way folds a track's title
 * @property {(title: string, subtitle: string, tracks: Array<{ title: string }>) => void} remember
 *   index.js's rememberAlbumTracks: an album's track list filed under it, as every open of it does
 * @property {(line: string) => void} [log]
 */

/** @param {AlbumPageDeps} d */
function createNativeAlbumPage(d) {
  const log = d.log || (() => {});

  /**
   * The record and its page from the server, or why not.
   * @param {number} offset @param {any} filter @param {any} expect @param {boolean} playing
   * @returns {Promise<{ rec: any, page: { tracks: any[], discs: string[] | null, box?: any } } | { why: string, rec?: any, wait?: boolean }>}
   */
  async function pageAt(offset, filter, expect, playing) {
    const reader = d.page();
    if (!reader || (playing && !d.play())) return { why: "" };
    const at = d.recordAt(offset, filter, expect);
    if (!("rec" in at)) return at;
    /** @type {{ page: any } | { why: string, wait?: boolean }} */
    let r;
    try { r = await reader.read(at.rec.roon); }
    catch (e) { r = { why: "it failed (" + String(e && /** @type {any} */ (e).message) + ")" }; }
    return "page" in r ? { rec: at.rec, page: r.page } : { why: r.why, rec: at.rec, wait: !!r.wait };
  }

  /** The official way taken, and why (nothing when native mode has no page to give). @param {any} rec @param {string} why @param {number} offset */
  const said = (rec, why, offset) => { if (why) log(`[album page] the official way for ${rec ? `"${rec.title}"` : "the album at " + offset}: ${why}`); };
  /** A page's tracks as /api/album gives them. @param {{ tracks: any[] }} page */
  const tracksOf = (page) => page.tracks.map((t) => (t.disc ? { title: t.title, subtitle: t.subtitle, disc: t.disc } : { title: t.title, subtitle: t.subtitle }));

  return {
    /**
     * A library album's page: what index.js's openAlbumByOffset answers to /api/album.
     * @param {number} offset @param {any} filter @param {any} expect
     * @returns {Promise<any>}
     */
    async openAlbum(offset, filter, expect) {
      const got = await pageAt(offset, filter, expect, false);
      if (!("page" in got)) {
        const at = got.rec ? got.rec.offset : offset;
        if (d.isLive && d.isLive(at)) throw new Error(got.why || "Native mode is off.");
        said(got.rec, got.why, offset);
        if (!got.wait) return d.official(at, null, null, filter, expect);
        // Native mode not yet (what passes: lib/roon-direct/album-page.js wait), and the official way failing too (no
        // extension: "Not paired with a Roon Core yet"): not yet, in native mode's words, which the page asks again on
        // (#134, 2.1.2). A lasting why, and the official way's own move, are the official way's, as before.
        try { return await d.official(at, null, null, filter, expect); }
        catch (e) {
          if (/** @type {any} */ (e).stale) throw e;
          log(`[album page] the official way failed too: ${String(e && /** @type {any} */ (e).message)}`);
          throw Object.assign(new Error(got.why), { pending: true });
        }
      }
      const { rec, page } = got;
      const tracks = tracksOf(page);
      const album = { title: rec.title || "", subtitle: rec.subtitle || "", image_key: rec.image_key || null };
      // Deferred, as the official open's: a cache fill never sits in front of the page. A hidden copy's tracks are not
      // filed: the list is kept by title and artist, which the visible album shares (native-remote.md §19.6).
      if (!isHidden(rec.roon)) setImmediate(() => {
        try { d.remember(album.title, album.subtitle, tracks); }
        catch (e) {
          // Best-effort cache fill on a detached tick: no caller is left to tell, and a miss costs a slower import only.
          log("[album page] remembering the tracks failed: " + String(e && /** @type {any} */ (e).message));
        }
      });
      return { album, tracks, discs: page.discs, box: page.box || null, actions: ACTIONS.slice(), invoked: null, offset: rec.offset, native: true,
        library_moved: false, partial: false, declared_tracks: null };
    },

    /**
     * A library album's tracks from the server alone, for what reads them without showing the page (lib/album-tracks.js,
     * the shared import's deep pass; native-remote.md §19.25), or null when the official way must read them. Nothing is
     * filed: the caller files what it reads, and a hidden copy (`hidden`) never under the visible album's name (§19.6).
     * @param {number} offset @param {any} filter @param {any} expect
     * @returns {Promise<{ offset: number, album: { title: string, subtitle: string }, hidden: boolean, tracks: Array<{ title: string, subtitle: string, disc?: number }> } | null>}
     */
    async nativeAlbum(offset, filter, expect) {
      const got = await pageAt(offset, filter, expect, false);
      if (!("page" in got)) { said(got.rec, got.why, offset); return null; }
      const { rec, page } = got;
      return { offset, album: { title: rec.title || "", subtitle: rec.subtitle || "" }, hidden: isHidden(rec.roon), tracks: tracksOf(page) };
    },

    /**
     * One track of a library album played: what index.js's invokeTrackAction answers.
     * @param {number} offset @param {number} index @param {string} title @param {string} zoneId @param {string} kind
     * @param {any} filter @param {any} expect
     * @returns {Promise<{ invoked: string, track: string }>}
     */
    async invokeTrackAction(offset, index, title, zoneId, kind, filter, expect) {
      /** The official way, at the album's own offset; never for a live one (§19.30, liveWhy). @param {any} rec @param {string} why */
      const official = (rec, why) => {
        const at = rec ? rec.offset : offset;
        if (d.isLive && d.isLive(at)) return Promise.reject(new Error(why ? liveWhy(why) : "Native mode is off."));
        said(rec, why, offset);
        return d.officialTrack(at, index, title, zoneId, kind, filter, expect);
      };
      if (kind !== "play_now" && kind !== "play_next" && kind !== "queue") return official(null, "");
      const got = await pageAt(offset, filter, expect, true);
      if (!("page" in got)) return official(got.rec, got.why);
      const { rec, page } = got;
      const wanted = d.normalize(title || "");
      let t = page.tracks[index];
      if (!t || (wanted && d.normalize(t.title) !== wanted)) {
        const same = wanted ? page.tracks.filter((x) => d.normalize(x.title) === wanted) : [];
        t = same.length === 1 ? same[0] : null;
      }
      const play = d.play();
      if (!t || !play) return official(rec, t ? "native mode went off" : "its page has no one track of that title");
      /** @type {any} */
      let r;
      // play.js answers every outcome of a call it sent; a throw is from before it sent (the session, the zone, the graph).
      try { r = await play.track(rec.roon, t, zoneId, kind); }
      catch (e) { r = { notSent: "it failed before sending (" + String(e && /** @type {any} */ (e).message) + ")" }; }
      if ("ok" in r) return { invoked: r.invoked, track: t.title };
      if ("error" in r) throw new Error(r.error);
      return official(rec, r.notSent);
    },
  };
}

module.exports = { createNativeAlbumPage, ACTIONS };
