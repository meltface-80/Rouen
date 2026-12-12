// @ts-check
"use strict";
/*
 * misses.js — an album no outside service knew, remembered for 30 days (dev/design/labels.md §7, 2.0.9-t28; the owner,
 * 2026-12-12). The label scan (./index-scan.js) marks an album every outside service it reached answered with no label,
 * and leaves it out for 30 days rather than asking it again every twelve hours. Kept in labels.db, label_misses
 * (key, at); rows past the 30 days are dropped when the database is attached. A Force rescan clears them all.
 *
 *   createLabelMisses({ now?, ttlMs?, warn? }) → { attach(db), fresh(key), mark(keys), clear(), size() }
 *
 * Until the database is attached (or with none) the misses are kept in memory alone, and forgotten on restart: the
 * albums are then asked again, as they were before this existed. So are the misses of a mark the database refused
 * (locked, full): they are written in one transaction, rolled back whole, and the refusal goes to `warn`; it never
 * reaches the scan, which has finished its work by then.
 */

const TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * @typedef {{ exec: (sql: string) => any, prepare: (sql: string) => { run: (...a: any[]) => any, all: (...a: any[]) => any[] } }} LabelsDb
 */

/** @param {{ now?: () => number, ttlMs?: number, warn?: (line: string) => void }} [o] */
function createLabelMisses(o = {}) {
  const now = o.now || Date.now;
  const ttl = o.ttlMs || TTL_MS;
  const warn = o.warn || ((/** @type {string} */ line) => console.error(line));
  /** @type {Map<string, number>} key → when it was found a miss */
  const map = new Map();
  /** @type {LabelsDb | null} */
  let base = null;
  /** @type {{ run: (...a: any[]) => any } | null} */
  let put = null;
  /** @type {{ run: (...a: any[]) => any } | null} */
  let wipe = null;

  return {
    /** The labels database, once open: its table made if new, old rows dropped, the rest read. @param {LabelsDb} db @returns {number} */
    attach(db) {
      db.exec("CREATE TABLE IF NOT EXISTS label_misses (key TEXT PRIMARY KEY, at INTEGER NOT NULL)");
      db.prepare("DELETE FROM label_misses WHERE at <= ?").run(now() - ttl);
      put = db.prepare("INSERT OR REPLACE INTO label_misses (key, at) VALUES (?, ?)");
      wipe = db.prepare("DELETE FROM label_misses");
      base = db;
      for (const r of db.prepare("SELECT key, at FROM label_misses").all()) if (r.key) map.set(r.key, Number(r.at));
      return map.size;
    },
    /** A miss younger than 30 days: the scan leaves the album out. @param {string} key */
    fresh(key) {
      const at = map.get(key);
      return at !== undefined && now() - at < ttl;
    },
    /** Albums found a miss now. @param {string[]} keys @returns {number} how many */
    mark(keys) {
      const at = now();
      for (const key of keys) map.set(key, at);
      if (base && put && keys.length) {
        try {
          base.exec("BEGIN");
          for (const key of keys) put.run(key, at);
          base.exec("COMMIT");
        } catch (e) {
          try { base.exec("ROLLBACK"); } catch { /* no transaction is open (BEGIN failed, or SQLite already undid it): nothing to undo */ }
          warn("[labels] the misses could not be kept in labels.db (" + /** @type {any} */ (e).message + "); held until a restart");
        }
      }
      return keys.length;
    },
    /** A Force rescan: every album asked again. */
    clear() {
      map.clear();
      if (wipe) wipe.run();
    },
    size: () => map.size,
  };
}

module.exports = { createLabelMisses, TTL_MS };
