// @ts-check
"use strict";
/*
 * queue-edit.js — the Queue tab's tracks to come removed, played next or moved to the end (2.0.9-t16,
 * dev/design/queue-select.md §1; the server's side is lib/roon-direct/queue-edit.js):
 *
 *   GET  /api/roon-queue/edit?zone=<zone id>
 *     → { offered: true } or { offered: false, why }: whether the tab offers Select on this zone's queue. No call is made.
 *   POST /api/roon-queue/edit  { zone_or_output_id, action: "remove" | "next" | "end", ids: [queue_item_id, …] }
 *     → { ok: true, done, gone } once the queue read back shows it (gone: ids no longer among the tracks to come, left
 *       alone); else { ok: false, error, gone? } with 400 (what was sent), 404 (no such zone), 409 (none of them still to
 *       come, or a queue too long to read), 503 (native mode can't act now) or 502 (refused, or never shown).
 */

/** A zone's or an output's id. @param {any} v */
const idOf = (v) => (typeof v === "string" && v.length > 0 && v.length <= 200 ? v : null);
/** A queue_item_id: a whole number. @param {any} v */
const itemId = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);

/**
 * @param {any} app
 * @param {{ offered(zoneId: string): any, edit(o: { zoneId: string, action: string, ids: number[] }): Promise<any> } | null | undefined} edit
 *   lib/roon-direct/queue-edit.js
 */
function mountQueueEdit(app, edit) {
  app.get("/api/roon-queue/edit", (/** @type {any} */ req, /** @type {any} */ res) => {
    res.set("Cache-Control", "no-store");
    if (!edit) return res.json({ offered: false, why: "Native mode isn't available here." });
    const zoneId = idOf(req.query.zone);
    if (!zoneId) return res.status(400).json({ offered: false, why: "A zone, please." });
    res.json(edit.offered(zoneId));
  });

  app.post("/api/roon-queue/edit", async (/** @type {any} */ req, /** @type {any} */ res) => {
    res.set("Cache-Control", "no-store");
    if (!edit) return res.status(503).json({ ok: false, error: "Native mode isn't available here." });
    const b = req.body || {};
    const zoneId = idOf(b.zone_or_output_id);
    const ids = Array.isArray(b.ids) ? b.ids.map(itemId) : null;
    if (!zoneId || !ids || ids.includes(null) || typeof b.action !== "string") {
      return res.status(400).json({ ok: false, error: "A zone, an action and the tracks' ids, please." });
    }
    const out = await edit.edit({ zoneId, action: b.action, ids: /** @type {number[]} */ (ids) });
    if (out.ok) return res.json({ ok: true, done: out.done, gone: out.gone || [] });
    res.status(out.status || 502).json(Object.assign({ ok: false, error: out.error }, out.gone ? { gone: out.gone } : {}));
  });
}

module.exports = { mountQueueEdit };
