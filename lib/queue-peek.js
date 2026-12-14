// @ts-check
"use strict";
/*
 * queue-peek.js — the next items in a zone's queue, for the waveform's warm-up of the next track (lib/wave/local.js) and
 * the zone dump (lib/routes/zone-dump.js). Moved out of index.js in 2.0.10-t8, and from then through your server itself
 * first (dev/design/native-remote.md §19.7: lib/roon-direct/queue-read.js), the items said as the official API says
 * them; the official API's when that can't be had, logged with why when the reason changes.
 *
 * The official way: RoonApiTransport has no one-shot get_queue, so this is the same subscribe / read the first payload /
 * unsubscribe dance /api/queue does. Two items is all the waveform asks for, and it runs once per track change — cheap
 * next to the ~8 browse round trips a single track resolution costs elsewhere.
 *
 * Resolves [] for anything at all rather than rejecting: this is a best-effort warm-up, and a queue it cannot read
 * simply means the next track is decoded on demand like the current one was.
 */

/**
 * @param {{ core: () => any, log?: (line: string) => void,
 *           native?: () => ({ items: (zoneId: string, count: number) => Promise<{ items: any[] } | { fallback: string }> } | null),
 *           ms?: number }} d
 *   native: the queue read through your server (queue-read.js); ms: how long the official answer is waited for
 */
function createQueuePeek(d) {
  const log = d.log || ((/** @type {string} */ line) => console.log(line));
  /** Why each zone's peek was last the official way: said when it changes. Kept small, as /api/queue's. @type {Map<string, string>} */
  const said = new Map();

  /** The official API's first `count` items from the one playing. @param {string} zoneId @param {number} count */
  function official(zoneId, count) {
    return new Promise((resolve) => {
      const core = d.core();
      if (!core || !zoneId) { resolve([]); return; }
      let done = false;
      /** @type {any} */
      let sub = null;
      /** @type {ReturnType<typeof setTimeout> | undefined} */
      let timer;
      const finish = (/** @type {any[]} */ v) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (sub) { try { sub.unsubscribe(() => {}); } catch (e) { /* already gone: the subscription died with the socket */ } }
        resolve(v);
      };
      timer = setTimeout(() => finish([]), d.ms ?? 5000);
      if (timer.unref) timer.unref();
      try {
        sub = core.services.RoonApiTransport.subscribe_queue(zoneId, count, (/** @type {string} */ response, /** @type {any} */ msg) => {
          if (response !== "Subscribed") return;
          finish((msg && msg.items) || []);
        });
        // Answered inside subscribe_queue itself: finish() ran while `sub` was still null.
        if (done && sub) { try { sub.unsubscribe(() => {}); } catch (e) { /* already gone: the subscription died with the socket */ } }
      } catch (e) { finish([]); }
    });
  }

  /**
   * The first `count` items from the one playing, the official API's shape.
   * @param {string} zoneId @param {number} count
   * @returns {Promise<any[]>}
   */
  async function peekQueueRaw(zoneId, count) {
    if (!zoneId) return [];
    const native = d.native ? d.native() : null;
    if (native) {
      let why;
      try {
        const a = await native.items(zoneId, count);
        if ("items" in a) { said.delete(zoneId); return a.items; }
        why = a.fallback;
      } catch (e) {
        why = String((e && /** @type {any} */ (e).message) || e);
      }
      if (said.get(zoneId) !== why) {
        if (said.size >= 64) said.clear();
        said.set(zoneId, why);
        log("[queue peek] the official way: " + why);
      }
    }
    return official(zoneId, count);
  }

  return { peekQueueRaw };
}

module.exports = { createQueuePeek };
