// @ts-check
"use strict";
/*
 * play.js — a library album played by the server's own Transport::PlayAlbum (dev/design/native-remote.md §19.4,
 * 2.0.10-t4): Play Now, Add Next, Queue and Shuffle, the album the server's own (a duplicate as itself), on the
 * server's Zone that is the official zone or output asked for, as the playing device's Roon profile, else the
 * household's (profiles.md §13.2, 2.0.10-t35: playAs; what a play looks up, a playlist by its place, the household's).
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
 * And Start Radio on any of those albums and playlists, and an artist's Shuffle and Start Radio, by Transport::PlaySwim
 * on the same object (§19.23, 2.0.10-t24: swim.js; artist).
 *
 * Add Next's and Queue's priority is a plain number (3, 4): the first of each after an update is read back from the
 * zone's queue before a second is sent (first-places.js, first-queue.js, roon-native.md §3, 2.1.1-t22). Off since a
 * read-back, or still reading one back after 30 s, it isn't sent: the official way plays it, as anything native mode
 * can't send.
 */
const { SIG, playAlbumArgs, playTrackArgs, playPlaylistArgs } = require("./methods");
const { zoneFor } = require("./smart");
const { profileFor } = require("./session");
const { playlistAt } = require("./playlist-find");
const { swimArgs, swimFeedback, SWIM_MS } = require("./swim");
const { gated, readBack } = require("./first-places");
const { queueMark, queueRead } = require("./first-queue");

/** PlayPriority, as Roon.Broker.Api.dll has it (Now 0, Interrupt 1, PlayBefore 2, Next 3, Queue 4), for each kind. */
const PRIORITY = Object.freeze({ play_now: 0, shuffle: 0, play_next: 3, queue: 4 });
/** What each is called in Roon's own menu: what the official API's action said it invoked. */
const NAMES = Object.freeze({ play_now: "Play Now", shuffle: "Shuffle", play_next: "Add Next", queue: "Queue", radio: "Start Radio" });

/** Whether a kind is one this plays: a PlayPriority's, or Start Radio (PlaySwim's). @param {any} kind @returns {kind is keyof typeof NAMES} */
const playable = (kind) => typeof kind === "string" && Object.prototype.hasOwnProperty.call(NAMES, kind);
/** Why a track isn't played so: Shuffle and Start Radio are an album's, a playlist's or an artist's. @param {string} kind */
const notForTrack = (kind) => (kind === "shuffle" ? "A track isn't shuffled."
  : kind === "radio" ? "A track's Start Radio is the official browse's." : null);
/** @typedef {{ what: "album" | "playlist" | "artist", oid: bigint, limitToSeed?: boolean }} Seed */
/**
 * A radio sent by PlaySwim on a seed the play holds (§19.23): waited for as long as the server takes to make it, and
 * its PlayFeedback read, since the server answers success when it made none. @param {any} s @param {Seed} seed @param {string} what
 */
const swimOf = (s, seed, what) => ({ sig: SIG.playSwim, what, timeoutMs: SWIM_MS,
  args: (/** @type {bigint} */ zoneOid, /** @type {Buffer} */ pid) => swimArgs(s.g, zoneOid, pid, seed),
  answered: (/** @type {{ payload?: Buffer }} */ res) => { const f = swimFeedback(s.graph, res.payload); return "why" in f ? f.why : null; } });

/** The kinds of first-writes.js an Add Next and a Queue are read back as (§3). */
const FIRST = Object.freeze({ play_next: /** @type {const} */ ("playNext"), queue: /** @type {const} */ ("playQueue") });
/** Why each is off once its first since an update read back somewhere else; its plays then go the official way. */
const PLAY_OFF = Object.freeze({
  playNext: "Your server's queue didn't show Rouen's first Add Next since the last update straight after the track playing, so Add Next goes the official way until Rouen or your server updates again. Look at the zone's queue to see where it went.",
  playQueue: "Your server's queue didn't show Rouen's first Queue since the last update at the end of the queue, so Queue goes the official way until Rouen or your server updates again. Look at the zone's queue to see where it went.",
});

/** How long a play waits for its turn (a library read holds one for as long as it takes) before the official way. */
const TURN_WAIT_MS = 4000;

/**
 * @typedef {{ ok: true, invoked: string } | { notSent: string } | { error: string }} Played
 *   notSent: nothing was sent, or the server refused it: the official way may play it. error: sent and not answered.
 * @typedef {{ args: (zoneOid: bigint, pid: Buffer) => Buffer, sig: string, what: string, timeoutMs?: number,
 *   answered?: (res: { payload?: Buffer }) => string | null } | { notSent: string }} Sendable
 *   timeoutMs: the call's own limit (else the connection's); answered: why the server's answer, a success, is no play
 */

