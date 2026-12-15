// @ts-check
"use strict";
/*
 * label-merge.js — merging label tiles into one, and taking one back out (moved out of index.js in 2.0.10-t28,
 * behaviour unchanged; dev/quality.md's order, the label pipeline).
 *
 *   POST   /api/labels/merge              { items: [{ key, display }, …] }: the first is the target (its name the one
 *                                         kept), each other's albums go to it
 *   DELETE /api/labels/merge/:sourceKey   one source out of its merge group
 *
 * Each 409 while Labels is off in Settings. A merge is written to the labels database when one is open, kept in
 * `merges` (index.js's labelMerges), the edits' version moved, and the label map rebuilt.
 */

/**
 * @param {{ post: Function, delete: Function }} app
 * @param {{ enabled: () => boolean, db: () => any, insert: () => any, remove: () => any,
 *   merges: Map<string, { targetKey: string, targetDisplay: string, sourceDisplay: string }>,
 *   edited: () => void, rebuild: () => void, log: (line: string) => void }} d
 *   db: the labels database or null; insert, remove: its prepared statements (index.js's stmtInsertMerge, stmtDeleteMerge);
 *   edited: labelEditsVersion moved on
 */
function mountLabelMerge(app, d) {
  app.post("/api/labels/merge", (/** @type {any} */ req, /** @type {any} */ res) => {
    if (!d.enabled()) return res.status(409).json({ error: "Labels is off in Settings" });
    const { items } = req.body || {};
    if (!Array.isArray(items) || items.length < 2) {
      return res.status(400).json({ error: "Need at least 2 labels" });
    }
    const [target, ...sources] = items;
    if (!target.key || !target.display) return res.status(400).json({ error: "Invalid target" });
    for (const src of sources) {
      if (!src.key || src.key === target.key) continue;
      if (d.db()) d.insert().run(src.key, src.display || src.key, target.key, target.display);
      d.merges.set(src.key, { targetKey: target.key, targetDisplay: target.display, sourceDisplay: src.display || src.key });
      d.edited();
    }
    d.rebuild();
    d.log("[labels] merged " + sources.length + " label(s) into '" + target.display + "'");
    res.json({ ok: true });
  });

  app.delete("/api/labels/merge/:sourceKey", (/** @type {any} */ req, /** @type {any} */ res) => {
    if (!d.enabled()) return res.status(409).json({ error: "Labels is off in Settings" });
    const { sourceKey } = req.params;
    if (d.db()) d.remove().run(sourceKey);
    d.merges.delete(sourceKey);
    d.edited();
    d.rebuild();
    d.log("[labels] unmerged key '" + sourceKey + "'");
    res.json({ ok: true });
  });
}

module.exports = { mountLabelMerge };
