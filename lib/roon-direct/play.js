// @ts-check
"use strict";
/*
 * play.js — a library album played by the server's own Transport::PlayAlbum (dev/design/native-remote.md §19.4,
 * 2.0.10-t4): Play Now, Add Next, Queue and Shuffle, the album the server's own (a duplicate as itself), on the
 * server's Zone that is the official zone or output asked for, as the household's profile.
 *
 * Sent only when the library in force was read on the connection up now and the album is one of that read's: its
 * object id names it on that connection alone. Each play in a turn of its own, in the order asked. What can't be sent,
 * or is refused, says why, and the caller plays it the official way (the way back until §19.3 step 7); no answer is an
 * error the caller does not retry, since an Add Next or a Queue sent twice would land twice.
 *
 * And a whole Roon playlist by Transport::PlayPlaylist (§19.10, 2.0.10-t11): the playlist at the place asked for with
 * that name, else the one of that name (playlist-find.js, 2.0.10-t12); and a track of a playlist's page by PlayTrack
 * (§19.11). A playlist is no album of the library: it waits for no library read, native mode on is enough. And a TIDAL
 * or Qobuz album, playlist or track the server sent, by the object itself (§19.17, 2.0.10-t18: streamed, playlistTrack).
 */
const { SIG, playAlbumArgs, playTrackArgs, playPlaylistArgs } = require("./methods");
const { zoneFor } = require("./smart");
const { profileFor } = require("./session");
const { playlistAt } = require("./playlist-find");

/** PlayPriority, as Roon.Broker.Api.dll has it (Now 0, Interrupt 1, PlayBefore 2, Next 3, Queue 4), for each kind. */
const PRIORITY = Object.freeze({ play_now: 0, shuffle: 0, play_next: 3, queue: 4 });
/** What each is called in Roon's own menu: what the official API's action said it invoked. */
const NAMES = Object.freeze({ play_now: "Play Now", shuffle: "Shuffle", play_next: "Add Next", queue: "Queue" });

/** Whether a kind is one this plays. @param {any} kind @returns {kind is keyof typeof PRIORITY} */
const playable = (kind) => typeof kind === "string" && Object.prototype.hasOwnProperty.call(PRIORITY, kind);

/** How long a play waits for its turn (a library read holds one for as long as it takes) before the official way. */
const TURN_WAIT_MS = 4000;

/**
 * @typedef {{ ok: true, invoked: string } | { notSent: string } | { error: string }} Played
 *   notSent: nothing was sent, or the server refused it: the official way may play it. error: sent and not answered.
 * @typedef {{ args: (zoneOid: bigint, pid: Buffer) => Buffer, sig: string, what: string } | { notSent: string }} Sendable
 */

/**
 * @typedef {import("./playlist-find").PlaylistsRead} PlaylistsRead
 */

/**
 * @param {{ link: { session(): any } | null, inTurn: <T>(fn: () => Promise<T>) => Promise<T>, log?: (line: string) => void,
 *           off: () => string | null, playlistOff?: () => string | null, inForce: () => (any[] | null), profile: () => string | null,
 *           playlists?: PlaylistsRead, zone: (id: string) => any, waitMs?: number }} deps
 *   off: why the library in force can't be used on this connection (stage1.js readsOff), or null; playlistOff: why
 *   nothing may be sent (native mode off, or checking the server after an update), a playlist's play asking no library
 *   read; inForce: its albums; playlists: playlists.js's read
 */
