// @ts-check
"use strict";
/*
 * queue-edit-probe.js — the route of the queue edit probe (2.0.9-t10, dev/design/queue-select.md §2), run by hand:
 *   GET /api/debug/roon-queue-edit                            says what a run does; touches nothing
 *   GET /api/debug/roon-queue-edit?run=1[&zone=<id>][&remove=1]  moves the queue's last track and back; removes it with remove=1
 *   GET /api/debug/roon-queue-edit?run=1&ids=1[&zone=<id>]        writes nothing: the official queue and the server's side by side (§2.2)
 */

const { answer, refused } = require("../roon-direct/write-tests");

/**
 * @param {any} app
 * @param {{ run(o?: { zoneId?: string | null, remove?: boolean, ids?: boolean }): Promise<any> } | null | undefined} probe  lib/roon-direct/queue-edit-probe.js
 */
function mountQueueEditProbe(app, probe) {
  app.get("/api/debug/roon-queue-edit", async (/** @type {any} */ req, /** @type {any} */ res) => {
    res.set("Cache-Control", "no-store");
    if (req.query.run !== "1") {
      return res.json({ ran: false, design: "dev/design/queue-select.md §2",
        how: "Add run=1: on a paused zone, else the one playing (or &zone=<zone id>), moves the queue's last track before " +
          "the one ahead of it " +
          "(MoveItems), reads it back, moves it back, and reads it again; nothing else is touched. Add &remove=1 as well to " +
          "then remove that last track (RemoveItems): the answer names it, to add again in Roon. The zone needs three tracks " +
          "still to come, and a queue of at most 1,000 items with its history. Pause the zone first: it takes a minute or two. " +
          "Or add &ids=1 instead: nothing is written; the official queue and your server's are laid side by side from the " +
          "one playing, to see whether their ids and titles agree." });
    }
    if (!probe) return res.status(503).json({ error: "Native mode isn't available here." });
    const zoneId = typeof req.query.zone === "string" && req.query.zone.length <= 200 ? req.query.zone : null;
    try {
      const out = await probe.run(req.query.ids === "1" ? { zoneId, ids: true } : { zoneId, remove: req.query.remove === "1" });
      if (refused(out)) return answer(res, out);   // Allow write tests off (2.1.1-t9): nothing was sent
      if (out && out.error && out.status) return res.status(out.status).json({ error: out.error });
      res.json(out);
    } catch (e) {
      res.status(500).json({ error: String((e && /** @type {any} */ (e).message) || e) });
    }
  });
}

module.exports = { mountQueueEditProbe };
