// @ts-check
"use strict";
/*
 * home-history.js — GET /api/home/history, Home's "Recently played" row (moved out of index.js unchanged in 2.0.10-t25,
 * dev/quality.md; asking `connected`, dev/design/native-remote.md §19.24).
 *
 * Albums played in the last `days()` days, most recent first, one tile per album.
 *
 * Grouped by lower(trim(album)) — the same key the "not played" row and the
 * Library play sorts use. Two artists' "Greatest Hits" collide under it; that
 * is a known and consistent limitation of recording Roon's now-playing line
 * rather than an album identity.
 *
 * The bare `image_key` column (listening.recentAlbums) is safe ONLY because there is exactly one
 * aggregate in the SELECT: SQLite's documented min/max rule makes bare columns
 * come from the MAX(ts) row. Add a second aggregate and they become arbitrary
 * — the v1.7.46 changelog records that exact bug on the plays table.
 *
 * The artist is deliberately NOT taken from the history: `plays.artist` is the
 * TRACK artist, so a compilation would name a performer rather than the record.
 * It comes from the snapshot, like every other Home row.
 */

/**
 * @param {{ get: Function }} app
 * @param {{ connected: () => boolean, ensureIndex: () => Promise<any>, db: () => any, prune: () => void,
 *           maxTiles: () => number, days: () => number,
 *           recent: (cutoff: number, count: number) => Array<{ album: string, image_key?: string | null }>,
 *           lookup: () => { byTitle: Map<string, any[]> }, titleVariants: (title: string) => string[],
 *           withSource: (tile: any, rec: any) => any }} d
 *   recent: the device's profile's plays and no one's (profiles.md §10.1), empty when the database can't be read
 */
function mountHomeHistory(app, d) {
  app.get("/api/home/history", async (/** @type {any} */ req, /** @type {any} */ res) => {
    if (!d.connected()) return res.status(503).json({ error: "Not paired with Roon Core yet" });
    try {
      await d.ensureIndex();
      if (!d.db()) return res.json({ albums: [] });
      d.prune();
      const count = Math.min(d.maxTiles(),
        Math.max(1, parseInt(req.query.count, 10) || d.maxTiles()));
      const cutoff = Date.now() - d.days() * 24 * 60 * 60 * 1000;
      const rows = d.recent(cutoff, count);
      const lut = d.lookup();
      const albums = [];
      for (const r of rows) {
        // Resolve to the snapshot so the tile can be opened and played. A title
        // owned by more than one album is ambiguous and is skipped rather than
        // guessed at — the same rule the import resolver follows.
        let hit = null;
        for (const t of d.titleVariants(r.album)) {
          const arr = lut.byTitle.get(t);
          if (arr && arr.length === 1) { hit = arr[0]; break; }
        }
        if (!hit) continue;
        albums.push(d.withSource({
          offset:    hit.offset,
          title:     hit.title || "",
          subtitle:  hit.subtitle || "",
          image_key: hit.image_key || r.image_key || null,
        }, hit));
      }
      res.json({ albums, days: d.days() });
    } catch (e) {
      res.status(500).json({ error: /** @type {Error} */ (e).message });
    }
  });
}

module.exports = { mountHomeHistory };
