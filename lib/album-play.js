// @ts-check
"use strict";
/*
 * album-play.js — a library album played, by the server's own PlayAlbum first (dev/design/native-remote.md §19.4,
 * 2.0.10-t4), else the official way (index.js's openAlbumByOffset, through the official API's browse).
 *
 * The server's own way is taken when the play is one of Play Now, Add Next, Queue or Shuffle (PlayAlbum), or Start Radio
 * (PlaySwim, §19.23, 2.0.10-t24), on a zone; the offset is
 * one of the whole library (no filter, or a decade's, whose offsets are the whole library's); and the record at that
 * offset is the album the caller named (when it named one) and carries the server's own album. Anything the server's
 * way can't send, or the server refuses, is played the official way, and the log says why. A play sent that went
 * unanswered is an error, never played again the official way: an Add Next or a Queue sent twice would land twice.
 *
 * Nothing is awaited before the server's turn is asked for, so albums asked for one after another are sent in that
 * order; while the server's own albums are in force (`oneByOne`) /api/play-multi asks for them one at a time, so an album
 * that goes the official way (several browse round-trips) doesn't land behind the ones asked for after it.
 */

/**
 * @typedef {{ ok: true, invoked: string } | { notSent: string } | { error: string }} Played
 * @typedef {object} AlbumPlayDeps
 * @property {(offset: number, zoneId: string | null, kind: string | null, filter: any, expect: any) => Promise<any>} official
 *   the official way: index.js's openAlbumByOffset
 * @property {() => (null | { album(album: any, zoneId: string, kind: string): Promise<Played> })} play
 *   the server's own way (lib/roon-direct/play.js), or null
 * @property {() => any[]} albums  the library the screens read (index.js's albumIndex.albums)
 * @property {(item: any, expect: any) => boolean} matches  index.js's albumIdentityMatches
 * @property {() => (null | { albumAt(offset: number, expect: any, list: any[] | null): ({ rec: any } | { why: string } | null) })} [live]
 *   the live wall (lib/roon-direct/live-albums.js, native-remote.md §19.30), whose tiles carry live offsets
 * @property {(line: string) => void} [log]
 */

const KINDS = new Set(["play_now", "play_next", "queue", "shuffle", "radio"]);
/** What a live album's play not sent the server's way adds to why: it has no official way yet. */
const LIVE_NOT_OFFICIAL = "This album plays the official way only once your library has been read.";
/**
 * Why a live album's play wasn't sent, and that it has no official way until the library is read (§19.30): why may name
 * the official way (Add Next or Queue off since a read-back, roon-native.md §3; the review). @param {string} why
 */
const liveWhy = (why) => why.replace(/\.?$/, ".") + " " + LIVE_NOT_OFFICIAL;
const { isLive } = require("./roon-direct/live-albums");

/** @param {AlbumPlayDeps} d */
function createAlbumPlay(d) {
  const log = d.log || (() => {});

  /**
   * The record the server's own way plays, or why there is none.
   * @param {number} offset @param {string | null} zoneId @param {string | null} kind @param {any} filter @param {any} expect
   * @returns {{ rec: any } | { why: string }}
   */
  function recordFor(offset, zoneId, kind, filter, expect) {
    if (!kind || !KINDS.has(kind)) return { why: "not a play" };
    if (!zoneId) return { why: "no zone" };
    return recordAt(offset, filter, expect);
  }

  /**
   * The record at a place in the whole library carrying the server's own album (native-remote.md §19.4, §19.5), or why
   * there is none.
   * @param {number} offset @param {any} filter @param {any} expect
   * @returns {{ rec: any } | { why: string }}
   */
  function recordAt(offset, filter, expect) {
    // A live offset (§19.30): that album, on the list once it is read (its record, at its own offset), else as kept.
    // Only a live offset asks: any other play by offset never walks the list twice.
    const live = isLive(offset) && d.live ? d.live() : null;
    const all = live ? d.albums() : null;
    const byLive = live ? live.albumAt(offset, expect, all && all.some((a) => !!a.roon) ? all : null) : null;
    if (byLive) return byLive;
    if (filter && filter.type !== "decade") return { why: "an offset into a " + filter.type + "'s list" };
    const rec = d.albums().find((a) => a.offset === offset);
    if (!rec) return { why: "no album at that offset" };
    if (expect && !d.matches(rec, expect)) return { why: "the album at that offset isn't the one asked for" };
    if (!rec.roon) return { why: "the library isn't the server's own" };
    return { rec };
  }

  /**
   * An album of the library opened and played: what index.js's openAlbumByOffset answers.
   * @param {number} offset @param {string | null} zoneId @param {string | null} kind @param {any} filter @param {any} expect
   * @returns {Promise<any>}
   */
  function playAlbumByOffset(offset, zoneId, kind, filter, expect) {
    const play = d.play();
    const at = play ? recordFor(offset, zoneId, kind, filter, expect) : { why: "" };
    // The official list has no place for a live offset (§19.30): never the official way for one.
    if (!("rec" in at) && isLive(offset)) return Promise.reject(new Error(at.why || "Native mode is off."));
    if (!play || !("rec" in at)) return d.official(offset, zoneId, kind, filter, expect);
    const rec = at.rec;
    const sent = play.album(rec.roon, /** @type {string} */ (zoneId), /** @type {string} */ (kind));
    /** Not sent: the official way, and the log says why; a live album has none yet (liveWhy). @param {string} why */
    const instead = (why) => {
      if (isLive(rec.offset)) return Promise.reject(new Error(liveWhy(why)));
      log(`[play] the official way for "${rec.title}": ${why}`);
      return d.official(rec.offset, zoneId, kind, filter, expect);
    };
    return sent.then((r) => {
      if ("ok" in r) {
        return { album: { title: rec.title || "", subtitle: rec.subtitle || "", image_key: rec.image_key || null },
          tracks: [], actions: [], invoked: r.invoked, offset: rec.offset, native: true };
      }
      if ("error" in r) throw new Error(r.error);
      return instead(r.notSent);
    // play.js answers every outcome of a call it sent; a throw is from before it sent (the session, the zone, the graph).
    }, (e) => instead("it failed before sending (" + String(e && e.message) + ")"));
  }

  return {
    playAlbumByOffset, recordFor, recordAt, isLive,
    /** Whether the library shown is the server's own, whose albums the server's play takes. */
    oneByOne: () => !!d.play() && d.albums().some((a) => !!a.roon),
  };
}

module.exports = { createAlbumPlay, liveWhy, LIVE_NOT_OFFICIAL };
