// @ts-check
"use strict";
/*
 * labels-list.js — the Labels screen's list, GET /api/filters/labels. Moved out of index.js unchanged in 2.0.9-t26
 * (dev/quality.md, "Splitting the monoliths"; the label scan's order item), beside the Focus probe that reads the same
 * index (roon-label-focus.js).
 *
 * Record labels — built via iTunes + MusicBrainz scan (no Roon "Labels" node needed).
 * Triggers a background scan on first call so the list grows over time.
 */

/**
 * @param {{ get: Function }} app
 * @param {{ connected: () => boolean, enabled: () => boolean, labels: () => any, albums: () => any, seed: () => void,
 *           scan: () => Promise<any>, rescanMs: number, merges: Map<string, { targetKey: string, sourceDisplay: string }>,
 *           debug: boolean }} d
 */
function mountLabelsList(app, d) {
  app.get("/api/filters/labels", (/** @type {any} */ req, /** @type {any} */ res) => {
    const li = d.labels(), ai = d.albums();
    if (!d.connected()) return res.status(503).json({ error: "Not paired with Roon Core yet" });
    // An empty list rather than an error: the screen behind this is unreachable
    // while the feature is off, and a stale client asking should get "nothing
    // here", not a failure it will render as a broken screen.
    if (!d.enabled()) return res.json({ labels: [], scanning: false, progress: 0 });
    // Seed from cache so the first response includes labels even on a fresh restart.
    if (d.enabled() && li.map.size === 0 && ai.count > 0) {
      d.seed();
    }
    // Kick off a scan if never done, or if the last scan is older than the rescan
    // interval. Not while Labels is off: this route is the lazy trigger, and a
    // feature nobody switched on must not start a scan because a screen happened
    // to ask.
    if (d.enabled() && !li.building && !li.waitingForRoon &&
        (li.builtAt === 0 || Date.now() - li.builtAt > d.rescanMs)) {
      d.scan().catch((/** @type {any} */ e) => {
        if (d.debug) console.error("[labels] scan error:", e.message);
      });
    }
    // Build reverse merge map so each tile knows what's merged into it.
    const mergesByTarget = new Map();
    for (const [sk, m] of d.merges) {
      if (!mergesByTarget.has(m.targetKey)) mergesByTarget.set(m.targetKey, []);
      mergesByTarget.get(m.targetKey).push({ key: sk, display: m.sourceDisplay });
    }
    const labels = [];
    for (const [groupKey, entry] of li.map) {
      labels.push({
        key:        groupKey,
        title:      entry.display,
        subtitle:   entry.albums.length + " album" + (entry.albums.length === 1 ? "" : "s"),
        albumCount: entry.albums.length,
        image_key:  entry.image_key || null,
        logo_url:   entry.logo_url  || null,
        mergedFrom: mergesByTarget.get(groupKey) || []
      });
    }
    labels.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
    // Report scanning=true whenever we have no data yet: covers both the case
    // where the album index is actively building AND the brief window before
    // buildAlbumIndex() is called (albumIndex.building is still null).
    const noDataYet = labels.length === 0 && ai.count === 0;
    res.json({
      labels,
      scanning:  li.building || noDataYet,
      progress:  noDataYet ? (ai.progress || 0) : li.progress,
      count:     li.count
    });
  });
}

module.exports = { mountLabelsList };
