// @ts-check
"use strict";
/*
 * random-picks.js — random albums from the library, and the Random Album button's one unheard album, neither played.
 * Moved out of index.js in 2.0.9-t15 (dev/quality.md, "Splitting the monoliths"), unchanged but for one thing its
 * review found: a count that isn't a number went on as NaN and came back with no albums; it is now the default.
 *
 *   GET /api/random-albums?count=&seed=&<filter>  → { albums, total, filtered, whole }   count 1–96, 24 by default;
 *     whole: every offset is the whole library's (the album index's draw), not a place in Roon's list for the filter
 *     (native-remote.md §19.9, 2.0.10-t10), so a tile opens and plays with no filter
 *   GET /api/pick-unheard                         → { album: { offset, title, subtitle, image_key } }
 *     The same pick as /api/play-unheard, NOT played (v1.9.3). The Random Album button shows it and asks: Play now,
 *     Play next or Queue. Whole-library offset, as every index-served pick is.
 */

const { parseFilter } = require("../filter-params");

/** How many random albums a page gets when it doesn't say. */
const ALBUM_COUNT_DEFAULT = 24;

/**
 * @param {{ get: Function }} app
 * @param {{ connected: () => boolean,
 *           pickRandomAlbums: (count: number, filter: any, seed: any) => Promise<{ albums: any[], total: number, whole?: boolean }>,
 *           pickUnheardAlbum: () => Promise<{ offset: number, title?: string, subtitle?: string, image_key?: string } | null>,
 *           requestSeed: (raw: any) => any }} d
 */
function mountRandomPicks(app, d) {
  app.get("/api/random-albums", async (/** @type {any} */ req, /** @type {any} */ res) => {
    if (!d.connected()) return res.status(503).json({ error: "Not paired with Roon Core yet" });
    const asked = parseInt(req.query.count || ALBUM_COUNT_DEFAULT, 10);
    const count = Math.max(1, Math.min(96, Number.isFinite(asked) ? asked : ALBUM_COUNT_DEFAULT));
    const filter = parseFilter(req.query);
    try {
      const r = await d.pickRandomAlbums(count, filter, d.requestSeed(req.query.seed));
      res.json({ albums: r.albums, total: r.total, filtered: !!filter, whole: r.whole === true });
    } catch (e) {
      res.status(500).json({ error: /** @type {Error} */ (e).message });
    }
  });

  app.get("/api/pick-unheard", async (/** @type {any} */ req, /** @type {any} */ res) => {
    if (!d.connected()) return res.status(503).json({ error: "Roon not connected" });
    try {
      const pick = await d.pickUnheardAlbum();
      if (!pick) return res.status(503).json({ error: "No albums available" });
      res.json({ album: { offset: pick.offset, title: pick.title || "", subtitle: pick.subtitle || "",
                          image_key: pick.image_key || null } });
    } catch (e) {
      res.status(500).json({ error: /** @type {Error} */ (e).message });
    }
  });
}

module.exports = { mountRandomPicks, ALBUM_COUNT_DEFAULT };
