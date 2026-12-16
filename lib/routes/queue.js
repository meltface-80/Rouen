// @ts-check
"use strict";
/*
 * queue.js — GET /api/queue?zone=: a zone's queue, and what it already played. Moved out of index.js unchanged in
 * 2.0.6-t2 (dev/quality.md, "Splitting the monoliths").
 *
 * Through your server itself first (2.0.10-t8, dev/design/native-remote.md §19.7: lib/roon-direct/queue-read.js), the
 * items said as the official API says them; the official API's queue when that can't be had, logged with why.
 *
 * The official way: RoonApiTransport doesn't expose a one-shot get_queue — only subscribe_queue.
 * We subscribe, respond on the first "Subscribed" payload, then immediately
 * unsubscribe via the handle node-roon-api returns. The old version skipped
 * the unsubscribe, so every queue-modal open left one live subscription the
 * Core kept pushing deltas to for the life of the process — an unbounded,
 * extension-induced load on the Core.
 */

/** How many items from the one playing the tab shows. */
const QUEUE_COUNT = 100;
/** The most zones whose last reason for the official way is kept. */
const SAID_MAX = 64;

/**
 * A queue item, the official API's or said as it says it, as the tab's row.
 * @param {any} it
 */
const rowOf = (it) => ({
  queue_item_id: it.queue_item_id,
  // three_line FIRST. Roon's one_line.line1 is "Track - Artist" all
  // in one string, and the row already prints the artist underneath
  // as its subtitle — so it read "The Artist - Big Big Train" over
  // "Big Big Train". The played-earlier rows come from the zone push,
  // which is three_line, so the two halves of the same list also
  // disagreed about how to write a track down.
  title:    (it.three_line && it.three_line.line1) || (it.one_line && it.one_line.line1) || "",
  subtitle: (it.three_line && it.three_line.line2) || "",
  image_key: it.image_key || null,
  length:    it.length || null
});

/**
 * @param {{ get: Function }} app
 * @param {{ core: () => any, history: (zoneId: string) => any[],
 *           native?: () => ({ items: (zoneId: string, count: number) => Promise<{ items: any[] } | { fallback: string }> } | null),
 *           log?: (line: string) => void }} d
 *   history: what the zone already played, newest first; native: the queue read through your server (queue-read.js)
 */
function mountQueue(app, d) {
  const log = d.log || ((/** @type {string} */ line) => console.log(line));
  /** Why each zone's queue was last read the official way: said when it changes, not on every read of the tab. */
  /** @type {Map<string, string>} */
  const said = new Map();
  /** @param {string} zoneId @param {string} why */
  const fellBack = (zoneId, why) => {
    if (said.get(zoneId) === why) return;
    // Kept small: one entry for each zone asked of, and a zone id that is no more is forgotten with the rest.
    if (said.size >= SAID_MAX) said.clear();
    said.set(zoneId, why);
    log("[queue] the official way: " + why);
  };

  /**
   * The official API's queue. @param {string} zoneId @param {any} res
   * @param {string} [why] why your server's own way couldn't read it: said in the 503 too (2.1.2-t6)
   */
  function official(zoneId, res, why) {
    const core = d.core();
    if (!core) return res.status(503).json({ error: "Not paired with Roon Core" + (why ? ", and your server's own way couldn't read this queue: " + why : "") });

    let responded = false;
    /** @type {any} */
    let sub = null;
    // Declared before finish(), which clears it (ESLint's no-use-before-define, once out of index.js); set just below.
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timeout;
    // Respond exactly once, then drop the subscription. Also runs on timeout,
    // so a slow "Subscribed" that arrives after 504 still gets unsubscribed.
    const finish = (/** @type {() => void} */ send) => {
      if (responded) return;
      responded = true;
      clearTimeout(timeout);
      send();
      if (sub) {
        try { sub.unsubscribe(() => {}); }
        catch (e) { /* socket already gone — the subscription died with it */ }
      }
    };
    timeout = setTimeout(() => {
      finish(() => res.status(504).json({ error: "queue subscription timed out" }));
    }, 5000);

    try {
      sub = core.services.RoonApiTransport.subscribe_queue(zoneId, QUEUE_COUNT, (/** @type {string} */ response, /** @type {any} */ msg) => {
        if (response === "Subscribed") {
          finish(() => {
            const items = ((msg && msg.items) || []).map(rowOf);
            // What this zone already played, newest first, alongside the live
            // queue so the screen needs one fetch. Roon cannot supply it — see
            // lib/queue-history.js — so it comes from what we watched leave.
            // Capped well below the ring: this is a fold-out, not an archive,
            // and it rides on a response the queue screen opens constantly.
            res.json({ items, history: d.history(zoneId) });
          });
        } else if (response && response !== "Changed" && response !== "Unsubscribed") {
          // An error name (e.g. "NetworkError") instead of a payload — fail fast
          // rather than waiting out the 5 s timeout.
          finish(() => res.status(502).json({ error: "queue subscription failed: " + response }));
        }
      });
      // If the first response was delivered synchronously (inside the
      // subscribe_queue call itself), finish() ran while `sub` was still null
      // and couldn't unsubscribe — catch up now that the handle exists.
      if (responded && sub) {
        try { sub.unsubscribe(() => {}); }
        catch (e) { /* socket already gone — the subscription died with it */ }
      }
    } catch (e) {
      finish(() => res.status(500).json({ error: e.message || String(e) }));
    }
  }

  app.get("/api/queue", (/** @type {any} */ req, /** @type {any} */ res) => {
    const zoneId = req.query.zone;
    if (!zoneId) return res.status(400).json({ error: "zone required" });
    const native = d.native ? d.native() : null;
    if (!native) return official(zoneId, res);
    native.items(zoneId, QUEUE_COUNT).then((a) => {
      if (!("items" in a)) { fellBack(zoneId, a.fallback); return official(zoneId, res, a.fallback); }
      said.delete(zoneId);
      try {
        res.json({ items: a.items.map(rowOf), history: d.history(zoneId) });
      } catch (e) {
        res.status(500).json({ error: String((e && /** @type {any} */ (e).message) || e) });
      }
    }, (/** @type {any} */ e) => {
      const why = String((e && e.message) || e);
      fellBack(zoneId, why);
      official(zoneId, res, why);
    });
  });
}

module.exports = { mountQueue, QUEUE_COUNT };
