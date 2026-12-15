// @ts-check
"use strict";
/*
 * similar.js — GET /api/similar, the "Similar artists" row under an album (moved out of index.js unchanged in
 * 2.0.10-t32, dev/quality.md).
 *
 *   GET /api/similar?artist=<name>  → { acts: [{ name, album, …, in_library, offset, library_title, library_subtitle,
 *                                      services }] }; a failure is { acts: [] }, never an error
 */

/**
 * @param {{ get: Function }} app
 * @param {{ acts: (primary: string) => Promise<any[]>, shareLinks: any, settings: () => any,
 *           enabledServices: (shareLinks: any, st: any) => any, resolve: (title: string, artist: string) => any }} d
 *   acts: index.js's suggestActs; settings: loadPersistedSettings; resolve: resolveLibraryAlbum
 */
function mountSimilar(app, d) {
  app.get("/api/similar", async (/** @type {any} */ req, /** @type {any} */ res) => {
    const artist = String(req.query.artist || "").trim();
    if (!artist) return res.status(400).json({ error: "artist query parameter required" });
    try {
      // The FIRST credited act, the same rule the links row uses: a four-act
      // credit searched whole finds nobody at all.
      const acts = await d.acts(d.shareLinks.primaryArtist(artist));
      /*
       * Each suggestion is a PLACE TO GO, so every row is told where.
       *
       *   in the library -> its offset, and the identity to send with the queue
       *     so a drifted offset is relocated rather than played blind (the same
       *     contract /api/play enforces everywhere else);
       *   not in the library -> a url per enabled service, and the CLIENT picks
       *     which. The default service is a per-device preference in
       *     localStorage, so sending them all means changing it costs nothing —
       *     no round trip, and no server write for a display choice.
       *
       * Resolution is NOT cached with the acts: the suggestion list is about an
       * artist and lasts a day, but whether a record is in the library changes
       * with the library. It is an in-memory index scan over a handful of rows.
       */
      const st = d.settings();
      const enabled = d.enabledServices(d.shareLinks, st);
      const locale = d.shareLinks.localeFromAcceptLanguage(req.headers["accept-language"]);

      const out = acts.map((/** @type {any} */ act) => {
        const inLib = act.album ? d.resolve(act.album, act.name) : null;
        return Object.assign({}, act, {
          in_library: !!inLib,
          offset:     inLib ? inLib.offset : null,
          // What the LIBRARY calls it, which is what the queue must be sent —
          // Deezer's title and Roon's can differ in punctuation, and the identity
          // check compares against Roon's.
          library_title:    inLib ? inLib.title : null,
          library_subtitle: inLib ? (inLib.subtitle || "") : null,
          services: inLib ? [] : d.shareLinks.serviceLinks(act.name, act.album || "", {
            locale, enabled,
          }),
        });
      });

      // Never cached: the draw is made afresh on every call (a different three
      // for the same record), and whether a record is in the library changes.
      res.set("Cache-Control", "no-store");
      res.json({ acts: out });
    } catch (e) {
      res.json({ acts: [] });   // a suggestion row is never worth an error
    }
  });
}

module.exports = { mountSimilar };
