// @ts-check
"use strict";
/*
 * roon-layer.js — Roon's labels, a layer of their own (dev/design/labels.md §4, 2.0.9-t25): the label_roon table in
 * labels.db and its map, which ./resolve.js ranks under the user's edits and files and over the outside services.
 * Written by lib/roon-releases.js from native mode's edit-facts walk: a part of a walk merges (written over Roon's own,
 * nothing dropped), a whole pass replaces the layer, dropping what Roon no longer says. Nothing is written to Roon.
 *
 *   createRoonLabelLayer() → { map, attach(db), merge(entries), replace(entries) }
 *
 * The map exists from the start (the label rule holds it); the database is attached once it is open, and what the last
 * walks kept is read then. merge and replace answer how many albums' labels changed; the caller holds the transaction.
 */

/**
 * @typedef {{ exec: (sql: string) => any, prepare: (sql: string) => { run: (...a: any[]) => any, all: (...a: any[]) => any[] } }} LabelsDb
 */

function createRoonLabelLayer() {
  /** @type {Map<string, string>} */
  const map = new Map();
  /** @type {{ run: (...a: any[]) => any } | null} */
  let put = null;
  /** @type {{ run: (...a: any[]) => any } | null} */
  let drop = null;

  /** @param {Map<string, string>} entries @returns {number} */
  function merge(entries) {
    let changed = 0;
    for (const [key, label] of entries) {
      if (map.get(key) === label) continue;
      map.set(key, label);
      if (put) put.run(key, label);
      changed++;
    }
    return changed;
  }

  return {
    map,
    /** The labels database, once open: its table made if new, and what the last walks kept read. @param {LabelsDb} db @returns {number} */
    attach(db) {
      db.exec("CREATE TABLE IF NOT EXISTS label_roon (key TEXT PRIMARY KEY, label TEXT NOT NULL)");
      put = db.prepare("INSERT OR REPLACE INTO label_roon (key, label) VALUES (?, ?)");
      drop = db.prepare("DELETE FROM label_roon WHERE key = ?");
      for (const r of db.prepare("SELECT key, label FROM label_roon").all()) if (r.key && r.label) map.set(r.key, r.label);
      return map.size;
    },
    merge,
    /** A whole pass: the layer becomes exactly these. @param {Map<string, string>} entries @returns {number} */
    replace(entries) {
      let changed = merge(entries);
      for (const key of [...map.keys()]) {
        if (entries.has(key)) continue;
        map.delete(key);
        if (drop) drop.run(key);
        changed++;
      }
      return changed;
    },
  };
}

module.exports = { createRoonLabelLayer };
