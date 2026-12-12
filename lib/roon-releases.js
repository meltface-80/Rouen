// @ts-check
"use strict";
/*
 * roon-releases.js — what Rouen keeps of a walk of Roon's edit info (lib/roon-direct/edit-facts.js, v1.9.67-t4,
 * dev/design/catalogue.md §4): the release-facts cache's "roon" layer, replaced whole as the file walk replaces its
 * own, and Roon's labels, a layer of their own (lib/labels/roon-layer.js, dev/design/labels.md §4, 2.0.9-t25). Out of
 * index.js so it is tested (the review).
 * Since v1.9.68-t3 a walk's records are kept as it goes, part by part (whole: false), written over the layer's own
 * and nothing dropped; the whole pass at its end replaces the layer, so what Roon no longer says goes then.
 *
 *   createRoonReleases(deps).keep(records, whole)   → { kept, labelled }
 *
 * A record that says nothing (Roon's Unknown type, no number) takes no key, so it
 * neither shadows a sibling under a shared key (two editions of one album) nor holds a stale number: a key no record
 * of the walk fills is dropped from the layer. Labels only with Labels on in Settings (the scan's own contract: off
 * means none of it runs), the first of Roon's that is plainly a label, for every album the walk reads, whatever label
 * Rouen has from elsewhere (the owner, 2026-12-12: "Roon first, replacing"; where it ranks is lib/labels/resolve.js's
 * to say: under the user's edits and files). Everything in one transaction (a library of thirteen thousand albums is
 * tens of thousands of rows).
 */

/**
 * @typedef {{ title: string, artist: string, catno: string | null, types: string[], labels: string[] }} RoonRelease
 * @param {{ facts: { replaceSource: (src: string, entries: Map<string, { catno: string | null, types: string[] }>) => number,
 *             mergeSource: (src: string, entries: Map<string, { catno: string | null, types: string[] }>) => number },
 *           keysOf: (title: string, artist: string) => string[], labelKey: (title: string, artist: string) => string,
 *           roonLabels: { merge: (entries: Map<string, string>) => number, replace: (entries: Map<string, string>) => number },
 *           isLabel: (name: string) => boolean, labelsOn: () => boolean, transaction?: (fn: () => void) => void,
 *           onLabels?: () => void, onChange?: () => void, log?: (line: string) => void }} d
 *   keysOf: every key an album is looked up by (the badge's); labelKey: the label cache's key; roonLabels: Roon's label
 *   layer (merge a part, replace on a whole pass; each answers how many changed); isLabel: not plainly something else
 *   (a management company); transaction: the database's, around every write; onLabels: the Labels screen's rebuild;
 *   onChange: the Library's and the Shelf's answers moved
 */
function createRoonReleases(d) {
  const log = d.log || (() => {});
  const transaction = d.transaction || ((/** @type {() => void} */ fn) => { fn(); });
  return {
    /** @param {RoonRelease[]} records @param {boolean} whole @returns {{ kept: number, labelled: number }} */
    keep(records, whole) {
      /** @type {Map<string, { catno: string | null, types: string[] }>} */
      const entries = new Map();
      /** @type {Map<string, string>} */
      const labels = new Map();
      const labelsOn = d.labelsOn();
      for (const r of records) {
        if (r.catno || r.types.length) {
          for (const k of d.keysOf(r.title, r.artist)) if (!entries.has(k)) entries.set(k, { catno: r.catno, types: r.types });
        }
        if (!labelsOn) continue;
        const label = r.labels.find((l) => d.isLabel(l));
        const key = d.labelKey(r.title, r.artist);
        if (label && !labels.has(key)) labels.set(key, label);
      }
      let kept = 0, labelled = 0;
      transaction(() => {
        kept = whole ? d.facts.replaceSource("roon", entries) : d.facts.mergeSource("roon", entries);
        // Labels off: Roon's layer is left as it is, neither filled nor emptied by a whole pass that read none.
        if (labelsOn) labelled = whole ? d.roonLabels.replace(labels) : d.roonLabels.merge(labels);
      });
      if (labelled && d.onLabels) d.onLabels();
      if ((kept || labelled) && d.onChange) d.onChange();
      log(`Roon: ${records.length} albums read${whole ? " (the whole library)" : " (part of it)"}, ${kept} changed their catalogue number or kinds, ${labelled} changed their label`);
      return { kept, labelled };
    },
  };
}

module.exports = { createRoonReleases };
