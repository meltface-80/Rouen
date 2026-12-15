// @ts-check
"use strict";
/*
 * home-unplayed.js — GET /api/home/unplayed, Home's "Not played in N months" row (moved out of index.js unchanged in
 * 2.0.10-t26, dev/quality.md; asking `connected`, dev/design/native-remote.md §19.24).
 *
 * Random albums NOT played in the last N months (default 6). Uses the in-memory album index (no Roon browse) filtered
 * against the plays table, so it's fast. Returns the same album shape as /api/random-albums, so the tiles open via the
 * existing modal/play path.
 *
 *   GET /api/home/unplayed?months=<1..12>&count=<1..96>&seed=<n>
 *     { albums, total, months } | { albums: [], total: 0, months, no_history: true, ready_at }
 */

const MONTH_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * @param {{ get: Function }} app
 * @param {{ connected: () => boolean, ensureIndex: () => Promise<any>, albums: () => any[], firstPlay: () => number | null,
 *           heardSince: (cutoff: number) => Set<string>, listenKey: (al: any) => string | null,
 *           seed: (raw: any) => number | null, seededPick: (pool: any[], n: number, seed: number) => any[],
 *           withSource: (tile: any, rec: any) => any }} d
 *   firstPlay: the first recorded play's time (the device's profile's, profiles.md §10.1); heardSince: the albums played
 *   since `cutoff`, by listenKey (the device's profile's and no one's); seed: index.js's requestSeed
 */
function mountHomeUnplayed(app, d) {
  app.get("/api/home/unplayed", async (/** @type {any} */ req, /** @type {any} */ res) => {
    if (!d.connected()) return res.status(503).json({ error: "Not paired with Roon Core yet" });
    let months = parseInt(req.query.months, 10);
    // At most 12: plays are kept for playsRetentionDays() (400), so a window
    // longer than that could never have enough history to fill — the gate
    // below would answer no_history for ever.
    if (!Number.isFinite(months) || months <= 0 || months > 12) months = 6;
    let count = parseInt(req.query.count, 10);
    if (!Number.isFinite(count) || count <= 0 || count > 96) count = 12;
    try {
      await d.ensureIndex();   // build the album index if it isn't ready yet
      const cutoff = Date.now() - months * MONTH_MS;
      // "Not played in 6 months" only means something once the extension has
      // six months of listening behind it. Before that, every album it has not
      // seen played reads as "not played in 6 months" — including the ones
      // played every week before it was installed — so the row offers nothing
      // until the first recorded play is at least that old. (Mandarin's rule.)
      const first = d.firstPlay();
      if (!first || first > cutoff) {
        return res.json({ albums: [], total: 0, months, no_history: true, ready_at: first ? first + months * MONTH_MS : null });
      }
      const heard = d.heardSince(cutoff);
      const pool = d.albums().filter((al) => !heard.has(/** @type {string} */ (d.listenKey(al))));   // played within the window — skipped
      if (!pool.length) return res.json({ albums: [], total: 0, months });
      const want = Math.min(count, pool.length);
      const seed = d.seed(req.query.seed);
      let chosen;
      if (seed !== null) {
        chosen = d.seededPick(pool, want, seed);   // re-readable: see seededPick
      } else {
        const picked = new Set();
        while (picked.size < want) picked.add(Math.floor(Math.random() * pool.length));
        chosen = [...picked].map((i) => pool[i]);
      }
      const albums = chosen.map((al) =>
        d.withSource({ offset: al.offset, title: al.title || "", subtitle: al.subtitle || "", image_key: al.image_key || null }, al));
      res.json({ albums, total: pool.length, months });
    } catch (e) {
      res.status(500).json({ error: /** @type {Error} */ (e).message });
    }
  });
}

module.exports = { mountHomeUnplayed };
