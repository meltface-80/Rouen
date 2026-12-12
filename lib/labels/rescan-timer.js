// @ts-check
"use strict";
/*
 * rescan-timer.js — the 12-hour auto-rescan, moved out of index.js in 2.0.9-t27 with its behaviour unchanged
 * (dev/quality.md), so that it can also say when it next runs: the Labels screen's "next in 10 h"
 * (dev/design/labels.md §5, L2).
 *
 * Every twelve hours while paired with a Roon Core: the /music tag walk first, whatever Labels is set to (the Decade,
 * Format, Sample rate, Bit depth and Channels filters and the local-files badge are all downstream of it, and none of
 * them is a label feature); then, with Labels on and no scan already running, the label scan.
 *
 *   startLabelsRescan(d) → { nextAt() }   the time of the next tick, from when it was started
 */

/**
 * @param {{ everyMs: number, paired: () => boolean, labelsEnabled: () => boolean, labels: () => { building: any },
 *           fileScan: (reason: string) => Promise<any>, scan: () => Promise<any>, log: (line: string) => void,
 *           now?: () => number, every?: (fn: () => void, ms: number) => any }} d
 */
function startLabelsRescan(d) {
  const now = d.now || Date.now;
  const every = d.every || ((/** @type {() => void} */ fn, /** @type {number} */ ms) => setInterval(fn, ms));
  const from = now();
  every(() => {
    if (!d.paired()) return;
    d.fileScan("12-hour auto-rescan").then(() => {
      if (!d.labelsEnabled()) return;   // nothing further, and nothing logged
      if (d.labels().building) return;
      d.log("[labels] 12-hour auto-rescan triggered");
      return d.scan().catch((/** @type {any} */ e) => {
        const msg = "[labels] auto-rescan error: " + e.message;
        console.error(msg);
        d.log(msg);
      });
    });
  }, d.everyMs);
  return {
    /** @returns {number} */
    nextAt() { return from + (Math.floor((now() - from) / d.everyMs) + 1) * d.everyMs; },
  };
}

module.exports = { startLabelsRescan };
