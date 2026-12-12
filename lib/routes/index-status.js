// @ts-check
"use strict";
/*
 * index-status.js — how far the two background indexes have got, for the page to poll. Moved out of index.js unchanged
 * in 2.0.9-t13 (dev/quality.md, "Splitting the monoliths").
 *
 *   GET /api/labels-scan-status  → { scanning, progress, count, builtAt }   the label scan
 *   GET /api/search-status       → { indexed, building, progress, builtAt } the search index ("Building search index… NN%")
 */

/**
 * @param {{ get: Function }} app
 * @param {{ labels: () => { building: any, progress: any, count: any, builtAt: any },
 *           albums: () => { building: any, progress: any, count: any, builtAt: any } }} d
 */
function mountIndexStatus(app, d) {
  app.get("/api/labels-scan-status", (/** @type {any} */ req, /** @type {any} */ res) => {
    const l = d.labels();
    res.json({
      scanning:  l.building,
      progress:  l.progress,
      count:     l.count,
      builtAt:   l.builtAt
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

module.exports = { mountIndexStatus };
