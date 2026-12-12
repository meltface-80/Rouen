// @ts-check
"use strict";
/*
 * scan-status.js — what the label scan is doing, said plainly (dev/design/labels.md §5, L2, 2.0.9-t27). The scan
 * (./index-scan.js) tells it each step as it goes; /api/labels-scan-status (lib/routes/index-status.js) reads it.
 *
 *   createScanStatus({ now? })
 *     .begin(order)            a scan starts; order: its steps, in turn ("files", "itunes", …); any wait or stop is over
 *     .at(step, done, total)   albums asked in this step so far, and to ask
 *     .stop(service)           a service stopped answering (errors in a row, a rate limit); named once the scan has ended
 *     .wait(why, extra?)       not running: "importing" or "roon-walk" ({ read, of }); the step is over. An import says
 *                              so for half an hour, then what was said before it (Roon's walk, a stop) stands again
 *     .end()                   the scan ended (a service stopped in it: waiting "stopped" until the next begins)
 *     .snapshot()  → { step, stepDone, stepTotal, next, left, waiting }   next: the step after this one, or null
 *
 *   sourceCounts(albums, find, keyOf) → { albums, yours, files, roon, outside, none }
 *
 * `left` is an estimate, in seconds: the rest of this step at its own pace (as seen, once ten albums are in; else the
 * service's usual pace), then each step still to come at its usual pace, its albums the ones the step before did not
 * find (the share not found as seen from one step to the next; a half before that). A step the scan did not list
 * (Discogs asked with no token set) counts as the last. Discogs stops itself after five
 * minutes, so it never counts for more. While Rouen reads the files or asks Bandcamp, the albums the later steps get are
 * not yet known: left is null, and the page says no time.
 */

/** Seconds an album takes at each service's own pace (the waits and rate limits in index.js). */
const PACE = { files: 0, bandcamp: 1.6, itunes: 0.3, qobuz: 1.5, theaudiodb: 1.1, musicbrainz: 1.3, discogs: 1.1 };
const DISCOGS_CAP_S = 300;          // lib/labels-discogs-pass.js: five minutes a scan
const IMPORTING_MS = 30 * 60 * 1000; // an import deferral is said for this long: the next trigger finds out afresh
const SEEN_FROM = 10;               // albums asked before a step's own pace is trusted
const MISS_GUESS = 0.5;             // the share not found, before one step to the next has shown it

/**
 * @typedef {{ why: "importing" | "roon-walk" | "stopped", read?: number, of?: number, services?: string[], since: number }} Waiting
 * @typedef {{ step: string | null, stepDone: number, stepTotal: number, next: string | null, left: number | null, waiting: Waiting | null }} Snapshot
 */

/** @param {{ now?: () => number }} [o] */
function createScanStatus(o = {}) {
  const now = o.now || Date.now;
  /** @type {string[]} */
  let order = [];
  /** @type {string | null} */
  let step = null;
  let stepDone = 0, stepTotal = 0, stepSince = 0;
  /** @type {Waiting | null} */
  let waiting = null;
  /** @type {Waiting | null} what was said before an import, said again once the import's half hour is up */
  let beforeImport = null;
  /** @type {string[]} */
  let stopped = [];
  let miss = MISS_GUESS;
  /** @type {Map<string, number>} each step's albums to ask, as it began */
  const totals = new Map();

  function paceNow() {
    if (!step) return 0;
    const pace = /** @type {Record<string, number>} */ (PACE)[step] || 0;
    if (stepDone < SEEN_FROM) return pace;
    return Math.max(0, (now() - stepSince) / 1000 / stepDone);
  }

  /** @returns {number | null} */
  function left() {
    if (!step || step === "files" || step === "bandcamp") return null;
    const at = order.indexOf(step);   // -1: not listed, nothing after it
    let secs = Math.max(0, stepTotal - stepDone) * paceNow();
    if (step === "discogs") secs = Math.min(secs, Math.max(0, DISCOGS_CAP_S - (now() - stepSince) / 1000));
    let albums = stepTotal;
    for (const next of at < 0 ? [] : order.slice(at + 1)) {
      albums = albums * miss;
      const s = albums * (/** @type {Record<string, number>} */ (PACE)[next] || 0);
      secs += next === "discogs" ? Math.min(s, DISCOGS_CAP_S) : s;
    }
    return Math.round(secs);
  }

  return {
    /** @param {string[]} steps */
    begin(steps) {
      order = steps.slice(); step = null; stepDone = 0; stepTotal = 0; waiting = null; stopped = []; miss = MISS_GUESS;
      totals.clear();
    },
    /** @param {string} name @param {number} done @param {number} total */
    at(name, done, total) {
      if (name !== step) {
        const prev = step && totals.get(step);
        // The share one step did not find: what the next is given of what it was (Bandcamp hands on only its own, and
        // the files' step counts the albums found: neither says it).
        if (prev && step !== "files" && step !== "bandcamp") miss = Math.min(1, Math.max(0, total / prev));
        step = name; stepSince = now(); totals.set(name, total);
      }
      stepDone = done; stepTotal = total;
    },
    /** @param {string} service */
    stop(service) { if (!stopped.includes(service)) stopped.push(service); },
    /** @param {"importing" | "roon-walk"} why @param {{ read?: number, of?: number }} [extra] */
    wait(why, extra = {}) {
      step = null; stepDone = 0; stepTotal = 0;
      // What an import interrupts: read only once one is said, and set as it begins, so nothing older comes back.
      if (!waiting || waiting.why !== "importing") beforeImport = waiting;
      waiting = why === "roon-walk" ? { why, read: extra.read || 0, of: extra.of || 0, since: now() } : { why, since: now() };
    },
    end() {
      step = null; stepDone = 0; stepTotal = 0;
      waiting = stopped.length ? { why: "stopped", services: stopped.slice(), since: now() } : null;
    },
    /** @returns {Snapshot} */
    snapshot() {
      if (waiting && waiting.why === "importing" && now() - waiting.since >= IMPORTING_MS) { waiting = beforeImport; beforeImport = null; }
      const w = waiting && (waiting.services ? { ...waiting, services: waiting.services.slice() } : { ...waiting });
      const at = step ? order.indexOf(step) : -1;
      const next = at < 0 ? null : order[at + 1] || null;
      return { step, stepDone, stepTotal, next, left: left(), waiting: w };
    },
  };
}

/** Where an album's label came from (./resolve.js), as the page groups it. */
const GROUP = /** @type {Record<string, "yours" | "files" | "roon" | "outside">} */ ({ edit: "yours", file: "files", roon: "roon", net: "outside", qobuz: "outside" });

/**
 * @param {any[]} albums
 * @param {(key: string) => ({ src: string } | null)} find  the label rule's (./resolve.js)
 * @param {(al: any) => string} keyOf
 */
function sourceCounts(albums, find, keyOf) {
  const out = { albums: albums.length, yours: 0, files: 0, roon: 0, outside: 0, none: 0 };
  for (const al of albums) {
    const f = find(keyOf(al));
    const g = f && GROUP[f.src];
    if (g) out[g]++; else out.none++;
  }
  return out;
}

module.exports = { createScanStatus, sourceCounts, PACE, DISCOGS_CAP_S, IMPORTING_MS };
