// @ts-check
"use strict";
/*
 * index-status.js — how far the two background indexes have got, for the page to poll. Moved out of index.js unchanged
 * in 2.0.9-t13 (dev/quality.md, "Splitting the monoliths").
 *
 *   GET /api/labels-scan-status  → { scanning, progress, count, builtAt,                    the label scan
 *                                    step, stepDone, stepTotal, next, left, waiting, sources, nextAt }
 *   GET /api/search-status       → { indexed, building, progress, builtAt } the search index ("Building search index… NN%")
 *
 * The second line is the scan said plainly (dev/design/labels.md §5, L2, 2.0.9-t27): the step, its albums, the seconds
 * left, why it waits (lib/labels/scan-status.js), where every album's label comes from, and when the 12-hour rescan
 * next runs. While it waits for Roon's labels, how far Roon's walk has come is read as it is now (the scan itself
 * looks only every ten minutes). The counts walk the whole library, so they are kept for SOURCES_MS between polls.
 */

const { sourceCounts } = require("../labels/scan-status");

const SOURCES_MS = 30 * 1000;

/**
 * @param {{ get: Function }} app
 * @param {{ labels: () => { building: any, progress: any, count: any, builtAt: any },
 *           albums: () => { building: any, progress: any, count: any, builtAt: any, albums?: any[] },
 *           status?: { snapshot: () => import("../labels/scan-status").Snapshot },
 *           find?: (key: string) => ({ src: string } | null), keyOf?: (al: any) => string,
 *           walk?: () => ({ pass: { at: number, albums: number } | null } | null), nextAt?: () => number,
 *           now?: () => number }} d
 */
function mountIndexStatus(app, d) {
  const now = d.now || Date.now;
  /** @type {{ at: number, of: any[] | null, counts: any }} */
  let kept = { at: 0, of: null, counts: null };
  function sources() {
    const find = d.find, keyOf = d.keyOf;
    if (!find || !keyOf) return null;
    const albums = d.albums().albums || [];
    if (kept.counts && kept.of === albums && now() - kept.at < SOURCES_MS) return kept.counts;
    kept = { at: now(), of: albums, counts: sourceCounts(albums, find, keyOf) };
    return kept.counts;
  }
  function waiting(/** @type {any} */ w) {
    if (!w || w.why !== "roon-walk" || !d.walk) return w;
    let s = null;
    try { s = d.walk(); } catch (e) { /* native mode not up: the read and of the scan saw when it began waiting stand */ }
    return s && s.pass ? { ...w, read: s.pass.at, of: s.pass.albums } : w;
  }
  app.get("/api/labels-scan-status", (/** @type {any} */ req, /** @type {any} */ res) => {
    const l = d.labels();
    const s = d.status ? d.status.snapshot() : { step: null, stepDone: 0, stepTotal: 0, next: null, left: null, waiting: null };
    res.json({
      scanning:  l.building,
      progress:  l.progress,
      count:     l.count,
      builtAt:   l.builtAt,
      step:      s.step,
      stepDone:  s.stepDone,
      stepTotal: s.stepTotal,
      next:      s.next,
      left:      s.left,
      waiting:   waiting(s.waiting),
      sources:   sources(),
      nextAt:    d.nextAt ? d.nextAt() : null,
    });
  });
  app.get("/api/search-status", (/** @type {any} */ req, /** @type {any} */ res) => {
    const a = d.albums();
    res.json({
      indexed:  a.count,
      building: !!a.building,
      progress: a.progress,
      builtAt:  a.builtAt
    });
  });
}

module.exports = { mountIndexStatus, SOURCES_MS };