/**
 * @typedef {import("./playlist-find").PlaylistsRead} PlaylistsRead
 */

/**
 * @param {{ link: { session(): any } | null, inTurn: <T>(fn: () => Promise<T>) => Promise<T>, log?: (line: string) => void,
 *           off: () => string | null, playlistOff?: () => string | null, inForce: () => (any[] | null), profile: () => string | null,
 *           playAs?: (zoneId?: string) => string | null, sent?: (album: any) => boolean,
 *           playlists?: PlaylistsRead, zone: (id: string) => any, waitMs?: number,
 *           first?: import("./first-places").FirstWrites, read?: typeof import("./queue-edit-probe").readQueue,
 *           sleep?: (ms: number) => Promise<void>, settleMs?: number }} deps
 *   off: why the library in force can't be used on this connection (stage1.js readsOff), or null; playlistOff: why
 *   nothing may be sent (native mode off, or checking the server after an update), a playlist's play asking no library
 *   read; inForce: its albums; playlists: playlists.js's read; profile: the household's, what a play looks up is found as;
 *   playAs: whose a play on the official zone is (stage1.js playAs), profile's when not given; sent: whether an album is
 *   one the server sent this connection for the live wall (live-albums.js, native-remote.md §19.30), played before the
 *   library is read, as a playlist is, under playlistOff; first: an Add Next's and a Queue's first after an update read
 *   back (first-writes.js), none: each goes as before; read, sleep, settleMs: the queue's read and its pace, for tests
 */
