// @ts-check
"use strict";
/*
 * play-from-here.js — POST /api/play-from-here, moved out of index.js unchanged in 2.0.9-t2 (dev/quality.md,
 * "Splitting the monoliths").
 *
 * Play from a specific queue item onwards.
 * body: { zone_or_output_id, queue_item_id }
 *
 * Through your server itself first (2.0.10-t8, dev/design/native-remote.md §19.7): Queue::PlayFromHere(long), as the
 * official API's own play_from_here calls it on the server; the official API when that can't be sent, logged with why.
 */

/**
 * @param {{ post: Function }} app
 * @param {{ core: () => any, log?: (line: string) => void,
 *           native?: () => ({ playFromHere: (zoneId: string, itemId: number | string) => Promise<{ ok: true } | { fallback: string }> } | null) }} d
 *   native: the queue through your server (queue-read.js)
 */
function mountPlayFromHere(app, d) {
  const log = d.log || ((/** @type {string} */ line) => console.log(line));

  /** The official API's play_from_here. @param {string} zoneId @param {any} itemId @param {any} res */
  function official(zoneId, itemId, res) {
    const core = d.core();
    if (!core) return res.status(503).json({ error: "Not paired with Roon Core" });
    core.services.RoonApiTransport.play_from_here(zoneId, itemId, (/** @type {any} */ err) => {
      if (err) {
        const msg = typeof err === "string" ? err : JSON.stringify(err);
        console.warn(`[play-from-here] failed: ${msg}`);
        return res.status(500).json({ error: msg });
      }
      res.json({ ok: true });
    });
  }

  app.post("/api/play-from-here", (/** @type {any} */ req, /** @type {any} */ res) => {
    const { zone_or_output_id, queue_item_id } = req.body || {};
    if (!zone_or_output_id || queue_item_id === undefined || queue_item_id === null) {
      return res.status(400).json({ error: "zone_or_output_id and queue_item_id required" });
    }
    const native = d.native ? d.native() : null;
    if (!native) return official(zone_or_output_id, queue_item_id, res);
    native.playFromHere(zone_or_output_id, queue_item_id).then((a) => {
      if ("ok" in a) return res.json({ ok: true, native: true });
      log("[play-from-here] the official way: " + a.fallback);
      official(zone_or_output_id, queue_item_id, res);
    }, (/** @type {any} */ e) => {
      log("[play-from-here] the official way: " + String((e && e.message) || e));
      official(zone_or_output_id, queue_item_id, res);
    });
  });
}

module.exports = { mountPlayFromHere };
