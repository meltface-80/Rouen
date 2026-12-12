// @ts-check
"use strict";
/*
 * search-external.js — GET /api/search/external?q=: global search's external source, Pitchfork's cached review lists
 * (Rouen's own Qobuz and TIDAL catalogue sections went in v1.9.72-t77). Moved out of index.js unchanged in 2.0.9-t14
 * (dev/quality.md, "Splitting the monoliths").
 *
 * Fired by the Home search box AFTER the instant library results, on its own longer debounce (the scrape is
 * rate-limit-sensitive; the library one is a local index scan). Blocked / failed → [], never an error for the route.
 * Deliberately NO `core` gate — Pitchfork does not need Roon.
 * Deadline: the HTTP calls carry their own timeouts, but a multi-page scrape at 1 req/s can stack — it must not hold
 * the search response. The underlying work keeps running and lands in its cache.
 */

/**
 * A promise, or a rejection once `ms` have passed. @template T
 * @param {Promise<T>} promise @param {number} ms @returns {Promise<T>}
 */
function withDeadline(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => { setTimeout(() => reject(new Error("source deadline")), ms); })
  ]);
}

/**
 * @param {{ get: Function }} app
 * @param {{ pitchfork: () => { searchPitchforkReviews: (q: string, limit: number) => Promise<any[]> }, deadlineMs?: number }} d
 */
function mountSearchExternal(app, d) {
  app.get("/api/search/external", async (/** @type {any} */ req, /** @type {any} */ res) => {
    const q = String(req.query.q || "").trim();
    const LIM = 6;
    const DEADLINE_MS = d.deadlineMs ?? 10000;
    if (!q) return res.json({ query: q, pitchfork: [] });
    const pf = await withDeadline(d.pitchfork().searchPitchforkReviews(q, LIM), DEADLINE_MS)
      .catch(() => [] /* blocked / slow — section simply absent; retries next search */);
    res.json({ query: q, pitchfork: pf });
  });
}

module.exports = { mountSearchExternal, withDeadline };
