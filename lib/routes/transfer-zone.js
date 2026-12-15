// @ts-check
"use strict";
/*
 * lib/routes/transfer-zone.js — move the currently playing queue from one zone to another: through your server itself
 * first, the official API's transfer_zone otherwise (devices-first.js, native-remote.md §19.8, 2.0.10-t9). Moved out of
 * index.js unchanged in v1.9.72-t71 (dev/quality.md, step 5).
 *
 *   POST /api/transfer-zone  { from_zone, to_zone }  → { ok: true } | { ok: true, noop: true } | { error }
 *
 * index.js reassigns `zones`, so it is read through a getter; `connected`: whether Rouen reaches your server, with the extension or without it (native-remote.md §19.24).
 */

/**
 * @param {{ post: Function }} app
 * @param {{ connected: () => boolean, zones: () => Record<string, any>, transport: Pick<import("./devices-first").Official, "transfer_zone"> }} d
 */
function mountTransferZone(app, d) {
  // Transfer zone: move the currently playing queue from one zone to another.
  // body: { from_zone, to_zone }
  app.post("/api/transfer-zone", (/** @type {any} */ req, /** @type {any} */ res) => {
    const zones = d.zones();
    if (!d.connected()) return res.status(503).json({ error: "Not paired with Roon Core" });
    const { from_zone, to_zone } = req.body || {};
    if (!from_zone || !to_zone) return res.status(400).json({ error: "from_zone and to_zone required" });
    if (from_zone === to_zone) return res.json({ ok: true, noop: true });

    const fromName = (zones[from_zone] && zones[from_zone].display_name) || from_zone;
    const toName   = (zones[to_zone]   && zones[to_zone].display_name)   || to_zone;
    console.log(`[transfer-zone] ${fromName} → ${toName}`);

    d.transport.transfer_zone(from_zone, to_zone, (/** @type {any} */ err) => {
      if (err) {
        const msg = typeof err === "string" ? err : JSON.stringify(err);
        console.warn(`[transfer-zone] failed: ${msg}`);
        return res.status(500).json({ error: msg });
      }
      console.log(`[transfer-zone] ok`);
      res.json({ ok: true });
    });
  });
}

module.exports = { mountTransferZone };
