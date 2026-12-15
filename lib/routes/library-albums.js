// @ts-check
"use strict";
/*
 * library-albums.js — GET /api/library/albums, a page of the Library wall in the order and filter asked (moved out of
 * index.js unchanged in 2.0.10-t31, dev/quality.md). While Rouen's list can't be read it answers 503, said as the
 * library being read while it is (unpaired.js readingWords, dev/design/native-remote.md §19.27); a view the server's own
 * query has comes from it meanwhile (lib/roon-direct/live-albums.js, §19.30, 2.0.10-t38), its tiles at live offsets.
 *
 *   GET /api/library/albums?offset&count&sort&…filters  → { albums: [{ offset, title, subtitle, image_key, …source }], offset, total }
 */

/**
 * @param {{ get: Function }} app
 * @param {{ connected: () => boolean, built: () => boolean, ensureIndex: () => Promise<any>, view: (q: any) => any[],
 *           kickYearFill: (reason: string) => void, withSource: (tile: any, rec: any) => any,
 *           live?: () => (null | { serves(q: any): boolean, page(q: any, offset: number, count: number): Promise<{ albums: any[], offset: number, total: number } | { why: string }> }) }} d
 *   built: index.js's isIndexBuilt; view: libraryView, the list in the order and filter asked; kickYearFill:
 *   kickReleaseDayFill, started by the first Release date view a process serves (see runReleaseDayFill); live: the live
 *   wall, asked only while there is no list: not paired, and Rouen's list not built
 */
function mountLibraryAlbums(app, d) {
  app.get("/api/library/albums", async (/** @type {any} */ req, /** @type {any} */ res) => {
    // Only while no list can answer: alone (not paired) and Rouen's list not built from an earlier read either.
    const live = !d.connected() && !d.built() && d.live ? d.live() : null;
    if (live && live.serves(req.query)) {
      try {
        const r = await live.page(req.query, Math.max(0, parseInt(req.query.offset || "0", 10) || 0),
          Math.max(1, Math.min(200, parseInt(req.query.count || "60", 10) || 60)));
        // Not served (its reason logged): the list's answer, "Reading your library…" while it is read.
        if (!("why" in r)) {
          return res.json({ albums: r.albums.map((/** @type {any} */ t) => d.withSource({ offset: t.offset, title: t.title, subtitle: t.subtitle,
            image_key: t.image_key }, { roonSource: t.roonSource })), offset: r.offset, total: r.total });
        }
      } catch (e) {
        // page() logs what its read throws and answers why; anything else thrown here falls to the list's answer below,
        // which says what the list can give, as it did before the live wall: nothing is lost by not saying it twice.
      }
    }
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
