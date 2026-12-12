// @ts-check
"use strict";
/*
 * resolve.js — where an album's label comes from, one rule (dev/design/labels.md §4, 2.0.9-t25). index.js had four
 * copies of it (the labels index's seed and rebuild, the wall display's lookup, the scan's filter); they now all ask
 * this, so they can never disagree. Top to bottom:
 *
 *   1. "edit"  the user's own edit (data/labels-override.json)
 *   2. "file"  the user's files: a label from the tags or the Label folder depth (label_names, src 'file')
 *   3. "roon"  Roon's label, read by native mode's edit-facts walk (label_roon)
 *   4. "net"   a label an outside service found (label_names, src 'net')
 *   5. "qobuz" a label Qobuz gave with an album's page (qobuzCache), when it is plainly a label
 *
 *   createLabelResolver(d).find(key) → { label, src } | null
 */

/** @typedef {"edit" | "file" | "roon" | "net" | "qobuz"} LabelSource */

/**
 * @param {{ override: Map<string, any>, disk: Map<string, string>, fileKeys: Set<string>, roon: Map<string, string>,
 *           qobuz: Map<string, any>, isLikelyNotALabel: (name: string) => boolean }} d
 *   override: the user's edits; disk: label_names (key → label); fileKeys: the keys whose label_names row came from the
 *   files; roon: label_roon; qobuz: qobuzCache (key → an album page, its .label)
 */
function createLabelResolver(d) {
  /** @param {string} key @returns {{ label: string, src: LabelSource } | null} */
  function find(key) {
    const edit = d.override.get(key);
    if (edit) return { label: edit, src: "edit" };
    const disk = d.disk.get(key);
    if (disk && d.fileKeys.has(key)) return { label: disk, src: "file" };
    const roon = d.roon.get(key);
    if (roon) return { label: roon, src: "roon" };
    if (disk) return { label: disk, src: "net" };
    const q = d.qobuz.get(key);
    if (q && q.label && !d.isLikelyNotALabel(q.label)) return { label: q.label, src: "qobuz" };
    return null;
  }
  return {
    find,
    /** @param {string} key @returns {string | null} */
    labelOf: (key) => { const f = find(key); return f ? f.label : null; },
    /** An album the scan has nothing to ask about: a label held in any layer but Qobuz's page (as before t25). @param {string} key */
    held: (key) => d.override.has(key) || d.disk.has(key) || d.roon.has(key),
  };
}

module.exports = { createLabelResolver };
