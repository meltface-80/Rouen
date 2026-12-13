// @ts-check
"use strict";
/*
 * serial-pass.js — the label scan's serial passes (Qobuz, TheAudioDB, MusicBrainz), one loop for the three, moved out of
 * ./index-scan.js in 2.0.9-t27 with their behaviour and their log lines unchanged (dev/quality.md; room for
 * dev/design/labels.md §5, L2):
 *
 *   each album asked in turn; a label saved, anything else forwarded to the next pass; an error counted, and ten in
 *   a row stop the pass, every album still to ask forwarded (the next 12-hour scan asks them again); a line in the
 *   scan log every 100 albums.
 *
 * What differed between the three loops is a setting: Qobuz forwards an answer that is plainly not a label (`notALabel`)
 * and keeps a year whether or not a label came (`yearAlways`), and logs each error (`errorTag`); TheAudioDB and
 * MusicBrainz hand any answer to the save, which drops one that is not a label, as before.
 */

/**
 * @typedef {{ label?: string | null, mbid?: string | null, year?: any }} Answer
 * @typedef {object} SerialPass
 * @property {string} title       how the log names the pass: "pass 2 (TheAudioDB)"
 * @property {string} [startTitle]  the first line's name, where it differs ("pass Q (Qobuz, streaming-only)")
 * @property {string} next        what the albums not found go to: "MB"
 * @property {(al: any) => Promise<Answer | null>} ask
 * @property {(label: string) => boolean} [notALabel]  an answer it holds is forwarded, not saved
 * @property {boolean} [yearAlways]  a year kept with or without a label (else only with one)
 * @property {string} [errorTag]  each error logged as "[labels:<tag>] error for …"
 * @property {(al: any) => string} keyOf
 * @property {(key: string, label: string, mbid: string | null, al: any) => Promise<void>} save
 * @property {(key: string, year: any) => void} setYear
 * @property {(done: number, total: number) => void} progress
 * @property {(line: string) => void} log   the scan log, and the console with RRA_DEBUG
 * @property {(line: string) => void} warn  the scan log and the console
 * @property {(line: string) => void} note  the scan log alone
 */

/**
 * @param {any[]} list  the albums to ask, in order
 * @param {SerialPass} o
 * @returns {Promise<{ forwarded: any[], aborted: boolean, errors: number, unasked: any[] }>}
 *   unasked: the albums this pass gave no answer for, an error or never asked once it stopped (2.0.9-t28: not a miss,
 *   dev/design/labels.md §7)
 */
async function runSerialPass(list, o) {
  /** @type {any[]} */
  const forwarded = [];
  /** @type {any[]} */
  const unasked = [];
  if (!list.length) return { forwarded, aborted: false, errors: 0, unasked };
  o.log("[labels] " + (o.startTitle || o.title) + ": " + list.length + " albums");
  let errors = 0, consec = 0, aborted = false;
  for (let i = 0; i < list.length; i++) {
    if (aborted) {
      forwarded.push(...list.slice(i));
      unasked.push(...list.slice(i));
      o.progress(list.length, list.length);
      break;
    }
    const al = list[i];
    const key = o.keyOf(al);
    try {
      const a = await o.ask(al);
      if (o.yearAlways && a && a.year) o.setYear(key, a.year);
      if (a && a.label && !(o.notALabel && o.notALabel(a.label))) {
        await o.save(key, a.label, a.mbid || null, al);
        if (!o.yearAlways && a.year) o.setYear(key, a.year);
      } else forwarded.push(al);
      consec = 0;
    } catch (e) {
      errors++;
      consec++;
      forwarded.push(al);
      unasked.push(al);
      if (o.errorTag) o.note("[labels:" + o.errorTag + "] error for \"" + al.title + "\": " + /** @type {any} */ (e).message);
      if (consec >= 10) {
        aborted = true;
        o.warn("[labels] " + o.title + ": " + consec + " consecutive errors — aborting, will retry next scan window");
      }
    }
    o.progress(i + 1, list.length);
    if ((i + 1) % 100 === 0) o.note("[labels] " + o.title + ": " + (i + 1) + "/" + list.length + " done so far");
  }
  o.log("[labels] " + o.title + ": complete, " + forwarded.length + " forwarded to " + o.next +
    (aborted ? " (aborted — consecutive errors)" : "") + (errors ? ", " + errors + " errors total" : ""));
  return { forwarded, aborted, errors, unasked };
}

module.exports = { runSerialPass };
