// @ts-check
"use strict";
/*
 * library-albums.js — GET /api/library/albums, a page of the Library wall in the order and filter asked (moved out of
 * index.js unchanged in 2.0.10-t31, dev/quality.md). While Rouen's list can't be read it answers 503, said as the
 * library being read while it is (unpaired.js readingWords, dev/design/native-remote.md §19.27).
 *
 *   GET /api/library/albums?offset&count&sort&…filters  → { albums: [{ offset, title, subtitle, image_key, …source }], offset, total }
 */

/**
 * @param {{ get: Function }} app
 * @param {{ connected: () => boolean, built: () => boolean, ensureIndex: () => Promise<any>, view: (q: any) => any[],
 *           kickYearFill: (reason: string) => void, withSource: (tile: any, rec: any) => any }} d
 *   built: index.js's isIndexBuilt; view: libraryView, the list in the order and filter asked; kickYearFill:
 *   kickReleaseDayFill, started by the first Release date view a process serves (see runReleaseDayFill)
 */
function mountLibraryAlbums(app, d) {
  app.get("/api/library/albums", async (/** @type {any} */ req, /** @type {any} */ res) => {
    if (!d.connected() && !d.built()) return res.status(503).json({ error: "Not paired with Roon Core yet" });
    try {
      await d.ensureIndex();
      if (!d.built()) return res.status(503).json({ error: "Library index is still building" });
      const view = d.view(req.query);
      // A Release date view is what the day lookups are for; the first one a
      // process serves starts them (see runReleaseDayFill).
      if (req.query.sort === "year") d.kickYearFill("Release date view");
      const total = view.length;
      const offset = Math.max(0, Math.min(total, parseInt(req.query.offset || "0", 10) || 0));
      const count = Math.max(1, Math.min(200, parseInt(req.query.count || "60", 10) || 60));
      const albums = view.slice(offset, offset + count).map((/** @type {any} */ a) => d.withSource({
        offset: a.offset, title: a.title, subtitle: a.subtitle, image_key: a.image_key
      }, a));
      res.json({ albums, offset, total });
    } catch (e) {
      res.status(500).json({ error: /** @type {Error} */ (e).message });
    }
  });
}

module.exports = { mountLibraryAlbums };