function createPlay(deps) {
  const log = deps.log || (() => {});

  /**
   * One play sent in a turn of its own: given up on after waitMs, checked inside the turn, sent, its outcome told.
   * @param {string} kind  a playable kind
   * @param {string} zoneId
   * @param {(s: any) => (Sendable | Promise<Sendable>)} what
   *   inside the turn, once the connection is known: what is played, or why it can't be
   * @param {() => string | null} [off]  why it can't be sent at all: the library read's (deps.off) unless given
   * @returns {Promise<Played>}
   */
  function send(kind, zoneId, what, off = deps.off) {
    if (!playable(kind)) return Promise.resolve({ notSent: `"${kind}" isn't a way to play.` });
    const notNow = off();
    if (notNow) return Promise.resolve({ notSent: notNow });
    // Not sent once given up on: a turn that starts after that sends nothing.
    let gaveUp = false;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null;
    /** @type {Promise<Played>} */
    const late = new Promise((resolve) => {
      timer = setTimeout(() => { gaveUp = true; resolve({ notSent: "Your server was busy (a library read) for longer than a play waits." }); },
        deps.waitMs ?? TURN_WAIT_MS);
    });
    // No await before the turn: plays asked one after another are sent in that order.
    /** @type {Promise<Played>} */
    const turn = deps.inTurn(async () => {
      if (timer) clearTimeout(timer);
      if (gaveUp) return { notSent: "given up on" };
      const why = off();
      if (why) return { notSent: why };
      const s = deps.link ? deps.link.session() : null;
      if (!s) return { notSent: "Rouen isn't connected to your server." };
      if (s.g.uncertain()) return { notSent: "The connection to your server is being checked." };
      // The zone first: what is played may wait on a read (a playlist's), which a play with no zone needn't.
      const official = deps.zone(zoneId);
      if (!official) return { notSent: "Choose a zone to play on first." };
      const transport = s.graph.ofType("Transport")[0];
      if (!transport) return { notSent: "Your server's graph came without its Transport, which a play is sent to." };
      const z = zoneFor(s.graph, official);
      if ("notSent" in z) return z;
      const it = await what(s);
      if ("notSent" in it) return it;
      const pid = profileFor({ profiles: s.root.profiles || [], profileId: s.root.profileId }, deps.profile());
      if (!pid) return { notSent: "Your server named no profile to play as." };
      /** @type {{ success: boolean, status?: string }} */
      let res;
      try {
        res = await s.g.call(transport.oid, it.sig, it.args(z.zone.oid, pid));
      } catch (e) {
        const said = String(e && /** @type {any} */ (e).message);
        // Sent and not answered marks the connection uncertain (remoting.js request's time limit); every other failure
        // (closed, too many waiting, the arguments) is before anything went out, so the official way may play it.
        if (s.g.uncertain()) return { error: "Your server didn't answer the play (" + said + ")." };
        return { notSent: "The play couldn't be sent (" + said + ")." };
      }
      // Sent and answered: past here nothing may say "not sent", or the official way would play it again (the review).
      if (!res || typeof res.success !== "boolean") return { error: "Your server's answer to the play isn't one Rouen reads." };
      if (!res.success) return { notSent: `Your server refused to play it ("${res.status}").` };
      try { log(`${NAMES[/** @type {keyof typeof NAMES} */ (kind)]}: ${it.what} on "${official.display_name || zoneId}"`); }
      catch (e) { /* a log line that fails says nothing about the play, which the server took */ }
      return { ok: true, invoked: NAMES[/** @type {keyof typeof NAMES} */ (kind)] };
    });
    return Promise.race([turn, late]);
  }

  /** Whether the album is one of the library in force, as last read on this connection. @param {any} album */
  const inLibrary = (album) => { const list = deps.inForce(); return !!album && !!list && list.includes(album); };
  const NOT_IN_LIBRARY = { notSent: "That album isn't in the library as last read on this connection." };

  return {
    /**
     * An album of the library in force played on the zone or output `zoneId`.
     * @param {any} album  a record's `roon` (lib/roon-direct/albums.js RoonAlbum) @param {string} zoneId @param {string} kind
     * @returns {Promise<Played>}
     */
    album(album, zoneId, kind) {
      return send(kind, zoneId, (s) => (inLibrary(album)
        ? { sig: SIG.playAlbum, what: `"${album.title}"`,
          args: (zoneOid, pid) => playAlbumArgs(s.g, zoneOid, pid, kind === "shuffle", BigInt(album.oid), PRIORITY[/** @type {keyof typeof PRIORITY} */ (kind)]) }
        : NOT_IN_LIBRARY));
    },

    /**
     * A track of an album of the library in force (a Track of its page, lib/roon-direct/album-page.js) played by
     * Transport::PlayTrack: Play Now, Add Next or Queue (native-remote.md §19.5).
     * @param {any} album  the record's `roon` @param {{ oid: string, title: string, session: any }} track
     *   the page's track, read on the connection `session` @param {string} zoneId @param {string} kind
     * @returns {Promise<Played>}
     */
    track(album, track, zoneId, kind) {
      if (kind === "shuffle") return Promise.resolve({ notSent: "A track isn't shuffled." });
      return send(kind, zoneId, (s) => {
        if (!inLibrary(album)) return NOT_IN_LIBRARY;
        if (track.session !== s) return { notSent: "That album's page was read on an earlier connection to your server." };
        return { sig: SIG.playTrack, what: `"${track.title}" of "${album.title}"`,
          args: (zoneOid, pid) => playTrackArgs(s.g, zoneOid, pid, BigInt(track.oid), PRIORITY[/** @type {keyof typeof PRIORITY} */ (kind)]) };
      });
    },

    /**
     * A whole Roon playlist, by its (offset, name), played by Transport::PlayPlaylist with no item: Play Now, Shuffle,
     * Add Next or Queue, as the server's own playlist menu sends them (native-remote.md §19.10, §19.11).
     * @param {number | null} offset @param {string} name @param {string} zoneId @param {string} kind
     * @returns {Promise<Played>}
     */
    playlist(offset, name, zoneId, kind) {
      const lists = deps.playlists;
      const off = deps.playlistOff;
      if (!lists || !off) return Promise.resolve({ notSent: "Rouen can't read your server's playlists." });
      if (!name) return Promise.resolve({ notSent: "No playlist named." });
      return send(kind, zoneId, async (s) => {
        const pl = await playlistAt(s, lists, deps.profile(), offset, name);
        if ("notSent" in pl) return pl;
        return { sig: SIG.playPlaylist, what: `the playlist "${pl.name}"`,
          args: (zoneOid, pid) => playPlaylistArgs(s.g, zoneOid, pid, kind === "shuffle", pl.oid, PRIORITY[/** @type {keyof typeof PRIORITY} */ (kind)]) };
      }, off);
    },

    /**
     * A TIDAL or Qobuz album or playlist the server sent (native-remote.md §19.17, 2.0.10-t18), played by the object
     * itself on the connection it was read on: an album (GetAlbum's Album) by PlayAlbum, a playlist by PlayPlaylist with
     * no item, as §19.4 and §19.10 send the library's. A track of one is playlistTrack's.
     * @param {{ what: "album" | "playlist", oid: bigint, title: string, session: any }} it @param {string} zoneId @param {string} kind
     * @returns {Promise<Played>}
     */
    streamed(it, zoneId, kind) {
      const off = deps.playlistOff;
      if (!off) return Promise.resolve({ notSent: "Native mode can't be checked." });
      return send(kind, zoneId, (s) => {
        if (it.session !== s) return { notSent: "That page was read on an earlier connection to your server." };
        const p = PRIORITY[/** @type {keyof typeof PRIORITY} */ (kind)];
        return it.what === "album"
          ? { sig: SIG.playAlbum, what: `"${it.title}"`, args: (zoneOid, pid) => playAlbumArgs(s.g, zoneOid, pid, kind === "shuffle", it.oid, p) }
          : { sig: SIG.playPlaylist, what: `the playlist "${it.title}"`, args: (zoneOid, pid) => playPlaylistArgs(s.g, zoneOid, pid, kind === "shuffle", it.oid, p) };
      }, off);
    },

    /**
     * A track of a playlist's page (playlist-page.js, native-remote.md §19.11), or of a TIDAL or Qobuz page or list of
     * tracks (§19.17), played by Transport::PlayTrack: Play Now, Add Next or Queue, as §19.5 sends an album's.
     * @param {{ oid: string, title: string, session: any }} track  the page's row's track, read on the connection `session`
     * @param {string} zoneId @param {string} kind
     * @returns {Promise<Played>}
     */
    playlistTrack(track, zoneId, kind) {
      const off = deps.playlistOff;
      if (!off) return Promise.resolve({ notSent: "Native mode can't be checked." });
      if (kind === "shuffle") return Promise.resolve({ notSent: "A track isn't shuffled." });
      return send(kind, zoneId, (s) => (track.session !== s
        ? { notSent: "That track's page or list was read on an earlier connection to your server." }
        : { sig: SIG.playTrack, what: `"${track.title}"`,
          args: (zoneOid, pid) => playTrackArgs(s.g, zoneOid, pid, BigInt(track.oid), PRIORITY[/** @type {keyof typeof PRIORITY} */ (kind)]) }), off);
    },
  };
}

module.exports = { createPlay, playable, PRIORITY, NAMES, TURN_WAIT_MS };
