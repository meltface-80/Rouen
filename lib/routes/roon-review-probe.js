// @ts-check
"use strict";
/*
 * roon-review-probe.js — the route of the review probe (2.0.9, dev/design/native-remote.md §16.8), run by hand:
 *   GET /api/debug/roon-review                              says what a run does; asks nothing
 *   GET /api/debug/roon-review?run=1&title=…[&artist=…]     where Roon keeps that album's review, read once
 * Read only: nothing is written.
 */

/**
 * @param {any} app
 * @param {{ run(o: { title?: string, artist?: string }): Promise<any> } | null | undefined} probe
 */
function mountRoonReviewProbe(app, probe) {
  app.get("/api/debug/roon-review", async (/** @type {any} */ req, /** @type {any} */ res) => {
    res.set("Cache-Control", "no-store");
    if (req.query.run !== "1") {
      return res.json({ readOnly: true, ran: false, design: "dev/design/native-remote.md §16.8",
        how: "Add ?run=1&title=…&artist=… for an album of your library whose review Roon shows, to read over native mode " +
          "where your server keeps it: the album's every member as your server declares them, each push of the album " +
          "for up to 30 seconds, and its long texts in full. It takes up to half a minute. Nothing is changed." });
    }
    const text = (/** @type {any} */ v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 300) : undefined);
    if (!probe) return res.status(503).json({ error: "Native mode isn't available here." });
    try {
      const out = await probe.run({ title: text(req.query.title), artist: text(req.query.artist) });
      if (out && out.error && out.status) return res.status(out.status).json({ error: out.error });
      res.json(out);
    } catch (e) {
      // Unanswered, refused, or the connection gone: the reason as it came.
      res.status(502).json({ error: "That didn't reach your server: " + String((e && /** @type {any} */ (e).message) || e) });
    }
  });
}

module.exports = { mountRoonReviewProbe };