function createPlay(deps) {
  const log = deps.log || (() => {});

  /**
   * One play sent in a turn of its own: given up on after waitMs, checked inside the turn, sent, its outcome told.
   * An Add Next or a Queue first goes by first-writes.js: refused, the official way plays it; its first since an update
   * is answered once read back, and one read back somewhere else answers why it is off (it was played, elsewhere).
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
    const fk = kind === "play_next" || kind === "queue" ? FIRST[kind] : null;
    if (!fk || !deps.first) return sendNow(kind, zoneId, what, off, false).then((r) => r.out);
    const msg = PLAY_OFF[fk];
    return gated(deps.first, fk, (firstOne) => sendNow(kind, zoneId, what, off, firstOne),
      { refused: (why) => /** @type {Played} */ ({ notSent: why }), off: msg, wrong: () => /** @type {Played} */ ({ error: msg }) });
  }

  /**
   * send()'s play, in its turn; with firstOne, the zone's queue read first, and how to read back where the play went.
   * @param {string} kind @param {string} zoneId @param {(s: any) => (Sendable | Promise<Sendable>)} what
   * @param {() => string | null} off @param {boolean} firstOne
   * @returns {Promise<{ out: Played, check?: () => Promise<import("./first-places").Verdict> }>}
   */
  function sendNow(kind, zoneId, what, off, firstOne) {
    /** The queue as it was before the play, on the session it was sent on; null: not read back. */
    let back = /** @type {{ s: any, mark: import("./first-queue").QueueMark } | null} */ (null);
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
      const pid = profileFor({ profiles: s.root.profiles || [], profileId: s.root.profileId }, deps.playAs ? deps.playAs(official.zone_id) : deps.profile());
      if (!pid) return { notSent: "Your server named no profile to play as." };
      // The first Add Next or Queue since an update: the queue as it was, for where the new tracks go (§3).
      if (firstOne) {
        /** @type {import("./first-queue").QueueMark | null} */
        let mark = null;
        try { mark = await queueMark(s, official, kind === "play_next" ? "next" : "queue", deps.read); }
        catch (e) { mark = null; }   // not read: the play goes unread (first-writes.js unknown), as on a queue not readable
        if (s.g.uncertain()) return { notSent: "The connection to your server is being checked." };
        if (mark) back = { s, mark };
      }
      /** @type {{ success: boolean, status?: string, payload?: Buffer }} */
      let res;
      try {
        res = it.timeoutMs ? await s.g.call(transport.oid, it.sig, it.args(z.zone.oid, pid), { timeoutMs: it.timeoutMs })
          : await s.g.call(transport.oid, it.sig, it.args(z.zone.oid, pid));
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
      const no = it.answered ? it.answered(res) : null;
      if (no) return { error: no };
      try { log(`${NAMES[/** @type {keyof typeof NAMES} */ (kind)]}: ${it.what} on "${official.display_name || zoneId}"`); }
      catch (e) { /* a log line that fails says nothing about the play, which the server took */ }
      return { ok: true, invoked: NAMES[/** @type {keyof typeof NAMES} */ (kind)] };
    });
    return Promise.race([turn, late]).then((out) => {
      const b = back;
      if (!b || !("ok" in out)) return { out };
      const reader = { link: deps.link, inTurn: deps.inTurn, sleep: deps.sleep, settleMs: deps.settleMs };
      return { out, check: () => readBack(reader, b.s, () => queueRead(b.s, deps.zone(zoneId), b.mark, deps.read)) };
    });
  }

  /** Whether the album is one of the library in force, as last read on this connection. @param {any} album */
  const inLibrary = (album) => { const list = deps.inForce(); return !!album && !!list && list.includes(album); };
  /** An album of the live wall, not of the library in force (§19.30). @param {any} album */
  const live = (album) => !inLibrary(album) && !!deps.sent && deps.sent(album);
  /** Why an album can't be sent at all: the library read's, or for one of the live wall, native mode's alone. @param {any} album */
  const offFor = (album) => (live(album) && deps.playlistOff ? deps.playlistOff : deps.off);
  const NOT_IN_LIBRARY = { notSent: "That album isn't in the library as last read on this connection." };

  return {
    /**
     * An album of the library in force played on the zone or output `zoneId`.
     * @param {any} album  a record's `roon` (lib/roon-direct/albums.js RoonAlbum) @param {string} zoneId @param {string} kind
     * @returns {Promise<Played>}
     */
    album(album, zoneId, kind) {
      return send(kind, zoneId, (s) => (!inLibrary(album) && !live(album) ? NOT_IN_LIBRARY
        : kind === "radio" ? swimOf(s, { what: "album", oid: BigInt(album.oid) }, `"${album.title}"`)
        : { sig: SIG.playAlbum, what: `"${album.title}"`,
          args: (zoneOid, pid) => playAlbumArgs(s.g, zoneOid, pid, kind === "shuffle", BigInt(album.oid), PRIORITY[/** @type {keyof typeof PRIORITY} */ (kind)]) }), offFor(album));
    },

    /**
     * A track of an album of the library in force (a Track of its page, lib/roon-direct/album-page.js) played by
     * Transport::PlayTrack: Play Now, Add Next or Queue (native-remote.md §19.5).
     * @param {any} album  the record's `roon` @param {{ oid: string, title: string, session: any }} track
     *   the page's track, read on the connection `session` @param {string} zoneId @param {string} kind
     * @returns {Promise<Played>}
     */
    track(album, track, zoneId, kind) {
      const no = notForTrack(kind);
      if (no) return Promise.resolve({ notSent: no });
      return send(kind, zoneId, (s) => {
        if (!inLibrary(album) && !live(album)) return NOT_IN_LIBRARY;
        if (track.session !== s) return { notSent: "That album's page was read on an earlier connection to your server." };
        return { sig: SIG.playTrack, what: `"${track.title}" of "${album.title}"`,
          args: (zoneOid, pid) => playTrackArgs(s.g, zoneOid, pid, BigInt(track.oid), PRIORITY[/** @type {keyof typeof PRIORITY} */ (kind)]) };
      }, offFor(album));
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
        if (kind === "radio") return swimOf(s, { what: "playlist", oid: pl.oid }, `the playlist "${pl.name}"`);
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
        if (kind === "radio") return swimOf(s, { what: it.what, oid: it.oid }, it.what === "album" ? `"${it.title}"` : `the playlist "${it.title}"`);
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
      const no = notForTrack(kind);
      if (no) return Promise.resolve({ notSent: no });
      return send(kind, zoneId, (s) => (track.session !== s
        ? { notSent: "That track's page or list was read on an earlier connection to your server." }
        : { sig: SIG.playTrack, what: `"${track.title}"`,
          args: (zoneOid, pid) => playTrackArgs(s.g, zoneOid, pid, BigInt(track.oid), PRIORITY[/** @type {keyof typeof PRIORITY} */ (kind)]) }), off);
    },

    /**
     * An artist's Play Artist (Universe.cs PlayArtist): Shuffle (SwimArtist, kept to the artist) or Start Radio
     * (SwimArtist), by Transport::PlaySwim on the artist the server sent (a PerformerLite, by reference), on the
     * connection it was read on (native-remote.md §19.23).
     * @param {{ oid: bigint, title: string, session: any }} it @param {string} zoneId @param {string} kind
     * @returns {Promise<Played>}
     */
    artist(it, zoneId, kind) {
      const off = deps.playlistOff;
      if (!off) return Promise.resolve({ notSent: "Native mode can't be checked." });
      if (kind !== "shuffle" && kind !== "radio") return Promise.resolve({ notSent: `An artist's "${kind}" is the official browse's.` });
      return send(kind, zoneId, (s) => (it.session !== s
        ? { notSent: "That artist was read on an earlier connection to your server." }
        : swimOf(s, { what: "artist", oid: it.oid, limitToSeed: kind === "shuffle" }, `the artist "${it.title}"`)), off);
    },
  };
}

module.exports = { createPlay, playable, PRIORITY, NAMES, TURN_WAIT_MS, PLAY_OFF };
