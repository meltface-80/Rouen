// @ts-check
"use strict";
/*
 * search-library.js — GET /api/search?q=&limit=60: the Home search's instant library results (prefix-aware,
 * typo-tolerant, over Rouen's album index), its labels and artists. Moved out of index.js unchanged in 2.0.9
 * (dev/quality.md, "Splitting the monoliths"); the albums your streaming services have for the same words come from
 * GET /api/search/external (search-external.js).
 */

/**
 * @param {{ get: Function }} app
 * @param {{ paired: () => boolean, index: () => { count: number, building: boolean, progress: number },
 *           ensure: () => Promise<any>, normalize: (s: string) => string, albums: (q: string, limit: number) => any[],
 *           labels: (nq: string) => any[], labelsOn: () => boolean, artists: (nq: string) => any[] }} d
 */
function mountSearchLibrary(app, d) {
  app.get("/api/search", async (/** @type {any} */ req, /** @type {any} */ res) => {
    if (!d.paired()) return res.status(503).json({ error: "Not paired with Roon Core yet" });
    const q     = String(req.query.q || "");
    const limit = Math.max(1, Math.min(100, parseInt(req.query.limit || "60", 10)));
    if (!q.trim()) return res.json({ query: q, results: [], indexed: d.index().count });
    try {
      await d.ensure();
      const idx = d.index();
      // If the very first build is still running, ask the client to wait & retry.
      if (idx.count === 0 && idx.building) {
        return res.json({ query: q, results: [], building: true, progress: idx.progress });
      }
      const nq      = d.normalize(q);
      const results = d.albums(q, limit);
      // A disabled feature does not appear in results. The label index is still
      // populated from before it was switched off, so this has to be asked
      // rather than inferred from emptiness.
      const labels  = d.labelsOn() ? d.labels(nq) : [];
      const artists = d.artists(nq);
      res.json({ query: q, count: results.length, indexed: d.index().count, results, labels, artists });
    } catch (e) {
      res.status(500).json({ error: /** @type {Error} */ (e).message });
    }
  });
}

module.exports = { mountSearchLibrary };
