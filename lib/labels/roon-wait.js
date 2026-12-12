// @ts-check
"use strict";
/*
 * roon-wait.js — whether the label scan's outside passes wait for Roon's labels (dev/design/labels.md §4,
 * 2.0.9-t25). With native mode on, Roon's edit-facts walk labels almost every album; asking iTunes, TheAudioDB and
 * MusicBrainz about them first is hours of calls for labels Roon is about to give. So while the walk is under way, or
 * has not yet started on this run of Rouen, they wait; pass 0 (the files) does not. A walk that ended, whole or cut
 * short with nothing to go on with, ends the wait, and so do six hours of waiting. Native mode off, failing or
 * refused: no wait, today's scan is the fallback.
 *
 *   createRoonWait({ active, status, now? }).check() → { wait: false } | { wait: true, read, of }
 *   .ran()  the scan's outside passes ran: the next wait counts its six hours afresh
 *   .again(fn)  while waiting: fn (the scan) once, AGAIN_MS on, unless already set
 */

const CAP_MS = 6 * 60 * 60 * 1000;   // the longest the outside passes wait for Roon
const AGAIN_MS = 10 * 60 * 1000;     // while waiting, the scan looks again this often

/**
 * @param {{ active: () => boolean, timer?: (fn: () => void, ms: number) => any, status: () => ({ running: boolean, last: { whole: boolean } | null,
 *             pass: { at: number, albums: number } | null } | null), now?: () => number, capMs?: number }} d
 *   active: native mode is on and connected; status: the edit-facts walk's (lib/roon-direct/edit-facts.js)
 */
function createRoonWait(d) {
  const now = d.now || Date.now;
  const capMs = d.capMs || CAP_MS;
  let since = 0;   // when the scan first waited, 0: not waiting
  /** @type {any} */
  let timer = null;
  const setTimer = d.timer || ((/** @type {() => void} */ fn, /** @type {number} */ ms) => {
    const t = setTimeout(fn, ms);
    if (t && typeof t.unref === "function") t.unref();   // never what keeps Rouen running
    return t;
  });
  return {
    /** @returns {{ wait: false, why?: string } | { wait: true, read: number, of: number }} */
    check() {
      if (!d.active()) return { wait: false };
      const s = d.status();
      if (!s) return { wait: false };
      const underWay = s.running || !!s.pass || !s.last;
      if (!underWay) return { wait: false };
      if (!since) since = now();
      if (now() - since >= capMs) return { wait: false, why: "waited six hours for Roon's labels" };
      return { wait: true, read: s.pass ? s.pass.at : 0, of: s.pass ? s.pass.albums : 0 };
    },
    ran() { since = 0; },
    /** @param {() => void} fn @returns {boolean} whether newly set (false: one is already waiting) */
    again(fn) { if (timer) return false; timer = setTimer(() => { timer = null; fn(); }, AGAIN_MS); return true; },
  };
}

module.exports = { createRoonWait, CAP_MS, AGAIN_MS };
