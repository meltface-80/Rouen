// @ts-check
"use strict";
/*
 * roon-label-focus.js — the route of Labels' Focus probe (2.0.9-t26, dev/design/labels.md §6, L3), run by hand:
 *   GET /api/debug/roon-label-focus          says what a run does; asks nothing
 *   GET /api/debug/roon-label-focus?run=1    Roon's Focus → Labels for the whole library, beside Rouen's labels
 */
const { rouenLabelsOf } = require("../roon-direct/label-focus");

/**
 * @param {any} app
 * @param {{ probe: () => ({ run(o: any): Promise<any> } | null | undefined), labels: () => any, albums: () => { count: number },
 *           groupKey: (name: string) => string, enabled: () => boolean }} d
 *   probe: lib/roon-direct/label-focus.js, from native mode; labels: Rouen's labels index; albums: its album index;
 *   groupKey: a label's key as the Labels screen groups it, the user's merges followed (index.js canonicalLabelGroupKey)
 */
function mountRoonLabelFocus(app, d) {
  app.get("/api/debug/roon-label-focus", async (/** @type {any} */ req, /** @type {any} */ res) => {
    res.set("Cache-Control", "no-store");
    if (req.query.run !== "1") {
      return res.json({ readOnly: true, ran: false, design: "dev/design/labels.md §6",
        how: "Add ?run=1 to ask your server, over native mode, for Roon's own Focus → Labels on your whole library: its " +
          "labels with how many albums each, set beside Rouen's, with the labels in both whose counts differ, those only " +
          "Roon has, and those only Rouen has. Nothing is changed in Roon or in Rouen." });
    }
    const probe = d.probe();
    if (!probe) return res.status(503).json({ error: "Native mode isn't available here." });
    try {
      const out = await probe.run({ rouen: rouenLabelsOf(d.labels(), d.albums().count, d.enabled()), groupKey: d.groupKey });
      if (out && out.error && out.status) return res.status(out.status).json({ error: out.error });
      res.json(out);
    } catch (e) {
      // Unanswered, refused, or the connection gone: the reason as it came.
      res.status(502).json({ error: "That didn't reach your server: " + String((e && /** @type {any} */ (e).message) || e) });
    }
  });
}

module.exports = { mountRoonLabelFocus };
