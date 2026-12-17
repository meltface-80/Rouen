// @ts-check
"use strict";
/*
 * filter-decades.js — GET /api/filters/decades, the Random albums Filter sheet's decades, moved out of index.js unchanged
 * in 2.1.3-t3 (dev/quality.md: a session that touches index.js moves code out of it).
 *
 *   GET /api/filters/decades   → { decades: [{ title: "1970s", subtitle: "12 albums" }] }, newest first
 *
 * Decades that actually have albums, from the per-album years collected during scanning / browsing. Purely in-memory
 * (no Roon call); populates gradually.
 *
 * Counted over the LIBRARY, not over the year cache. The cache is keyed by album identity and is never pruned, so it
 * also holds years for albums the user has removed and — via /api/album/extras — for Qobuz releases they merely looked
 * at and don't own. Counting its values advertised totals this filter could not deliver, since the filter itself (like
 * the Focus sheet) resolves years per album through albumYearOf.
 */

/**
 * @param {{ get: Function }} app
 * @param {{ connected: () => boolean, built: () => boolean, ensureIndex: () => Promise<any>, albums: () => any[],
 *           yearOf: (al: any) => number | null }} d
 *   built: index.js's isIndexBuilt; ensureIndex: ensureAlbumIndex; yearOf: albumYearOf
 */
function mountFilterDecades(app, d) {
  app.get("/api/filters/decades", async (/** @type {any} */ req, /** @type {any} */ res) => {
    // Counting over the library means the library has to exist. Answer 503 while
    // it doesn't, exactly as /api/library/facets does — an empty decade list and
    // "not ready yet" are very different answers, and returning [] for both told
    // the user their library has no dated albums during every restart window.
    if (!d.connected() && !d.built()) return res.status(503).json({ error: "Not paired with Roon Core yet" });
    // ensureAlbumIndex only builds when the snapshot is EMPTY (first pair), so
    // this can't trigger a Roon scan on an ordinary user action.
    await d.ensureIndex();
    if (!d.built()) return res.status(503).json({ error: "Library index is still building" });
    /** @type {Map<number, number>} */
    const counts = new Map();
    for (const al of d.albums()) {
      const y = d.yearOf(al);
      if (y === null) continue;
      const dec = Math.floor(y / 10) * 10;
      counts.set(dec, (counts.get(dec) || 0) + 1);
    }
    const decades = [...counts.entries()]
      .sort((a, b) => b[0] - a[0]) // newest first
      .map(([dec, n]) => ({ title: dec + "s", subtitle: n.toLocaleString() + (n === 1 ? " album" : " albums") }));
    res.json({ decades });
  });
}

module.exports = { mountFilterDecades };
