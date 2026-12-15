// @ts-check
"use strict";
/*
 * lib/routes/group-outputs.js — group outputs into one synchronised zone: through your server itself first, the official
 * API's group_outputs otherwise (devices-first.js, native-remote.md §19.8, 2.0.10-t9). Moved out of index.js unchanged in
 * 2.0.9-t12 (dev/quality.md, step 5).
 *
 *   POST /api/group-outputs  { output_ids: [...] }  → { ok: true } | { error }
 *
 * Roon preserves the FIRST output's zone's queue, so the client sends the zone it wants to keep playing first.
 * index.js reassigns `outputs`, so it is read through a getter; `connected`: whether Rouen reaches your server, with the extension or without it (native-remote.md §19.24).
 */

/**
 * @param {{ post: Function }} app
 * @param {{ connected: () => boolean, outputs: () => Record<string, any>, transport: Pick<import("./devices-first").Official, "group_outputs"> }} d
 */
function mountGroupOutputs(app, d) {
  app.post("/api/group-outputs", (/** @type {any} */ req, /** @type {any} */ res) => {
    const outputs = d.outputs();
    if (!d.connected()) return res.status(503).json({ error: "Not paired with Roon Core" });
    const ids = req.body && req.body.output_ids;
    if (!Array.isArray(ids) || ids.length < 2) {
      return res.status(400).json({ error: "output_ids must be an array of at least 2 output ids" });
    }
    if (!ids.every((id) => typeof id === "string" && id)) {
      return res.status(400).json({ error: "output_ids must be non-empty strings" });
    }
    if (new Set(ids).size !== ids.length) {
      return res.status(400).json({ error: "output_ids must not repeat" });
    }
    const names = ids.map((id) => (outputs[id] && outputs[id].display_name) || id);
    console.log(`[group-outputs] ${names.join(" + ")}`);
    d.transport.group_outputs(ids, (/** @type {any} */ err) => {
      if (err) {
        const msg = typeof err === "string" ? err : JSON.stringify(err);
        console.warn(`[group-outputs] failed: ${msg}`);
        return res.status(500).json({ error: msg });
      }
      console.log(`[group-outputs] ok`);
      res.json({ ok: true });
    });
  });
}

module.exports = { mountGroupOutputs };
