// @ts-check
"use strict";
/*
 * discover-settings.js — Discover's switch and the hour its daily build runs, in Settings. Moved out of index.js
 * unchanged in 2.1.2-t3 (dev/quality.md, "Splitting the monoliths": a session that touches index.js moves code out).
 *
 *   GET  /api/settings/discover   → { enabled, hour, window_days, seed_count }
 *   POST /api/settings/discover   body: { enabled?, hour?: 0–23 } → { ok, enabled, hour }; an hour out of range is a 400
 *                                 and changes nothing
 *
 * Switching it on starts the daily clock now, and off stops it, rather than after a container restart.
 */

/**
 * @param {{ get: Function, post: Function }} app
 * @param {{ get: () => { enabled: boolean, hour: number }, set: (v: { enabled: boolean, hour: number }) => void,
 *           windowDays: () => number, seedCount: () => number, start: () => void, stop: () => void,
 *           save: (patch: Record<string, any>) => any }} d
 *   get/set: index.js's discoverEnabled and discoverHour; start/stop: the daily clock; save: savePersistedSettings
 */
function mountDiscoverSettings(app, d) {
  app.get("/api/settings/discover", (/** @type {any} */ req, /** @type {any} */ res) => {
    const v = d.get();
    res.json({ enabled: v.enabled, hour: v.hour, window_days: d.windowDays(), seed_count: d.seedCount() });
  });
  app.post("/api/settings/discover", (/** @type {any} */ req, /** @type {any} */ res) => {
    const body = req.body || {};
    const v = d.get();
    if (body.hour !== undefined) {
      const h = Number(body.hour);
      if (!Number.isFinite(h) || h < 0 || h > 23) {
        return res.status(400).json({ error: "hour must be 0-23" });
      }
      v.hour = Math.trunc(h);
      d.set(v);
    }
    if (body.enabled !== undefined) {
      v.enabled = !!body.enabled;
      d.set(v);
      if (v.enabled) d.start();
      else d.stop();
    }
    d.save({ discoverEnabled: v.enabled, discoverHour: v.hour });
    res.json({ ok: true, enabled: v.enabled, hour: v.hour });
  });
}

module.exports = { mountDiscoverSettings };
