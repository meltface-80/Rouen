// @ts-check
"use strict";
/*
 * labels-rescan.js — the Labels page's two rescans (moved out of index.js unchanged in 2.1.3-t5; dev/quality.md's order,
 * the label pipeline).
 *
 *   POST /api/labels/rescan        → { ok: true } | { ok: false, reason }: the labels read again, what is known kept
 *   POST /api/labels/rescan-force  → { ok: true } | { ok: false, reason }: the label names, the logo lookups tried this
 *        session, the catalogue-number lookups and the remembered misses forgotten, then every album asked again. Logo,
 *        MBID and merge data are kept: they are expensive to fetch again.
 *
 * Both answer 409 while Labels is off in Settings and 503 until Rouen is connected to Roon.
 */

/**
 * @param {{ post: Function }} app
 * @param {{ enabled: () => boolean, connection: { connected: () => boolean },
 *   labelsIndex: { building: any, builtAt: number, count: number, map: Map<string, any> },
 *   db: () => any, labelDiskCache: Map<string, any>, labelFileKeys: Set<string>, discogsLogoTried: Set<string>,
 *   releaseLookup: { clear: () => void }, labelMisses: { clear: () => void },
 *   appendLabelsLog: (message: string) => void, runLabelsIndexScan: (force: boolean) => Promise<any>, DEBUG: boolean }} d
 *   enabled: labelsEnabled, read on each request; db: labelsDb, read on each request (null until it is opened)
 */
function mountLabelsRescan(app, d) {
  const { connection, labelsIndex, labelDiskCache, labelFileKeys, discogsLogoTried, releaseLookup, labelMisses,
    appendLabelsLog, runLabelsIndexScan, DEBUG } = d;

  app.post("/api/labels/rescan", (/** @type {any} */ req, /** @type {any} */ res) => {
    if (!d.enabled()) return res.status(409).json({ error: "Labels is off in Settings" });
    if (!connection.connected()) return res.status(503).json({ error: "Not paired with Roon Core yet" });
    if (labelsIndex.building) return res.json({ ok: false, reason: "scan already running" });
    labelsIndex.builtAt = 0;
    appendLabelsLog("[labels] manual rescan requested via web UI");
    runLabelsIndexScan(true).catch(e => {   // force: explicit user action bypasses the sync gate
      const msg = "[labels] rescan error: " + e.message;
      if (DEBUG) console.error(msg);
      appendLabelsLog(msg);
    });
    res.json({ ok: true });
  });

  // Force a FULL rescan — wipes label name cache so ALL albums are re-queried
  // from sources. Logo, MBID and merge data are preserved.
  app.post("/api/labels/rescan-force", (/** @type {any} */ req, /** @type {any} */ res) => {
    if (!d.enabled()) return res.status(409).json({ error: "Labels is off in Settings" });
    if (!connection.connected()) return res.status(503).json({ error: "Not paired with Roon Core yet" });
    if (labelsIndex.building) return res.json({ ok: false, reason: "scan already running" });
    // Clear label name cache only (logos and MBIDs are expensive to re-fetch).
    // Also clear the per-session logo dedup Set so Discogs logo fetches are retried.
    const labelsDb = d.db();
    if (labelsDb) labelsDb.prepare("DELETE FROM label_names").run();
    labelDiskCache.clear();
    labelFileKeys.clear();
    labelsIndex.map.clear();
    labelsIndex.count = 0;
    labelsIndex.builtAt = 0;
    discogsLogoTried.clear();
    releaseLookup.clear();
    labelMisses.clear();   // every album asked again (labels.md §7)
    appendLabelsLog("[labels] FORCE rescan requested — cleared name cache, logo dedup, catalogue-number lookups and remembered misses, starting full scan");
    runLabelsIndexScan(true).catch(e => {   // force: explicit user action bypasses the sync gate
      const msg = "[labels] force-rescan error: " + e.message;
      console.error(msg); appendLabelsLog(msg);
    });
    res.json({ ok: true });
  });
}

module.exports = { mountLabelsRescan };
