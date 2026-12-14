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
 */
const { SIG, playAlbumArgs } = require("./methods");
const { zoneFor } = require("./smart");
const { profileFor } = require("./session");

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
 */

/**
 * @param {{ link: { session(): any } | null, inTurn: <T>(fn: () => Promise<T>) => Promise<T>, log?: (line: string) => void,
 *           off: () => string | null, inForce: () => (any[] | null), profile: () => string | null,
 *           zone: (id: string) => any, waitMs?: number }} deps
 *   off: why the library in force can't be used on this connection (stage1.js readsOff), or null; inForce: its albums
 */
function createPlay(deps) {
  const log = deps.log || (() => {});
  return {
    /**
     * An album of the library in force played on the zone or output `zoneId`.
     * @param {any} album  a record's `roon` (lib/roon-direct/albums.js RoonAlbum) @param {string} zoneId @param {string} kind
     * @returns {Promise<Played>}
     */
    album(album, zoneId, kind) {
      if (!playable(kind)) return Promise.resolve({ notSent: `"${kind}" isn't a way to play an album.` });
      const off = deps.off();
      if (off) return Promise.resolve({ notSent: off });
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
        const why = deps.off();
        if (why) return { notSent: why };
        const s = deps.link ? deps.link.session() : null;
        if (!s) return { notSent: "Rouen isn't connected to your server." };
        if (s.g.uncertain()) return { notSent: "The connection to your server is being checked." };
        const list = deps.inForce();
        if (!album || !list || !list.includes(album)) return { notSent: "That album isn't in the library as last read on this connection." };
        const official = deps.zone(zoneId);
        if (!official) return { notSent: "Choose a zone to play on first." };
        const transport = s.graph.ofType("Transport")[0];
        if (!transport) return { notSent: "Your server's graph came without its Transport, which a play is sent to." };
        const z = zoneFor(s.graph, official);
        if ("notSent" in z) return z;
        const pid = profileFor({ profiles: s.root.profiles || [], profileId: s.root.profileId }, deps.profile());
        if (!pid) return { notSent: "Your server named no profile to play as." };
        /** @type {{ success: boolean, status?: string }} */
        let res;
        try {
          res = await s.g.call(transport.oid, SIG.playAlbum, playAlbumArgs(s.g, z.zone.oid, pid, kind === "shuffle", BigInt(album.oid), PRIORITY[kind]));
        } catch (e) {
          const said = String(e && /** @type {any} */ (e).message);
          // Sent and not answered marks the connection uncertain (remoting.js request's time limit); every other failure
          // (closed, too many waiting, the arguments) is before anything went out, so the official way may play it.
          if (s.g.uncertain()) return { error: "Your server didn't answer the play (" + said + ")." };
          return { notSent: "The play couldn't be sent (" + said + ")." };
        }
        if (!res.success) return { notSent: `Your server refused to play it ("${res.status}").` };
        log(`${NAMES[kind]}: "${album.title}" on "${official.display_name || zoneId}"`);
        return { ok: true, invoked: NAMES[kind] };
      });
      return Promise.race([turn, late]);
    },
  };
}

module.exports = { createPlay, playable, PRIORITY, NAMES, TURN_WAIT_MS };
