// @ts-check
"use strict";
/*
 * album.js — a library album's page (/api/album): its tracks, discs and actions. Moved out of index.js in 2.0.10-t5,
 * where the page began to come from the server's own album where it can (lib/album-page.js, native-remote.md §19.5),
 * else through the official API's browse as before. What it reads of Rouen's is passed in.
 *
 *   GET /api/album?offset=&title=&subtitle=[&filter…]
 */

/**
 * @typedef {object} AlbumDeps
 * @property {() => boolean} connected  whether Rouen reaches your server, with the extension or without it (native-remote.md §19.24)
 * @property {(src: any) => any} parseFilter  lib/filter-params.js
 * @property {(offset: number, filter: any, expect: any) => Promise<any>} openAlbum  lib/album-page.js
 * @property {(album: any) => any} withSource  index.js: the album with where it comes from
 * @property {(credit: string) => string[]} splitCredit  index.js's splitCreditIntoArtists
 * @property {(title: string, subtitle: string) => boolean} onListenLater  lib/routes/listen-later.js has()
 * @property {(offset: number) => boolean} [isLive]  lib/album-play.js: a live wall tile's offset, answered while the list
 *   isn't read (native-remote.md §19.30)
 */

/** @param {any} app @param {AlbumDeps} d */
function mountAlbum(app, d) {
  app.get("/api/album", async (/** @type {any} */ req, /** @type {any} */ res) => {
    const offset = parseInt(req.query.offset, 10);
    if (!d.connected() && !(d.isLive && d.isLive(offset))) return res.status(503).json({ error: "Not paired with Roon Core yet" });
    if (!Number.isFinite(offset) || offset < 0) {
      return res.status(400).json({ error: "Valid offset query parameter required" });
    }
    // Album identity travels with the request so a stale offset (library
    // changed since the tile rendered) is detected and relocated server-side.
    const expect = req.query.title
      ? { title: String(req.query.title), subtitle: String(req.query.subtitle || "") }
      : null;
    try {
      const r = await d.openAlbum(offset, d.parseFilter(req.query), expect);
      res.json({
        album:  d.withSource(r.album),
        tracks: r.tracks,
        // A set's disc names, in order (each track's `disc` indexes this, from
        // 1); null for an album on one disc. Shelf lists each disc under its own
        // heading on the back of the case.
        discs:  r.discs,
        actions: r.actions.map((/** @type {any} */ a) => ({ kind: a.kind, title: a.title })),
        offset: r.offset,  // corrected when the stale-offset defense relocated
        // Library-validated split of the credit into individually linkable
        // artist names (single-element array when the credit stays whole).
        artists: d.splitCredit(r.album.subtitle),
        // On the Listen later list (v1.8.67) — the album view's menu says
        // "Listen later" or "Remove from Listen later" from this.
        listen_later: d.onListenLater(r.album.title, r.album.subtitle)
      });
    } catch (e) {
      res.status(/** @type {any} */ (e).stale ? 409 : 500).json({ error: /** @type {any} */ (e).message });
    }
  });
}

module.exports = { mountAlbum };
