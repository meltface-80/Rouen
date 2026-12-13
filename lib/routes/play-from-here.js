// @ts-check
"use strict";
/*
 * play-from-here.js — POST /api/play-from-here, moved out of index.js unchanged in 2.0.9-t2 (dev/quality.md,
 * "Splitting the monoliths").
 *
 * Play from a specific queue item onwards.
 * body: { zone_or_output_id, queue_item_id }
 */

/** @param {{ post: Function }} app @param {{ core: () => any }} d */
function mountPlayFromHere(app, d) {
  app.post("/api/play-from-here", (/** @type {any} */ req, /** @type {any} */ res) => {
    const core = d.core();
    if (!core) return res.status(503).json({ error: "Not paired with Roon Core" });
    const { zone_or_output_id, queue_item_id } = req.body || {};
    if (!zone_or_output_id || queue_item_id === undefined || queue_item_id === null) {
      return res.status(400).json({ error: "zone_or_output_id and queue_item_id required" });
    }
    core.services.RoonApiTransport.play_from_here(zone_or_output_id, queue_item_id, (/** @type {any} */ err) => {
      if (err) {
        const msg = typeof err === "string" ? err : JSON.stringify(err);
        console.warn(`[play-from-here] failed: ${msg}`);
        return res.status(500).json({ error: msg });
      }
      res.json({ ok: true });
    });
  });
}

module.exports = { mountPlayFromHere };
