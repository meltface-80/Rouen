// @ts-check
"use strict";
/*
 * browse-filters.js — the Library filter sheet's genres and tags, and Home's genre buttons. Moved out of index.js
 * unchanged in 2.0.9-t28 (dev/quality.md, "Splitting the monoliths"); Home's genre groups with them in 2.0.10-t10.
 *
 *   GET /api/filters/genres    → { genres: [{ title, subtitle }] }                      cached thirty minutes (below)
 *   GET /api/filters/tags      → { tags: [{ title, subtitle }] }                        Library → Tags
 *   GET /api/home/genre-groups → { parent, pop: [{ title, count }], rockmetal: [...] }  cached thirty minutes
 *
 * The server's own first (native-remote.md §19.9, 2.0.10-t10): with its genres or tags read with the library
 * (lib/library-genres.js), each is answered from them, no call to Roon, and so no pairing needed; not read, Roon's
 * official browse as before.
 */

const { classifyPopRock } = require("../genre-groups");

/**
 * @typedef {{ genres: () => Array<{ title: string, subtitle: string }> | null,
 *             tags: () => Array<{ title: string, subtitle: string }> | null,
 *             groups: () => { parent: string | null, pop: any[], rockmetal: any[] } | null }} NativeFilters
 */

/**
 * @param {{ get: Function }} app
 * @param {{ connected: () => boolean, cache: { get: (key: string, fn: () => Promise<any>) => Promise<any> },
 *           groupsCache: { get: (key: string, fn: () => Promise<any>) => Promise<any> }, native: () => NativeFilters | null,
 *           withBrowseSession: (fn: (sessionKey: string) => Promise<any>) => Promise<any>, browse: (o: any) => Promise<any>,
 *           loadLevel: (sessionKey: string, hierarchy: string, n: number) => Promise<{ items: any[] }>,
 *           findItemByTitle: (sessionKey: string, hierarchy: string, title: string, n: number) => Promise<any>,
 *           parseAlbumCount: (subtitle: any) => number | null }} d
 */
function mountBrowseFilters(app, d) {
  /**
   * What the server's own genres or tags answer, or null when not read (or the read throws: then the official way).
   * @template T @param {(n: NativeFilters) => T | null} ask @returns {T | null}
   */
  function nativeOf(ask) {
    const n = d.native();
    if (!n) return null;
    try { return ask(n); } catch (e) { console.log("[genres] the server's own not read: " + /** @type {Error} */ (e).message); return null; }
  }

  // Available genres (top level of the "genres" hierarchy).
  //
  // Cached for thirty minutes, because it had no cache at all: every Home load
  // fetched it AND /api/home/genre-groups, which walk the same genres root, and
  // the client fires both together — two identical Roon walks, 2 ms apart, on
  // every page load, plus two more whenever the filter sheet is opened.
  //
  // The HTTP 304s these requests return are a red herring: Express computes the
  // ETag from the finished response body, so the handler has already made every
  // Roon call by then. The 304 saves bandwidth and nothing else.
  //
  // Cleared by bumpLibraryMeta, so a newly added genre appears as soon as the
  // library changes rather than waiting out the TTL. The 503 guard stays OUTSIDE
  // the cache — an unpaired answer must never be stored.
  app.get("/api/filters/genres", async (/** @type {any} */ req, /** @type {any} */ res) => {
    const own = nativeOf((n) => n.genres());
    if (own) return res.json({ genres: own });
    if (!d.connected()) return res.status(503).json({ error: "Not paired with Roon Core yet" });
    try {
      const genres = await d.cache.get("genres", () => d.withBrowseSession(async (sessionKey) => {
        await d.browse({ hierarchy: "genres", pop_all: true, multi_session_key: sessionKey });
        const lvl = await d.loadLevel(sessionKey, "genres", 1000);
        // Keep only genres that actually contain albums, biggest first — Roon
        // reports the count in the subtitle (e.g. "12 Albums"). If no subtitle
        // parses (format differs from expected), fall back to the raw list so
        // the feature degrades instead of going empty.
        const parsed = lvl.items
          .filter(i => i.hint !== "header" && i.title)
          .map(i => ({
            title: i.title,
            subtitle: i.subtitle || "",
            count: d.parseAlbumCount(i.subtitle)
          }));
        const anyParsed = parsed.some(g => g.count !== null);
        return (anyParsed
          ? parsed.filter(g => g.count !== null && g.count > 0)
                  .sort((a, b) => b.count - a.count)
          : parsed
        ).map(g => ({ title: g.title, subtitle: g.subtitle }));
      }));
      res.json({ genres });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // Available tags (browse tree: Library → Tags).
  app.get("/api/filters/tags", async (/** @type {any} */ req, /** @type {any} */ res) => {
    const own = nativeOf((n) => n.tags());
    if (own) return res.json({ tags: own });
    if (!d.connected()) return res.status(503).json({ error: "Not paired with Roon Core yet" });
    try {
      const tags = await d.withBrowseSession(async (sessionKey) => {
        await d.browse({ hierarchy: "browse", pop_all: true, multi_session_key: sessionKey });
        const lib = await d.findItemByTitle(sessionKey, "browse", "Library", 50);
        if (!lib) return [];
        await d.browse({ hierarchy: "browse", item_key: lib.item_key, multi_session_key: sessionKey });
        const tagsNode = await d.findItemByTitle(sessionKey, "browse", "Tags", 100);
        if (!tagsNode) return [];
        await d.browse({ hierarchy: "browse", item_key: tagsNode.item_key, multi_session_key: sessionKey });
        const lvl = await d.loadLevel(sessionKey, "browse", 1000);
        return lvl.items
          .filter(i => i.hint !== "header" && i.title)
          .map(i => ({ title: i.title, subtitle: i.subtitle || "" }));
      });
      res.json({ tags });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  // Home "Browse by genre": the "Pop/Rock" parent genre split into two buttons (lib/genre-groups.js). The frontend picks
  // a random sub-genre from the chosen group and applies it as a nested genre filter. Cached 30 min (sub-genre lists
  // change only on library edits); the server's own answered fresh, as they cost no call.
  app.get("/api/home/genre-groups", async (/** @type {any} */ req, /** @type {any} */ res) => {
    const own = nativeOf((n) => n.groups());
    if (own) return res.json(own);
    if (!d.connected()) return res.status(503).json({ error: "Not paired with Roon Core yet" });
    try {
      const data = await d.groupsCache.get("groups", () => d.withBrowseSession(async (sessionKey) => {
        await d.browse({ hierarchy: "genres", pop_all: true, multi_session_key: sessionKey });
        // Find the Pop/Rock parent (tolerant of spacing/naming).
        const top = await d.loadLevel(sessionKey, "genres", 1000);
        const parentItem = top.items.find(i => /pop\s*\/\s*rock/i.test((i.title || "").trim()));
        if (!parentItem) return { parent: null, pop: [], rockmetal: [] };
        const parentTitle = parentItem.title.trim();
        await d.browse({ hierarchy: "genres", item_key: parentItem.item_key, multi_session_key: sessionKey });
        const lvl = await d.loadLevel(sessionKey, "genres", 1000);
        const { pop, rockmetal } = classifyPopRock(lvl.items, d.parseAlbumCount);
        return { parent: parentTitle, pop, rockmetal };
      }));
      res.json(data);
    } catch (e) {
      res.status(500).json({ error: /** @type {Error} */ (e).message });
    }
  });
}

module.exports = { mountBrowseFilters };
