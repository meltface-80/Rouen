// @ts-check
"use strict";
/*
 * label-of-the-week.js — Home's "Label of the week" row, moved out of index.js unchanged in 2.0.9-t5 (dev/quality.md:
 * a session that touches index.js moves code out of it).
 *
 *   GET /api/home/label-of-the-week   { label, albums }   — { label: null, albums: [] } with Labels off or none to show
 *
 * One record label featured for the whole ISO week (Mon–Sun), chosen deterministically from the week key so it's stable
 * all week and rotates weekly. Label albums already carry full-hierarchy offsets (see /api/label-albums), so tiles
 * open/play via filter:null like the other Home rows. Cached ~1h; recomputed when the week changes or the index grew.
 */

/**
 * The ISO week ("2026-W50"): Thursday determines the week-year; week 1 holds Jan 4th.
 * @param {Date} [d] @returns {string}
 */
function isoWeekKey(d = new Date()) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const yStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const wk = Math.ceil(((t.getTime() - yStart.getTime()) / 86400000 + 1) / 7);
  return t.getUTCFullYear() + "-W" + wk;
}

/**
 * @param {{ get: Function }} app
 * @param {{ enabled: () => boolean, index: () => { map: Map<string, any> }, hash: (s: string) => number,
 *           withSource: (out: Record<string, any>) => Record<string, any>, now?: () => Date }} d
 *   enabled: whether Labels is switched on; index: the label index; hash: index.js's fnv1aHash
 */
function mountLabelOfTheWeek(app, d) {
  const now = d.now || (() => new Date());
  /** @type {{ weekKey: string, at: number, count: number, data: any }} */
  let cache = { weekKey: "", at: 0, count: -1, data: null };
  app.get("/api/home/label-of-the-week", (/** @type {any} */ req, /** @type {any} */ res) => {
    // Labels off means the row has nothing to build from and must not try: reaching into the label index here would
    // be the one path still doing label work, and the Home row is switched off alongside the side-menu entry.
    if (!d.enabled()) return res.json({ label: null, albums: [] });
    try {
      const map = d.index().map;
      const wk = isoWeekKey(now());
      // Reuse the cached pick within the same week/hour unless the index grew (a fresh scan can add labels and would
      // otherwise shift the deterministic pick mid-week — recompute so the whole week stays consistent afterward).
      if (cache.data && cache.weekKey === wk && cache.count === map.size && (Date.now() - cache.at) < 60 * 60 * 1000) {
        return res.json(cache.data);
      }
      // Only feature labels with a fuller catalogue (>= 6 albums) so the single-row carousel has enough to fill out.
      // Sort the keys so the pick is stable regardless of Map insertion order.
      const keys = [...map.entries()]
        .filter(([, e]) => e.albums && e.albums.length >= 6)
        .map(([k]) => k)
        .sort();
      if (!keys.length) {
        const empty = { label: null, albums: [] };
        cache = { weekKey: wk, at: Date.now(), count: map.size, data: empty };
        return res.json(empty);
      }
      const entry = map.get(keys[d.hash(wk) % keys.length]);
      const albums = entry.albums.slice(0, 24).map((/** @type {any} */ a) => d.withSource({
        offset: a.offset, title: a.title || "", subtitle: a.subtitle || "", image_key: a.image_key || null,
      }));
      const data = { label: entry.display, albums };
      cache = { weekKey: wk, at: Date.now(), count: map.size, data };
      res.json(data);
    } catch (e) {
      res.status(500).json({ error: /** @type {Error} */ (e).message });
    }
  });
}

module.exports = { isoWeekKey, mountLabelOfTheWeek };
