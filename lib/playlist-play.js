// @ts-check
"use strict";
/*
 * playlist-play.js — a whole Roon playlist played, by the server's own PlayPlaylist first (dev/design/native-remote.md
 * §19.10, 2.0.10-t11), else the official way (lib/provider/public/playlist-open.js invokePlaylistAction, through the
 * official API's browse).
 *
 * The server's own way is taken for Play Now, Shuffle, Add Next and Queue (and Start Radio, by PlaySwim: §19.23,
 * 2.0.10-t24), on a zone, with the playlist's name: the
 * playlist is the one of that name the server lists (lib/roon-direct/play.js). Anything it can't send, or the server
 * refuses, is played the official way, and the log says why. A play sent that went unanswered is an error, never played
 * again the official way: an Add Next or a Queue sent twice would land twice.
 */

/**
 * @typedef {{ ok: true, invoked: string } | { notSent: string } | { error: string }} Played
 * @typedef {object} PlaylistPlayDeps
 * @property {(offset: number, title: string, zoneId: string, kind: string) => Promise<any>} official
 *   the official way: playlist-open.js's invokePlaylistAction
 * @property {() => (null | { playlist(offset: number | null, name: string, zoneId: string, kind: string): Promise<Played> })} play
 *   the server's own way (lib/roon-direct/play.js), or null
 * @property {(line: string) => void} [log]
 */

const KINDS = new Set(["play_now", "play_next", "queue", "shuffle", "radio"]);

/** @param {PlaylistPlayDeps} d */
function createPlaylistPlay(d) {
  const log = d.log || (() => {});

  /**
   * A whole playlist played: what invokePlaylistAction answers.
   * @param {number} offset  the official list's hint @param {string} title @param {string} zoneId @param {string} kind
   * @returns {Promise<any>}
   */
  async function invoke(offset, title, zoneId, kind) {
    const play = d.play();
    const name = typeof title === "string" ? title : "";
    if (!play || !name || !zoneId || !KINDS.has(kind)) return d.official(offset, title, zoneId, kind);
    /** @type {Played} */
    let r;
    try {
      r = await play.playlist(Number.isInteger(offset) ? offset : null, name, zoneId, kind);
    } catch (e) {
      // play.js answers every outcome of a call it sent; a throw is from before it sent (the session, the zone, the graph).
      r = { notSent: "it failed before sending (" + String(e && /** @type {any} */ (e).message) + ")" };
    }
    if ("ok" in r) return { invoked: r.invoked, playlist: name, native: true };
    if ("error" in r) throw new Error(r.error);
    log(`[playlist] the official way for "${name}": ${r.notSent}`);
    return d.official(offset, title, zoneId, kind);
  }

  return { invoke };
}

module.exports = { createPlaylistPlay, KINDS };
