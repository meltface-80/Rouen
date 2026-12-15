// @ts-check
"use strict";
/*
 * profile-probe.js — the route of the profile probe (P3-probe, dev/design/profiles.md §13.6), run by hand:
 *   GET /api/debug/roon-profile-probe          says what a run does; touches nothing
 *   GET /api/debug/roon-profile-probe?run=1    makes a Roon profile "Rouen probe <time>" and renames it; it is left
 *                                              for you to delete in Roon (Rouen never deletes one, 2.1.1-t8)
 */

const { answer, refused } = require("../roon-direct/write-tests");

/**
 * @param {any} app
 * @param {{ run(): Promise<any> } | null | undefined} probe  lib/roon-direct/profile-probe.js
 */
function mountProfileProbe(app, probe) {
  app.get("/api/debug/roon-profile-probe", async (/** @type {any} */ req, /** @type {any} */ res) => {
    res.set("Cache-Control", "no-store");
    if (req.query.run !== "1") {
      return res.json({ ran: false, design: "dev/design/profiles.md §13.6",
        how: "Add run=1: lists your server's profiles and how many playlists each has, then makes a Roon profile named " +
          "\"Rouen probe <time>\" (CreateProfile) and renames it to \"… renamed\" (Edit), reading it back after each. Rouen " +
          "never deletes a profile: the answer names the one made, for you to delete in Roon → Settings → Profiles, and to " +
          "remove in Rouen's Settings → Profiles if it shows there." });
    }
    if (!probe) return res.status(503).json({ error: "Native mode isn't available here." });
    try {
      const out = await probe.run();
      if (refused(out)) return answer(res, out);   // Allow write tests off (2.1.1-t9): nothing was sent
      if (out && out.error && out.status) return res.status(out.status).json({ error: out.error });
      res.json(out);
    } catch (e) {
      res.status(500).json({ error: String((e && /** @type {any} */ (e).message) || e) });
    }
  });
}

module.exports = { mountProfileProbe };
